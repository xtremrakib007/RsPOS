// storeOps.js — the Firestore side of gift cards, laybys, clock-in and
// returns without a receipt (rules in storeExtras.js; collections under
// companies/{id}/…, see firebase/firestore.rules). Money taken in cash goes
// into the open till as "cash in", cash handed back as "cash out", so
// Close Day still balances.
import { db } from "../firebase.js";
import { doc, getDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";
import { Cart } from "./cart.jsx";
import { getOpenTill } from "./tillGuard.jsx";
import { getTerminalId } from "./terminal.js";
import { computeTax, resolveCompanyTax } from "./taxEngine.js";
import { computeApplicablePromotions, linesWithPromotions } from "./promotions.js";
import { planStockChanges, writeStockPlan, homeBranchFor, stockVariantId, stockQtyOf } from "./checkout.js";
import { cleanGiftCode, newGiftCode, laybyBalance, laybyPaid, laybyPaymentProblem, noReceiptProblem, returnAmount } from "./storeExtras.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cdoc = (companyId, col, id) => doc(db, "companies", companyId, col, id);
const need = () => { const s = Session.get(); if (!s) throw new Error("No active session"); return s; };

/** Adds cash to (+) or takes it from (−) the open till inside a transaction
 * (tillSnap read beforehand). Returns true when recorded. */
function tillCash(tx, tillRef, tillSnap, amount, reason, s) {
  if (!tillRef || !tillSnap?.exists() || tillSnap.data().status !== "open" || !amount) return false;
  const field = amount > 0 ? "cashIn" : "cashOut";
  const list = [...(tillSnap.data()[field] || []), { amount: r2(Math.abs(amount)), reason, at: new Date().toISOString(), by: s.name }];
  tx.update(tillRef, { [field]: list, updatedAt: serverTimestamp(), updatedBy: s.uid });
  return true;
}
async function openTillRef(companyId) {
  const till = await getOpenTill().catch(() => null);
  return till?.id ? cdoc(companyId, "cashRegisterSessions", till.id) : null;
}
const move = (tx, s, m) => tx.set(doc(TenantDB.companyCollection("giftCardMoves")), { companyId: s.companyId, ...m, createdAt: serverTimestamp(), createdBy: s.uid, byName: s.name });

// ---------- gift cards ----------
/** A card by its (typed) code, or null. */
export async function findGiftCard(input) {
  const code = cleanGiftCode(input);
  if (!code) return null;
  const s = need();
  const snap = await getDoc(cdoc(s.companyId, "giftCards", code));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/** Sells (cash/card/ewallet) or gives (goodwill, manager) a new card. */
export async function issueGiftCard({ amount, method, customerId = null, customerName = null, note = "", months = 0 }) {
  const s = need();
  const a = r2(amount);
  if (!(a > 0)) throw new Error("Enter the card's value.");
  if (!["cash", "card", "ewallet", "duitnow", "goodwill"].includes(method)) throw new Error("Choose how it was paid.");
  const code = newGiftCode();
  const ref = cdoc(s.companyId, "giftCards", code);
  const tillRef = method === "cash" ? await openTillRef(s.companyId) : null;
  if (method === "cash" && !tillRef) throw new Error("Open the till first: the cash goes into it.");
  await TenantDB.runTransaction(db, async (tx) => {
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    if ((await tx.get(ref)).exists()) throw new Error("Code clash — try again.");
    tx.set(ref, {
      companyId: s.companyId, code, balance: a, initialValue: a, status: "active", source: method === "goodwill" ? "goodwill" : "sold", paidBy: method,
      customerId, customerName, note: String(note || "").slice(0, 200),
      ...(months > 0 ? { expiresAt: Timestamp.fromMillis(Date.now() + months * 30.44 * 86400000) } : {}),
      createdAt: serverTimestamp(), createdBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid,
    });
    move(tx, s, { code, type: "issue", amount: a, balanceAfter: a, method, reason: note || null });
    tillCash(tx, tillRef, tillSnap, a, `Gift card ${code} sold`, s);
  });
  return { code, amount: a };
}

/** Adds money to a card (paid by cash/card/ewallet). */
export async function topUpGiftCard(input, amount, method) {
  const s = need();
  const code = cleanGiftCode(input);
  const a = r2(amount);
  if (!code || !(a > 0)) throw new Error("Enter the card and the amount.");
  const ref = cdoc(s.companyId, "giftCards", code);
  const tillRef = method === "cash" ? await openTillRef(s.companyId) : null;
  if (method === "cash" && !tillRef) throw new Error("Open the till first: the cash goes into it.");
  await TenantDB.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    if (!snap.exists() || snap.data().status !== "active") throw new Error("No active gift card with that code.");
    const bal = r2(Number(snap.data().balance || 0) + a);
    tx.update(ref, { balance: bal, updatedAt: serverTimestamp(), updatedBy: s.uid });
    move(tx, s, { code, type: "topup", amount: a, balanceAfter: bal, method });
    tillCash(tx, tillRef, tillSnap, a, `Gift card ${code} top-up`, s);
  });
}

/** Cancels a card (lost, issued by mistake). Owner/manager. */
export async function voidGiftCard(input, reason) {
  const s = need();
  const code = cleanGiftCode(input);
  if (!String(reason || "").trim()) throw new Error("Enter the reason.");
  const ref = cdoc(s.companyId, "giftCards", code);
  await TenantDB.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("No gift card with that code.");
    tx.update(ref, { status: "void", voidReason: String(reason).slice(0, 200), voidedAt: serverTimestamp(), voidedBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid });
    move(tx, s, { code, type: "void", amount: -Number(snap.data().balance || 0), balanceAfter: 0, reason: String(reason).slice(0, 200) });
  });
}

// ---------- layby ----------
/** The cart's total as checkout will work it out (promotions and SST). */
async function cartTotal(companyId, lines, couponCode, subtotal) {
  const companyData = (await getDoc(doc(db, "companies", companyId))).data() || {};
  const promos = await TenantDB.listDocs("promotions").catch(() => []);
  const promoResult = computeApplicablePromotions(lines, promos, couponCode, Cart.lineTotal);
  const taxable = linesWithPromotions(lines, promoResult.byLine, Cart.lineTotal);
  const { tax } = computeTax(taxable, resolveCompanyTax(companyData), Cart.lineTotal);
  return { total: r2(subtotal - promoResult.totalDiscount + tax), companyData };
}

/** Puts the cart on layby: the goods leave stock (set aside), the deposit
 * is taken, the cart is cleared. */
export async function createLayby({ customerId, customerName, phone = "", deposit, method, dueDate = "", depositPct = 20 }) {
  const s = need();
  const { lines, couponCode, subtotal } = Cart.getState();
  if (!lines.length) throw new Error("The cart is empty.");
  if (!customerId && !String(customerName || "").trim()) throw new Error("Choose the customer or type their name.");
  if (!["cash", "card", "ewallet", "duitnow"].includes(method)) throw new Error("Choose how the deposit was paid.");
  const companyId = s.companyId;
  const { total, companyData } = await cartTotal(companyId, lines, couponCode, subtotal);
  const first = laybyPaymentProblem({ total, payments: [], status: "open" }, deposit, { first: true, depositPct });
  if (first) throw new Error(first);
  const homeId = await homeBranchFor(companyId, companyData);
  const branchId = s.branchId || null;
  const productIds = [...new Set(lines.map((l) => l.productId))];
  const productRefs = productIds.map((id) => cdoc(companyId, "products", id));
  const tillRef = method === "cash" ? await openTillRef(companyId) : null;
  if (method === "cash" && !tillRef) throw new Error("Open the till first: the deposit goes into it.");
  const ref = doc(TenantDB.companyCollection("laybys"));
  const no = "L-" + String(Date.now()).slice(-7);
  await TenantDB.runTransaction(db, async (tx) => {
    const snaps = await Promise.all(productRefs.map((r) => tx.get(r)));
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    const dataById = new Map(snaps.filter((x) => x.exists()).map((x) => [x.id, x.data()]));
    const plan = planStockChanges(lines, dataById, -1, { branchId, homeId });
    if (plan.insufficient.length) throw new Error("Insufficient stock — " + plan.insufficient.join("; "));
    writeStockPlan(tx, plan, productRefs, productIds, s.uid);
    lines.forEach((l, i) => tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
      companyId, branchId, productId: l.productId, variantId: stockVariantId(l), productName: l.name, type: "layby",
      qtyChange: -stockQtyOf(l), resultingStock: plan.resulting[i] ?? null, laybyId: ref.id, createdAt: serverTimestamp(), createdBy: s.uid,
    }));
    tx.set(ref, {
      companyId, branchId, no, customerId: customerId || null, customerName: String(customerName || "").slice(0, 120), phone: String(phone || "").slice(0, 40),
      lines: lines.map((l) => ({ ...l })), couponCode: couponCode || null, total, dueDate: String(dueDate || "").slice(0, 10),
      payments: [{ amount: r2(deposit), method, at: new Date().toISOString(), by: s.uid, byName: s.name, terminalId: getTerminalId() }],
      status: "open", createdAt: serverTimestamp(), createdBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid,
    });
    tillCash(tx, tillRef, tillSnap, r2(deposit), `Layby ${no} deposit`, s);
  });
  Cart.clear();
  return { id: ref.id, no, total };
}

/** Another payment on a layby. */
export async function payLayby(id, amount, method) {
  const s = need();
  if (!["cash", "card", "ewallet", "duitnow"].includes(method)) throw new Error("Choose how it was paid.");
  const ref = cdoc(s.companyId, "laybys", id);
  const tillRef = method === "cash" ? await openTillRef(s.companyId) : null;
  if (method === "cash" && !tillRef) throw new Error("Open the till first: the cash goes into it.");
  await TenantDB.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    if (!snap.exists()) throw new Error("Layby not found.");
    const l = snap.data();
    const problem = laybyPaymentProblem(l, amount);
    if (problem) throw new Error(problem);
    tx.update(ref, { payments: [...(l.payments || []), { amount: r2(amount), method, at: new Date().toISOString(), by: s.uid, byName: s.name, terminalId: getTerminalId() }], updatedAt: serverTimestamp(), updatedBy: s.uid });
    tillCash(tx, tillRef, tillSnap, r2(amount), `Layby ${l.no || id} payment`, s);
  });
}

/** Puts a paid-up layby in the cart, to be completed with the "layby" payment. */
export async function laybyToCart(l) {
  if (laybyBalance(l) > 0.005) throw new Error(`Still ${laybyBalance(l).toFixed(2)} to pay.`);
  Cart.loadLines(l.lines.map((x) => ({ ...x })), l.customerId || null);
  if (l.couponCode && Cart.setCoupon) Cart.setCoupon(l.couponCode);
  return { paymentMethod: "layby", laybyId: l.id, amountTendered: laybyPaid(l) };
}

/** Cancels a layby: the goods go back on the shelf; what was paid is given
 * back in cash, as store credit, or kept (owner/manager, per the terms). */
export async function cancelLayby(id, { refund, reason }) {
  const s = need();
  if (!String(reason || "").trim()) throw new Error("Enter the reason.");
  if (!["cash", "store_credit", "keep"].includes(refund)) throw new Error("Choose what happens to the money paid.");
  const companyId = s.companyId;
  const companyData = (await getDoc(doc(db, "companies", companyId))).data() || {};
  const homeId = await homeBranchFor(companyId, companyData);
  const ref = cdoc(companyId, "laybys", id);
  const tillRef = refund === "cash" ? await openTillRef(companyId) : null;
  if (refund === "cash" && !tillRef) throw new Error("Open the till first: the cash comes out of it.");
  let credit = null;
  await TenantDB.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().status !== "open") throw new Error("This layby is not open.");
    const l = snap.data();
    const productIds = [...new Set(l.lines.map((x) => x.productId))];
    const productRefs = productIds.map((pid) => cdoc(companyId, "products", pid));
    const snaps = await Promise.all(productRefs.map((r) => tx.get(r)));
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    const dataById = new Map(snaps.filter((x) => x.exists()).map((x) => [x.id, x.data()]));
    const plan = planStockChanges(l.lines, dataById, +1, { branchId: l.branchId || s.branchId || null, homeId });
    writeStockPlan(tx, plan, productRefs, productIds, s.uid);
    l.lines.forEach((x, i) => { if (dataById.has(x.productId)) tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
      companyId, branchId: l.branchId || null, productId: x.productId, variantId: stockVariantId(x), productName: x.name, type: "layby_cancel",
      qtyChange: stockQtyOf(x), resultingStock: plan.resulting[i] ?? null, laybyId: id, createdAt: serverTimestamp(), createdBy: s.uid,
    }); });
    const paid = laybyPaid(l);
    if (refund === "cash" && paid > 0 && !tillCash(tx, tillRef, tillSnap, -paid, `Layby ${l.no || id} cancelled`, s)) throw new Error("Open the till first: the cash comes out of it.");
    if (refund === "store_credit" && paid > 0) {
      credit = { code: newGiftCode(), amount: paid };
      tx.set(cdoc(companyId, "giftCards", credit.code), {
        companyId, code: credit.code, balance: paid, initialValue: paid, status: "active", source: "layby", laybyId: id,
        customerId: l.customerId || null, customerName: l.customerName || null,
        createdAt: serverTimestamp(), createdBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
      move(tx, s, { code: credit.code, type: "issue", amount: paid, balanceAfter: paid, reason: `Layby ${l.no || id} cancelled` });
    }
    tx.update(ref, { status: "cancelled", cancelReason: String(reason).slice(0, 200), refund, refundAmount: refund === "keep" ? 0 : paid, ...(credit ? { storeCredit: credit.code } : {}),
      cancelledAt: serverTimestamp(), cancelledBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid });
  });
  return credit;
}

// ---------- clock-in ----------
/** Clocks a person in (uid, name, role from their own login). */
export async function clockIn(person) {
  const s = need();
  const open = await TenantDB.listDocs("attendance", [TenantDB.where("uid", "==", person.uid), TenantDB.where("outAt", "==", null)]).catch(() => []);
  if (open.length) throw new Error(`${person.name} is already clocked in.`);
  return TenantDB.createDoc("attendance", {
    uid: person.uid, name: person.name, role: person.role || null, branchId: s.branchId || null, terminalId: getTerminalId(),
    inAt: serverTimestamp(), outAt: null, status: "ok", verified: person.uid === s.uid ? "session" : "password",
  });
}
/** Clocks a person out of their open shift. */
export async function clockOut(person) {
  const open = await TenantDB.listDocs("attendance", [TenantDB.where("uid", "==", person.uid), TenantDB.where("outAt", "==", null)]);
  if (!open.length) throw new Error(`${person.name} is not clocked in.`);
  await TenantDB.updateDocById("attendance", open[0].id, { outAt: serverTimestamp(), outTerminalId: getTerminalId() });
}

// ---------- returns without a receipt ----------
/** Goods back on the shelf and the money out, with a manager's approval. */
export async function returnWithoutReceipt({ lines, reason, approvedBy, method, limit }) {
  const s = need();
  const good = (lines || []).filter((l) => l.productId && Number(l.qty) > 0);
  const problem = noReceiptProblem({ lines: good, reason, approvedBy, method, limit });
  if (problem) throw new Error(problem);
  const amount = returnAmount(good);
  const companyId = s.companyId;
  const companyData = (await getDoc(doc(db, "companies", companyId))).data() || {};
  const homeId = await homeBranchFor(companyId, companyData);
  const productIds = [...new Set(good.map((l) => l.productId))];
  const productRefs = productIds.map((id) => cdoc(companyId, "products", id));
  const tillRef = method === "cash" ? await openTillRef(companyId) : null;
  if (method === "cash" && !tillRef) throw new Error("Open the till first: the cash comes out of it.");
  const ref = doc(TenantDB.companyCollection("noReceiptReturns"));
  let credit = null;
  await TenantDB.runTransaction(db, async (tx) => {
    const snaps = await Promise.all(productRefs.map((r) => tx.get(r)));
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    const dataById = new Map(snaps.filter((x) => x.exists()).map((x) => [x.id, x.data()]));
    const branchId = s.branchId || null;
    const plan = planStockChanges(good, dataById, +1, { branchId, homeId });
    writeStockPlan(tx, plan, productRefs, productIds, s.uid);
    good.forEach((l, i) => tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
      companyId, branchId, productId: l.productId, variantId: stockVariantId(l), productName: l.name, type: "return_no_receipt",
      qtyChange: stockQtyOf(l), resultingStock: plan.resulting[i] ?? null, returnId: ref.id, createdAt: serverTimestamp(), createdBy: s.uid,
    }));
    if (method === "cash" && !tillCash(tx, tillRef, tillSnap, -amount, `Return without receipt`, s)) throw new Error("Open the till first: the cash comes out of it.");
    if (method === "store_credit") {
      credit = { code: newGiftCode(), amount };
      tx.set(cdoc(companyId, "giftCards", credit.code), {
        companyId, code: credit.code, balance: amount, initialValue: amount, status: "active", source: "return", returnId: ref.id,
        createdAt: serverTimestamp(), createdBy: s.uid, updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
      move(tx, s, { code: credit.code, type: "issue", amount, balanceAfter: amount, reason: "Return without receipt" });
    }
    tx.set(ref, {
      companyId, branchId, lines: good.map((l) => ({ productId: l.productId, variantId: l.variantId || null, name: l.name, qty: Number(l.qty), price: r2(l.price), unitFactor: l.unitFactor || 1 })),
      amount, method, reason: String(reason).slice(0, 200), approvedBy: String(approvedBy).slice(0, 120), storeCredit: credit ? credit.code : null,
      terminalId: getTerminalId(), createdAt: serverTimestamp(), createdBy: s.uid, byName: s.name,
    });
  });
  return { amount, credit };
}

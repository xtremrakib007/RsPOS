// checkout.js — completing a sale must be atomic. If two cashiers try to
// sell the last unit of the same product at the same moment, exactly one
// succeeds and the other is told to adjust quantity — the guarantee
// runTransaction gives us that a read-then-write approach could not.
// Ported from src/js/pos/checkout.js — pure Firestore transaction logic,
// no DOM, so nothing changed here beyond import sources (npm firebase +
// this project's TenantDB/Session/Cart, same as every other ported lib).
//
// Covers:
//  - variant-aware stock decrement (a line with a variantId decrements
//    that variant's stockQty inside the product doc, not the top-level
//    field)
//  - loyalty point accrual, read from companies/{id}.loyalty.pointsPerCurrency
//    — 0/unset means the feature is off
//  - credit-limit enforcement for paymentMethod:'credit', checked against
//    the customer's live creditBalance inside the same transaction so two
//    concurrent credit sales can't both slip past the limit
//  - auto-resolving a missing branchId when the company has zero or one
//    branch, so checkout doesn't hard-fail for the common case where
//    nothing has ever stamped a branch onto a cashier's session (see
//    tillGuard.jsx's header comment for the same story)
//  - returns the full sale payload (not just an id) so the caller can
//    print a receipt immediately without re-reading Firestore — Cart.clear()
//    runs before this returns, so the caller can no longer reconstruct it
//    from Cart.getState()
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";
import { Cart } from "./cart.jsx";
import { computeTax, resolveCompanyTax } from "./taxEngine.js";
import { computeApplicablePromotions, linesWithPromotions } from "./promotions.js";
import { doc, getDoc, getDocFromCache, serverTimestamp, increment, writeBatch, FieldPath, Timestamp } from "firebase/firestore";
import { NO_BRANCH, resolveHomeBranchId, workingCopy, workingQty, applyDelta, patchFor, bucketFor } from "./stock.js";
import { getOpenTill } from "./tillGuard.jsx";
import { getTerminalId } from "./terminal.js";
import { planRefund, refundableLines } from "./saleMath.js";
import { newEinvoiceToken } from "./einvoice.js";
import { applyCashRounding, cashRoundingOn } from "./rounding.js";
import { termsDays } from "./receivables.js";
import { giftCardUses, giftCardProblem, laybyBalance, laybyPaid, newGiftCode } from "./storeExtras.js";

/** The product variant a cart line draws stock from, or null for the
 * product's own stock. Weight-label lines carry a synthetic "wb-…" id
 * (cart.jsx addWeighedItem) only to keep each label its own cart line —
 * they sell from the base product's stock. */
export function stockVariantId(line) {
  const v = line?.variantId;
  return v && !/^(wb|u|op)-/.test(String(v)) ? v : null;
}

/** Stock units a line moves: qty × units per pack (carton/pack lines). */
export function stockQtyOf(line) {
  return +(Number(line?.qty || 0) * Number(line?.unitFactor || 1)).toFixed(3);
}

const round3 = (n) => +Number(n).toFixed(3);

/** Works out the stock changes for `lines` against current product data
 * at one branch (see stock.js), combining lines that touch the same
 * product (two packs of rice, or a variant plus the base item) so each
 * product gets exactly ONE write with the correct final figures.
 * sign: -1 takes stock out (sale, supplier return), +1 puts it in
 * (refund, delivery). where: { branchId, homeId }.
 * Returns { work: Map(productId -> working copy), insufficient: string[],
 * resulting: number[] } — resulting is each line's branch qty after it. */
export function planStockChanges(lines, dataById, sign, where = {}) {
  const { branchId = null, homeId = NO_BRANCH } = where;
  const work = new Map();
  const insufficient = [];
  const resulting = [];
  for (const l of lines) {
    const data = dataById.get(l.productId);
    if (!data) {
      if (sign < 0) insufficient.push(`${l.name} no longer exists`);
      resulting.push(null);
      continue;
    }
    if (!work.has(l.productId)) work.set(l.productId, workingCopy(data, homeId));
    const w = work.get(l.productId);
    const qty = stockQtyOf(l);
    const vid = stockVariantId(l);
    const have = workingQty(w, branchId, vid);
    if (vid && have === null) { resulting.push(null); continue; }
    // Open-price items (loose vegetables, bread…) are rarely stock-counted,
    // so they never block a sale — their stock just goes below zero.
    if (sign < 0 && have < qty - 1e-9 && !data.openPrice) {
      insufficient.push(`${l.name}${vid ? ` (${l.variantLabel || vid})` : ""}: only ${have} left at this branch, ${qty} requested`);
    }
    resulting.push(applyDelta(w, branchId, round3(sign * qty), vid));
  }
  return { work, insufficient, resulting };
}

let homeCache = null; // { companyId, id }
/** Home branch for legacy stock (stock.js resolveHomeBranchId), cached
 * per company for the session. */
export async function homeBranchFor(companyId, companyData) {
  if (companyData?.stockHomeBranchId) return companyData.stockHomeBranchId;
  if (homeCache?.companyId === companyId) return homeCache.id;
  const branches = await TenantDB.listDocs("branches").catch(() => []);
  const id = resolveHomeBranchId(companyData, branches);
  homeCache = { companyId, id };
  return id;
}

/** Applies a planStockChanges() result inside a transaction: one update
 * per product, carrying the final branch counts and company totals. */
export function writeStockPlan(tx, plan, productRefs, productIds, uid) {
  productIds.forEach((id, i) => {
    const w = plan.work.get(id);
    if (!w) return;
    const patch = patchFor(w);
    if (!Object.keys(patch).length) return;
    tx.update(productRefs[i], { ...patch, updatedAt: serverTimestamp(), updatedBy: uid });
  });
}

/** Firestore couldn't reach the server (device offline / network down). */
function isOfflineError(e) {
  return e?.code === "unavailable" || /offline|network/i.test(e?.message || "");
}

const OFFLINE_SEQ_KEY = "rspos.offlineReceiptSeq";

/** Receipt number for a sale made offline: terminal-scoped so two
 * offline tills can never hand out the same number. */
function nextOfflineReceiptNo(terminalId) {
  let n = 0;
  try { n = Number(localStorage.getItem(OFFLINE_SEQ_KEY) || 0) + 1; localStorage.setItem(OFFLINE_SEQ_KEY, String(n)); } catch { n = Date.now() % 100000; }
  return `R-${terminalId}-${String(n).padStart(4, "0")}`;
}

/**
 * @param {{ paymentMethod: 'cash'|'card'|'ewallet'|'duitnow'|'credit'|'split', amountTendered?: number, splits?: {method:string, amount:number}[], paymentReference?: string|null }} payment
 * NOTE: 'duitnow' (DuitNow QR) needs no special handling here — it's fully
 * paid up front like 'card'/'ewallet', just with a QR shown instead of a
 * card terminal; see Checkout.jsx for the QR rendering + reference capture.
 * @param {{id:string,name:string,pointsCost:number,discountAmount:number}|null} redeemedReward
 *   - the loyaltyRewards doc the cashier picked in CheckoutModal.jsx's
 *   "Redeem points" section, if any. Requires a selected customer (same
 *   requirement as paymentMethod:'credit') — checked here, not just in
 *   the UI, since this function is the actual enforcement point.
 * @returns {Promise<{ saleId: string, change: number, total: number, pointsAwarded: number, sale: object }>}
 */
export async function completeCheckout(payment, redeemedReward = null) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const { lines, customerId, couponCode, subtotal, approvals, delivery } = Cart.getState();
  if (!lines.length) throw new Error("Cart is empty");

  const companyId = session.companyId;
  let branchId = session.branchId;
  if (!branchId) {
    const branches = await TenantDB.listDocs("branches").catch(() => []);
    const active = branches.filter((b) => b.isActive !== false);
    if (active.length <= 1) {
      const only = active[0] || null;
      branchId = only?.id || null;
      if (only) Session.setBranch(only.id, only.name);
    } else {
      throw new Error("Your account isn't assigned to a branch, and this company has more than one. Ask an owner/manager to assign you one from Employees & Access, or switch till from Branches.");
    }
  }
  if (payment.paymentMethod === "credit" && !customerId) {
    throw new Error("Credit sales require a customer to be selected");
  }
  if (redeemedReward && !customerId) {
    throw new Error("Redeeming a reward requires a customer to be selected");
  }

  const companySnap = await getDoc(doc(db, "companies", companyId));
  const companyData = companySnap.data() || {};
  const companyTax = resolveCompanyTax(companyData);
  const homeId = await homeBranchFor(companyId, companyData);
  const where = { branchId, homeId };
  const allPromotions = await TenantDB.listDocs("promotions").catch(() => []);
  // Promotions (Phase B) reduce the TAXABLE amount, same as a cashier's
  // own per-line discount — see lib/promotions.js's header comment for
  // why `taxableLines` (not `lines`) is what gets taxed below, while
  // `subtotal`/`saleLines` still reflect the pre-promotion amounts so
  // the receipt can show "Subtotal" and "Promotion" as separate lines
  // rather than silently folding one into the other.
  const promoResult = computeApplicablePromotions(lines, allPromotions, couponCode, Cart.lineTotal);
  const taxableLines = linesWithPromotions(lines, promoResult.byLine, Cart.lineTotal);
  // SST-aware: each line is taxed by its own snapshotted taxCategory/
  // taxRateOverride (see cart.jsx's addItem/addWeighedItem and
  // taxEngine.js), not one flat company-wide rate applied to the whole
  // subtotal. `tax` is kept as the combined figure for every call site
  // that only ever needed one number (receipts' Total line, credit-limit
  // math); `taxBreakdown` is the new Sales-Tax-vs-Service-Tax split for
  // the Tax report and the itemised receipt line.
  const { salesTax, serviceTax, tax, byLine } = computeTax(taxableLines, companyTax, Cart.lineTotal);
  const totalBeforeRedemption = +(subtotal - promoResult.totalDiscount + tax).toFixed(2);
  // Loyalty redemption is a flat $ amount off the final total, applied
  // AFTER tax/promotions (not folded into the taxable base the way a
  // promotion is) — points are being spent like cash at the register,
  // not a price adjustment to the goods themselves, so unlike
  // linesWithPromotions() above there's no per-line proration here.
  // Capped at totalBeforeRedemption so a reward can never make a sale's
  // total negative.
  const redemptionDiscount = redeemedReward ? Math.min(Number(redeemedReward.discountAmount || 0), totalBeforeRedemption) : 0;
  // Cash bills are rounded to the nearest 5 sen (rounding.js).
  const { total, roundingAdj } = applyCashRounding(totalBeforeRedemption - redemptionDiscount, payment.paymentMethod, cashRoundingOn(companyData));
  const pointsPerCurrency = Number(companyData.loyalty?.pointsPerCurrency || 0);

  const productIds = [...new Set(lines.map((l) => l.productId))];
  const productRefs = productIds.map((id) => doc(db, "companies", companyId, "products", id));
  const customerRef = customerId ? doc(db, "companies", companyId, "customers", customerId) : null;
  const saleRef = doc(TenantDB.companyCollection("sales"));
  const movementRefs = lines.map(() => doc(TenantDB.companyCollection("inventoryMovements")));
  // A short, typeable receipt number (R-000123) alongside the long
  // Firestore doc id — the printed/scanned receipt barcode encodes this,
  // since a cashier reading it off a jammed scanner or a customer calling
  // in about a return can actually say/type six digits, unlike a 20-char
  // auto-id. Kept as its own counters/sales doc (not "count existing
  // sales") so it stays correct even after refunds or deletions.
  const counterRef = TenantDB.companyDoc("counters", "sales");
  // Every receipt carries a QR to its own page (digital receipt, and the
  // e-Invoice request form while one can be requested).
  const einvoiceToken = newEinvoiceToken();

  const saleLines = lines.map((l, i) => ({
    productId: l.productId, variantId: l.variantId || null, name: l.name,
    variantLabel: l.variantLabel || null, price: l.price, qty: l.qty,
    ...(l.unitId ? { unitId: l.unitId, unitName: l.unitName, unitFactor: l.unitFactor } : {}),
    ...(l.manualPrice ? { manualPrice: true, originalPrice: l.originalPrice ?? null, priceApprovedBy: l.priceApprovedBy || null } : {}),
    discountPct: l.discountPct || 0, lineTotal: Cart.lineTotal(l),
    taxCategory: l.taxCategory || "sales", taxRateOverride: l.taxRateOverride ?? null,
    taxRate: byLine[i].rate, taxAmount: byLine[i].amount,
    promoDiscount: promoResult.byLine[i] || 0,
  }));

  // Which till session / register / terminal this sale belongs to, so
  // Cash Register's expected-cash and X/Z figures count only this till's
  // sales instead of every till in the company.
  const till = await getOpenTill().catch(() => null);
  const terminalId = getTerminalId();
  const tillFields = {
    cashSessionId: till?.id || null,
    registerId: till?.registerId || null,
    registerName: till?.registerName || null,
    terminalId,
  };
  const movementDoc = (l, i, resultingStock) => ({
    companyId, branchId,
    productId: l.productId, variantId: stockVariantId(l),
    productName: l.name,
    type: "sale",
    qtyChange: -stockQtyOf(l),
    resultingStock: resultingStock ?? null,
    saleId: saleRef.id,
    createdAt: serverTimestamp(),
    createdBy: session.uid,
  });
  const saleDoc = (receiptNo, pointsAwarded, extra = {}) => ({
    companyId, branchId,
    customerId: customerId || null,
    cashierId: session.uid,
    cashierName: session.name,
    receiptNo,
    ...tillFields,
    lines: saleLines,
    subtotal, tax, taxBreakdown: { salesTax, serviceTax },
    promotions: promoResult.applied, promoDiscount: promoResult.totalDiscount, couponCode: couponCode || null,
    redeemedReward: redeemedReward ? { id: redeemedReward.id, name: redeemedReward.name, pointsCost: redeemedReward.pointsCost, discountAmount: redemptionDiscount } : null,
    total, roundingAdj,
    ...(approvals?.length ? { approvals } : {}),
    // Home delivery (Pos → Home Delivery): tracked on Deliveries.
    ...(delivery?.address ? { delivery: { ...delivery, status: "pending", driverUid: null, driverName: null } } : {}),
    paymentMethod: payment.paymentMethod,
    amountTendered: payment.amountTendered ?? total,
    splits: payment.splits ?? null,
    paymentReference: payment.paymentReference ?? null,
    ...(giftUses.length ? { giftCards: giftUses } : {}),
    ...(laybyRef ? { laybyId: payment.laybyId } : {}),
    pointsAwarded,
    // 'not_required' until Settings > E-Invoice (LHDN) is enabled for
    // this company — see src/lib/einvoice.js / EINVOICE_SST_UPDATE.md.
    // Submission is a separate, retryable step, never part of this write.
    einvoiceStatus: companyData.einvoice?.enabled ? "pending" : "not_required",
    // Secret printed inside the receipt's "request e-Invoice" QR link.
    einvoiceToken,
    status: "completed",
    createdAt: serverTimestamp(),
    createdBy: session.uid,
    ...extra,
  });

  // Cost at the moment of sale, so profit reports stay right after the
  // product's cost price changes (e.g. a new delivery at a new price).
  const snapshotUnitCosts = (dataById) => {
    saleLines.forEach((sl) => {
      const d = dataById.get(sl.productId);
      if (d) sl.unitCost = +(Number(d.costPrice || 0) * Number(sl.unitFactor || 1)).toFixed(4);
    });
  };

  // Gift card / store credit parts of the payment (storeExtras.js), and a
  // layby being collected (its stock was set aside when it was made).
  const giftUses = giftCardUses(payment, total);
  if (giftUses.some((u) => !u.code)) throw new Error("Enter a valid gift card code (GC-XXXX-XXXX).");
  const giftRefs = giftUses.map((u) => doc(db, "companies", companyId, "giftCards", u.code));
  const laybyRef = payment.laybyId ? doc(db, "companies", companyId, "laybys", payment.laybyId) : null;
  if (payment.paymentMethod === "layby" && !laybyRef) throw new Error("No layby to collect.");

  const runOnline = () => TenantDB.runTransaction(db, async (tx) => {
    // --- READS FIRST (Firestore transaction rule: all reads precede all writes) ---
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));
    const giftSnaps = await Promise.all(giftRefs.map((ref) => tx.get(ref)));
    const laybySnap = laybyRef ? await tx.get(laybyRef) : null;
    const dataById = new Map(productSnaps.filter((sn) => sn.exists()).map((sn) => [sn.id, sn.data()]));
    const customerSnap = customerRef ? await tx.get(customerRef) : null;
    const counterSnap = await tx.get(counterRef);
    const receiptNo = "R-" + String((counterSnap.exists() ? Number(counterSnap.data().value || 0) : 0) + 1).padStart(6, "0");

    if (payment.paymentMethod === "credit") {
      const c = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (!c) throw new Error("Selected customer no longer exists");
      const limit = Number(c.creditLimit || 0);
      const balance = Number(c.creditBalance || 0);
      if (balance + total > limit) {
        throw new Error(`Credit limit exceeded — ${(limit - balance).toFixed(2)} available for ${c.name}`);
      }
    }
    if (redeemedReward) {
      const c = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (!c) throw new Error("Selected customer no longer exists");
      // Checked against the customer's balance BEFORE this sale — a
      // customer can't spend points this same sale is about to earn
      // them (checkout.js's own points-award happens further below).
      const balance = Number(c.loyaltyPoints || 0);
      if (balance < redeemedReward.pointsCost) {
        throw new Error(`Not enough points to redeem "${redeemedReward.name}" — ${balance} available, ${redeemedReward.pointsCost} needed`);
      }
    }

    giftUses.forEach((u, i) => {
      const problem = giftCardProblem(giftSnaps[i].exists() ? giftSnaps[i].data() : null, u.amount);
      if (problem) throw new Error(`${u.code}: ${problem}`);
    });
    if (laybyRef) {
      const l = laybySnap?.exists() ? laybySnap.data() : null;
      if (!l || l.status !== "open") throw new Error("This layby is not open.");
      if (laybyBalance(l) > 0.005) throw new Error(`This layby still has ${laybyBalance(l).toFixed(2)} to pay.`);
      if (Math.abs(laybyPaid(l) - total) > 0.05) throw new Error(`The layby was paid ${laybyPaid(l).toFixed(2)} but the sale comes to ${total.toFixed(2)} — prices changed; take the difference on the layby first.`);
    }

    // A layby's goods already left stock when it was made.
    const plan = laybyRef ? { work: new Map(), insufficient: [], resulting: lines.map(() => null) } : planStockChanges(lines, dataById, -1, where);
    if (plan.insufficient.length) throw new Error("Insufficient stock — " + plan.insufficient.join("; "));
    snapshotUnitCosts(dataById);

    // --- WRITES ---
    if (!laybyRef) {
      writeStockPlan(tx, plan, productRefs, productIds, session.uid);
      lines.forEach((l, i) => {
        tx.set(movementRefs[i], movementDoc(l, i, plan.resulting[i]));
      });
    }
    giftUses.forEach((u, i) => {
      const bal = Number(giftSnaps[i].data().balance || 0);
      tx.update(giftRefs[i], { balance: +(bal - u.amount).toFixed(2), lastUsedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: session.uid });
      tx.set(doc(TenantDB.companyCollection("giftCardMoves")), {
        companyId, code: u.code, type: "spend", amount: -u.amount, balanceAfter: +(bal - u.amount).toFixed(2), saleId: saleRef.id,
        createdAt: serverTimestamp(), createdBy: session.uid, byName: session.name,
      });
    });
    if (laybyRef) tx.update(laybyRef, { status: "collected", saleId: saleRef.id, collectedAt: serverTimestamp(), collectedBy: session.uid, updatedAt: serverTimestamp(), updatedBy: session.uid });

    let pointsAwarded = 0;
    if (customerSnap && customerSnap.exists()) {
      const c = customerSnap.data();
      const patch = {};
      let newPoints = Number(c.loyaltyPoints || 0);
      if (pointsPerCurrency > 0) {
        pointsAwarded = Math.floor(total / pointsPerCurrency);
        newPoints += pointsAwarded;
      }
      if (redeemedReward) newPoints -= redeemedReward.pointsCost;
      if (newPoints !== Number(c.loyaltyPoints || 0)) patch.loyaltyPoints = Math.max(0, newPoints);
      if (payment.paymentMethod === "credit") {
        patch.creditBalance = Number(c.creditBalance || 0) + total;
      }
      if (Object.keys(patch).length) {
        patch.updatedAt = serverTimestamp();
        patch.updatedBy = session.uid;
        tx.update(customerRef, patch);
      }
    }

    tx.set(counterRef, { value: (counterSnap.exists() ? Number(counterSnap.data().value || 0) : 0) + 1, updatedAt: serverTimestamp() }, { merge: true });

    // A credit sale is an invoice: stamp who it's billed to and when it's
    // due (customer's credit days), so Invoices & Aging stays right even if
    // the terms are changed later.
    const invoiceFields = {};
    if (payment.paymentMethod === "credit" && customerSnap?.exists()) {
      const c = customerSnap.data();
      const days = termsDays(c);
      invoiceFields.customerName = c.name || c.companyName || null;
      invoiceFields.termsDays = days;
      invoiceFields.dueDate = Timestamp.fromMillis(Date.now() + days * 86400000);
    }
    tx.set(saleRef, saleDoc(receiptNo, pointsAwarded, invoiceFields));

    return { total, pointsAwarded, receiptNo, offline: false };
  });

  /** Offline sale: no transaction is possible without the server, so the
   * sale is written as a batch that Firestore keeps in its local queue and
   * sends when the connection returns. Stock uses increment() (safe to
   * merge later); variant stock is updated from the cached product. Credit
   * sales and point redemptions need live balances, so they're refused. */
  const runOffline = async () => {
    if (payment.paymentMethod === "credit" || (payment.splits || []).some((sp) => sp.method === "credit")) {
      throw new Error("Credit sales need an internet connection — take another payment method, or wait until the till is back online.");
    }
    if (redeemedReward) throw new Error("Redeeming points needs an internet connection — remove the reward, or wait until the till is back online.");
    if (giftUses.length || laybyRef) throw new Error("Gift cards and laybys need an internet connection — take another payment method, or wait until the till is back online.");
    const snaps = await Promise.all(productRefs.map((ref) => getDocFromCache(ref).catch(() => null)));
    const dataById = new Map(snaps.filter((sn) => sn && sn.exists()).map((sn) => [sn.id, sn.data()]));
    const plan = planStockChanges(lines, dataById, -1, where);
    snapshotUnitCosts(dataById);
    const batch = writeBatch(db);
    const bucket = bucketFor(branchId);
    productIds.forEach((id, i) => {
      const w = plan.work.get(id);
      if (!w) return;
      const cached = dataById.get(id);
      const qtyTop = lines.filter((l) => l.productId === id && !stockVariantId(l)).reduce((sum, l) => sum + stockQtyOf(l), 0);
      const meta = { updatedAt: serverTimestamp(), updatedBy: session.uid };
      if (w.touchedTop && cached.branchStock && !w.touchedVariants) {
        // Merge-safe while offline: other tills' sales of this product
        // made meanwhile add up instead of overwriting each other.
        batch.update(productRefs[i], new FieldPath("branchStock", bucket), increment(-round3(qtyTop)),
          "stockQty", increment(-round3(qtyTop)), "updatedAt", meta.updatedAt, "updatedBy", meta.updatedBy);
      } else {
        batch.update(productRefs[i], { ...patchFor(w), ...meta });
      }
    });
    lines.forEach((l, i) => batch.set(movementRefs[i], movementDoc(l, i, plan.resulting[i])));
    const pointsAwarded = customerRef && pointsPerCurrency > 0 ? Math.floor(total / pointsPerCurrency) : 0;
    if (customerRef && pointsAwarded) {
      batch.update(customerRef, { loyaltyPoints: increment(pointsAwarded), updatedAt: serverTimestamp(), updatedBy: session.uid });
    }
    const receiptNo = nextOfflineReceiptNo(terminalId);
    batch.set(saleRef, saleDoc(receiptNo, pointsAwarded, { offline: true, stockWarnings: plan.insufficient.length ? plan.insufficient : null }));
    // Resolves only once the server has the batch — don't wait for that;
    // the local cache (and every screen reading it) already has the sale.
    batch.commit().catch((e) => console.error("Offline sale failed to sync:", e));
    return { total, pointsAwarded, receiptNo, offline: true };
  };

  let result;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    result = await runOffline();
  } else {
    try {
      result = await runOnline();
    } catch (e) {
      if (!isOfflineError(e)) throw e;
      result = await runOffline();
    }
  }

  const change = payment.paymentMethod === "cash"
    ? +(Number(payment.amountTendered || 0) - result.total).toFixed(2)
    : 0;

  const sale = {
    id: saleRef.id, receiptNo: result.receiptNo, companyId, branchId, customerId: customerId || null,
    cashierName: session.name, lines: saleLines, subtotal, tax, taxBreakdown: { salesTax, serviceTax },
    promotions: promoResult.applied, promoDiscount: promoResult.totalDiscount, couponCode: couponCode || null,
    redeemedReward: redeemedReward ? { id: redeemedReward.id, name: redeemedReward.name, pointsCost: redeemedReward.pointsCost, discountAmount: redemptionDiscount } : null,
    total: result.total, roundingAdj, paymentMethod: payment.paymentMethod,
    amountTendered: payment.amountTendered ?? result.total,
    splits: payment.splits ?? null, ...tillFields, offline: result.offline,
    paymentReference: payment.paymentReference ?? null, createdAt: Date.now(),
    einvoiceStatus: companyData.einvoice?.enabled ? "pending" : "not_required",
    einvoiceToken,
  };

  Cart.clear();
  return { saleId: saleRef.id, change, total: result.total, pointsAwarded: result.pointsAwarded, sale, offline: result.offline };
}

/** Refunds a whole sale — everything not already refunded. Used by the
 * Refunds page's quick "Refund all" and by exchanges. */
export async function refundSale(saleId, opts = {}) {
  return refundSaleLines(saleId, null, opts);
}

/**
 * Refunds some or all of a completed sale. `selections` is
 * [{ index, qty }] against sale.lines (null = everything still
 * refundable). In one transaction it: restocks those units (variant-aware,
 * combined per product), hands the money back across the sale's payment
 * methods (see saleMath.planRefund), reverses a proportional share of the
 * loyalty points the sale earned (and returns points spent on a reward
 * when the sale is fully refunded), lowers the customer's credit balance
 * for the credit part, records cash leaving the CURRENT drawer when the
 * sale was rung up in a different till session, and appends the refund to
 * the sale's `refunds` history. The sale stays "completed" until every
 * unit is back, then becomes "refunded".
 * Gift card money goes back on the card it came from; money paid through a
 * layby comes back as store credit. opts.storeCredit gives the rest
 * (everything but the customer-credit part) as store credit too, on a new
 * gift card (storeExtras.js), instead of cash/card.
 * Returns { amount, byMethod, closesSale, cashOutRecorded, storeCredit }.
 */
export async function refundSaleLines(saleId, selections, opts = {}) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const companyId = session.companyId;
  const saleRef = doc(db, "companies", companyId, "sales", saleId);
  const till = opts.till !== undefined ? opts.till : await getOpenTill().catch(() => null);
  const reason = (opts.reason || "").trim() || null;
  const companySnap = await getDoc(doc(db, "companies", companyId)).catch(() => null);
  const homeId = await homeBranchFor(companyId, companySnap?.data?.() || {});

  return TenantDB.runTransaction(db, async (tx) => {
    const saleSnap = await tx.get(saleRef);
    if (!saleSnap.exists()) throw new Error("Sale not found");
    const sale = saleSnap.data();
    const wanted = selections || refundableLines(sale).filter((r) => r.remaining > 0).map((r) => ({ index: r.index, qty: r.remaining }));
    const plan = planRefund(sale, wanted);

    const returned = plan.lines.map((pl) => ({ ...sale.lines[pl.index], qty: pl.qty }));
    const productIds = [...new Set(returned.map((l) => l.productId))];
    const productRefs = productIds.map((id) => doc(db, "companies", companyId, "products", id));
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));
    const customerRef = sale.customerId ? doc(db, "companies", companyId, "customers", sale.customerId) : null;
    const customerSnap = customerRef ? await tx.get(customerRef) : null;
    const tillRef = till?.id ? doc(db, "companies", companyId, "cashRegisterSessions", till.id) : null;
    const tillSnap = tillRef ? await tx.get(tillRef) : null;
    const usedCards = Array.isArray(sale.giftCards) ? sale.giftCards : [];
    const cardRefs = usedCards.map((u) => doc(db, "companies", companyId, "giftCards", u.code));
    const cardSnaps = await Promise.all(cardRefs.map((ref) => tx.get(ref)));

    // Where the money goes back: gift card parts onto their cards (up to
    // what each paid, less what earlier refunds put back), layby and — when
    // asked — cash/card/e-wallet parts as store credit on a new card.
    const byMethod = { ...plan.byMethod };
    let cardBack = Number(byMethod.giftcard || 0);
    const cardTopUps = [];
    usedCards.forEach((u, i) => {
      if (!(cardBack > 0) || !cardSnaps[i].exists()) return;
      const back = Math.min(cardBack, Number(u.amount || 0) - Number(u.refunded || 0));
      if (back > 0) { cardTopUps.push({ i, back: +back.toFixed(2) }); cardBack = +(cardBack - back).toFixed(2); }
    });
    let credit = cardBack > 0 ? cardBack : 0; // a card that is gone: store credit instead
    if (byMethod.layby) { credit += Number(byMethod.layby); delete byMethod.layby; }
    if (opts.storeCredit) for (const m of Object.keys(byMethod)) if (!["credit", "giftcard"].includes(m)) { credit += Number(byMethod[m] || 0); delete byMethod[m]; }
    if (credit > 0) { byMethod.giftcard = +(Number(byMethod.giftcard || 0) - (cardBack > 0 ? cardBack : 0)).toFixed(2); if (!byMethod.giftcard) delete byMethod.giftcard; byMethod.store_credit = +credit.toFixed(2); }
    // `plan.byMethod` stays what each payment method gave back (for the
    // sale's refundedByMethod); `payout` is how the money actually left.
    const payout = byMethod;

    const dataById = new Map(productSnaps.filter((sn) => sn.exists()).map((sn) => [sn.id, sn.data()]));
    // Returned goods go back on the shelf of the branch doing the refund.
    const refundBranch = till?.branchId || session.branchId || sale.branchId || null;
    const stockPlan = planStockChanges(returned, dataById, +1, { branchId: refundBranch, homeId });
    writeStockPlan(tx, stockPlan, productRefs, productIds, session.uid);
    returned.forEach((l, i) => {
      if (!dataById.has(l.productId)) return;
      tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
        companyId, branchId: refundBranch, productId: l.productId, variantId: stockVariantId(l),
        productName: l.name, type: "refund", qtyChange: stockQtyOf(l), resultingStock: stockPlan.resulting[i] ?? null, saleId,
        createdAt: serverTimestamp(), createdBy: session.uid,
      });
    });

    if (customerSnap && customerSnap.exists()) {
      const c = customerSnap.data();
      const patch = {};
      const points = Number(c.loyaltyPoints || 0) - plan.pointsToReverse + plan.pointsToRestore;
      if (points !== Number(c.loyaltyPoints || 0)) patch.loyaltyPoints = Math.max(0, points);
      const creditBack = Number(plan.byMethod.credit || 0);
      if (creditBack) patch.creditBalance = Math.max(0, +(Number(c.creditBalance || 0) - creditBack).toFixed(2));
      if (Object.keys(patch).length) { patch.updatedAt = serverTimestamp(); patch.updatedBy = session.uid; tx.update(customerRef, patch); }
    }

    // Cash handed back. In the sale's own till session, cash-up nets it off
    // the sale itself (saleMath.refundedInSession); from any other session
    // the cash leaves THIS drawer, so it's recorded as a cash-out here.
    const cashBack = Number(payout.cash || 0);
    const sameSession = !!till?.id && sale.cashSessionId === till.id;
    let cashOutRecorded = false;
    if (cashBack > 0 && !sameSession && tillSnap?.exists() && tillSnap.data().status === "open") {
      const cashOut = [...(tillSnap.data().cashOut || []), {
        amount: cashBack, reason: `Refund ${sale.receiptNo || saleId}`, at: new Date().toISOString(), by: session.name,
      }];
      tx.update(tillRef, { cashOut, updatedAt: serverTimestamp(), updatedBy: session.uid });
      cashOutRecorded = true;
    }

    // One number per sale line — never a gap (Firestore rejects undefined
    // array entries, e.g. when line 2 is refunded before line 1).
    const refundedQty = (sale.lines || []).map((_, i) => Number((sale.refundedQty || [])[i] || 0));
    plan.lines.forEach((pl) => { refundedQty[pl.index] = +((refundedQty[pl.index] || 0) + pl.qty).toFixed(3); });
    const refundedByMethod = { ...(sale.refundedByMethod || {}) };
    for (const [m, v] of Object.entries(plan.byMethod)) refundedByMethod[m] = +((refundedByMethod[m] || 0) + v).toFixed(2);
    const entry = {
      at: new Date().toISOString(), by: session.uid, byName: session.name,
      lines: plan.lines, amount: plan.amount, byMethod: payout,
      cashSessionId: sameSession ? till.id : (till?.id || null), cashOutRecorded, reason,
    };
    tx.update(saleRef, {
      refundedQty,
      refundedTotal: +(Number(sale.refundedTotal || 0) + plan.amount).toFixed(2),
      refundedByMethod,
      refundedPoints: Number(sale.refundedPoints || 0) + plan.pointsToReverse,
      refunds: [...(sale.refunds || []), entry],
      lastRefundAt: serverTimestamp(),
      ...(cardTopUps.length ? { giftCards: usedCards.map((u, i) => ({ ...u, refunded: +(Number(u.refunded || 0) + (cardTopUps.find((x) => x.i === i)?.back || 0)).toFixed(2) })) } : {}),
      ...(plan.closesSale ? { status: "refunded", refundedAt: serverTimestamp(), refundedBy: session.uid, refundCashSessionId: till?.id || null } : {}),
    });
    cardTopUps.forEach(({ i, back }) => {
      const bal = Number(cardSnaps[i].data().balance || 0);
      tx.update(cardRefs[i], { balance: +(bal + back).toFixed(2), updatedAt: serverTimestamp(), updatedBy: session.uid });
      tx.set(doc(TenantDB.companyCollection("giftCardMoves")), {
        companyId, code: usedCards[i].code, type: "refund", amount: back, balanceAfter: +(bal + back).toFixed(2), saleId,
        createdAt: serverTimestamp(), createdBy: session.uid, byName: session.name,
      });
    });
    let storeCredit = null;
    if (payout.store_credit) {
      storeCredit = { code: newGiftCode(), amount: payout.store_credit };
      tx.set(doc(db, "companies", companyId, "giftCards", storeCredit.code), {
        companyId, code: storeCredit.code, balance: storeCredit.amount, initialValue: storeCredit.amount, status: "active", source: "refund",
        saleId, receiptNo: sale.receiptNo || null, customerId: sale.customerId || null, customerName: sale.customerName || null,
        createdAt: serverTimestamp(), createdBy: session.uid, updatedAt: serverTimestamp(), updatedBy: session.uid,
      });
      tx.set(doc(TenantDB.companyCollection("giftCardMoves")), {
        companyId, code: storeCredit.code, type: "issue", amount: storeCredit.amount, balanceAfter: storeCredit.amount, saleId, reason: reason || "Refund as store credit",
        createdAt: serverTimestamp(), createdBy: session.uid, byName: session.name,
      });
    }
    return { amount: plan.amount, byMethod: payout, closesSale: plan.closesSale, cashOutRecorded, storeCredit };
  });
}

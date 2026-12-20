// Rules that keep records from being rewritten after the fact
// (firebase/firestore.rules): sales, stock batches, serial numbers, the
// cash register day, expenses, purchase orders and supplier invoices.
// Each block checks that the app's own writes still go through and that a
// modified client can't change anything else.
const { createRequire } = require("module");
const r = createRequire(require("path").resolve(__dirname, "../../package.json"));
const { initializeApp } = r("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword } = r("firebase/auth");
const F = r("firebase/firestore");
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tryIt = async (fn) => { try { await fn(); return "ok"; } catch (e) { return e.code || e.message; } };
const ok = async (n, fn) => { const res = await tryIt(fn); out(n, res === "ok", res === "ok" ? "" : res); };
const no = async (n, fn) => { const res = await tryIt(fn); out(n, res === "permission-denied", res); };

// One Firebase app per person, so several can be signed in at once.
async function as(username) {
  const app = initializeApp({ apiKey: "demo-key", projectId: "demo-rspos" }, username);
  const auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = F.getFirestore(app); F.connectFirestoreEmulator(db, "127.0.0.1", 8080);
  const boot = await F.getDoc(F.doc(db, `usernames/${username}`)).catch(() => null);
  const email = boot?.exists() ? boot.data().email : `${username}@users.rspos.internal`;
  const cred = await signInWithEmailAndPassword(auth, email, "Passw0rd!");
  const uid = cred.user.uid;
  const cid = (await F.getDoc(F.doc(db, `usernames/${username}`))).data().companyId;
  return {
    db, uid, cid,
    C: (path) => F.doc(db, `companies/${cid}/${path}`),
    col: (path) => F.collection(db, `companies/${cid}/${path}`),
    stamp: { companyId: cid, createdBy: uid, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), updatedBy: uid },
    upd: { updatedAt: F.serverTimestamp(), updatedBy: uid },
  };
}

(async () => {
  const cashier = await as("cashier1");
  const sup = await as("super1");
  const owner = await as("owner1");
  const B = "rules-hardening"; // a branch no other suite uses

  // ---------- Sales ----------
  const saleId = `rh-sale-${Date.now()}`;
  await ok("cashier rings up a sale", () => F.setDoc(cashier.C(`sales/${saleId}`), {
    ...cashier.stamp, cashierId: cashier.uid, status: "completed", total: 50, subtotal: 50, branchId: B,
    paymentMethod: "cash", lines: [{ productId: "p", name: "Thing", qty: 1, price: 50 }],
  }));
  const sale = sup.C(`sales/${saleId}`);
  await no("supervisor can't change a sale's total", () => F.updateDoc(sale, { total: 5, ...sup.upd }));
  await no("…or the lines sold", () => F.updateDoc(sale, { lines: [], ...sup.upd }));
  await no("…or who sold it", () => F.updateDoc(sale, { cashierId: sup.uid, ...sup.upd }));
  await no("…or the payment method", () => F.updateDoc(sale, { paymentMethod: "card", ...sup.upd }));
  await ok("supervisor records a part refund", () => F.updateDoc(sale, {
    refundedQty: { 0: 0.5 }, refundedTotal: 20, refundedByMethod: { cash: 20 }, refundedPoints: 0,
    refunds: [{ amount: 20, reason: "damaged" }], lastRefundAt: F.serverTimestamp(), ...sup.upd,
  }));
  await no("…refunds can't shrink afterwards", () => F.updateDoc(sale, { refundedTotal: 0, ...sup.upd }));
  await no("…or add up to more than the sale", () => F.updateDoc(sale, { refundedTotal: 80, ...sup.upd }));
  await ok("supervisor records the e-invoice", () => F.updateDoc(sale, { einvoiceStatus: "validated", einvoiceUuid: "ABCDEFGHIJKL", einvoiceError: null, einvoiceIssuedManually: true, einvoiceValidatedAt: F.serverTimestamp() }));
  await ok("supervisor refunds the rest (closes the sale)", () => F.updateDoc(sale, {
    refundedTotal: 50, status: "refunded", refundedAt: F.serverTimestamp(), refundedBy: sup.uid, refundCashSessionId: null, ...sup.upd,
  }));
  await no("…a refunded sale can't be un-refunded", () => F.updateDoc(sale, { status: "completed", ...sup.upd }));
  await no("…or given a made-up status", () => F.updateDoc(sale, { status: "void", ...sup.upd }));
  await no("cashier can't refund", () => F.updateDoc(cashier.C(`sales/${saleId}`), { refundedTotal: 50, ...cashier.upd }));
  await no("nobody deletes a sale", () => F.deleteDoc(owner.C(`sales/${saleId}`)));

  // ---------- Stock batches ----------
  const batch = F.doc(sup.col("stockBatches"));
  await ok("supervisor books in a batch", () => F.setDoc(batch, { ...sup.stamp, productId: "p", branchId: B, qtyReceived: 10, writtenOff: 0, expiryDate: "2027-01-31", unitCost: 2 }));
  await no("…not without the audit stamp", () => F.setDoc(F.doc(sup.col("stockBatches")), { productId: "p", qtyReceived: 10 }));
  await ok("…writes some off", () => F.updateDoc(batch, { writtenOff: 3, ...sup.upd }));
  await no("…write-offs only go up", () => F.updateDoc(batch, { writtenOff: 1, ...sup.upd }));
  await no("…never past what was received", () => F.updateDoc(batch, { writtenOff: 11, ...sup.upd }));
  await no("…can't change the quantity received", () => F.updateDoc(batch, { qtyReceived: 100, ...sup.upd }));
  await no("…or the expiry date", () => F.updateDoc(batch, { expiryDate: "2030-01-01", ...sup.upd }));
  await no("…or the cost", () => F.updateDoc(batch, { unitCost: 0.5, ...sup.upd }));
  await no("cashier can't touch batches", () => F.updateDoc(cashier.C(`stockBatches/${batch.id}`), { writtenOff: 4, ...cashier.upd }));
  await no("nobody deletes a batch", () => F.deleteDoc(owner.C(`stockBatches/${batch.id}`)));

  // ---------- Serial numbers ----------
  const serial = F.doc(sup.col("productSerials"));
  await ok("supervisor adds a serial number", () => F.setDoc(serial, { ...sup.stamp, productId: "p", productName: "Thing", serialNo: "SN-RH-1", status: "in_stock" }));
  await ok("…marks it damaged", () => F.updateDoc(serial, { status: "damaged", ...sup.upd }));
  await no("…not to an unknown status", () => F.updateDoc(serial, { status: "gone", ...sup.upd }));
  await no("…can't change the serial number", () => F.updateDoc(serial, { serialNo: "SN-OTHER", ...sup.upd }));
  await no("…or move it to another product", () => F.updateDoc(serial, { productId: "q", ...sup.upd }));
  await no("nobody deletes a serial number", () => F.deleteDoc(owner.C(`productSerials/${serial.id}`)));

  // ---------- Cash register day ----------
  const company = (await F.getDoc(F.doc(cashier.db, `companies/${cashier.cid}`))).data() || {};
  const float = company.openingFloatTarget ?? 200;
  const till = F.doc(cashier.col("cashRegisterSessions"));
  const move = (a) => ({ amount: a, reason: "test", at: new Date().toISOString(), by: "cashier1" });
  await ok("cashier opens the day", () => F.setDoc(till, { ...cashier.stamp, status: "open", openingFloat: float, branchId: B, cashIn: [], cashOut: [] }));
  await ok("…records cash in", () => F.updateDoc(till, { cashIn: [move(10)], ...cashier.upd }));
  await ok("…records cash out", () => F.updateDoc(till, { cashOut: [move(5)], ...cashier.upd }));
  await no("…can't wipe the cash-out list", () => F.updateDoc(till, { cashOut: [], ...cashier.upd }));
  await no("…can't change the opening float", () => F.updateDoc(till, { openingFloat: float + 100, ...cashier.upd }));
  await no("…can't close with a made-up variance", () => F.updateDoc(till, {
    status: "closed", closingCountedAmount: 190, expectedAmount: 205, variance: 0, closedAt: Date.now(), closedByName: "cashier1", ...cashier.upd,
  }));
  await ok("…closes with the real variance", () => F.updateDoc(till, {
    status: "closed", closingCountedAmount: 190.1, closingBreakdown: { "50": 3, "20": 2 }, expectedAmount: 205.2, variance: -15.1,
    closedAt: Date.now(), closedByName: "cashier1", ...cashier.upd,
  }));
  await no("…a closed day can't be reopened", () => F.updateDoc(till, { status: "open", ...cashier.upd }));
  await no("…or its count changed", () => F.updateDoc(sup.C(`cashRegisterSessions/${till.id}`), { closingCountedAmount: 205.2, variance: 0, ...sup.upd }));
  await no("nobody deletes a day", () => F.deleteDoc(owner.C(`cashRegisterSessions/${till.id}`)));

  // ---------- Expenses ----------
  const exp = F.doc(owner.col("expenses"));
  await ok("owner records a cash expense", () => F.setDoc(exp, { ...owner.stamp, category: "Supplies", amount: 30, paymentMethod: "cash", note: "", branchId: B }));
  await ok("…corrects it", () => F.updateDoc(exp, { amount: 25, note: "typo", ...owner.upd }));
  await no("…not to zero", () => F.updateDoc(exp, { amount: 0, ...owner.upd }));
  await no("…can't change who recorded it", () => F.updateDoc(exp, { createdBy: "someone-else", ...owner.upd }));
  await no("…or its branch", () => F.updateDoc(exp, { branchId: "pj", ...owner.upd }));
  await ok("…deletes it", () => F.deleteDoc(exp));
  const petty = F.doc(owner.col("expenses"));
  await ok("owner records a petty-cash expense", () => F.setDoc(petty, { ...owner.stamp, category: "Tea", amount: 8, paymentMethod: "pettyCash", note: "", branchId: B }));
  await no("…locked: can't be edited", () => F.updateDoc(petty, { amount: 1, ...owner.upd }));
  await no("…or moved off petty cash", () => F.updateDoc(petty, { paymentMethod: "cash", ...owner.upd }));
  await no("…or deleted", () => F.deleteDoc(petty));

  // ---------- Purchase orders ----------
  const po = F.doc(owner.col("purchaseOrders"));
  await ok("owner places an order", () => F.setDoc(po, { ...owner.stamp, supplierId: "s1", status: "ordered", lines: [{ productId: "p", qty: 5, unitCost: 2 }], total: 10 }));
  await no("…can't change the cost after placing it", () => F.updateDoc(po, { total: 1, lines: [{ productId: "p", qty: 5, unitCost: 0.2 }], ...owner.upd }));
  await no("…or the supplier", () => F.updateDoc(po, { supplierId: "s2", ...owner.upd }));
  await ok("…receives it", () => F.updateDoc(po, { status: "received", receivedAt: F.serverTimestamp(), receivedBy: owner.uid }));
  await no("…only once", () => F.updateDoc(po, { status: "received", receivedAt: F.serverTimestamp(), receivedBy: owner.uid }));
  await no("…a received order can't be deleted", () => F.deleteDoc(po));
  const po2 = F.doc(owner.col("purchaseOrders"));
  await ok("an order not yet received can be deleted", async () => {
    await F.setDoc(po2, { ...owner.stamp, supplierId: "s1", status: "ordered", lines: [], total: 0 });
    await F.deleteDoc(po2);
  });
  await no("cashier can't place orders", () => F.setDoc(F.doc(cashier.col("purchaseOrders")), { ...cashier.stamp, supplierId: "s1", status: "ordered", lines: [], total: 0 }));

  // ---------- Supplier invoices ----------
  const inv = F.doc(owner.col("supplierInvoices"));
  await ok("owner books a supplier invoice", () => F.setDoc(inv, { ...owner.stamp, supplierId: "s1", invoiceNo: "INV-RH-1", amount: 120, status: "unpaid" }));
  await no("…can't shrink the amount", () => F.updateDoc(inv, { amount: 1, ...owner.upd }));
  await no("…or change the supplier", () => F.updateDoc(inv, { supplierId: "s2", ...owner.upd }));
  await ok("…marks it paid", () => F.updateDoc(inv, { status: "paid", ...owner.upd }));

  // ---------- The owner can't bypass add-only ledgers ----------
  // (the catch-all default used to let owners/managers write anything)
  const ledger = async (name, data) => {
    const ref = F.doc(owner.col(name));
    await ok(`owner adds to ${name}`, () => F.setDoc(ref, { ...owner.stamp, ...data }));
    await no(`…but can't edit ${name}`, () => F.updateDoc(ref, { amount: 0, ...owner.upd }));
    await no(`…or delete from ${name}`, () => F.deleteDoc(ref));
  };
  await ledger("activityLogs", { action: "test", path: "x", amount: 1 });
  await ledger("inventoryMovements", { productId: "p", type: "adjust", qty: 1, amount: 1 });
  await ledger("pettyCashTransactions", { type: "topup", amount: 50 });
  await ledger("supplierPayments", { supplierId: "s1", amount: 40 });
  await ledger("creditTransactions", { customerId: "c1", type: "payment", amount: 10 });
  await ledger("voidEvents", { reason: "test", amount: 1 });
  await ok("owner still writes an ordinary collection (default rule)", () => F.setDoc(F.doc(owner.col("rhScratch")), { ...owner.stamp, note: "x" }));

  process.exit(0);
})().catch((e) => { console.log("FAIL  crashed — " + e.message); process.exit(1); });

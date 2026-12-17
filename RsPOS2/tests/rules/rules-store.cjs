// Rules for gift cards / store credit, layby, clock-in and returns without
// a receipt (firebase/firestore.rules; app side src/lib/storeOps.js).
const { createRequire } = require("module");
const r = createRequire(require("path").resolve(__dirname, "../../package.json"));
const { initializeApp } = r("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword } = r("firebase/auth");
const F = r("firebase/firestore");
const app = initializeApp({ apiKey: "demo-key", projectId: "demo-rspos" });
const auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = F.getFirestore(app); F.connectFirestoreEmulator(db, "127.0.0.1", 8080);
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tryIt = async (fn) => { try { await fn(); return "ok"; } catch (e) { return e.code || e.message; } };
const ok = async (n, fn) => { const r = await tryIt(fn); out(n, r === "ok", r === "ok" ? "" : r); };
const no = async (n, fn) => { const r = await tryIt(fn); out(n, r === "permission-denied", r); };
(async () => {
  const cred = await signInWithEmailAndPassword(auth, "cashier1@users.rspos.internal", "Passw0rd!");
  const uid = cred.user.uid;
  const cid = (await F.getDoc(F.doc(db, "usernames/owner1"))).data().companyId;
  const C = (path) => F.doc(db, `companies/${cid}/${path}`);
  const col = (path) => F.collection(db, `companies/${cid}/${path}`);
  const stamp = { companyId: cid, createdBy: uid, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp(), updatedBy: uid };
  const upd = { updatedAt: F.serverTimestamp(), updatedBy: uid };

  // Gift cards
  const card = C("giftCards/GC-TEST-2345");
  await ok("cashier sells a gift card", () => F.setDoc(card, { ...stamp, code: "GC-TEST-2345", balance: 50, initialValue: 50, status: "active", source: "sold" }));
  await no("…not as goodwill (manager only)", () => F.setDoc(C("giftCards/GC-GOOD-2345"), { ...stamp, code: "GC-GOOD-2345", balance: 50, initialValue: 50, status: "active", source: "goodwill" }));
  await no("…not with a value different from its balance", () => F.setDoc(C("giftCards/GC-ODDS-2345"), { ...stamp, code: "GC-ODDS-2345", balance: 500, initialValue: 50, status: "active", source: "sold" }));
  await no("…not under a code that doesn't match the doc", () => F.setDoc(C("giftCards/GC-AAAA-2345"), { ...stamp, code: "GC-BBBB-2345", balance: 5, initialValue: 5, status: "active", source: "sold" }));
  await ok("cashier spends from a card", () => F.updateDoc(card, { balance: 30, lastUsedAt: F.serverTimestamp(), ...upd }));
  await no("…not below zero", () => F.updateDoc(card, { balance: -1, ...upd }));
  await ok("cashier tops a card up", () => F.updateDoc(card, { balance: 60, ...upd }));
  await no("cashier can't cancel a card", () => F.updateDoc(card, { status: "void", voidReason: "x", ...upd }));
  await no("nobody deletes a card", () => F.deleteDoc(card));
  const mv = await F.addDoc(col("giftCardMoves"), { companyId: cid, createdBy: uid, createdAt: F.serverTimestamp(), code: "GC-TEST-2345", type: "spend", amount: -20 }).catch(() => null);
  out("card history can be added to", !!mv);
  if (mv) await no("…but not changed", () => F.updateDoc(mv, { amount: 0 }));

  // Layby
  const lay = F.doc(col("laybys"));
  const pay = (a) => ({ amount: a, method: "cash", at: new Date().toISOString(), by: uid });
  await ok("cashier makes a layby with a deposit", () => F.setDoc(lay, { ...stamp, no: "L-1", total: 100, lines: [], payments: [pay(20)], status: "open" }));
  await ok("…takes another payment", () => F.updateDoc(lay, { payments: [pay(20), pay(30)], ...upd }));
  await no("…can't rewrite the payments", () => F.updateDoc(lay, { payments: [pay(90)], ...upd }));
  await no("…can't change the total", () => F.updateDoc(lay, { total: 50, ...upd }));
  await no("cashier can't cancel a layby", () => F.updateDoc(lay, { status: "cancelled", cancelReason: "x", refund: "keep", ...upd }));
  await no("nobody deletes a layby", () => F.deleteDoc(lay));

  // Clock-in
  const att = F.doc(col("attendance"));
  await no("clock-in can't carry the till's own time", () => F.setDoc(att, { ...stamp, uid, name: "C", inAt: F.Timestamp.fromMillis(Date.now() - 3600e3), outAt: null }));
  await ok("cashier clocks in (server time)", () => F.setDoc(att, { ...stamp, uid, name: "C", inAt: F.serverTimestamp(), outAt: null, status: "ok" }));
  await no("…can't move their clock-in time", () => F.updateDoc(att, { inAt: F.Timestamp.fromMillis(Date.now() - 7200e3), ...upd }));
  await ok("…clocks out (server time)", () => F.updateDoc(att, { outAt: F.serverTimestamp(), ...upd }));
  await no("…only once", () => F.updateDoc(att, { outAt: F.serverTimestamp(), ...upd }));
  await no("nobody deletes a shift", () => F.deleteDoc(att));

  // Returns without a receipt (limit 100 unless the company sets one)
  const ret = { companyId: cid, createdBy: uid, createdAt: F.serverTimestamp(), lines: [], method: "cash", reason: "lost receipt", approvedBy: "Manager One" };
  await ok("return without a receipt within the limit", () => F.addDoc(col("noReceiptReturns"), { ...ret, amount: 40 }));
  await no("…not over the limit", () => F.addDoc(col("noReceiptReturns"), { ...ret, amount: 400 }));
  await no("…not without a manager", () => F.addDoc(col("noReceiptReturns"), { ...ret, amount: 40, approvedBy: "" }));
  await no("…not without a reason", () => F.addDoc(col("noReceiptReturns"), { ...ret, amount: 40, reason: "" }));
  process.exit(0);
})().catch((e) => { console.log("FAIL  crashed — " + e.message); process.exit(1); });

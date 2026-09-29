// Subscription rules: owner can't touch own subscription; lapsed/suspended blocks sales.
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
const { createRequire } = require("module");
const r = createRequire(require("path").resolve(__dirname, "../../package.json"));
const { initializeApp } = r("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } = r("firebase/auth");
const F = r("firebase/firestore");
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "demo-rspos" }, "adm");
const adb = admin.app("adm").firestore();
const app = initializeApp({ apiKey: "demo-key", projectId: "demo-rspos" });
const auth = getAuth(app); connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const db = F.getFirestore(app); F.connectFirestoreEmulator(db, "127.0.0.1", 8080);
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const tryIt = async (fn) => { try { await fn(); return "ok"; } catch (e) { return e.code || e.message; } };
const DAY = 86400000;
(async () => {
  const cid = (await adb.doc("usernames/owner1").get()).data().companyId;
  const co = adb.doc(`companies/${cid}`);
  const setSub = (sub) => co.update({ subscription: sub });
  // owner
  let cred = await signInWithEmailAndPassword(auth, "owner1@users.rspos.internal", "Passw0rd!");
  const C = F.doc(db, `companies/${cid}`);
  out("owner can edit company profile", (await tryIt(() => F.updateDoc(C, { phone: "03-1234 5678" }))) === "ok");
  await setSub({ status: "trial", trialEndsAt: admin.firestore.Timestamp.fromMillis(Date.now() - 20 * DAY) });
  out("owner can't extend own trial", (await tryIt(() => F.updateDoc(C, { "subscription.trialEndsAt": F.Timestamp.fromMillis(Date.now() + 365 * DAY) }))) === "permission-denied");
  out("owner can't mark self paid", (await tryIt(() => F.updateDoc(C, { subscription: { status: "active" } }))) === "permission-denied");
  out("owner can request closure", (await tryIt(() => F.updateDoc(C, { closureRequestedAt: new Date().toISOString() }))) === "ok");
  await signOut(auth);
  // cashier sales
  cred = await signInWithEmailAndPassword(auth, "cashier1@users.rspos.internal", "Passw0rd!");
  const uid = cred.user.uid;
  const sale = () => F.addDoc(F.collection(db, `companies/${cid}/sales`), { companyId: cid, createdBy: uid, createdAt: F.serverTimestamp(), cashierId: uid, status: "completed", total: 5, lines: [] });
  out("trial ended 20 days ago: sale refused", (await tryIt(sale)) === "permission-denied");
  await setSub({ status: "trial", trialEndsAt: admin.firestore.Timestamp.fromMillis(Date.now() - 3 * DAY) });
  out("within 7-day grace: sale allowed", (await tryIt(sale)) === "ok");
  await setSub({ status: "active", plan: "starter", paidUntil: admin.firestore.Timestamp.fromMillis(Date.now() + 30 * DAY) });
  out("paid: sale allowed", (await tryIt(sale)) === "ok");
  await setSub({ status: "suspended" });
  out("suspended: sale refused", (await tryIt(sale)) === "permission-denied");
  await co.update({ subscription: admin.firestore.FieldValue.delete() });
  out("no subscription (older company): sale allowed", (await tryIt(sale)) === "ok");
  await signOut(auth);
  // superadmin
  await signInWithEmailAndPassword(auth, "sadmin@users.rspos.internal", "Passw0rd!");
  out("superadmin can set subscription", (await tryIt(() => F.updateDoc(C, { subscription: { status: "active", plan: "business" }, updatedAt: F.serverTimestamp(), updatedBy: auth.currentUser.uid }))) === "ok");
  await co.update({ subscription: admin.firestore.FieldValue.delete(), closureRequestedAt: null });
  process.exit(0);
})();

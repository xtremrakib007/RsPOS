process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
initializeApp({ projectId: "demo-rspos" });
(async () => {
  const email = "sadmin@users.rspos.internal";
  let user;
  try { user = await getAuth().getUserByEmail(email); } catch { user = await getAuth().createUser({ email, password: "Passw0rd!" }); }
  const db = getFirestore();
  await db.doc(`superAdmins/${user.uid}`).set({ name: "Platform Admin", createdAt: FieldValue.serverTimestamp() });
  await db.doc("usernames/sadmin").set({ email, uid: user.uid, companyId: null });
  console.log("seeded superadmin", user.uid);
})();

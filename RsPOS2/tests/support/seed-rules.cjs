process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";

const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

initializeApp({ projectId: "demo-rspos" });
const auth = getAuth();
const db = getFirestore();

(async () => {
  const createUser = async (email, password = "Passw0rd!") => {
    try {
      return await auth.getUserByEmail(email);
    } catch {
      return await auth.createUser({ email, password });
    }
  };

  const admin = await createUser("sadmin@users.rspos.internal");
  await db.doc(`superAdmins/${admin.uid}`).set({
    name: "Platform Admin",
    createdAt: FieldValue.serverTimestamp(),
  });
  await db.doc("usernames/sadmin").set({
    email: admin.email,
    uid: admin.uid,
    companyId: null,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: admin.uid,
  });

  const owner = await createUser("owner1@users.rspos.internal");
  const companyId = "termux-rules-company";
  const stamp = {
    companyId,
    createdBy: owner.uid,
    createdAt: FieldValue.serverTimestamp(),
  };

  await db.doc(`companies/${companyId}`).set({
    name: "Kedai Test Sdn Bhd",
    ownerId: owner.uid,
    currency: "MYR",
    ...stamp,
  });

  await db.doc(`companies/${companyId}/members/${owner.uid}`).set({
    uid: owner.uid,
    role: "owner",
    active: true,
    name: "Owner One",
    email: owner.email,
    username: "owner1",
    permissionOverrides: {},
    ...stamp,
  });

  await db.doc("usernames/owner1").set({
    email: owner.email,
    uid: owner.uid,
    companyId,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: owner.uid,
  });

  console.log("seeded rules company", companyId);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
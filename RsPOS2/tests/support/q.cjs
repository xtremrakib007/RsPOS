// Query helper: node q.cjs <js expression using db, cid> — prints JSON.
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
initializeApp({ projectId: "demo-rspos" });
const db = getFirestore();
(async () => {
  const cid = (await db.doc("usernames/owner1").get()).data().companyId;
  const col = async (p) => (await db.collection(`companies/${cid}/${p}`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const get = async (p) => { const s = await db.doc(`companies/${cid}/${p}`).get(); return s.exists ? s.data() : null; };
  const out = await eval(`(async () => (${process.argv[2]}))()`);
  console.log(JSON.stringify(out, (k, v) => (v && v._seconds !== undefined ? new Date(v._seconds * 1000).toISOString() : v), 1));
})();

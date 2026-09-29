process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
initializeApp({ projectId: "demo-rspos" });
const db = getFirestore();
(async () => {
  const owner = (await db.doc("usernames/owner1").get()).data();
  const cid = owner.companyId, by = owner.uid;
  const C = (p) => db.collection(`companies/${cid}/${p}`);
  const stamp = { companyId: cid, createdBy: by, createdAt: FieldValue.serverTimestamp() };
  await db.doc(`companies/${cid}`).set({ loyalty: { pointsPerCurrency: 1 } }, { merge: true });
  const branches = {};
  for (const [id, name] of [["kl", "Kuala Lumpur"], ["pj", "Petaling Jaya"]]) {
    await C("branches").doc(id).set({ name, address: `${name} main street`, isActive: true, ...stamp });
    await C("registers").doc(`${id}-r1`).set({ name: `${name} Till 1`, branchId: id, isActive: true, ...stamp });
    branches[id] = name;
  }
  await db.doc(`companies/${cid}/members/${owner.uid}`).set({ branchId: "kl", branchName: "Kuala Lumpur" }, { merge: true });
  const products = [
    { id: "milo", name: "Milo 1kg", sku: "MILO1", barcode: "9556001234567", unit: "pcs", price: 25.5, costPrice: 20, stockQty: 50 },
    { id: "rice", name: "Beras Wangi", sku: "RICE", barcode: "", plu: "4011", unit: "kg", price: 5, costPrice: 3.5, stockQty: 100 },
    { id: "saffron", name: "Saffron", sku: "SAF", barcode: "", plu: "77", unit: "g", price: 2, costPrice: 1, stockQty: 500 },
    { id: "tee", name: "T-Shirt", sku: "TEE", barcode: "", unit: "pcs", price: 30, costPrice: 12, stockQty: 0,
      variants: [{ id: "v-s", label: "S", barcode: "2000000000011", priceOverride: null, stockQty: 5 }, { id: "v-m", label: "M", barcode: "2000000000028", priceOverride: 32, stockQty: 1 }] },
  ];
  // Default: each branch (KL, PJ) holds the listed quantity. LEGACY_STOCK=1
  // seeds pre-branch products (company-wide stockQty only).
  const legacy = process.env.LEGACY_STOCK === "1";
  for (const p of products) {
    if (!legacy) {
      if (p.variants) p.variants = p.variants.map((v) => ({ ...v, branchStock: { kl: v.stockQty, pj: v.stockQty }, stockQty: v.stockQty * 2 }));
      else { p.branchStock = { kl: p.stockQty, pj: p.stockQty }; p.stockQty = p.stockQty * 2; }
    }
    const { id, ...rest } = p;
    await C("products").doc(id).set({ category: "General", brand: "", wholesalePrice: null, taxRateOverride: null, taxCategory: "sales", supplierId: null, reorderLevel: 5, variants: [], trackSerials: false, unitConversions: [], plu: "", ...rest, ...stamp });
  }
  await C("customers").doc("cust1").set({ name: "Ali Customer", phone: "0123456789", code: "C-000001", qrCode: "CUST-ALI", creditLimit: 500, creditBalance: 0, loyaltyPoints: 300, ...stamp });
  await C("loyaltyRewards").doc("rw1").set({ name: "RM5 off", pointsCost: 200, discountAmount: 5, isActive: true, ...stamp });
  for (const [u, branch, role] of [["cashier1", "kl", "cashier"], ["cashier2", "pj", "cashier"], ["super1", "kl", "supervisor"], ["driver1", "kl", "delivery_driver"]]) {
    const email = `${u}@users.rspos.internal`;
    let user; try { user = await getAuth().getUserByEmail(email); } catch { user = await getAuth().createUser({ email, password: "Passw0rd!" }); }
    await db.doc(`companies/${cid}/members/${user.uid}`).set({ uid: user.uid, role, active: true, name: u, email, username: u, branchId: branch, branchName: branches[branch], permissionOverrides: {}, ...stamp });
    await db.doc(`usernames/${u}`).set({ email, uid: user.uid, companyId: cid, createdAt: FieldValue.serverTimestamp(), createdBy: by });
  }
  console.log("seeded company", cid);
})();

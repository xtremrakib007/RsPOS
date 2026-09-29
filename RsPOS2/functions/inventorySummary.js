// inventorySummary.js — maintained read model for Dashboard inventory KPIs.
//
// Product writes are the source of truth. This function keeps a small,
// tenant-scoped aggregate so the Dashboard never has to scan 10k+ products.
// The summary is intentionally additive: products remain the canonical
// inventory records and this collection can be rebuilt at any time.

const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");

const db = getFirestore();
const NO_BRANCH = "main";

function branchMap(holder, homeId) {
  if (holder && holder.branchStock && typeof holder.branchStock === "object") {
    return holder.branchStock;
  }
  const qty = Number(holder?.stockQty || 0);
  return qty ? { [homeId || NO_BRANCH]: qty } : {};
}

function branchQty(product, branchId, homeId) {
  if (product?.variants?.length) {
    return product.variants.reduce((sum, v) => sum + Number(branchMap(v, homeId)[branchId] || 0), 0);
  }
  return Number(branchMap(product, homeId)[branchId] || 0);
}

function branchIds(product, homeId) {
  const ids = new Set();
  const add = (holder) => Object.keys(branchMap(holder, homeId)).forEach((id) => ids.add(id));
  add(product || {});
  (product?.variants || []).forEach(add);
  return ids;
}

function contribution(product, branchId, homeId) {
  if (!product) return { value: 0, low: false, qty: 0 };
  const qty = branchQty(product, branchId, homeId);
  const cost = Number(product.costPrice || 0);
  return {
    qty,
    value: qty * cost,
    low: qty <= Number(product.reorderLevel ?? 0),
  };
}

async function activeBranchIds(companyId) {
  const snap = await db.doc(`companies/${companyId}`).get();
  const company = snap.exists ? snap.data() : {};
  const branches = await db.collection(`companies/${companyId}/branches`).get();
  const ids = new Set(branches.docs.filter((d) => d.data().isActive !== false).map((d) => d.id));
  if (!ids.size) ids.add(NO_BRANCH);
  return { ids, company };
}

function summaryRef(companyId, branchId) {
  return db.doc(`companies/${companyId}/inventorySummaries/${branchId}`);
}

function lowRef(companyId, branchId, productId) {
  return db.doc(`companies/${companyId}/inventorySummaries/${branchId}/lowStock/${productId}`);
}

async function updateProductSummary(companyId, productId, before, after) {
  // Never build an incremental aggregate from zero before the one-time
  // bootstrap has established a complete baseline. The owner-only rebuild
  // sets this flag after scanning the full product catalog.
  const metaSnap = await db.doc(`companies/${companyId}/inventorySummaryMeta/state`).get();
  if (!metaSnap.exists || metaSnap.data()?.initialized !== true) return null;

  const { ids: activeIds, company } = await activeBranchIds(companyId);
  const homeId = company.stockHomeBranchId || NO_BRANCH;
  const ids = new Set(activeIds);
  branchIds(before, homeId).forEach((id) => ids.add(id));
  branchIds(after, homeId).forEach((id) => ids.add(id));

  const branchList = [...ids];
  const summaryRefs = branchList.map((id) => summaryRef(companyId, id));
  const lowRefs = branchList.map((id) => lowRef(companyId, id, productId));

  await db.runTransaction(async (tx) => {
    const snaps = await Promise.all(summaryRefs.map((ref) => tx.get(ref)));
    const now = new Date();
    branchList.forEach((branchId, i) => {
      const oldC = contribution(before, branchId, homeId);
      const newC = contribution(after, branchId, homeId);
      const oldSummary = snaps[i].exists ? snaps[i].data() : {};
      const stockValue = Math.max(0, Number(oldSummary.stockValue || 0) + newC.value - oldC.value);
      const lowStockCount = Math.max(0, Number(oldSummary.lowStockCount || 0) + (newC.low ? 1 : 0) - (oldC.low ? 1 : 0));
      tx.set(summaryRefs[i], {
        companyId,
        branchId,
        stockValue,
        lowStockCount,
        initialized: true,
        updatedAt: now,
      }, { merge: true });

      if (newC.low && after) {
        tx.set(lowRefs[i], {
          companyId,
          branchId,
          productId,
          productName: after.name || "",
          qty: newC.qty,
          reorderLevel: Number(after.reorderLevel ?? 0),
          updatedAt: now,
        }, { merge: true });
      } else if (before) {
        tx.delete(lowRefs[i]);
      }
    });
  });
}

exports.syncProductInventorySummary = onDocumentWritten(
  "companies/{companyId}/products/{productId}",
  async (event) => {
    const before = event.data.before.exists ? event.data.before.data() : null;
    const after = event.data.after.exists ? event.data.after.data() : null;
    if (!before && !after) return null;
    await updateProductSummary(event.params.companyId, event.params.productId, before, after);
    return null;
  }
);

async function rebuildBranch(companyId, branchId) {
  const companySnap = await db.doc(`companies/${companyId}`).get();
  const company = companySnap.exists ? companySnap.data() : {};
  const homeId = company.stockHomeBranchId || NO_BRANCH;
  const products = await db.collection(`companies/${companyId}/products`).get();

  let stockValue = 0;
  let lowStockCount = 0;
  const lowRows = [];
  for (const docSnap of products.docs) {
    const p = docSnap.data();
    const c = contribution(p, branchId, homeId);
    stockValue += c.value;
    if (c.low) {
      lowStockCount += 1;
      lowRows.push({
        id: docSnap.id,
        data: {
          companyId,
          branchId,
          productId: docSnap.id,
          productName: p.name || "",
          qty: c.qty,
          reorderLevel: Number(p.reorderLevel ?? 0),
        },
      });
    }
  }

  const summary = summaryRef(companyId, branchId);
  await summary.set({
    companyId,
    branchId,
    stockValue: Math.max(0, stockValue),
    lowStockCount,
    initialized: true,
    updatedAt: new Date(),
  }, { merge: true });

  const writer = db.bulkWriter();
  for (const row of lowRows) {
    writer.set(lowRef(companyId, branchId, row.id), { ...row.data, updatedAt: new Date() }, { merge: true });
  }
  await writer.close();
  return { products: products.size, lowStockCount };
}

exports.syncBranchInventorySummary = onDocumentWritten(
  "companies/{companyId}/branches/{branchId}",
  async (event) => {
    const before = event.data.before.exists ? event.data.before.data() : null;
    const after = event.data.after.exists ? event.data.after.data() : null;
    const becameActive = !!after && after.isActive !== false && (!before || before.isActive === false);
    if (!becameActive) return null;
    await rebuildBranch(event.params.companyId, event.params.branchId);
    return null;
  }
);

// One-time bootstrap/rebuild. Owner-only so the expensive full-catalog read
// cannot be triggered by ordinary staff. It replaces only the read-model
// documents, never products or inventory source data.
exports.rebuildInventorySummary = onCall(async (request) => {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign-in required.");
  const companyId = String(request.data?.companyId || "").trim();
  if (!companyId) throw new HttpsError("invalid-argument", "Company is required.");

  const member = await db.doc(`companies/${companyId}/members/${request.auth.uid}`).get();
  if (!member.exists || member.data().active !== true || member.data().role !== "owner") {
    throw new HttpsError("permission-denied", "Only the company owner can initialize the inventory summary.");
  }

  const branchesSnap = await db.collection(`companies/${companyId}/branches`).get();
  const branchIds = branchesSnap.docs.filter((d) => d.data().isActive !== false).map((d) => d.id);
  if (!branchIds.length) branchIds.push(NO_BRANCH);

  const metaRef = db.doc(`companies/${companyId}/inventorySummaryMeta/state`);
  const productsSnap = await db.collection(`companies/${companyId}/products`).get();
  const companySnap = await db.doc(`companies/${companyId}`).get();
  const homeId = companySnap.data()?.stockHomeBranchId || NO_BRANCH;

  const aggregates = new Map(branchIds.map((id) => [id, { stockValue: 0, lowStockCount: 0, lows: [] }]));
  for (const pSnap of productsSnap.docs) {
    const p = pSnap.data();
    for (const branchId of branchIds) {
      const c = contribution(p, branchId, homeId);
      const a = aggregates.get(branchId);
      a.stockValue += c.value;
      if (c.low) {
        a.lowStockCount += 1;
        a.lows.push({
          id: pSnap.id,
          companyId,
          branchId,
          productId: pSnap.id,
          productName: p.name || "",
          qty: c.qty,
          reorderLevel: Number(p.reorderLevel ?? 0),
        });
      }
    }
  }

  // Clear previous read-model docs so a rebuild cannot leave stale low-stock rows.
  const oldBranches = await db.collection(`companies/${companyId}/inventorySummaries`).get();
  const oldLow = await db.collectionGroup("lowStock").where("companyId", "==", companyId).get();
  const writer = db.bulkWriter();
  for (const d of oldBranches.docs) writer.delete(d.ref);
  for (const d of oldLow.docs) writer.delete(d.ref);
  for (const [branchId, a] of aggregates) {
    writer.set(summaryRef(companyId, branchId), {
      companyId,
      branchId,
      stockValue: Math.max(0, a.stockValue),
      lowStockCount: a.lowStockCount,
      initialized: true,
      updatedAt: new Date(),
    });
    for (const row of a.lows) {
      writer.set(lowRef(companyId, branchId, row.id), { ...row, updatedAt: new Date() });
    }
  }
  writer.set(metaRef, {
    companyId,
    initialized: true,
    productCount: productsSnap.size,
    branchCount: branchIds.length,
    updatedAt: new Date(),
    updatedBy: request.auth.uid,
  });
  await writer.close();

  return { productCount: productsSnap.size, branchCount: branchIds.length };
});

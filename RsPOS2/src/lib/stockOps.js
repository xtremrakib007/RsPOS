// stockOps.js — transactional stock changes for the Inventory screens
// (adjustments, batch/serial receiving, branch transfers) and the one-time
// move of pre-branch stock into the home branch. Every change goes through
// a Firestore transaction, so two people adjusting the same product at
// once can't overwrite each other, and each change is logged in
// inventoryMovements in the same write.
import { db } from "../firebase.js";
import { doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";
import { homeBranchFor } from "./checkout.js";
import { workingCopy, workingQty, applyDelta, patchFor, legacyMigrationPatch, bucketFor, assertNotErpManaged } from "./stock.js";

/**
 * Applies stock changes atomically.
 * changes: [{ productId, variantId?, branchId, qty (signed) | setTo, name?, variantLabel? }]
 *   setTo: the count to set at that branch; the difference is worked out
 *   inside the transaction, so sales made meanwhile aren't overwritten.
 * movement: fields for each inventoryMovements entry ({ type, reason, ... })
 * Refuses to take a branch below zero unless opts.allowNegative.
 * Returns the resulting branch quantities, one per change.
 */
export async function changeStock(changes, movement = {}, opts = {}) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const companyId = session.companyId;
  return TenantDB.runTransaction(db, async (tx) => {
    const companySnap = await tx.get(doc(db, "companies", companyId));
    const homeId = await homeBranchFor(companyId, companySnap.data() || {});
    const ids = [...new Set(changes.map((c) => c.productId))];
    const refs = ids.map((id) => doc(db, "companies", companyId, "products", id));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    // Products from a linked ERP: their stock is changed in the ERP only.
    assertNotErpManaged(snaps.filter((sn) => sn.exists()).map((sn) => sn.data()));
    const work = new Map();
    snaps.forEach((sn, i) => { if (sn.exists()) work.set(ids[i], { w: workingCopy(sn.data(), homeId), name: sn.data().name }); });

    const deltas = [];
    const results = changes.map((c) => {
      const entry = work.get(c.productId);
      if (!entry) throw new Error(`${c.name || "Product"} no longer exists.`);
      const have = workingQty(entry.w, c.branchId, c.variantId || null);
      if (have === null) throw new Error(`${entry.name}: that variant no longer exists.`);
      const qty = c.setTo != null ? +(Number(c.setTo) - have).toFixed(3) : (Number(c.qty) || 0);
      deltas.push(qty);
      if (!opts.allowNegative && have + qty < -1e-9) {
        throw new Error(`${entry.name}${c.variantLabel ? ` (${c.variantLabel})` : ""}: only ${have} at this branch.`);
      }
      return applyDelta(entry.w, c.branchId, qty, c.variantId || null);
    });

    ids.forEach((id, i) => {
      const entry = work.get(id);
      if (!entry) return;
      tx.update(refs[i], { ...patchFor(entry.w), updatedAt: serverTimestamp(), updatedBy: session.uid });
    });
    changes.forEach((c, i) => {
      tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
        companyId, branchId: bucketFor(c.branchId), productId: c.productId, variantId: c.variantId || null,
        productName: c.name || work.get(c.productId)?.name || "", qtyChange: deltas[i],
        resultingStock: results[i], ...movement,
        createdAt: serverTimestamp(), createdBy: session.uid,
      });
    });
    return results;
  });
}

/** Moves `qty` of a product (or variant) from one branch to another, in
 * one transaction, and records the transfer. */
export async function transferStock({ productId, variantId = null, variantLabel = null, name, qty, fromBranchId, toBranchId, fromBranchName, toBranchName, note }) {
  if (!fromBranchId || !toBranchId || fromBranchId === toBranchId) throw new Error("Choose two different branches.");
  const n = Number(qty);
  if (!(n > 0)) throw new Error("Enter a quantity above 0.");
  const transferRef = doc(TenantDB.companyCollection("stockTransfers"));
  await changeStock([
    { productId, variantId, variantLabel, name, branchId: fromBranchId, qty: -n },
    { productId, variantId, variantLabel, name, branchId: toBranchId, qty: n },
  ], { type: "transfer", transferId: transferRef.id, note: note || null });
  await TenantDB.createDoc("stockTransfers", {
    productId, productName: name, variantId, variantLabel, qty: n,
    fromBranchId, fromBranchName: fromBranchName || null, toBranchId, toBranchName: toBranchName || null,
    note: note || null, applied: true,
  }, transferRef.id);
}

/** One-time: writes pre-branch stock down as the home branch's count on
 * every product that doesn't have branch counts yet. Safe to run again
 * (products already done are skipped). Returns how many were updated. */
export async function migrateLegacyStock(products, homeId) {
  const session = Session.get();
  const todo = products.map((p) => ({ p, patch: legacyMigrationPatch(p, homeId) })).filter((x) => x.patch);
  for (let i = 0; i < todo.length; i += 400) {
    const batch = writeBatch(db);
    todo.slice(i, i + 400).forEach(({ p, patch }) => {
      batch.update(doc(db, "companies", session.companyId, "products", p.id), { ...patch, updatedAt: serverTimestamp(), updatedBy: session.uid });
    });
    await batch.commit();
  }
  return todo.length;
}

/** Active branches + the home branch id, for screens showing per-branch
 * stock (Dashboard, Notifications, Reports). */
export async function loadStockContext() {
  const session = Session.get();
  const [companySnap, branches] = await Promise.all([
    getDoc(doc(db, "companies", session.companyId)).catch(() => null),
    TenantDB.listDocs("branches").catch(() => []),
  ]);
  const homeId = await homeBranchFor(session.companyId, companySnap?.data?.() || {});
  return { branches: branches.filter((b) => b.isActive !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), homeId };
}

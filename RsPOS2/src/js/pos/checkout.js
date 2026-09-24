// checkout.js — completing a sale must be atomic. If two cashiers try to
// sell the last unit of the same product at the same moment, exactly one
// succeeds and the other is told to adjust quantity — the guarantee
// runTransaction gives us that a read-then-write approach could not.
//
// Extended from the original vertical-slice version to add:
//  - variant-aware stock decrement (a line with a variantId decrements that
//    variant's stockQty inside the product doc, not the top-level field)
//  - loyalty point accrual (PRD "Reward Points"), read from
//    companies/{id}.loyalty.pointsPerCurrency — 0/unset means the feature
//    is off, so existing companies default to no behavior change
//  - credit-limit enforcement for paymentMethod:'credit' (PRD "Credit
//    Limit"), checked against the customer's live creditBalance inside the
//    same transaction so two concurrent credit sales can't both slip past
//    the limit
//  - returns the full sale payload (not just an id) so the caller can print
//    a receipt immediately without re-reading Firestore — Cart.clear() runs
//    before this returns, so the caller can no longer reconstruct it from
//    Cart.getState()
import { db } from "../../config/firebase-config.js";
import { Session } from "../core/session.js";
import { TenantDB } from "../core/tenant-db.js";
import { Cart } from "./cart.js";
import {
  doc, getDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

/**
 * @param {{ paymentMethod: 'cash'|'card'|'ewallet'|'duitnow'|'credit'|'split', amountTendered?: number, splits?: {method:string, amount:number}[], paymentReference?: string|null }} payment
 * NOTE: 'duitnow' (DuitNow QR) needs no special handling here — it's fully
 * paid up front like 'card'/'ewallet', just with a QR shown instead of a
 * card terminal; see checkout-screen.js for the QR rendering + reference
 * capture and MERGE_AND_UPGRADE_STATUS.md-style notes in print.js.
 * @returns {Promise<{ saleId: string, change: number, total: number, pointsAwarded: number, sale: object }>}
 */
export async function completeCheckout(payment) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const { lines, customerId, subtotal } = Cart.getState();
  if (!lines.length) throw new Error("Cart is empty");

  const companyId = session.companyId;
  // A cashier's session.branchId is null far more often than not — see
  // till-guard.js and employees.js for the full story: nothing sets it
  // automatically unless an owner has explicitly assigned that person a
  // branch, or they've personally visited Branches and clicked "switch
  // till." Before this fix, completeCheckout() threw immediately whenever
  // branchId was missing — meaning checkout would hard-fail for most
  // cashiers at most companies, especially any company that has never set
  // up more than one branch (the common case) and so never had a reason to
  // assign anyone a branch at all. Fixed: if there's no branchId, but the
  // company only has ONE (or zero) branches, there's no real ambiguity —
  // resolve to that branch automatically and remember it on the session so
  // this lookup doesn't repeat on the next sale. Only genuinely ambiguous
  // cases (branchId missing AND the company has more than one branch) are
  // still a hard stop, because silently guessing which of several branches
  // a sale belongs to would corrupt per-branch reporting.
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

  const companySnap = await getDoc(doc(db, "companies", companyId));
  const companyData = companySnap.data() || {};
  const taxRate = Number(companyData.taxRate || 0);
  const tax = +(subtotal * (taxRate / 100)).toFixed(2);
  const total = +(subtotal + tax).toFixed(2);
  const pointsPerCurrency = Number(companyData.loyalty?.pointsPerCurrency || 0);

  const productRefs = lines.map((l) => doc(db, "companies", companyId, "products", l.productId));
  const customerRef = customerId ? doc(db, "companies", companyId, "customers", customerId) : null;
  const saleRef = doc(TenantDB.companyCollection("sales"));
  const movementRefs = lines.map(() => doc(TenantDB.companyCollection("inventoryMovements")));

  const saleLines = lines.map((l) => ({
    productId: l.productId, variantId: l.variantId || null, name: l.name,
    variantLabel: l.variantLabel || null, price: l.price, qty: l.qty,
    discountPct: l.discountPct || 0, lineTotal: Cart.lineTotal(l),
  }));

  const result = await TenantDB.runTransaction(db, async (tx) => {
    // --- READS FIRST (Firestore transaction rule: all reads precede all writes) ---
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));
    const customerSnap = customerRef ? await tx.get(customerRef) : null;

    if (payment.paymentMethod === "credit") {
      const c = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (!c) throw new Error("Selected customer no longer exists");
      const limit = Number(c.creditLimit || 0);
      const balance = Number(c.creditBalance || 0);
      if (balance + total > limit) {
        throw new Error(`Credit limit exceeded — ${(limit - balance).toFixed(2)} available for ${c.name}`);
      }
    }

    const insufficient = [];
    const stockUpdates = [];
    productSnaps.forEach((snap, i) => {
      if (!snap.exists()) { insufficient.push(`${lines[i].name} no longer exists`); stockUpdates.push(null); return; }
      const data = snap.data();
      const variantId = lines[i].variantId;
      if (variantId) {
        const variants = data.variants || [];
        const vIdx = variants.findIndex((v) => v.id === variantId);
        const stock = vIdx >= 0 ? Number(variants[vIdx].stockQty || 0) : 0;
        if (stock < lines[i].qty) insufficient.push(`${lines[i].name} (${lines[i].variantLabel || variantId}): only ${stock} left, ${lines[i].qty} requested`);
        stockUpdates.push({ variants, vIdx, newQty: stock - lines[i].qty });
      } else {
        const stock = Number(data.stockQty || 0);
        if (stock < lines[i].qty) insufficient.push(`${lines[i].name}: only ${stock} left, ${lines[i].qty} requested`);
        stockUpdates.push({ newTopStock: stock - lines[i].qty });
      }
    });
    if (insufficient.length) throw new Error("Insufficient stock — " + insufficient.join("; "));

    // --- WRITES ---
    productSnaps.forEach((snap, i) => {
      const upd = stockUpdates[i];
      if (lines[i].variantId) {
        const newVariants = upd.variants.map((v, idx) => idx === upd.vIdx ? { ...v, stockQty: upd.newQty } : v);
        tx.update(productRefs[i], { variants: newVariants, updatedAt: serverTimestamp(), updatedBy: session.uid });
      } else {
        tx.update(productRefs[i], { stockQty: upd.newTopStock, updatedAt: serverTimestamp(), updatedBy: session.uid });
      }
      tx.set(movementRefs[i], {
        companyId, branchId,
        productId: lines[i].productId, variantId: lines[i].variantId || null,
        productName: lines[i].name,
        type: "sale",
        qtyChange: -lines[i].qty,
        resultingStock: lines[i].variantId ? upd.newQty : upd.newTopStock,
        saleId: saleRef.id,
        createdAt: serverTimestamp(),
        createdBy: session.uid,
      });
    });

    let pointsAwarded = 0;
    if (customerSnap && customerSnap.exists()) {
      const c = customerSnap.data();
      const patch = {};
      if (pointsPerCurrency > 0) {
        pointsAwarded = Math.floor(total / pointsPerCurrency);
        if (pointsAwarded > 0) patch.loyaltyPoints = Number(c.loyaltyPoints || 0) + pointsAwarded;
      }
      if (payment.paymentMethod === "credit") {
        patch.creditBalance = Number(c.creditBalance || 0) + total;
      }
      if (Object.keys(patch).length) {
        patch.updatedAt = serverTimestamp();
        patch.updatedBy = session.uid;
        tx.update(customerRef, patch);
      }
    }

    tx.set(saleRef, {
      companyId, branchId,
      customerId: customerId || null,
      cashierId: session.uid,
      cashierName: session.name,
      lines: saleLines,
      subtotal, taxRate, tax, total,
      paymentMethod: payment.paymentMethod,
      amountTendered: payment.amountTendered ?? total,
      splits: payment.splits ?? null,
      paymentReference: payment.paymentReference ?? null,
      pointsAwarded,
      status: "completed",
      createdAt: serverTimestamp(),
      createdBy: session.uid,
    });

    return { total, pointsAwarded };
  });

  const change = payment.paymentMethod === "cash"
    ? +(Number(payment.amountTendered || 0) - result.total).toFixed(2)
    : 0;

  const sale = {
    id: saleRef.id, companyId, branchId, customerId: customerId || null,
    cashierName: session.name, lines: saleLines, subtotal, taxRate, tax,
    total: result.total, paymentMethod: payment.paymentMethod,
    amountTendered: payment.amountTendered ?? result.total,
    paymentReference: payment.paymentReference ?? null, createdAt: Date.now(),
  };

  Cart.clear();
  return { saleId: saleRef.id, change, total: result.total, pointsAwarded: result.pointsAwarded, sale };
}

/** Voids/refunds a completed sale in full: marks it refunded, restocks every
 * line (variant-aware), and reverses any loyalty points/credit balance it
 * created. Used by refunds.html (PRD "Refunds & Exchanges"). */
export async function refundSale(saleId) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const companyId = session.companyId;
  const saleRef = doc(db, "companies", companyId, "sales", saleId);

  const result = await TenantDB.runTransaction(db, async (tx) => {
    const saleSnap = await tx.get(saleRef);
    if (!saleSnap.exists()) throw new Error("Sale not found");
    const sale = saleSnap.data();
    if (sale.status !== "completed") throw new Error(`Sale is already ${sale.status}`);

    const productRefs = sale.lines.map((l) => doc(db, "companies", companyId, "products", l.productId));
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));
    const customerRef = sale.customerId ? doc(db, "companies", companyId, "customers", sale.customerId) : null;
    const customerSnap = customerRef ? await tx.get(customerRef) : null;

    productSnaps.forEach((snap, i) => {
      if (!snap.exists()) return;
      const l = sale.lines[i];
      const data = snap.data();
      if (l.variantId) {
        const variants = (data.variants || []).map((v) => v.id === l.variantId ? { ...v, stockQty: Number(v.stockQty || 0) + l.qty } : v);
        tx.update(productRefs[i], { variants, updatedAt: serverTimestamp(), updatedBy: session.uid });
      } else {
        tx.update(productRefs[i], { stockQty: Number(data.stockQty || 0) + l.qty, updatedAt: serverTimestamp(), updatedBy: session.uid });
      }
      tx.set(doc(TenantDB.companyCollection("inventoryMovements")), {
        companyId, branchId: sale.branchId, productId: l.productId, variantId: l.variantId || null,
        productName: l.name, type: "refund", qtyChange: l.qty, saleId,
        createdAt: serverTimestamp(), createdBy: session.uid,
      });
    });

    if (customerSnap && customerSnap.exists()) {
      const c = customerSnap.data();
      const patch = {};
      if (sale.pointsAwarded) patch.loyaltyPoints = Math.max(0, Number(c.loyaltyPoints || 0) - sale.pointsAwarded);
      if (sale.paymentMethod === "credit") patch.creditBalance = Math.max(0, Number(c.creditBalance || 0) - sale.total);
      if (Object.keys(patch).length) { patch.updatedAt = serverTimestamp(); patch.updatedBy = session.uid; tx.update(customerRef, patch); }
    }

    tx.update(saleRef, { status: "refunded", refundedAt: serverTimestamp(), refundedBy: session.uid });
    return { total: sale.total };
  });

  return result;
}

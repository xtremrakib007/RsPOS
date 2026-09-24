// checkout.js — completing a sale must be atomic. If two cashiers try to
// sell the last unit of the same product at the same moment, exactly one
// succeeds and the other is told to adjust quantity — the guarantee
// runTransaction gives us that a read-then-write approach could not.
// Ported from src/js/pos/checkout.js — pure Firestore transaction logic,
// no DOM, so nothing changed here beyond import sources (npm firebase +
// this project's TenantDB/Session/Cart, same as every other ported lib).
//
// Covers:
//  - variant-aware stock decrement (a line with a variantId decrements
//    that variant's stockQty inside the product doc, not the top-level
//    field)
//  - loyalty point accrual, read from companies/{id}.loyalty.pointsPerCurrency
//    — 0/unset means the feature is off
//  - credit-limit enforcement for paymentMethod:'credit', checked against
//    the customer's live creditBalance inside the same transaction so two
//    concurrent credit sales can't both slip past the limit
//  - auto-resolving a missing branchId when the company has zero or one
//    branch, so checkout doesn't hard-fail for the common case where
//    nothing has ever stamped a branch onto a cashier's session (see
//    tillGuard.jsx's header comment for the same story)
//  - returns the full sale payload (not just an id) so the caller can
//    print a receipt immediately without re-reading Firestore — Cart.clear()
//    runs before this returns, so the caller can no longer reconstruct it
//    from Cart.getState()
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";
import { Cart } from "./cart.jsx";
import { computeTax, resolveCompanyTax } from "./taxEngine.js";
import { computeApplicablePromotions, linesWithPromotions } from "./promotions.js";
import { doc, getDoc, serverTimestamp } from "firebase/firestore";

/**
 * @param {{ paymentMethod: 'cash'|'card'|'ewallet'|'duitnow'|'credit'|'split', amountTendered?: number, splits?: {method:string, amount:number}[], paymentReference?: string|null }} payment
 * NOTE: 'duitnow' (DuitNow QR) needs no special handling here — it's fully
 * paid up front like 'card'/'ewallet', just with a QR shown instead of a
 * card terminal; see Checkout.jsx for the QR rendering + reference capture.
 * @param {{id:string,name:string,pointsCost:number,discountAmount:number}|null} redeemedReward
 *   - the loyaltyRewards doc the cashier picked in CheckoutModal.jsx's
 *   "Redeem points" section, if any. Requires a selected customer (same
 *   requirement as paymentMethod:'credit') — checked here, not just in
 *   the UI, since this function is the actual enforcement point.
 * @returns {Promise<{ saleId: string, change: number, total: number, pointsAwarded: number, sale: object }>}
 */
export async function completeCheckout(payment, redeemedReward = null) {
  const session = Session.get();
  if (!session) throw new Error("No active session");
  const { lines, customerId, couponCode, subtotal } = Cart.getState();
  if (!lines.length) throw new Error("Cart is empty");

  const companyId = session.companyId;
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
  if (redeemedReward && !customerId) {
    throw new Error("Redeeming a reward requires a customer to be selected");
  }

  const companySnap = await getDoc(doc(db, "companies", companyId));
  const companyData = companySnap.data() || {};
  const companyTax = resolveCompanyTax(companyData);
  const allPromotions = await TenantDB.listDocs("promotions").catch(() => []);
  // Promotions (Phase B) reduce the TAXABLE amount, same as a cashier's
  // own per-line discount — see lib/promotions.js's header comment for
  // why `taxableLines` (not `lines`) is what gets taxed below, while
  // `subtotal`/`saleLines` still reflect the pre-promotion amounts so
  // the receipt can show "Subtotal" and "Promotion" as separate lines
  // rather than silently folding one into the other.
  const promoResult = computeApplicablePromotions(lines, allPromotions, couponCode, Cart.lineTotal);
  const taxableLines = linesWithPromotions(lines, promoResult.byLine, Cart.lineTotal);
  // SST-aware: each line is taxed by its own snapshotted taxCategory/
  // taxRateOverride (see cart.jsx's addItem/addWeighedItem and
  // taxEngine.js), not one flat company-wide rate applied to the whole
  // subtotal. `tax` is kept as the combined figure for every call site
  // that only ever needed one number (receipts' Total line, credit-limit
  // math); `taxBreakdown` is the new Sales-Tax-vs-Service-Tax split for
  // the Tax report and the itemised receipt line.
  const { salesTax, serviceTax, tax, byLine } = computeTax(taxableLines, companyTax, Cart.lineTotal);
  const totalBeforeRedemption = +(subtotal - promoResult.totalDiscount + tax).toFixed(2);
  // Loyalty redemption is a flat $ amount off the final total, applied
  // AFTER tax/promotions (not folded into the taxable base the way a
  // promotion is) — points are being spent like cash at the register,
  // not a price adjustment to the goods themselves, so unlike
  // linesWithPromotions() above there's no per-line proration here.
  // Capped at totalBeforeRedemption so a reward can never make a sale's
  // total negative.
  const redemptionDiscount = redeemedReward ? Math.min(Number(redeemedReward.discountAmount || 0), totalBeforeRedemption) : 0;
  const total = +(totalBeforeRedemption - redemptionDiscount).toFixed(2);
  const pointsPerCurrency = Number(companyData.loyalty?.pointsPerCurrency || 0);

  const productRefs = lines.map((l) => doc(db, "companies", companyId, "products", l.productId));
  const customerRef = customerId ? doc(db, "companies", companyId, "customers", customerId) : null;
  const saleRef = doc(TenantDB.companyCollection("sales"));
  const movementRefs = lines.map(() => doc(TenantDB.companyCollection("inventoryMovements")));
  // A short, typeable receipt number (R-000123) alongside the long
  // Firestore doc id — the printed/scanned receipt barcode encodes this,
  // since a cashier reading it off a jammed scanner or a customer calling
  // in about a return can actually say/type six digits, unlike a 20-char
  // auto-id. Kept as its own counters/sales doc (not "count existing
  // sales") so it stays correct even after refunds or deletions.
  const counterRef = TenantDB.companyDoc("counters", "sales");

  const saleLines = lines.map((l, i) => ({
    productId: l.productId, variantId: l.variantId || null, name: l.name,
    variantLabel: l.variantLabel || null, price: l.price, qty: l.qty,
    discountPct: l.discountPct || 0, lineTotal: Cart.lineTotal(l),
    taxCategory: l.taxCategory || "sales", taxRateOverride: l.taxRateOverride ?? null,
    taxRate: byLine[i].rate, taxAmount: byLine[i].amount,
    promoDiscount: promoResult.byLine[i] || 0,
  }));

  const result = await TenantDB.runTransaction(db, async (tx) => {
    // --- READS FIRST (Firestore transaction rule: all reads precede all writes) ---
    const productSnaps = await Promise.all(productRefs.map((ref) => tx.get(ref)));
    const customerSnap = customerRef ? await tx.get(customerRef) : null;
    const counterSnap = await tx.get(counterRef);
    const receiptNo = "R-" + String((counterSnap.exists() ? Number(counterSnap.data().value || 0) : 0) + 1).padStart(6, "0");

    if (payment.paymentMethod === "credit") {
      const c = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (!c) throw new Error("Selected customer no longer exists");
      const limit = Number(c.creditLimit || 0);
      const balance = Number(c.creditBalance || 0);
      if (balance + total > limit) {
        throw new Error(`Credit limit exceeded — ${(limit - balance).toFixed(2)} available for ${c.name}`);
      }
    }
    if (redeemedReward) {
      const c = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (!c) throw new Error("Selected customer no longer exists");
      // Checked against the customer's balance BEFORE this sale — a
      // customer can't spend points this same sale is about to earn
      // them (checkout.js's own points-award happens further below).
      const balance = Number(c.loyaltyPoints || 0);
      if (balance < redeemedReward.pointsCost) {
        throw new Error(`Not enough points to redeem "${redeemedReward.name}" — ${balance} available, ${redeemedReward.pointsCost} needed`);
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
      let newPoints = Number(c.loyaltyPoints || 0);
      if (pointsPerCurrency > 0) {
        pointsAwarded = Math.floor(total / pointsPerCurrency);
        newPoints += pointsAwarded;
      }
      if (redeemedReward) newPoints -= redeemedReward.pointsCost;
      if (newPoints !== Number(c.loyaltyPoints || 0)) patch.loyaltyPoints = Math.max(0, newPoints);
      if (payment.paymentMethod === "credit") {
        patch.creditBalance = Number(c.creditBalance || 0) + total;
      }
      if (Object.keys(patch).length) {
        patch.updatedAt = serverTimestamp();
        patch.updatedBy = session.uid;
        tx.update(customerRef, patch);
      }
    }

    tx.set(counterRef, { value: (counterSnap.exists() ? Number(counterSnap.data().value || 0) : 0) + 1, updatedAt: serverTimestamp() }, { merge: true });

    tx.set(saleRef, {
      companyId, branchId,
      customerId: customerId || null,
      cashierId: session.uid,
      cashierName: session.name,
      receiptNo,
      lines: saleLines,
      subtotal, tax, taxBreakdown: { salesTax, serviceTax },
      promotions: promoResult.applied, promoDiscount: promoResult.totalDiscount, couponCode: couponCode || null,
      redeemedReward: redeemedReward ? { id: redeemedReward.id, name: redeemedReward.name, pointsCost: redeemedReward.pointsCost, discountAmount: redemptionDiscount } : null,
      total,
      paymentMethod: payment.paymentMethod,
      amountTendered: payment.amountTendered ?? total,
      splits: payment.splits ?? null,
      paymentReference: payment.paymentReference ?? null,
      pointsAwarded,
      // 'not_required' until Settings > E-Invoice (LHDN) is enabled for
      // this company — see src/lib/einvoice.js / EINVOICE_SST_UPDATE.md.
      // A sale completes exactly as before whether or not e-Invoice is
      // configured; submission is a separate, retryable step, not part of
      // this transaction, since LHDN's API is an external network call
      // this atomic stock/loyalty/credit transaction should never block on.
      einvoiceStatus: companyData.einvoice?.enabled ? "pending" : "not_required",
      status: "completed",
      createdAt: serverTimestamp(),
      createdBy: session.uid,
    });

    return { total, pointsAwarded, receiptNo };
  });

  const change = payment.paymentMethod === "cash"
    ? +(Number(payment.amountTendered || 0) - result.total).toFixed(2)
    : 0;

  const sale = {
    id: saleRef.id, receiptNo: result.receiptNo, companyId, branchId, customerId: customerId || null,
    cashierName: session.name, lines: saleLines, subtotal, tax, taxBreakdown: { salesTax, serviceTax },
    promotions: promoResult.applied, promoDiscount: promoResult.totalDiscount, couponCode: couponCode || null,
    redeemedReward: redeemedReward ? { id: redeemedReward.id, name: redeemedReward.name, pointsCost: redeemedReward.pointsCost, discountAmount: redemptionDiscount } : null,
    total: result.total, paymentMethod: payment.paymentMethod,
    amountTendered: payment.amountTendered ?? result.total,
    paymentReference: payment.paymentReference ?? null, createdAt: Date.now(),
    einvoiceStatus: companyData.einvoice?.enabled ? "pending" : "not_required",
  };

  Cart.clear();
  return { saleId: saleRef.id, change, total: result.total, pointsAwarded: result.pointsAwarded, sale };
}

/** Voids/refunds a completed sale in full: marks it refunded, restocks every
 * line (variant-aware), and reverses any loyalty points/credit balance it
 * created. Used by Refunds.jsx. */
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

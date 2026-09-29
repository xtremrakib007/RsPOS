// cart.jsx — cart state for the active till transaction. Ported from
// src/js/pos/cart.js.
//
// Kept as a plain singleton (like Session/TenantDB), not React state,
// for the same reason session.jsx gives: nothing here can be a hook,
// since Pos.jsx / Checkout.jsx / Refunds.jsx all need synchronous
// access to "the current cart" outside of render (event handlers,
// checkout.js's completeCheckout()). useCart() below is the reactive
// React binding on top of it, same shape as useSession().
//
// The original's mid-project fix is kept: cart state mirrors into
// sessionStorage on every change and hydrates from it on load —
// sessionStorage (not localStorage) because this is a live, unsaved
// till transaction that should survive the ordinary pos -> checkout ->
// (back to) pos client-side route changes within one tab, but should
// NOT reappear days later after the tab/app was closed and a
// different session started. In this SPA, route changes don't
// actually tear down JS memory the way the original multi-page app's
// full navigations did — but the persistence is kept anyway, since a
// refresh mid-checkout (or a browser crash) should still not silently
// lose a live cart.
import { useEffect, useState } from "react";
import { basePriceFor, qtyBreaksOf, priceWithBreaks } from "./pricing.js";
import { unitLineId } from "./catalog.js";

const STORAGE_KEY = "rspos:activeCart";
const listeners = new Set();

function loadFromStorage() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { lines: [], customerId: null, couponCode: null, approvals: [], delivery: null };
    const parsed = JSON.parse(raw);
    return { lines: Array.isArray(parsed.lines) ? parsed.lines : [], customerId: parsed.customerId ?? null, couponCode: parsed.couponCode ?? null, approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [], delivery: parsed.delivery ?? null };
  } catch { return { lines: [], customerId: null, couponCode: null, approvals: [], delivery: null }; }
}

const initial = loadFromStorage();
// { productId, variantId, name, variantLabel, price, qty, discountPct,
//   unitId/unitName/unitFactor (carton/pack lines — variantId "u-<unitId>"),
//   basePrice + qtyBreaks (to reprice when qty changes), manualPrice }
let lines = initial.lines;
let customerId = initial.customerId;
let couponCode = initial.couponCode; // cashier-entered promo code, validated/applied at checkout — see lib/promotions.js
let approvals = initial.approvals; // manager approvals given during this sale (approvals.jsx), saved on the sale
let delivery = initial.delivery; // home delivery details for this sale ({ name, phone, address, date, note }), saved on the sale

function persist() {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ lines, customerId, couponCode, approvals, delivery })); } catch { /* storage unavailable — cart just won't survive a navigation, not fatal */ }
}

function notify() { persist(); listeners.forEach((fn) => fn(getState())); }

function lineKey(productId, variantId) { return `${productId}::${variantId || ""}`; }

/** Stock units a line takes: qty × units per pack. */
function baseQty(l) { return +(Number(l.qty || 0) * Number(l.unitFactor || 1)).toFixed(3); }

/** Re-applies quantity breaks after a qty change (not to a hand-set price). */
function reprice(l) {
  if (l.manualPrice || l.basePrice == null) return;
  l.price = priceWithBreaks(l.basePrice, l.qtyBreaks || [], l.qty);
}

function lineTotal(l) {
  const gross = l.price * l.qty;
  const discount = gross * ((l.discountPct || 0) / 100);
  return +(gross - discount).toFixed(2);
}

function getState() {
  const subtotal = lines.reduce((sum, l) => sum + lineTotal(l), 0);
  return { lines: [...lines], customerId, couponCode, approvals: [...approvals], delivery, subtotal };
}

export const Cart = {
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  getState,
  lineTotal,
  lineKey,
  baseQty,

  /** @param {object} product - the product doc (with .id)
   *  @param {object} [variant] - one entry from product.variants, if the
   *    caller already resolved which variant was picked/scanned
   *  @param {object} [customer] - the currently-selected customer doc, if
   *    any — passed through to resolveUnitPrice() so a wholesale-tier or
   *    negotiated-price customer gets their price from the first add,
   *    not just on a later reprice */
  addItem(product, qty = 1, variant = null, customer = null, opts = {}) {
    const unit = opts.unit || null;
    const variantId = unit ? unitLineId(unit) : (variant?.id || null);
    const key = lineKey(product.id, variantId);
    const existing = lines.find((l) => lineKey(l.productId, l.variantId) === key);
    if (existing) { existing.qty = +(existing.qty + qty).toFixed(3); reprice(existing); notify(); return; }
    const basePrice = basePriceFor({ product, variant, customer, unit });
    const line = {
      productId: product.id, variantId, name: product.name,
      variantLabel: unit ? `${unit.name} (${Number(unit.factor)} ${product.unit || "pcs"})` : (variant?.label || null),
      price: basePrice, qty, discountPct: 0,
      basePrice, qtyBreaks: unit ? [] : qtyBreaksOf(product),
      ...(unit ? { unitId: unit.id, unitName: unit.name, unitFactor: Number(unit.factor) } : {}),
      // Snapshotted at add-time, same reasoning as `price` above: a
      // company's SST rates or a product's tax category changing mid-sale
      // (or after this cart is held and resumed later) shouldn't silently
      // reprice a line already in the cart. See taxEngine.js for how these
      // two combine into an actual rate.
      taxCategory: product.taxCategory || "sales",
      taxRateOverride: product.taxRateOverride ?? null,
    };
    reprice(line);
    lines.push(line);
    notify();
  },
  /** Sets a line's price by hand (open-price item, or a price change a
   * manager approved) — quantity breaks no longer apply to it. */
  setPrice(productId, variantId, price, meta = {}) {
    const key = lineKey(productId, variantId);
    const l = lines.find((x) => lineKey(x.productId, x.variantId) === key);
    if (!l) return;
    l.price = +Number(price).toFixed(2);
    l.manualPrice = true;
    if (meta.approvedBy) l.priceApprovedBy = meta.approvedBy;
    if (meta.originalPrice != null) l.originalPrice = meta.originalPrice;
    notify();
  },
  /** Always pushes a NEW line, never merging into an existing one by
   * product/variant key — used for scanned weight-embedded barcodes,
   * where two scans of the same product are almost always two physically
   * different packs (different weight, possibly a pre-computed price
   * baked in), so silently summing their qty the way addItem() does for
   * ordinary rescans would blur that distinction on the receipt.
   * @param {object} product @param {number} qty @param {number} unitPrice
   *   - the effective per-unit price for THIS line only (may differ from
   *     product.price when the barcode encoded a pre-computed price)
   * @param {string} [label] - shown under the product name, e.g. "0.523kg" */
  addWeighedItem(product, qty, unitPrice, label = null) {
    lines.push({
      productId: product.id, variantId: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: product.name, variantLabel: label, price: unitPrice, qty, discountPct: 0,
      taxCategory: product.taxCategory || "sales",
      taxRateOverride: product.taxRateOverride ?? null,
    });
    notify();
  },
  /** Open-price item (vegetables, bread, "misc"): the cashier keys in
   * the price. Always its own line, like a weighed label. */
  addOpenPriceItem(product, price, label = null) {
    lines.push({
      productId: product.id, variantId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: product.name, variantLabel: label || null, price: +Number(price).toFixed(2), qty: 1, discountPct: 0,
      manualPrice: true, openPrice: true,
      taxCategory: product.taxCategory || "sales",
      taxRateOverride: product.taxRateOverride ?? null,
    });
    notify();
  },
  setQty(productId, variantId, qty) {
    const key = lineKey(productId, variantId);
    const l = lines.find((x) => lineKey(x.productId, x.variantId) === key);
    if (!l) return;
    if (qty <= 0) lines = lines.filter((x) => lineKey(x.productId, x.variantId) !== key);
    else { l.qty = qty; reprice(l); }
    notify();
  },
  setLineDiscount(productId, variantId, pct) {
    const key = lineKey(productId, variantId);
    const l = lines.find((x) => lineKey(x.productId, x.variantId) === key);
    if (l) { l.discountPct = Math.max(0, Math.min(100, pct)); notify(); }
  },
  removeItem(productId, variantId) {
    const key = lineKey(productId, variantId);
    lines = lines.filter((l) => lineKey(l.productId, l.variantId) !== key);
    notify();
  },
  setCustomer(id, repriceFn = null) {
    customerId = id;
    if (typeof repriceFn === "function") {
      lines = lines.map((l) => {
        if (l.manualPrice) return l;
        const newBase = repriceFn(l);
        if (newBase == null) return l;
        const next = { ...l, basePrice: newBase, price: newBase };
        reprice(next);
        return next;
      });
    }
    notify();
  },
  /** @param {string|null} code - what the cashier typed at checkout, or
   * null to clear it. Not validated here — lib/promotions.js's
   * computeApplicablePromotions() does that against the company's actual
   * promotions when the cart total is computed, same division of labor
   * as the rest of this module (Cart holds state, other libs interpret
   * it against company data Cart itself has no access to). */
  setCoupon(code) { couponCode = code || null; notify(); },
  /** Records a manager approval given during this sale. */
  addApproval(entry) { approvals = [...approvals, { ...entry, at: new Date().toISOString() }]; notify(); },
  setDelivery(d) { delivery = d || null; notify(); },
  clear() { lines = []; customerId = null; couponCode = null; approvals = []; delivery = null; notify(); },
  loadLines(newLines, custId = null) { lines = newLines; customerId = custId; couponCode = null; approvals = []; delivery = null; notify(); },
};

/** Reactive read: components that should re-render when the cart changes
 * use this instead of Cart.getState(). */
export function useCart() {
  const [state, setState] = useState(() => Cart.getState());
  useEffect(() => Cart.onChange(setState), []);
  return state;
}

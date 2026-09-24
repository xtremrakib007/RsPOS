// cart.js — cart state for the active till transaction. Held/parked sales
// (PRD "Hold / Resume Bill") are persisted separately via tenant-db so they
// survive a tab reload — see held-sales.js. This module is for the *current*
// unsaved cart, which is different: it has to survive the ordinary
// pos.html -> checkout.html -> (back to) pos.html hop, because those are
// three separate page loads of a plain multi-page app, not client-side
// route changes in an SPA — every one of them tears down and re-runs every
// JS module from scratch.
//
// This used to be plain in-memory (`let lines = []`) with a comment
// claiming it was "pure in-memory... nothing here touches Firestore," which
// was true but meant the cart could not survive the very navigation the POS
// flow depends on: clicking Checkout does `location.href =
// "/src/pages/checkout.html"` (pos-screen.js), a full page load that wipes
// whatever was in memory. checkout-screen.js's init() then correctly saw an
// empty cart and bounced straight back to pos.html — which looked exactly
// like "click Checkout, the page refreshes, and the cart is empty," because
// that is literally what was happening. Same bug in reverse on "Back to
// cart." Fixed by mirroring cart state into sessionStorage on every change
// and hydrating from it on load — sessionStorage (not localStorage) because
// this is a live, unsaved transaction that should NOT survive closing the
// tab/app and reappear days later on a different till; it only needs to
// survive the handful of same-tab page hops within one checkout attempt.
//
// Extended from the original vertical-slice version to support product
// variants (PRD "Product Variants": Size/Colour/Weight/Pack Size/Carton/Unit,
// each with its own barcode) — a line is now keyed by productId+variantId so
// the same base product can appear as separate lines per variant.
const STORAGE_KEY = "rspos:activeCart";
const listeners = new Set();

function loadFromStorage() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { lines: [], customerId: null };
    const parsed = JSON.parse(raw);
    return { lines: Array.isArray(parsed.lines) ? parsed.lines : [], customerId: parsed.customerId ?? null };
  } catch { return { lines: [], customerId: null }; }
}

const initial = loadFromStorage();
let lines = initial.lines; // { productId, variantId, name, variantLabel, price, qty, discountPct }
let customerId = initial.customerId;

function persist() {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ lines, customerId })); } catch { /* storage unavailable — cart just won't survive a navigation, not fatal */ }
}

function notify() { persist(); listeners.forEach((fn) => fn(getState())); }

function lineKey(productId, variantId) { return `${productId}::${variantId || ""}`; }

function lineTotal(l) {
  const gross = l.price * l.qty;
  const discount = gross * ((l.discountPct || 0) / 100);
  return +(gross - discount).toFixed(2);
}

function getState() {
  const subtotal = lines.reduce((sum, l) => sum + lineTotal(l), 0);
  return { lines: [...lines], customerId, subtotal };
}

export const Cart = {
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  getState,
  lineTotal,
  lineKey,

  /** @param {object} product - the product doc (with .id)
   *  @param {object} [variant] - one entry from product.variants, if the
   *    caller already resolved which variant was picked/scanned */
  addItem(product, qty = 1, variant = null) {
    const variantId = variant?.id || null;
    const key = lineKey(product.id, variantId);
    const existing = lines.find((l) => lineKey(l.productId, l.variantId) === key);
    if (existing) { existing.qty += qty; notify(); return; }
    const price = variant && variant.priceOverride != null ? Number(variant.priceOverride) : Number(product.price);
    lines.push({
      productId: product.id, variantId, name: product.name,
      variantLabel: variant?.label || null, price, qty, discountPct: 0,
    });
    notify();
  },
  setQty(productId, variantId, qty) {
    const key = lineKey(productId, variantId);
    const l = lines.find((x) => lineKey(x.productId, x.variantId) === key);
    if (!l) return;
    if (qty <= 0) lines = lines.filter((x) => lineKey(x.productId, x.variantId) !== key);
    else l.qty = qty;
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
  setCustomer(id) { customerId = id; notify(); },
  clear() { lines = []; customerId = null; notify(); },
  loadLines(newLines, custId = null) { lines = newLines; customerId = custId; notify(); },
};

// pricing.js — resolves the effective unit price for one cart line, given
// a product, an optional variant or selling unit (carton/pack), an
// optional selected customer and the quantity. Kept separate from
// cart.jsx for the same reason taxEngine.js is its own file: Pos.jsx,
// cart.jsx, and Quotations.jsx all need this to agree, and none of them
// should own it.
//
// Precedence, highest first:
//   1. Selling unit (carton/pack) line: the unit's price for the
//      customer's price level if set, else the unit's own price, else the
//      base price × units per pack. Quantity breaks don't apply.
//   2. Customer-specific negotiated price for this exact product
//      (customer.negotiatedPrices[productId], edited from Customers.jsx's
//      Pricing section) — a one-off deal, wins over every general rule.
//   3. The customer's price level (member / wholesale / dealer — set on
//      the customer, Customers.jsx): product.memberPrice /
//      wholesalePrice / dealerPrice. A blank level price falls through
//      to the ordinary price, never to 0.
//   4. The variant's own priceOverride, if one was picked.
//   5. product.price — the ordinary retail price.
// Then quantity breaks (product.qtyBreaks: [{ minQty, price }]) — "12 or
// more at RM x each" — lower the price when the line's quantity reaches
// a break and the break is cheaper than the price above.

export const PRICE_TIERS = [
  { value: "retail", label: "Retail" },
  { value: "member", label: "Member" },
  { value: "wholesale", label: "Wholesale" },
  { value: "dealer", label: "Dealer" },
];

const LEVEL_FIELD = { member: "memberPrice", wholesale: "wholesalePrice", dealer: "dealerPrice" };

const set = (v) => v != null && v !== "" && !Number.isNaN(Number(v));

/** Price before quantity breaks. */
export function basePriceFor({ product, variant = null, customer = null, unit = null }) {
  if (!product) return 0;
  const field = LEVEL_FIELD[customer?.priceTier];
  if (unit) {
    if (field && set(unit[field])) return Number(unit[field]);
    if (set(unit.price)) return Number(unit.price);
    return +(Number(product.price) * Number(unit.factor || 1)).toFixed(2);
  }
  const negotiated = customer?.negotiatedPrices?.[product.id];
  if (set(negotiated)) return Number(negotiated);
  if (field && set(product[field])) return Number(product[field]);
  if (variant && set(variant.priceOverride)) return Number(variant.priceOverride);
  return Number(product.price);
}

/** Quantity breaks as sorted [{ minQty, price }] (valid rows only). */
export function qtyBreaksOf(product) {
  return (product?.qtyBreaks || [])
    .map((b) => ({ minQty: Number(b.minQty), price: Number(b.price) }))
    .filter((b) => b.minQty > 1 && b.price >= 0)
    .sort((a, b) => a.minQty - b.minQty);
}

/** Applies quantity breaks to `base` for `qty`. */
export function priceWithBreaks(base, breaks, qty) {
  let price = Number(base);
  for (const b of breaks || []) {
    if (Number(qty) >= b.minQty - 1e-9 && b.price < price) price = b.price;
  }
  return price;
}

/** Final unit price for a line of `qty`. */
export function resolveUnitPrice({ product, variant = null, customer = null, unit = null, qty = 1 }) {
  const base = basePriceFor({ product, variant, customer, unit });
  if (unit) return base;
  return priceWithBreaks(base, qtyBreaksOf(product), qty);
}

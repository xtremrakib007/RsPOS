// pricing.js — resolves the effective unit price for one cart line, given
// a product, an optional variant, and an optional selected customer. Kept
// separate from cart.jsx for the same reason taxEngine.js is its own
// file: Pos.jsx, cart.jsx, and Quotations.jsx all need this to agree, and
// none of them should own it.
//
// Precedence, highest first:
//   1. Customer-specific negotiated price for this exact product
//      (customer.negotiatedPrices[productId], edited from Customers.jsx's
//      Pricing section) — a one-off deal, wins over every general rule.
//   2. The wholesale price tier (product.wholesalePrice, set on
//      Products.jsx), if this customer is tagged priceTier:'wholesale'
//      AND the product has one set. A product with no wholesalePrice set
//      falls through to its ordinary retail price even for a wholesale
//      customer, rather than treating "not set" as "wholesale price is 0."
//   3. The variant's own priceOverride, if one was picked (pre-existing
//      behavior kept as-is — a variant's own price was already a form of
//      per-SKU override before this file existed).
//   4. product.price — the ordinary retail price, same as before any of
//      this existed.
export function resolveUnitPrice({ product, variant = null, customer = null }) {
  if (!product) return 0;
  const negotiated = customer?.negotiatedPrices?.[product.id];
  if (negotiated != null && negotiated !== "") return Number(negotiated);
  if (customer?.priceTier === "wholesale" && product.wholesalePrice != null && product.wholesalePrice !== "") {
    return Number(product.wholesalePrice);
  }
  if (variant && variant.priceOverride != null) return Number(variant.priceOverride);
  return Number(product.price);
}

export const PRICE_TIERS = [
  { value: "retail", label: "Retail" },
  { value: "wholesale", label: "Wholesale" },
];

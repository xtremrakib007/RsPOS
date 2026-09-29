import { defaultTaxProfile, marketFor } from "./marketConfig.js";

// taxEngine.js — SST-aware tax calculation, shared between the live cart
// total (Pos.jsx), the checkout transaction (checkout.js), Quotations.jsx,
// and print.js's receipt/quotation rendering — every place that needs a
// tax figure has to agree with what checkout.js will actually charge, so
// this is the one function all of them call rather than each computing
// its own. Pure logic, no Firestore/DOM — same shape as cart.jsx's
// lineTotal().
//
// Malaysia's SST is two separate taxes, not one flat rate: Sales Tax
// (goods) and Service Tax (services), each with its own registration
// threshold and its own rate, set in Settings > Company profile as
// `salesTaxRate` / `serviceTaxRate`. Before this file existed, checkout.js
// applied one company-wide `taxRate` to the whole subtotal — meaning a
// product's existing `taxRateOverride` field (Products.jsx has had a
// "Tax % (blank = company default)" input since the original conversion)
// was captured on every product but never actually read at checkout. That
// gap is what this file closes.
//
// Every line falls into exactly one category (Products.jsx's new
// `taxCategory` field, defaulting to "sales" for products created before
// this existed):
//   'sales'   - taxed at the company's Sales Tax rate (the default — most
//               of what a goods-trading business like Sairah Trading sells)
//   'service' - taxed at the company's Service Tax rate
//   'exempt'  - zero tax, regardless of either configured rate
//
// A product's own `taxRateOverride` — already existed, now actually wired
// in — wins over whichever category rate would otherwise apply, for the
// one-off case (this one SKU is taxed differently from the rest of its
// category) rather than needing a whole new category just for that. Which
// report bucket (Sales Tax vs Service Tax) an overridden line's amount is
// attributed to still follows its `taxCategory` ('service' -> Service Tax
// bucket, anything else, including 'exempt' with an explicit override set
// — a deliberately unusual combination — -> Sales Tax bucket). This only
// affects which line of the tax report the money is grouped under, never
// the amount charged.

/** @param {{taxCategory?: string, taxRateOverride?: number|string|null}} line
 *  @param {{salesTaxRate?: number, serviceTaxRate?: number}} companyTax
 *  @returns {number} the effective tax rate (%) for this one line */
export function lineTaxRate(line, companyTax) {
  if (line.taxRateOverride != null && line.taxRateOverride !== "") {
    return Number(line.taxRateOverride);
  }
  const category = line.taxCategory || "sales";
  if (category === "exempt") return 0;
  if (category === "service") return Number(companyTax?.serviceTaxRate || 0);
  return Number(companyTax?.salesTaxRate || 0);
}

/** @param {object[]} lines - anything shaped like Cart.getState().lines:
 *    each item needs productId/taxCategory/taxRateOverride plus whatever
 *    lineTotalFn needs (price/qty/discountPct)
 *  @param {{salesTaxRate?: number, serviceTaxRate?: number}} companyTax
 *  @param {(line:object) => number} lineTotalFn - Cart.lineTotal, passed
 *    in rather than imported here, so this file has no dependency on
 *    cart.jsx and stays reusable for non-cart line arrays (a quotation's
 *    saved `lines`, which are the same shape but not a live Cart)
 *  @returns {{ salesTax: number, serviceTax: number, tax: number,
 *    byLine: {lineIndex: number, rate: number, amount: number}[] }}
 */
export function computeTax(lines, companyTax, lineTotalFn) {
  let salesTax = 0;
  let serviceTax = 0;
  const byLine = lines.map((l, i) => {
    const rate = lineTaxRate(l, companyTax);
    const amount = rate > 0 ? +(lineTotalFn(l) * (rate / 100)).toFixed(2) : 0;
    if (amount > 0) {
      if ((l.taxCategory || "sales") === "service") serviceTax += amount;
      else salesTax += amount;
    }
    return { lineIndex: i, rate, amount };
  });
  salesTax = +salesTax.toFixed(2);
  serviceTax = +serviceTax.toFixed(2);
  return { salesTax, serviceTax, tax: +(salesTax + serviceTax).toFixed(2), byLine };
}

export const TAX_CATEGORIES = [
  { value: "sales", label: "Sales tax / VAT / GST" },
  { value: "service", label: "Service tax" },
  { value: "exempt", label: "Exempt / zero-rated" },
];

/** Company doc may still only have the legacy single `taxRate` field
 * (any company created before this update). Reads either shape and
 * always returns the two-rate form, so every caller can ignore the
 * migration — a legacy `taxRate` becomes the Sales Tax rate (the more
 * common case for a goods-trading company) with Service Tax defaulting
 * to 0 until an owner sets it explicitly in Settings. */
export function resolveCompanyTax(companyData) {
  const c = companyData || {};
  if (c.salesTaxRate != null || c.serviceTaxRate != null) {
    return { salesTaxRate: Number(c.salesTaxRate || 0), serviceTaxRate: Number(c.serviceTaxRate || 0) };
  }
  const defaults = defaultTaxProfile(c);
  if (defaults.vatRate != null) return { salesTaxRate: Number(defaults.vatRate || 0), serviceTaxRate: 0 };
  if (defaults.salesTaxRate != null) return { salesTaxRate: Number(defaults.salesTaxRate || 0), serviceTaxRate: 0 };
  // India GST needs state-specific CGST/SGST/IGST logic. Keep the merchant's
  // market mode explicit rather than silently applying Malaysian SST.
  return { salesTaxRate: Number(c.gstRate || c.taxRate || 0), serviceTaxRate: 0 };
}

export function taxCategoriesForCountry(country) {
  const mode = marketFor(country).taxMode;
  if (mode === "gst") return [
    { value: "sales", label: "GST taxable" },
    { value: "exempt", label: "GST exempt / zero-rated" },
  ];
  if (mode === "vat") return [
    { value: "sales", label: "VAT taxable" },
    { value: "exempt", label: "VAT exempt / zero-rated" },
  ];
  if (mode === "sales_tax") return [
    { value: "sales", label: "Sales tax taxable" },
    { value: "exempt", label: "Exempt / zero-rated" },
  ];
  return TAX_CATEGORIES;
}

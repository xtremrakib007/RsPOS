// catalog.js — barcode lookup across everything a product can be scanned
// by: its main barcode, extra barcodes (same item, other suppliers / old
// packaging), each variant's barcode, and each selling unit's barcode
// (the carton or pack barcode, which sells that pack at its own price).

/** Barcodes match exactly, or as EAN-13/UPC-A with/without a leading 0. */
export function sameBarcode(stored, scanned) {
  if (!stored || !scanned) return false;
  if (stored === scanned) return true;
  return /^\d{12,13}$/.test(stored) && /^\d{12,13}$/.test(scanned)
    && stored.padStart(13, "0") === scanned.padStart(13, "0");
}

/** Selling units that can be sold at the till (carton, pack…), each
 * { id, name, factor, barcode, price, … }. */
export function sellUnits(product) {
  return (product?.unitConversions || []).filter((u) => u.sell && u.id && Number(u.factor) > 1);
}

/** Every barcode a product answers to. */
export function barcodesOf(product) {
  return [
    product.barcode,
    ...(product.altBarcodes || []),
    ...(product.variants || []).map((v) => v.barcode),
    ...(product.unitConversions || []).map((u) => u.barcode),
  ].filter(Boolean);
}

/** { product, variant, unit } for a scanned code, or null. */
export function findByBarcode(products, code) {
  if (!code) return null;
  for (const p of products) {
    if (sameBarcode(p.barcode, code) || (p.altBarcodes || []).some((b) => sameBarcode(b, code))) {
      return { product: p, variant: null, unit: null };
    }
    const v = (p.variants || []).find((x) => sameBarcode(x.barcode, code));
    if (v) return { product: p, variant: v, unit: null };
    const u = sellUnits(p).find((x) => sameBarcode(x.barcode, code));
    if (u) return { product: p, variant: null, unit: u };
  }
  return null;
}

/** Another product (not `excludeId`) already using `code`. */
export function barcodeOwner(products, code, excludeId) {
  if (!code) return null;
  return products.find((p) => p.id !== excludeId && barcodesOf(p).some((b) => sameBarcode(b, code))) || null;
}

/** Cart-line key part for a selling unit (kept in variantId so every
 * existing "same product + variant = same line" rule keeps working). */
export const UNIT_PREFIX = "u-";
export function unitLineId(unit) { return `${UNIT_PREFIX}${unit.id}`; }
export function isUnitLineId(id) { return typeof id === "string" && id.startsWith(UNIT_PREFIX); }

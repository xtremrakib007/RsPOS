// barcodeGen.js — deterministic auto-generated barcodes for products that
// don't have one set. Used by BarcodeLabels.jsx so "Print labels" always
// works instead of being blocked on a missing barcode/SKU.
//
// Generates a valid-checksum EAN-13 code under the "20"–"29" prefix range,
// which GS1 reserves for internal/in-store use (restricted circulation —
// never allocated to real registered products), so these never collide
// with a genuine manufacturer barcode scanned in from a supplier. The code
// is derived from the product's own Firestore doc id, so re-generating for
// the same product (without saving) reproduces the same value.

function digitsFromId(id, len) {
  let h = 0;
  const s = String(id || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  let out = String(h);
  while (out.length < len) out = "0" + out;
  return out.slice(-len);
}

function ean13CheckDigit(digits12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits12[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const mod = sum % 10;
  return mod === 0 ? 0 : 10 - mod;
}

/** Returns a 13-digit EAN-13 barcode string for a product, generated from
 * its doc id (falls back to name+random if the product has no id yet). */
export function generateBarcode(product) {
  const seed = product?.id || `${product?.name || "item"}-${Date.now()}-${Math.random()}`;
  const base = "20" + digitsFromId(seed, 10); // "20" internal-use prefix + 10 digits = 12
  return base + ean13CheckDigit(base);
}

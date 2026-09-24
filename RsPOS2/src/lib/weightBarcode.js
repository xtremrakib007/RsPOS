// weightBarcode.js — decodes GS1-style "variable measure" barcodes used at
// deli/meat/produce counters, where the barcode itself carries a PLU code
// plus a weight or a pre-computed price instead of pointing at one fixed
// catalog barcode the way a normal packaged product does.
//
// HONESTY NOTE: there is no single universal layout — different scale/
// label-printer brands and different countries' GS1 member organizations
// assign the "restricted circulation" prefix range (commonly 20-29 or 02)
// differently, and some encode weight in grams while others encode a
// pre-computed price in cents. Rather than hard-coding one convention,
// this reads a small format spec (prefix list, digit widths, value mode)
// that a company sets once in Settings → Hardware → Barcode Scanner to
// match whatever their scale/label printer already produces — the same
// "configurable preset, not a hard-coded brand" approach lib/scale.js
// takes for scale protocols.
//
// Layout assumed once a prefix matches (typical EAN-13 variable-measure
// shape): [prefix][PLU digits][value digits][check digit], totalling 13
// digits. Example with the common 2/5/5 split: "20" + "04011" + "01234" +
// "6" -> PLU 04011, value 01234.

export const WEIGHT_BARCODE_PRESETS = {
  "plu5-weight5-grams": {
    label: "2-digit prefix + 5-digit PLU + 5-digit weight in grams (most common)",
    prefixDigits: 2, pluDigits: 5, valueDigits: 5, mode: "weight-grams", valueDecimals: 0,
  },
  "plu5-price5-cents": {
    label: "2-digit prefix + 5-digit PLU + 5-digit price in cents (pre-priced deli labels)",
    prefixDigits: 2, pluDigits: 5, valueDigits: 5, mode: "price-cents", valueDecimals: 0,
  },
  // 2 + 4 + 1 + 5 + 1 = 13. The extra digit after the PLU is the
  // weight/price verification digit many European/Asian scales insert;
  // it's skipped on decode and written as "0" on encode.
  "plu4-weight5-grams": {
    label: "2-digit prefix + 4-digit PLU + 1 verification digit + 5-digit weight in grams",
    prefixDigits: 2, pluDigits: 4, skipDigits: 1, valueDigits: 5, mode: "weight-grams", valueDecimals: 0,
  },
  "plu4-price5-cents": {
    label: "2-digit prefix + 4-digit PLU + 1 verification digit + 5-digit price in cents",
    prefixDigits: 2, pluDigits: 4, skipDigits: 1, valueDigits: 5, mode: "price-cents", valueDecimals: 0,
  },
};

/** True if `code` starts with one of the configured prefixes AND is a
 * plausible length for the chosen preset (prefix + PLU + value + 1 check
 * digit) — cheap enough to run on every scan before trying the normal
 * catalog-barcode lookup. */
export function looksLikeWeightBarcode(code, cfg) {
  if (!cfg?.enabled || !code) return false;
  const preset = WEIGHT_BARCODE_PRESETS[cfg.preset] || WEIGHT_BARCODE_PRESETS["plu5-weight5-grams"];
  const prefixes = (cfg.prefixes && cfg.prefixes.length ? cfg.prefixes : ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29"]);
  const totalLen = preset.prefixDigits + preset.pluDigits + (preset.skipDigits || 0) + preset.valueDigits + 1;
  if (!/^\d+$/.test(code) || code.length !== totalLen) return false;
  return prefixes.some((p) => code.startsWith(p));
}

/** Decodes a code already confirmed by looksLikeWeightBarcode(). Returns
 * { pluCode, mode, grams?, priceCents? } or null if the digits don't
 * parse cleanly. Does NOT validate the EAN-13 check digit — POS scanners
 * already guarantee a clean read, and rejecting on a checksum mismatch
 * would just turn a label-printer rounding quirk into a hard failure at
 * the till, which manual entry can always fall back on anyway. */
export function decodeWeightBarcode(code, cfg) {
  const preset = WEIGHT_BARCODE_PRESETS[cfg.preset] || WEIGHT_BARCODE_PRESETS["plu5-weight5-grams"];
  let i = preset.prefixDigits;
  const pluCode = code.slice(i, i + preset.pluDigits);
  i += preset.pluDigits + (preset.skipDigits || 0);
  const valueRaw = code.slice(i, i + preset.valueDigits);
  const value = parseInt(valueRaw, 10);
  if (!pluCode || Number.isNaN(value)) return null;
  const divisor = 10 ** (preset.valueDecimals || 0);
  if (preset.mode === "price-cents") {
    return { pluCode, mode: "price-cents", priceCents: value / divisor };
  }
  return { pluCode, mode: "weight-grams", grams: value / divisor };
}

/** Standard EAN-13 / UPC check digit for the first 12 digits. */
export function ean13CheckDigit(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

/** True when a 13-digit code carries a correct EAN-13 check digit. */
export function isValidEan13(code) {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === code[12];
}

/** Builds a printable weight-embedded code (for the "Print weighed label"
 * action) from a PLU + weight in grams, using the same preset/prefix so
 * whatever gets printed here decodes correctly later — at this till or
 * any other scanner, since the result is a valid EAN-13 with a real
 * check digit. */
export function encodeWeightBarcode(pluCode, grams, cfg) {
  const preset = WEIGHT_BARCODE_PRESETS[cfg.preset] || WEIGHT_BARCODE_PRESETS["plu5-weight5-grams"];
  const prefix = (cfg.prefixes && cfg.prefixes[0]) || "20";
  const plu = String(pluCode).padStart(preset.pluDigits, "0").slice(-preset.pluDigits);
  const divisor = 10 ** (preset.valueDecimals || 0);
  const value = Math.round(grams * divisor);
  const valueStr = String(value).padStart(preset.valueDigits, "0").slice(-preset.valueDigits);
  const skip = "0".repeat(preset.skipDigits || 0);
  const body = `${prefix}${plu}${skip}${valueStr}`;
  return body.length === 12 ? body + ean13CheckDigit(body) : body + "0";
}

// rounding.js — Malaysia's cash rounding mechanism (Bank Negara, since
// 2008): with no 1-sen coins in use, a bill paid in CASH is rounded to the
// nearest 5 sen — .01/.02 down to .00, .03/.04 up to .05, .06/.07 down to
// .05, .08/.09 up to .10. Card, e-wallet, DuitNow and credit sales are
// charged to the exact sen. The difference is shown on the receipt as
// "Rounding Adj." and stored on the sale as `roundingAdj`.

/** Nearest 5 sen. */
export function roundCash(amount) {
  const cents = Math.round((Number(amount) || 0) * 100);
  return Math.round(cents / 5) * 5 / 100;
}

/** Whether a company rounds cash bills (on by default for MYR). */
export function cashRoundingOn(company = {}) {
  if (company.cashRounding === false) return false;
  return (company.currency || "MYR") === "MYR";
}

/** { total, roundingAdj } for a bill of `total` paid by `method`. */
export function applyCashRounding(total, method, enabled) {
  if (!enabled || method !== "cash") return { total: +Number(total).toFixed(2), roundingAdj: 0 };
  const rounded = roundCash(total);
  return { total: rounded, roundingAdj: +(rounded - total).toFixed(2) };
}

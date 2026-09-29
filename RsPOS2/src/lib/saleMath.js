// saleMath.js — money arithmetic on a sale document that knows about
// partial refunds. A sale stays status "completed" while some of it has
// been refunded, carrying:
//   refundedQty:      number[]   refunded quantity per line index
//   refundedTotal:    number     money handed back so far
//   refundedByMethod: {method: amount}  how that money went back
//   refundedPoints:   number     earned loyalty points already reversed
//   refunds:          [{ at, byName, lines:[{index, qty, amount}], amount,
//                        byMethod, cashSessionId, reason }]
// and only becomes "refunded" once every unit is back. Reports, the
// dashboard and cash-up read sales through these helpers so a partly
// refunded sale counts at its net value everywhere.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** What the customer paid, per payment method (gross, before refunds). */
export function paidByMethod(sale) {
  if (sale.paymentMethod === "split" && Array.isArray(sale.splits)) {
    const out = {};
    for (const sp of sale.splits) out[sp.method] = r2((out[sp.method] || 0) + Number(sp.amount || 0));
    return out;
  }
  return { [sale.paymentMethod || "cash"]: r2(sale.total) };
}

/** Paid per method, net of refunds. A sale fully refunded the old way
 * (status "refunded", no refund breakdown) nets to nothing. */
export function netByMethod(sale) {
  if (sale.status === "refunded") return {};
  const paid = paidByMethod(sale);
  const back = sale.refundedByMethod || {};
  const out = {};
  for (const [m, v] of Object.entries(paid)) out[m] = r2(v - Number(back[m] || 0));
  return out;
}

/** The sale's value after refunds (0 once fully refunded). */
export function saleNet(sale) {
  if (sale.status === "refunded") return 0;
  return r2(Number(sale.total || 0) - Number(sale.refundedTotal || 0));
}

/** Money refunded on this sale so far (the whole total for a sale
 * refunded before partial refunds existed). */
export function saleRefunded(sale) {
  if (sale.status === "refunded" && !sale.refundedTotal) return r2(sale.total);
  return r2(sale.refundedTotal || 0);
}

/** Money of `method` refunded from this sale while `sessionId` was the
 * till doing the refund — used by cash-up so a refund in the same session
 * lowers that session's expected cash (a refund from a later session is a
 * cash-out on that later drawer instead). */
export function refundedInSession(sale, method, sessionId) {
  return r2((sale.refunds || [])
    .filter((r) => r.cashSessionId && r.cashSessionId === sessionId)
    .reduce((sum, r) => sum + Number(r.byMethod?.[method] || 0), 0));
}

/** Per-line refund info: how many units are left to refund and what one
 * unit is worth. A unit's worth includes its share of promotions, tax and
 * any points discount on the sale, so refunding every unit adds up to
 * exactly what the customer paid. */
export function refundableLines(sale) {
  const lines = sale.lines || [];
  const lineNet = lines.map((l) => {
    const base = Number(l.lineTotal ?? (Number(l.price || 0) * Number(l.qty || 0)));
    return Math.max(0, base - Number(l.promoDiscount || 0) + Number(l.taxAmount || 0));
  });
  const sumNet = lineNet.reduce((a, b) => a + b, 0);
  const factor = sumNet > 0 ? Number(sale.total || 0) / sumNet : 0;
  const done = sale.refundedQty || [];
  return lines.map((l, index) => {
    const qty = Number(l.qty || 0);
    const remaining = Math.max(0, +(qty - Number(done[index] || 0)).toFixed(3));
    return { index, line: l, qty, remaining, unitValue: qty > 0 ? (lineNet[index] * factor) / qty : 0 };
  });
}

/** True when every unit of every line has been refunded. */
export function isFullyRefunded(sale, extraQty = []) {
  return refundableLines(sale).every((r) => r.remaining - Number(extraQty[r.index] || 0) <= 1e-9);
}

/**
 * Works out a refund of `selections` ([{index, qty}]) against a sale.
 * Returns { lines:[{index, qty, amount}], amount, byMethod, closesSale,
 * pointsToReverse, pointsToRestore } or throws on an invalid selection.
 * The last refund of a sale always takes exactly what's left, so rounding
 * never leaves a cent behind.
 */
export function planRefund(sale, selections) {
  if (sale.status !== "completed") throw new Error(`Sale is already ${sale.status}`);
  const info = refundableLines(sale);
  const extra = [];
  const lines = [];
  for (const sel of selections || []) {
    const row = info[sel.index];
    const qty = +Number(sel.qty || 0).toFixed(3);
    if (!row || qty <= 0) continue;
    if (qty - row.remaining > 1e-9) throw new Error(`Only ${row.remaining} of ${row.line.name} left to refund.`);
    extra[sel.index] = (extra[sel.index] || 0) + qty;
    lines.push({ index: sel.index, qty, amount: r2(row.unitValue * qty) });
  }
  if (!lines.length) throw new Error("Choose at least one item to refund.");

  const closesSale = isFullyRefunded(sale, extra);
  const remainingMoney = saleNet(sale);
  let amount = closesSale ? remainingMoney : Math.min(remainingMoney, r2(lines.reduce((s, l) => s + l.amount, 0)));
  amount = r2(amount);

  // Split the money back across payment methods in proportion to what's
  // still unrefunded on each; the closing refund takes each exactly.
  const net = netByMethod(sale);
  const methods = Object.keys(net).filter((m) => net[m] > 0);
  const byMethod = {};
  if (closesSale) {
    for (const m of methods) byMethod[m] = net[m];
  } else {
    const netSum = methods.reduce((s, m) => s + net[m], 0);
    let allotted = 0;
    methods.forEach((m, i) => {
      const share = i === methods.length - 1 ? r2(amount - allotted) : r2((amount * net[m]) / netSum);
      byMethod[m] = Math.min(net[m], share);
      allotted = r2(allotted + byMethod[m]);
    });
  }

  // A sale paid in rounded cash gets its cash back in 5-sen steps too
  // (the closing refund already lands on a rounded amount).
  if (!closesSale && sale.roundingAdj != null && byMethod.cash) {
    const rounded = Math.min(net.cash, Math.round(Math.round(byMethod.cash * 100) / 5) * 5 / 100);
    amount = r2(amount + rounded - byMethod.cash);
    byMethod.cash = rounded;
  }

  const earned = Number(sale.pointsAwarded || 0);
  const alreadyReversed = Number(sale.refundedPoints || 0);
  const pointsToReverse = closesSale
    ? Math.max(0, earned - alreadyReversed)
    : Math.min(earned - alreadyReversed, Math.floor((earned * amount) / Math.max(0.01, Number(sale.total || 0))));
  // Points spent on a reward come back only when the whole sale is refunded
  // (a reward can't be split), never on a partial refund.
  const pointsToRestore = closesSale ? Number(sale.redeemedReward?.pointsCost || 0) : 0;

  return { lines, amount, byMethod, closesSale, pointsToReverse: Math.max(0, pointsToReverse), pointsToRestore };
}

/** Quantity still sold on line `index` after refunds. */
export function netQty(sale, index) {
  if (sale.status === "refunded") return 0;
  const l = (sale.lines || [])[index];
  return Math.max(0, +(Number(l?.qty || 0) - Number((sale.refundedQty || [])[index] || 0)).toFixed(3));
}

/** Pre-tax sales value after refunds (subtotal scaled by what's left). */
export function netSubtotal(sale) {
  const total = Number(sale.total || 0);
  if (sale.status === "refunded") return 0;
  if (!sale.refundedTotal || total <= 0) return Number(sale.subtotal || 0);
  return r2(Number(sale.subtotal || 0) * (saleNet(sale) / total));
}

/** Cost of goods for the units still sold. Uses the unit cost recorded on
 * the sale at checkout; older sales fall back to today's cost price. */
export function netCost(sale, costByProduct = {}) {
  return (sale.lines || []).reduce((sum, l, i) => {
    const unit = l.unitCost != null ? Number(l.unitCost) : Number(costByProduct[l.productId] || 0);
    return sum + unit * netQty(sale, i);
  }, 0);
}

/** Every refund on a sale as { at, amount, byMethod } — including a sale
 * fully refunded before refund history existed. */
export function refundEvents(sale) {
  if (Array.isArray(sale.refunds) && sale.refunds.length) return sale.refunds;
  if (sale.status === "refunded") return [{ at: sale.refundedAt || sale.createdAt, amount: Number(sale.total || 0), byMethod: paidByMethod(sale) }];
  return [];
}

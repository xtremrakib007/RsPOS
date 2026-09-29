// expiry.js — how much of each received batch is probably still on the
// shelf, and which of it is expired or expiring soon.
//
// Sales don't pick a batch (a cashier scans the barcode, not the lot), so a
// batch's remaining quantity is ESTIMATED first-in-first-out: the stock a
// branch has now is taken to be the most recently received batches, and
// older batches are assumed sold first. That's how a shelf is worked
// (oldest to the front) and it's what shows which old stock may still be
// sitting there. Written-off quantities come off the batch first.
import { branchTotal } from "./stock.js";

const DAY = 86400000;
const ms = (v) => (v?.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);

/** Batches with `estLeft` (units probably still in stock), `daysLeft` to
 * expiry (negative = expired) and `status`: expired | soon | ok | none. */
export function estimateBatches(batches, products, homeId, warnDays = 30, now = Date.now()) {
  const byProduct = new Map(products.map((p) => [p.id, p]));
  const groups = new Map();
  batches.forEach((b) => {
    const key = `${b.productId}|${b.branchId || homeId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  });
  const out = [];
  groups.forEach((list) => {
    const p = byProduct.get(list[0].productId);
    let onHand = p ? Math.max(0, branchTotal(p, list[0].branchId || homeId, homeId)) : 0;
    // newest received first: they hold today's stock
    [...list].sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).forEach((b) => {
      const received = Math.max(0, Number(b.qtyReceived || 0) - Number(b.writtenOff || 0));
      const estLeft = Math.min(received, onHand);
      onHand -= estLeft;
      const exp = b.expiryDate ? new Date(b.expiryDate + "T23:59:59").getTime() : null;
      const daysLeft = exp == null ? null : Math.floor((exp - now) / DAY);
      const status = exp == null ? "none" : daysLeft < 0 ? "expired" : daysLeft <= warnDays ? "soon" : "ok";
      out.push({ ...b, estLeft: +estLeft.toFixed(3), daysLeft, status, costPrice: Number(b.costPrice || p?.costPrice || 0), product: p || null });
    });
  });
  return out.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}

/** Only what needs attention: stock left in batches expired or expiring. */
export function expiryAlerts(estimated) {
  return estimated.filter((b) => b.estLeft > 0 && (b.status === "expired" || b.status === "soon"));
}

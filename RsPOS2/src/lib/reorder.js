// reorder.js — what to order, per branch.
//
// A product (or each variant) is suggested when its stock at the branch is
// at or below its minimum, or when at the current selling rate it will run
// out within `leadDays`. It's ordered up to its "order up to" level if set,
// otherwise enough for `coverDays` of sales (at least twice the minimum).
import { branchQty } from "./stock.js";
import { netQty } from "./saleMath.js";

const ms = (v) => (v?.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);

/** Units sold per product/variant at a branch over the given sales. */
export function unitsSold(sales, branchId) {
  const sold = new Map();
  sales.forEach((s) => {
    if (branchId && s.branchId && s.branchId !== branchId) return;
    (s.lines || []).forEach((l, i) => {
      const units = netQty(s, i) * Number(l.unitFactor || 1);
      if (!(units > 0)) return;
      const variantId = /^(wb|u|op)-/.test(String(l.variantId || "")) ? null : (l.variantId || null);
      const key = `${l.productId}|${variantId || ""}`;
      sold.set(key, (sold.get(key) || 0) + units);
    });
  });
  return sold;
}

export function suggestReorder({ products, sales, branchId, homeId, days = 30, coverDays = 14, leadDays = 7, now = Date.now() }) {
  const recent = sales.filter((s) => ms(s.createdAt) >= now - days * 86400000);
  const sold = unitsSold(recent, branchId);
  const out = [];
  products.forEach((p) => {
    if (p.active === false || p.openPrice) return;
    const holders = p.variants?.length ? p.variants.map((v) => ({ variant: v })) : [{ variant: null }];
    holders.forEach(({ variant }) => {
      const qty = branchQty(p, branchId, homeId, variant?.id || null);
      const min = Number(p.reorderLevel || 0);
      const max = Number(p.maxStock || 0);
      const perDay = (sold.get(`${p.id}|${variant?.id || ""}`) || 0) / days;
      const daysLeft = perDay > 0 ? qty / perDay : Infinity;
      const low = qty <= min && (min > 0 || perDay > 0 || max > 0);
      if (!low && !(daysLeft < leadDays)) return;
      const target = max > 0 ? max : Math.max(min * 2, Math.ceil(perDay * coverDays), min + 1);
      let suggest = Math.ceil(Math.max(0, target - qty));
      // Round up to whole cartons/packs when the product is bought that way.
      const pack = (p.unitConversions || []).filter((u) => Number(u.factor) > 1).sort((a, b) => b.factor - a.factor)[0];
      if (pack && p.orderInPacks) suggest = Math.ceil(suggest / pack.factor) * pack.factor;
      if (!(suggest > 0)) return;
      out.push({
        product: p, variant, supplierId: p.supplierId || "", qty, min, max, perDay: Math.round(perDay * 100) / 100,
        daysLeft: Number.isFinite(daysLeft) ? Math.floor(daysLeft) : null, suggest, pack: pack || null, unitCost: Number(p.costPrice || 0),
      });
    });
  });
  return out.sort((a, b) => (a.daysLeft ?? -1) - (b.daysLeft ?? -1));
}

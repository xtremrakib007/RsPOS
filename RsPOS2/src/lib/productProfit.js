// productProfit.js — profit per product over a set of sales, after refunds.
// Revenue per line is its pre-tax value after line discounts and promotion
// discounts, scaled by the quantity still sold; cost uses the unit cost
// recorded on the sale at checkout (older sales: today's cost price).
import { netQty } from "./saleMath.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function profitByProduct(sales, products = []) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows = new Map();
  sales.forEach((s) => {
    if (s.status === "refunded") return;
    (s.lines || []).forEach((l, i) => {
      const sold = netQty(s, i);
      const qty = Number(l.qty || 0);
      if (!(sold > 0) || !(qty > 0)) return;
      const share = sold / qty;
      const revenue = (Number(l.lineTotal ?? l.price * qty) - Number(l.promoDiscount || 0)) * share;
      const p = byId.get(l.productId);
      const unitCost = l.unitCost != null ? Number(l.unitCost) : Number(p?.costPrice || 0) * Number(l.unitFactor || 1);
      const key = l.productId || l.name;
      const row = rows.get(key) || { productId: l.productId, name: p?.name || l.name, sku: p?.sku || "", category: p?.category || "", qty: 0, revenue: 0, cost: 0 };
      row.qty += sold * Number(l.unitFactor || 1);
      row.revenue += revenue;
      row.cost += unitCost * sold;
      rows.set(key, row);
    });
  });
  return [...rows.values()].map((r) => {
    const revenue = r2(r.revenue); const cost = r2(r.cost); const profit = r2(revenue - cost);
    return { ...r, qty: +r.qty.toFixed(3), revenue, cost, profit, margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0 };
  }).sort((a, b) => b.profit - a.profit);
}

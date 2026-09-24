// dashboard.js — live KPIs computed from real sales/product data.
// Extended from the vertical-slice version (sales-today/tx-today/low-stock
// only) to cover the PRD's full Dashboard section: Sales Summary, Profit,
// Stock Value, Low Stock, Top Selling, Top Customers.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney } from "../core/ui.js";
import { landingPageFor } from "../core/session.js";

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function daysAgo(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

async function loadKpis() {
  const todayStart = startOfToday();
  const [salesToday, salesWeek, products, customers] = await Promise.all([
    TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", todayStart), TenantDB.where("status", "==", "completed")]),
    TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", daysAgo(7)), TenantDB.where("status", "==", "completed")]),
    TenantDB.listDocs("products"),
    TenantDB.listDocs("customers"),
  ]);

  const costByProduct = {};
  products.forEach((p) => { costByProduct[p.id] = Number(p.costPrice || 0); });

  const totalToday = salesToday.reduce((sum, s) => sum + Number(s.total || 0), 0);
  const profitToday = salesToday.reduce((sum, s) => {
    const cost = (s.lines || []).reduce((c, l) => c + (costByProduct[l.productId] || 0) * l.qty, 0);
    return sum + (Number(s.subtotal || 0) - cost);
  }, 0);
  const stockValue = products.reduce((sum, p) => {
    const qty = (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
    return sum + qty * Number(p.costPrice || 0);
  }, 0);
  const lowStock = products.filter((p) => {
    const qty = (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
    return qty <= Number(p.reorderLevel ?? 0);
  });

  document.getElementById("kpi-sales-today").textContent = fmtMoney(totalToday);
  document.getElementById("kpi-tx-today").textContent = `${salesToday.length} transaction${salesToday.length === 1 ? "" : "s"}`;
  document.getElementById("kpi-profit-today").textContent = fmtMoney(profitToday);
  document.getElementById("kpi-stock-value").textContent = fmtMoney(stockValue);
  document.getElementById("kpi-low-stock").textContent = lowStock.length;

  const lowStockList = document.getElementById("low-stock-list");
  lowStockList.innerHTML = lowStock.length
    ? lowStock.slice(0, 8).map((p) => `<li>${p.name} — ${(p.variants?.length ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : p.stockQty) ?? 0} left</li>`).join("")
    : "<li>Nothing below reorder level.</li>";

  const qtyByProduct = {};
  salesWeek.forEach((s) => (s.lines || []).forEach((l) => { qtyByProduct[l.name] = (qtyByProduct[l.name] || 0) + l.qty; }));
  const topSellers = Object.entries(qtyByProduct).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxQty = Math.max(1, ...topSellers.map((p) => p[1]));
  document.getElementById("top-sellers").innerHTML = topSellers.length
    ? topSellers.map(([name, qty]) => `
        <div style="margin-bottom:10px">
          <div style="display:flex; justify-content:space-between; font-size:12px"><span>${name}</span><span class="mono">${qty}</span></div>
          <div style="background:var(--paper); border-radius:4px; height:8px; margin-top:4px"><div style="width:${(qty / maxQty) * 100}%; background:var(--teal); height:100%; border-radius:4px"></div></div>
        </div>`).join("")
    : `<p class="hint">No sales in the last 7 days yet.</p>`;

  const spendByCustomer = {};
  salesWeek.forEach((s) => { if (s.customerId) spendByCustomer[s.customerId] = (spendByCustomer[s.customerId] || 0) + Number(s.total || 0); });
  const custById = Object.fromEntries(customers.map((c) => [c.id, c]));
  const topCustomers = Object.entries(spendByCustomer).sort((a, b) => b[1] - a[1]).slice(0, 6);
  document.getElementById("top-customers").innerHTML = topCustomers.length
    ? topCustomers.map(([id, amt]) => `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid #eceeec"><span>${custById[id]?.name || "Unknown"}</span><span class="money">${fmtMoney(amt)}</span></div>`).join("")
    : `<p class="hint">No customer sales in the last 7 days yet.</p>`;
}

async function init() {
  const session = await requireAuth({});
  if (session.role === "cashier") {
    // Cashiers work the till, not company-wide KPIs — send them to the
    // page they actually land on and use all shift, not a dead end.
    location.href = landingPageFor(session.role);
    return;
  }
  mountShell("/src/pages/dashboard.html", { title: "Dashboard" });
  document.getElementById("welcome-name").textContent = session.name || session.email;
  await loadKpis();
  // Refresh every 60s rather than a live listener — dashboard aggregates
  // don't need sub-second freshness and this avoids reading the whole
  // sales collection on every write.
  setInterval(loadKpis, 60000);
}

init();

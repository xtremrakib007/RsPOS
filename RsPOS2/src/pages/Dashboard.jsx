// Dashboard.jsx — ported from src/pages/dashboard.html + src/js/dashboard/dashboard.js.
// Live KPIs computed from real sales/product data: Sales Summary, Profit,
// Stock Value, Low Stock, Top Selling, Top Customers.
import React, { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession, landingPageFor } from "../lib/session.jsx";
import { useCompany } from "../lib/useCompany.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney } from "../lib/ui.jsx";
import { saleNet, netSubtotal, netCost, netQty } from "../lib/saleMath.js";
import { lowStockByBranch } from "../lib/stock.js";
import { loadStockContext } from "../lib/stockOps.js";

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

function stockQtyOf(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

async function loadKpis(branchId) {
  const todayStart = startOfToday();
  const weekStart = daysAgo(7);
  const [salesToday, salesWeek, productCount, customerCount, stockCtx] = await Promise.all([
    TenantDB.listDocs("sales", [
      TenantDB.where("createdAt", ">=", todayStart),
      TenantDB.where("status", "==", "completed"),
      ...(branchId ? [TenantDB.where("branchId", "==", branchId)] : []),
      TenantDB.orderBy("createdAt", "desc"),
      TenantDB.limit(200),
    ]),
    TenantDB.listDocs("sales", [
      TenantDB.where("createdAt", ">=", weekStart),
      TenantDB.where("status", "==", "completed"),
      ...(branchId ? [TenantDB.where("branchId", "==", branchId)] : []),
      TenantDB.orderBy("createdAt", "desc"),
      TenantDB.limit(500),
    ]),
    TenantDB.countDocs("products"),
    TenantDB.countDocs("customers"),
    loadStockContext().catch(() => ({ branches: [], homeId: null })),
  ]);

  // Dashboard intentionally uses bounded sales windows. It must not download the
  // entire company history just to render today's/7-day KPIs.
  const totalToday = salesToday.reduce((sum, s) => sum + saleNet(s), 0);
  const costByProduct = {};
  salesWeek.forEach((s) => (s.lines || []).forEach((l) => {
    if (l.productId && l.costPrice != null) costByProduct[l.productId] = Number(l.costPrice || 0);
  }));
  const profitToday = salesToday.reduce((sum, s) => sum + (netSubtotal(s) - netCost(s, costByProduct)), 0);

  // Stock value is already represented on product stock fields. Keep the
  // dashboard bounded for now; the next summary/read-model phase can replace
  // this with a single maintained aggregate without changing the UI contract.
  const productsPage = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100);
  const stockValue = null; // Avoid showing a misleading first-page-only total; maintained inventory summaries will supply this value.
  const lowAll = lowStockByBranch(productsPage.rows, stockCtx.branches, stockCtx.homeId);
  const mine = branchId ? lowAll.filter((x) => x.branchId === branchId) : [];
  const lowStock = mine.length || branchId ? mine : lowAll;

  const qtyByProduct = {};
  salesWeek.forEach((s) => (s.lines || []).forEach((l, i) => {
    qtyByProduct[l.name] = (qtyByProduct[l.name] || 0) + netQty(s, i);
  }));
  const topSellers = Object.entries(qtyByProduct).sort((a, b) => b[1] - a[1]).slice(0, 6);

  const spendByCustomer = {};
  salesWeek.forEach((s) => { if (s.customerId) spendByCustomer[s.customerId] = (spendByCustomer[s.customerId] || 0) + saleNet(s); });
  const topCustomers = Object.entries(spendByCustomer).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topCustomerDocs = await Promise.all(topCustomers.map(([id]) => TenantDB.getDocById("customers", id).catch(() => null)));
  const custById = Object.fromEntries(topCustomerDocs.filter(Boolean).map((c) => [c.id, c]));

  return {
    totalToday, txToday: salesToday.length, profitToday, stockValue,
    lowStock, topSellers, topCustomers, custById,
    customerCount: customerCount.count, productCount: productCount.count,
    stockBranches: stockCtx.branches.length,
  };
}
function DashboardInner() {
  const { session } = useSession();
  const liveCompany = useCompany(session?.companyId);
  const [kpis, setKpis] = useState(null);

  useEffect(() => {
    let cancelled = false;
    function refresh() { loadKpis(session?.branchId || null).then((k) => { if (!cancelled) setKpis(k); }); }
    refresh();
    // Refresh every 60s rather than a live listener — dashboard aggregates
    // don't need sub-second freshness and this avoids reading the whole
    // sales collection on every write.
    const interval = setInterval(refresh, 60000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [session?.companyId]);

  // Cashiers work the till, not company-wide KPIs — send them to the page
  // they actually land on and use all shift, not a dead end.
  if (session?.role === "cashier") {
    return <Navigate to={landingPageFor(session.role)} replace />;
  }
  // A newly signed-up shop: finish the setup wizard first.
  if (session?.role === "owner" && liveCompany?.setupDone === false) {
    return <Navigate to="/setup" replace />;
  }

  const maxQty = Math.max(1, ...(kpis?.topSellers.map((p) => p[1]) || [1]));

  return (
    <Shell title="Dashboard">
      <div className="content">
        <h1>Welcome back, <span>{session?.name || session?.email || "\u2026"}</span></h1>

        <div className="grid grid-4">
          <div className="card stat"><div className="stat-label">Sales today</div><div className="stat-value money">{fmtMoney(kpis?.totalToday || 0)}</div><div className="stat-sub">{kpis ? `${kpis.txToday} transaction${kpis.txToday === 1 ? "" : "s"}` : "0 transactions"}</div></div>
          <div className="card stat"><div className="stat-label">Gross profit today</div><div className="stat-value money">{fmtMoney(kpis?.profitToday || 0)}</div></div>
          <div className="card stat"><div className="stat-label">Stock value (cost)</div><div className="stat-value money">{kpis?.stockValue == null ? "—" : fmtMoney(kpis.stockValue)}</div><div className="stat-sub">Full-catalog total is calculated by the inventory summary service.</div></div>
          <div className="card stat"><div className="stat-label">Low-stock items</div><div className="stat-value">{kpis?.lowStock.length ?? 0}</div></div>
        </div>

        <div className="grid grid-2" style={{ marginTop: 14 }}>
          <div className="card">
            <h2>Low stock</h2>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {kpis && kpis.lowStock.length === 0 && <li>Nothing below reorder level.</li>}
              {kpis?.lowStock.slice(0, 8).map((p) => (
                <li key={`${p.product.id}-${p.branchId}`}>{p.product.name} — {p.qty} left{p.branchName && kpis.stockBranches > 1 ? ` at ${p.branchName}` : ""}</li>
              ))}
            </ul>
          </div>
          <div className="card">
            <h2>Top sellers (7 days)</h2>
            {kpis && kpis.topSellers.length === 0 && <p className="hint">No sales in the last 7 days yet.</p>}
            {kpis?.topSellers.map(([name, qty]) => (
              <div key={name} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}><span>{name}</span><span className="mono">{qty}</span></div>
                <div style={{ background: "var(--paper)", borderRadius: 4, height: 8, marginTop: 4 }}>
                  <div style={{ width: `${(qty / maxQty) * 100}%`, background: "var(--teal)", height: "100%", borderRadius: 4 }}></div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-2" style={{ marginTop: 14 }}>
          <div className="card">
            <h2>Top customers</h2>
            {kpis && kpis.topCustomers.length === 0 && <p className="hint">No customer sales in the last 7 days yet.</p>}
            {kpis?.topCustomers.map(([id, amt]) => (
              <div key={id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #eceeec" }}>
                <span>{kpis.custById[id]?.name || "Unknown"}</span><span className="money">{fmtMoney(amt)}</span>
              </div>
            ))}
          </div>
          <div className="card">
            <h2>Quick links</h2>
            <div className="pill-row">
              <Link className="btn" to="/pos">New sale</Link>
              <Link className="btn" to="/products">Products</Link>
              <Link className="btn" to="/customers">Customers</Link>
              <Link className="btn" to="/reports">Reports</Link>
            </div>
          </div>
        </div>
      </div>
    </Shell>
  );
}

export default function Dashboard() {
  return (
    <RequireAuth>
      <DashboardInner />
    </RequireAuth>
  );
}

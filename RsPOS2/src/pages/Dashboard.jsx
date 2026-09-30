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
import { fmtMoney, useToast } from "../lib/ui.jsx";
import { functions } from "../firebase.js";
import { httpsCallable } from "firebase/functions";
import { saleNet, netSubtotal, netCost, netQty } from "../lib/saleMath.js";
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

async function loadInventorySummary(branchId, stockCtx) {
  const meta = await TenantDB.getDocById("inventorySummaryMeta", "state").catch(() => null);
  if (!meta?.initialized) {
    return { ready: false, stockValue: null, lowStock: [] };
  }

  const summaries = branchId
    ? [await TenantDB.getDocById("inventorySummaries", branchId).catch(() => null)]
    : await TenantDB.listDocs("inventorySummaries").catch(() => []);
  const allowedBranches = stockCtx.branches.length
    ? new Set(stockCtx.branches.map((b) => b.id))
    : new Set(["main"]);
  const valid = summaries.filter((s) => s && allowedBranches.has(s.branchId));
  const stockValue = valid.reduce((sum, s) => sum + Number(s.stockValue || 0), 0);
  const lowStockCount = valid.reduce((sum, s) => sum + Number(s.lowStockCount || 0), 0);
  const branchName = (id) => stockCtx.branches.find((b) => b.id === id)?.name || null;
  const lowLists = await Promise.all(valid.map((s) =>
    TenantDB.listDocs(`inventorySummaries/${s.branchId}/lowStock`, [
      TenantDB.orderBy("qty", "asc"),
      TenantDB.limit(8),
    ]).catch(() => [])
  ));
  const lowStock = lowLists.flat().map((row) => ({
    product: { id: row.productId, name: row.productName },
    branchId: row.branchId === "main" ? null : row.branchId,
    branchName: row.branchId === "main" ? null : branchName(row.branchId),
    qty: Number(row.qty || 0),
  }));

  return { ready: true, stockValue, lowStock, lowStockCount };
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

  // Inventory KPIs come from the maintained server-side read model. This avoids
  // scanning the product catalog every dashboard refresh.
  const inventory = await loadInventorySummary(branchId, stockCtx);
  const stockValue = inventory.stockValue;
  const lowStock = inventory.lowStock;
  const lowStockCount = inventory.lowStockCount || 0;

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
    lowStock, lowStockCount, topSellers, topCustomers, custById,
    inventorySummaryReady: inventory.ready,
    customerCount: customerCount.count, productCount: productCount.count,
    stockBranches: stockCtx.branches.length,
  };
}
function DashboardInner() {
  const { session } = useSession();
  const liveCompany = useCompany(session?.companyId);
  const toast = useToast();
  const [kpis, setKpis] = useState(null);
  const [initializingSummary, setInitializingSummary] = useState(false);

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

  async function initializeInventorySummary() {
    if (initializingSummary || session?.role !== "owner" || !session?.companyId) return;
    setInitializingSummary(true);
    try {
      const call = httpsCallable(functions, "rebuildInventorySummary");
      await call({ companyId: session.companyId });
      toast.ok("Inventory summary initialized");
      const refreshed = await loadKpis(session.branchId || null);
      setKpis(refreshed);
    } catch (e) {
      toast.err(e?.message || "Could not initialize inventory summary.");
    } finally {
      setInitializingSummary(false);
    }
  }

  const maxQty = Math.max(1, ...(kpis?.topSellers.map((p) => p[1]) || [1]));

  return (
    <Shell title="Dashboard">
      <div className="content dashboard-screen">
        <div className="page-hero">
          <div><div className="eyebrow">Business overview</div><h1>Welcome back, {session?.name || session?.email || "there"}</h1><p>Here’s what is happening across your store today.</p></div>
          <div className="dashboard-hero-actions"><Link className="btn btn-primary" to="/pos">+ New sale</Link><Link className="btn" to="/reports">View reports</Link></div>
        </div>
        <div className="dashboard-kpis">
          <div className="dashboard-kpi kpi-primary"><span className="kpi-icon">↗</span><div><div className="stat-label">Sales today</div><div className="stat-value money">{fmtMoney(kpis?.totalToday || 0)}</div><div className="stat-sub">{kpis ? kpis.txToday + " transaction" + (kpis.txToday === 1 ? "" : "s") : "Loading…"}</div></div></div>
          <div className="dashboard-kpi"><span className="kpi-icon">◔</span><div><div className="stat-label">Gross profit</div><div className="stat-value money">{fmtMoney(kpis?.profitToday || 0)}</div><div className="stat-sub">Today</div></div></div>
          <div className="dashboard-kpi"><span className="kpi-icon">▦</span><div><div className="stat-label">Stock value</div><div className="stat-value money">{kpis?.stockValue == null ? "—" : fmtMoney(kpis.stockValue)}</div><div className="stat-sub">At cost</div></div></div>
          <div className="dashboard-kpi"><span className="kpi-icon">!</span><div><div className="stat-label">Low stock</div><div className="stat-value">{kpis?.inventorySummaryReady ? (kpis.lowStockCount ?? 0) : "—"}</div><div className="stat-sub">{kpis?.inventorySummaryReady ? "Needs attention" : "Summary pending"}</div></div></div>
        </div>
        <div className="dashboard-main-grid">
          <section className="card dashboard-panel"><div className="panel-head"><div><h2>Stock attention</h2><p>Items at or below reorder level</p></div>{kpis?.inventorySummaryReady && <span className="badge badge-warn">{kpis.lowStockCount ?? 0} items</span>}</div>
            {!kpis?.inventorySummaryReady && session?.role === "owner" && <button className="btn btn-primary btn-sm" type="button" disabled={initializingSummary} onClick={initializeInventorySummary}>{initializingSummary ? "Initializing…" : "Initialize inventory summary"}</button>}
            <div className="dashboard-list">{kpis && !kpis.inventorySummaryReady && <div className="dashboard-empty">Inventory summary is not initialized yet.</div>}{kpis?.inventorySummaryReady && kpis.lowStock.length === 0 && <div className="dashboard-empty">✓ All stocked up</div>}{kpis?.lowStock.slice(0, 8).map((p) => <div className="dashboard-list-row" key={p.product.id + "-" + p.branchId}><span><strong>{p.product.name}</strong>{p.branchName && kpis.stockBranches > 1 && <small>{p.branchName}</small>}</span><b className="text-danger">{p.qty} left</b></div>)}</div>
          </section>
          <section className="card dashboard-panel"><div className="panel-head"><div><h2>Top sellers</h2><p>Units sold in the last 7 days</p></div></div>
            <div className="seller-list">{kpis && kpis.topSellers.length === 0 && <div className="dashboard-empty">No sales in the last 7 days yet.</div>}{kpis?.topSellers.map(([name, qty], index) => <div className="seller-row" key={name}><span className="rank">{String(index + 1).padStart(2,"0")}</span><div className="seller-info"><strong>{name}</strong><div className="seller-track"><i style={{width: (qty / maxQty) * 100 + "%"}} /></div></div><b className="mono">{qty}</b></div>)}</div>
          </section>
        </div>
        <div className="dashboard-main-grid">
          <section className="card dashboard-panel"><div className="panel-head"><div><h2>Top customers</h2><p>Customer spend over the last 7 days</p></div></div><div className="dashboard-list">{kpis && kpis.topCustomers.length === 0 && <div className="dashboard-empty">No customer sales yet.</div>}{kpis?.topCustomers.map(([id, amt], index) => <div className="dashboard-list-row" key={id}><span><span className="customer-rank">{index + 1}</span><strong>{kpis.custById[id]?.name || "Unknown"}</strong></span><b className="money">{fmtMoney(amt)}</b></div>)}</div></section>
          <section className="card dashboard-panel quick-panel"><div className="panel-head"><div><h2>Quick actions</h2><p>Jump straight into daily work</p></div></div><div className="quick-action-grid"><Link to="/pos"><span>＋</span>New sale</Link><Link to="/products"><span>▦</span>Products</Link><Link to="/customers"><span>♙</span>Customers</Link><Link to="/inventory"><span>◈</span>Inventory</Link><Link to="/cash-register"><span>◉</span>Cash register</Link><Link to="/reports"><span>↗</span>Reports</Link></div></section>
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

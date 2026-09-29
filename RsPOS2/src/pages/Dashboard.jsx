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
      <div className="content">
        <h1>Welcome back, <span>{session?.name || session?.email || "\u2026"}</span></h1>

        <div className="grid grid-4">
          <div className="card stat"><div className="stat-label">Sales today</div><div className="stat-value money">{fmtMoney(kpis?.totalToday || 0)}</div><div className="stat-sub">{kpis ? `${kpis.txToday} transaction${kpis.txToday === 1 ? "" : "s"}` : "0 transactions"}</div></div>
          <div className="card stat"><div className="stat-label">Gross profit today</div><div className="stat-value money">{fmtMoney(kpis?.profitToday || 0)}</div></div>
          <div className="card stat"><div className="stat-label">Stock value (cost)</div><div className="stat-value money">{kpis?.stockValue == null ? "—" : fmtMoney(kpis.stockValue)}</div><div className="stat-sub">{kpis?.inventorySummaryReady ? "Maintained from product stock changes." : session?.role === "owner" ? "Initialize the inventory summary below." : "Inventory summary is not initialized yet."}</div></div>
          <div className="card stat"><div className="stat-label">Low-stock items</div><div className="stat-value">{kpis?.inventorySummaryReady ? (kpis.lowStockCount ?? 0) : "—"}</div></div>
        </div>

        <div className="grid grid-2" style={{ marginTop: 14 }}>
          <div className="card">
            <h2>Low stock</h2>
            {!kpis?.inventorySummaryReady && session?.role === "owner" && (
              <button className="btn btn-primary btn-sm" type="button" disabled={initializingSummary} onClick={initializeInventorySummary}>
                {initializingSummary ? "Initializing…" : "Initialize inventory summary"}
              </button>
            )}
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {kpis && !kpis.inventorySummaryReady && <li>Inventory summary is not initialized yet.</li>}
              {kpis?.inventorySummaryReady && kpis.lowStock.length === 0 && <li>Nothing below reorder level.</li>}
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

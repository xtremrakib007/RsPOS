// Reports.jsx — ported from src/pages/reports.html + src/js/reports/reports.js.
// All views share one export pipeline: whatever's on screen (header + rows)
// is exactly what CSV/Excel/PDF export, so there's no separate "export
// version" of the data to drift out of sync with what's displayed.
import React, { useEffect, useMemo, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney, fmtDateOnly, downloadCsv, useToast } from "../lib/ui.jsx";
import { downloadXlsx } from "../lib/xlsxExport.js";
import { saleNet, saleRefunded, netSubtotal, netCost, netQty } from "../lib/saleMath.js";
import { branchTotal, companyTotal } from "../lib/stock.js";
import { loadStockContext } from "../lib/stockOps.js";

const TABS = [
  ["sales", "Sales"], ["inventory", "Inventory"], ["purchases", "Purchases"],
  ["finance", "Finance"], ["tax", "Tax"], ["branch", "Branch comparison"],
  ["cashier", "Cashier performance"], ["customers", "Customers"],
];
const CUSTOMER_VIEWS = [
  ["list", "Customer list"], ["new", "New customers"], ["ranking", "Ranking"],
  ["credit", "Credit & outstanding"], ["birthday", "Birthday"], ["inactive", "Inactive"],
];
const bare = (m) => fmtMoney(m).replace(/^\D+/, "");

function ReportsInner() {
  const toast = useToast();
  const [tab, setTab] = useState("sales");
  const [customersView, setCustomersView] = useState("list");
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState({ title: "", summary: null, header: [], rows: [] });
  const [loading, setLoading] = useState(false);

  function dateRange() {
    const fromDate = from ? new Date(from + "T00:00:00") : new Date(Date.now() - 30 * 86400000);
    const toDate = to ? new Date(to + "T23:59:59") : new Date();
    return { fromDate, toDate };
  }

  async function loadSales() {
    const { fromDate, toDate } = dateRange();
    const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
    const completed = sales.filter((s) => s.status === "completed");
    const revenue = completed.reduce((s, x) => s + saleNet(x), 0);
    const summary = (
      <div className="grid grid-3" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="stat-label">Revenue</div><div className="stat-value money">{fmtMoney(revenue)}</div></div>
        <div className="stat"><div className="stat-label">Transactions</div><div className="stat-value mono">{completed.length}</div></div>
        <div className="stat"><div className="stat-label">Avg. basket</div><div className="stat-value money">{fmtMoney(completed.length ? revenue / completed.length : 0)}</div></div>
      </div>
    );
    setReport({
      title: "Sales report", summary,
      header: ["Date", "Receipt", "Cashier", "Payment", "Total", "Refunded", "Status"],
      rows: sales.map((s) => [fmtDateOnly(s.createdAt), s.receiptNo || s.id.slice(0, 8), s.cashierName || "", s.paymentMethod || "", bare(s.total), saleRefunded(s) ? bare(saleRefunded(s)) : "", s.status === "completed" && s.refundedTotal ? "part-refunded" : s.status]),
    });
  }

  async function loadInventory() {
    const [products, { branches, homeId }] = await Promise.all([
      TenantDB.listDocs("products", [TenantDB.orderBy("name")]),
      loadStockContext(),
    ]);
    const multi = branches.length > 1;
    const totalValue = products.reduce((s, p) => s + Number(p.costPrice || 0) * companyTotal(p), 0);
    const summary = <p className="hint">As of now (inventory is a live snapshot, not date-ranged). Total stock value at cost: <strong className="money">{fmtMoney(totalValue)}</strong></p>;
    setReport({
      title: "Inventory report", summary,
      header: ["Product", "SKU", ...(multi ? branches.map((b) => b.name) : []), multi ? "Total" : "Stock", "Reorder level", "Cost", "Stock value"],
      rows: products.map((p) => {
        const stock = companyTotal(p);
        return [p.name, p.sku || "", ...(multi ? branches.map((b) => branchTotal(p, b.id, homeId)) : []), stock, p.reorderLevel ?? 0, bare(p.costPrice || 0), bare(stock * (p.costPrice || 0))];
      }),
    });
  }

  async function loadPurchases() {
    const { fromDate, toDate } = dateRange();
    const orders = await TenantDB.listDocs("purchaseOrders", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
    const total = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    const summary = <p className="hint">Total purchase value: <strong className="money">{fmtMoney(total)}</strong> across {orders.length} order(s)</p>;
    setReport({
      title: "Purchases report", summary,
      header: ["Date", "Supplier", "Status", "Total"],
      rows: orders.map((o) => [fmtDateOnly(o.createdAt), o.supplierName, o.status, bare(o.total)]),
    });
  }

  async function loadFinance() {
    const { fromDate, toDate } = dateRange();
    const [sales, products, expenses] = await Promise.all([
      TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]),
      TenantDB.listDocs("products"),
      TenantDB.listDocs("expenses", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
    ]);
    const costByProduct = Object.fromEntries(products.map((p) => [p.id, Number(p.costPrice || 0)]));
    const revenue = sales.reduce((s, x) => s + netSubtotal(x), 0);
    const cogs = sales.reduce((s, x) => s + netCost(x, costByProduct), 0);
    const grossProfit = revenue - cogs;
    const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const netProfit = grossProfit - totalExpenses;
    const summary = (
      <div className="grid grid-4" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="stat-label">Revenue</div><div className="stat-value money">{fmtMoney(revenue)}</div></div>
        <div className="stat"><div className="stat-label">Cost of goods</div><div className="stat-value money">{fmtMoney(cogs)}</div></div>
        <div className="stat"><div className="stat-label">Gross profit</div><div className="stat-value money">{fmtMoney(grossProfit)}</div></div>
        <div className="stat"><div className="stat-label">Net profit</div><div className="stat-value money">{fmtMoney(netProfit)}</div></div>
      </div>
    );
    setReport({
      title: "Profit & Loss", summary,
      header: ["Line", "Amount"],
      rows: [
        ["Revenue", bare(revenue)],
        ["Cost of goods sold", "-" + bare(cogs)],
        ["Gross profit", bare(grossProfit)],
        ["Expenses", "-" + bare(totalExpenses)],
        ["Net profit", bare(netProfit)],
      ],
    });
  }

  async function loadTax() {
    const { fromDate, toDate } = dateRange();
    const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
    // taxBreakdown was added alongside the SST-aware tax engine — older
    // sales (completed before that update) only have the combined `tax`
    // field, so they're counted entirely as Sales Tax here rather than
    // dropped, since that was the only tax type the app charged before
    // Service Tax existed as a separate concept.
    const totalSalesTax = sales.reduce((s, x) => s + Number(x.taxBreakdown?.salesTax ?? x.tax ?? 0), 0);
    const totalServiceTax = sales.reduce((s, x) => s + Number(x.taxBreakdown?.serviceTax ?? 0), 0);
    const totalTax = totalSalesTax + totalServiceTax;
    const summary = (
      <p className="hint">
        Total tax collected: <strong className="money">{fmtMoney(totalTax)}</strong>
        {" "}(Sales Tax <strong className="money">{fmtMoney(totalSalesTax)}</strong>, Service Tax <strong className="money">{fmtMoney(totalServiceTax)}</strong>)
      </p>
    );
    setReport({
      title: "Tax report", summary,
      header: ["Date", "Receipt", "Subtotal", "Sales Tax", "Service Tax", "Total tax"],
      rows: sales.filter((s) => Number(s.tax || 0) > 0).map((s) => [
        fmtDateOnly(s.createdAt), s.receiptNo || s.id.slice(0, 8), bare(s.subtotal),
        bare(s.taxBreakdown?.salesTax ?? s.tax ?? 0), bare(s.taxBreakdown?.serviceTax ?? 0), bare(s.tax),
      ]),
    });
  }

  async function loadBranch() {
    const { fromDate, toDate } = dateRange();
    const [sales, branches] = await Promise.all([
      TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]),
      TenantDB.listDocs("branches"),
    ]);
    const byBranch = {};
    sales.forEach((s) => {
      const key = s.branchId || "unknown";
      if (!byBranch[key]) byBranch[key] = { revenue: 0, tx: 0 };
      byBranch[key].revenue += saleNet(s);
      byBranch[key].tx += 1;
    });
    const branchName = Object.fromEntries(branches.map((b) => [b.id, b.name]));
    const rows = Object.entries(byBranch)
      .map(([id, v]) => ({ id, name: branchName[id] || "Unknown", ...v }))
      .sort((a, b) => b.revenue - a.revenue);
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const summary = rows.length ? (
      <div className="grid grid-3" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="stat-label">Branches with sales</div><div className="stat-value mono">{rows.length}</div></div>
        <div className="stat"><div className="stat-label">Best performing</div><div className="stat-value" style={{ fontSize: 16 }}>{rows[0].name}</div></div>
        <div className="stat"><div className="stat-label">Total revenue</div><div className="stat-value money">{fmtMoney(totalRevenue)}</div></div>
      </div>
    ) : null;
    setReport({
      title: "Branch comparison", summary,
      header: ["Branch", "Revenue", "Transactions", "Avg. basket", "% of total"],
      rows: rows.map((r) => [r.name, bare(r.revenue), r.tx, bare(r.tx ? r.revenue / r.tx : 0), totalRevenue ? `${((r.revenue / totalRevenue) * 100).toFixed(1)}%` : "0%"]),
    });
  }

  async function loadCashier() {
    const { fromDate, toDate } = dateRange();
    const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
    const byCashier = {};
    sales.forEach((s) => {
      const key = s.cashierId || "unknown";
      if (!byCashier[key]) byCashier[key] = { name: s.cashierName || "Unknown", sales: 0, revenue: 0, items: 0, refunds: 0, refundAmount: 0 };
      const b = byCashier[key];
      if (s.status === "completed") {
        b.sales += 1;
        b.revenue += saleNet(s);
        b.items += (s.lines || []).reduce((n, l, i) => n + netQty(s, i), 0);
      }
      if (saleRefunded(s) > 0) {
        b.refunds += 1;
        b.refundAmount += saleRefunded(s);
      }
    });
    const rows = Object.values(byCashier).sort((a, b) => b.revenue - a.revenue);
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const summary = rows.length ? (
      <div className="grid grid-3" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="stat-label">Cashiers active</div><div className="stat-value mono">{rows.length}</div></div>
        <div className="stat"><div className="stat-label">Top cashier</div><div className="stat-value" style={{ fontSize: 16 }}>{rows[0].name}</div></div>
        <div className="stat"><div className="stat-label">Total revenue</div><div className="stat-value money">{fmtMoney(totalRevenue)}</div></div>
      </div>
    ) : null;
    setReport({
      title: "Cashier performance", summary,
      header: ["Cashier", "Sales", "Revenue", "Avg. basket", "Items sold", "Refunds", "Refund amount"],
      rows: rows.map((r) => [r.name, r.sales, bare(r.revenue), bare(r.sales ? r.revenue / r.sales : 0), r.items, r.refunds, bare(r.refundAmount)]),
    });
  }

  // The txt spec's Customers > Reports section lists ten separate reports;
  // rather than adding ten tabs, the company-wide/tabular ones are
  // consolidated into this one tab with its own view picker (pill row).
  // "Customer Ledger Report" is intentionally NOT here — it's inherently
  // per-customer and already covered by CustomerLedger.jsx.
  async function loadCustomers(view) {
    const customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]);
    const groups = await TenantDB.listDocs("customerGroups").catch(() => []);
    const groupName = (c) => groups.find((g) => g.id === c.groupId)?.name || c.tier || "";
    const displayName = (c) => c.name || c.companyName || "Unnamed";

    const pillRow = (
      <div className="pill-row" style={{ marginBottom: 14 }}>
        {CUSTOMER_VIEWS.map(([v, label]) => (
          <button key={v} className={`pill ${view === v ? "active" : ""}`} type="button" onClick={() => setCustomersView(v)}>{label}</button>
        ))}
      </div>
    );

    if (view === "list") {
      setReport({
        title: "Customer list", summary: pillRow,
        header: ["Code", "Name", "Type", "Phone", "Group", "Status"],
        rows: customers.map((c) => [c.code || "", displayName(c), c.type === "business" ? "Business" : "Individual", c.phone || c.contactPhone || "", groupName(c), c.blacklisted ? "Blacklisted" : c.active === false ? "Inactive" : "Active"]),
      });
    } else if (view === "new") {
      const { fromDate, toDate } = dateRange();
      const inRange = customers.filter((c) => {
        const d = c.createdAt?.toDate ? c.createdAt.toDate() : (c.createdAt ? new Date(c.createdAt) : null);
        return d && d >= fromDate && d <= toDate;
      });
      const summary = <>{pillRow}<p className="hint">{inRange.length} new customer(s) in the selected date range.</p></>;
      setReport({
        title: "New customers", summary,
        header: ["Date joined", "Code", "Name", "Type", "Phone"],
        rows: inRange.map((c) => [fmtDateOnly(c.createdAt), c.code || "", displayName(c), c.type === "business" ? "Business" : "Individual", c.phone || c.contactPhone || ""]),
      });
    } else if (view === "ranking") {
      const { fromDate, toDate } = dateRange();
      const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
      const spendById = {};
      sales.forEach((s) => { if (s.customerId) spendById[s.customerId] = (spendById[s.customerId] || 0) + saleNet(s); });
      const ranked = customers
        .map((c) => ({ c, spend: spendById[c.id] || 0, orders: sales.filter((s) => s.customerId === c.id).length }))
        .filter((r) => r.spend > 0)
        .sort((a, b) => b.spend - a.spend)
        .slice(0, 100);
      const summary = <>{pillRow}<p className="hint">Top {ranked.length} customer(s) by spend in the selected date range. For points instead of spend, see the Loyalty page.</p></>;
      setReport({
        title: "Customer ranking", summary,
        header: ["Rank", "Name", "Orders", "Spend", "Loyalty points"],
        rows: ranked.map((r, i) => [i + 1, displayName(r.c), r.orders, bare(r.spend), r.c.loyaltyPoints ?? 0]),
      });
    } else if (view === "credit") {
      const creditCustomers = customers.filter((c) => c.isCreditCustomer);
      const totalOutstanding = creditCustomers.reduce((s, c) => s + Number(c.creditBalance || 0), 0);
      const overLimit = creditCustomers.filter((c) => Number(c.creditBalance || 0) > Number(c.creditLimit || 0) && Number(c.creditLimit || 0) > 0);
      const summary = (
        <>{pillRow}<div className="grid grid-3" style={{ marginBottom: 14 }}>
          <div className="stat"><div className="stat-label">Credit customers</div><div className="stat-value mono">{creditCustomers.length}</div></div>
          <div className="stat"><div className="stat-label">Total outstanding</div><div className="stat-value money">{fmtMoney(totalOutstanding)}</div></div>
          <div className="stat"><div className="stat-label">Over their limit</div><div className="stat-value mono">{overLimit.length}</div></div>
        </div></>
      );
      setReport({
        title: "Credit & outstanding", summary,
        header: ["Name", "Group", "Limit", "Outstanding", "Terms"],
        rows: creditCustomers.sort((a, b) => Number(b.creditBalance || 0) - Number(a.creditBalance || 0))
          .map((c) => [displayName(c), groupName(c), bare(c.creditLimit || 0), bare(c.creditBalance || 0), c.paymentTerms || ""]),
      });
    } else if (view === "birthday") {
      const today = new Date();
      const withBirthday = customers
        .filter((c) => c.type !== "business" && c.dob)
        .map((c) => {
          const dob = new Date(c.dob + "T00:00:00");
          const next = new Date(today.getFullYear(), dob.getMonth(), dob.getDate());
          if (next < today) next.setFullYear(next.getFullYear() + 1);
          const daysUntil = Math.round((next - today) / 86400000);
          return { c, dob, daysUntil };
        })
        .sort((a, b) => a.daysUntil - b.daysUntil);
      const summary = <>{pillRow}<p className="hint">Sorted by days until next birthday.</p></>;
      setReport({
        title: "Birthday report", summary,
        header: ["Name", "Date of birth", "Days until birthday", "Phone"],
        rows: withBirthday.map((r) => [displayName(r.c), fmtDateOnly(r.dob), r.daysUntil, r.c.phone || ""]),
      });
    } else if (view === "inactive") {
      const inactive = customers.filter((c) => c.active === false && !c.blacklisted);
      setReport({
        title: "Inactive customers", summary: pillRow,
        header: ["Code", "Name", "Phone", "Email", "Group"],
        rows: inactive.map((c) => [c.code || "", displayName(c), c.phone || c.contactPhone || "", c.email || "", groupName(c)]),
      });
    }
  }

  const loaders = useMemo(() => ({
    sales: loadSales, inventory: loadInventory, purchases: loadPurchases, finance: loadFinance,
    tax: loadTax, branch: loadBranch, cashier: loadCashier, customers: () => loadCustomers(customersView),
  }), [from, to, customersView]);

  async function runLoader() {
    setLoading(true);
    try { await loaders[tab](); } catch (e) { toast.err("Failed to load report: " + e.message); }
    setLoading(false);
  }

  useEffect(() => { runLoader(); }, [tab, from, to, customersView]);

  function printPdf() {
    const win = window.open("", "_blank");
    win.document.write(`<!DOCTYPE html><html><head><title>${report.title}</title>
      <style>body{font-family:sans-serif;padding:20px} table{width:100%;border-collapse:collapse} th,td{border:1px solid #ccc;padding:6px 8px;font-size:12px;text-align:left} th{background:#f0f0f0}</style>
      </head><body><h1>${report.title}</h1>
      <table><thead><tr>${report.header.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
      <tbody>${report.rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>
      </body></html>`);
    win.document.close();
    win.onload = () => setTimeout(() => win.print(), 200);
  }

  async function exportXlsx() {
    try { await downloadXlsx(`${tab}-report.xlsx`, tab, [report.header, ...report.rows]); toast.ok(`Exported ${tab}-report.xlsx`); }
    catch (e) { toast.err(e.message); }
  }

  return (
    <Shell title="Reports">
      <div className="content">
        <div className="tabs">
          {TABS.map(([key, label]) => (
            <button key={key} className={`tab ${tab === key ? "active" : ""}`} type="button" onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        <div className="toolbar">
          <div className="field" style={{ margin: 0 }}><label>From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field" style={{ margin: 0 }}><label>To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={() => downloadCsv(`${tab}-report.csv`, report.header, report.rows, toast)}>Export CSV</button>
          <button className="btn" type="button" onClick={exportXlsx}>Export Excel</button>
          <button className="btn" type="button" onClick={printPdf}>Export PDF</button>
        </div>
        <div className="card">
          <h2>{report.title}</h2>
          {report.summary}
          {loading ? null : report.rows.length ? (
            <div className="table-wrap"><table>
              <thead><tr>{report.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
              <tbody>{report.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
            </table></div>
          ) : (
            <div className="empty-state"><h3>No data in this range</h3></div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function Reports() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant", "auditor", "viewer"]} page="reports">
      <ReportsInner />
    </RequireAuth>
  );
}

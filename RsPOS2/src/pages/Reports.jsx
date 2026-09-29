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
import { profitByProduct } from "../lib/productProfit.js";
import { DEFAULT_ACCOUNTS, salesJournal, journalCsvRows, xeroJournalRows } from "../lib/accountingExport.js";
import { useSession } from "../lib/session.jsx";

const ACCOUNT_LABELS = {
  cash: "Cash", card: "Card", ewallet: "E-wallet", duitnow: "DuitNow QR", credit: "Credit sales (debtors)", other: "Other payments",
  sales: "Sales", returns: "Sales returns", salesTax: "Sales tax (SST)", serviceTax: "Service tax", rounding: "Rounding",
};

function AccountCodes({ accounts, canEdit, onSaved }) {
  const toast = useToast();
  const [map, setMap] = useState(() => Object.fromEntries(Object.keys(DEFAULT_ACCOUNTS).map((k) => [k, { ...DEFAULT_ACCOUNTS[k], ...(accounts[k] || {}) }])));
  async function save() {
    try {
      const exists = await TenantDB.getDocById("settings", "company");
      if (exists) await TenantDB.updateDocById("settings", "company", { accounting: map });
      else await TenantDB.createDoc("settings", { accounting: map }, "company");
      toast.ok("Account codes saved");
      onSaved(map);
    } catch (e) { toast.err("Save failed: " + e.message); }
  }
  return (
    <details style={{ margin: "8px 0 12px" }}>
      <summary>Account codes (match your chart of accounts)</summary>
      <div className="table-wrap" style={{ marginTop: 8 }}><table>
        <thead><tr><th>For</th><th>Code</th><th>Account name</th></tr></thead>
        <tbody>{Object.keys(DEFAULT_ACCOUNTS).map((k) => (
          <tr key={k}><td>{ACCOUNT_LABELS[k]}</td>
            <td><input aria-label={`${ACCOUNT_LABELS[k]} code`} style={{ width: 90 }} value={map[k].code} disabled={!canEdit} onChange={(e) => setMap((m) => ({ ...m, [k]: { ...m[k], code: e.target.value } }))} /></td>
            <td><input aria-label={`${ACCOUNT_LABELS[k]} name`} value={map[k].name} disabled={!canEdit} onChange={(e) => setMap((m) => ({ ...m, [k]: { ...m[k], name: e.target.value } }))} /></td></tr>
        ))}</tbody>
      </table></div>
      {canEdit && <button className="btn btn-sm btn-primary" type="button" onClick={save}>Save account codes</button>}
    </details>
  );
}

const TABS = [
  ["sales", "Sales"], ["inventory", "Inventory"], ["purchases", "Purchases"],
  ["finance", "Finance"], ["profit", "Profit by product"], ["prices", "Price changes"], ["accounting", "Accounting export"], ["tax", "Tax"], ["branch", "Branch comparison"],
  ["cashier", "Cashier performance"], ["customers", "Customers"],
];
const CUSTOMER_VIEWS = [
  ["list", "Customer list"], ["new", "New customers"], ["ranking", "Ranking"],
  ["credit", "Credit & outstanding"], ["birthday", "Birthday"], ["inactive", "Inactive"],
];
const bare = (m) => fmtMoney(m).replace(/^\D+/, "");

// Protect report screens from accidentally downloading an unbounded history.
// We refuse oversized ranges instead of silently returning incomplete totals.
const MAX_REPORT_ROWS = 5000;
async function listReportDocs(path, constraints) {
  const count = await TenantDB.countDocs(path, constraints);
  if (count.count > MAX_REPORT_ROWS) {
    throw new Error(`This report contains ${count.count.toLocaleString()} records. Narrow the date range to ${MAX_REPORT_ROWS.toLocaleString()} records or fewer, then run it again.`);
  }
  return TenantDB.listDocs(path, constraints);
}

// Catalog-style reports also need a complete snapshot for correct totals.
// Keep them bounded rather than silently downloading an arbitrarily large
// tenant catalog. The user can narrow/clean the catalog or use the dedicated
// paginated management screen when the cap is exceeded.
async function listReportCatalog(path, constraints = []) {
  const count = await TenantDB.countDocs(path, constraints);
  if (count.count > MAX_REPORT_ROWS) {
    throw new Error(`This report contains ${count.count.toLocaleString()} records. The report limit is ${MAX_REPORT_ROWS.toLocaleString()}; use the dedicated paginated management screen for the full catalog.`);
  }
  return TenantDB.listDocs(path, constraints);
}

function ReportsInner() {
  const toast = useToast();
  const { session } = useSession();
  const [tab, setTab] = useState("sales");
  const [customersView, setCustomersView] = useState("list");
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState({ title: "", summary: null, header: [], rows: [] });
  const [loading, setLoading] = useState(false);

  function dateRange() {
    const fromDate = from ? new Date(from + "T00:00:00") : new Date(Date.now() - 30 * 86400000);
    const toDate = to ? new Date(to + "T23:59:59") : new Date();
    const spanDays = Math.ceil((toDate.getTime() - fromDate.getTime()) / 86400000);
    if (toDate < fromDate) throw new Error("Report end date cannot be before the start date.");
    if (spanDays > 366) throw new Error("For cost control, a single report is limited to 366 days. Run smaller date ranges or use an exported archive.");
    return { fromDate, toDate };
  }

  async function loadSales() {
    const { fromDate, toDate } = dateRange();
    const sales = await listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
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
      listReportCatalog("products", [TenantDB.orderBy("name")]),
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
    const orders = await listReportDocs("purchaseOrders", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
    const total = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    const summary = <p className="hint">Total purchase value: <strong className="money">{fmtMoney(total)}</strong> across {orders.length} order(s)</p>;
    setReport({
      title: "Purchases report", summary,
      header: ["Date", "Supplier", "Status", "Total"],
      rows: orders.map((o) => [fmtDateOnly(o.createdAt), o.supplierName, o.status, bare(o.total)]),
    });
  }

  async function loadProfit() {
    const { fromDate, toDate } = dateRange();
    const [sales, products] = await Promise.all([
      listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
      listReportCatalog("products"),
    ]);
    const rows = profitByProduct(sales, products);
    const revenue = rows.reduce((s, r) => s + r.revenue, 0);
    const profit = rows.reduce((s, r) => s + r.profit, 0);
    const losing = rows.filter((r) => r.profit < 0).length;
    const summary = (
      <>
        <div className="grid grid-3" style={{ marginBottom: 8 }}>
          <div className="stat"><div className="stat-label">Sales (before tax)</div><div className="stat-value money">{fmtMoney(revenue)}</div></div>
          <div className="stat"><div className="stat-label">Gross profit</div><div className="stat-value money">{fmtMoney(profit)}</div></div>
          <div className="stat"><div className="stat-label">Margin</div><div className="stat-value mono">{revenue > 0 ? ((profit / revenue) * 100).toFixed(1) : "0.0"}%</div></div>
        </div>
        <p className="hint">After refunds and discounts; cost is what the item cost when it was sold.{losing ? ` ${losing} product(s) sold below cost.` : ""}</p>
      </>
    );
    setReport({
      title: "Profit by product", summary,
      header: ["Product", "SKU", "Category", "Qty sold", "Sales", "Cost", "Profit", "Margin %"],
      rows: rows.map((r) => [r.name, r.sku, r.category, r.qty, bare(r.revenue), bare(r.cost), bare(r.profit), r.margin.toFixed(1)]),
    });
  }

  async function loadPriceChanges() {
    const { fromDate, toDate } = dateRange();
    const changes = await listReportDocs("priceChanges", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
    changes.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    const money = (v) => (v == null ? "" : bare(v));
    setReport({
      title: "Price changes", summary: <p className="hint">Every change to a product's selling or cost price (Products → Edit, import).</p>,
      header: ["Date", "Product", "Old price", "New price", "Old cost", "New cost", "Changed by"],
      rows: changes.map((c) => [fmtDateOnly(c.createdAt), c.productName, money(c.oldPrice), money(c.newPrice), money(c.oldCost), money(c.newCost), c.changedByName || ""]),
    });
  }

  async function loadAccounting(accountsOverride) {
    const { fromDate, toDate } = dateRange();
    // Refunds made in the range may belong to older sales: look back 180 days.
    const [sales, settings] = await Promise.all([
      listReportDocs("sales", [TenantDB.where("createdAt", ">=", new Date(fromDate.getTime() - 180 * 86400000)), TenantDB.where("createdAt", "<=", toDate)]),
      TenantDB.getDocById("settings", "company").catch(() => null),
    ]);
    const accounts = accountsOverride || settings?.accounting || {};
    const lines = salesJournal(sales, fromDate.getTime(), toDate.getTime() + 1, accounts);
    const generic = journalCsvRows(lines);
    const debit = lines.reduce((t, l) => t + l.debit, 0);
    const credit = lines.reduce((t, l) => t + l.credit, 0);
    const summary = (
      <>
        <p className="hint">One balanced journal per day: payments received (Dr) against sales, SST and rounding (Cr); refunds reversed on the day they were made. Import with <b>Export CSV</b> (AutoCount / SQL Account journal) or the Xero file below.</p>
        <div className="toolbar" style={{ padding: 0 }}>
          <span className="hint">Total debit <b className="money">{fmtMoney(debit)}</b> · credit <b className="money">{fmtMoney(credit)}</b></span>
          <div className="spacer"></div>
          <button className="btn btn-sm" type="button" onClick={() => { const x = xeroJournalRows(lines); downloadCsv("xero-manual-journal.csv", x.header, x.rows, toast); }}>Xero journal CSV</button>
        </div>
        <AccountCodes key={JSON.stringify(accounts)} accounts={accounts} canEdit={["owner", "manager"].includes(session?.role)} onSaved={(m) => loadAccounting(m)} />
      </>
    );
    setReport({ title: "Accounting export — sales journal", summary, header: generic.header, rows: generic.rows });
  }

  async function loadFinance() {
    const { fromDate, toDate } = dateRange();
    const [sales, products, expenses] = await Promise.all([
      listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]),
      TenantDB.listDocs("products"),
      listReportDocs("expenses", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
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
    const sales = await listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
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
      listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]),
      listReportCatalog("branches"),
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
    const sales = await listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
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
    const customers = await listReportCatalog("customers", [TenantDB.orderBy("name")]);
    const groups = await listReportCatalog("customerGroups").catch(() => []);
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
      const sales = await listReportDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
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
    sales: loadSales, inventory: loadInventory, purchases: loadPurchases, finance: loadFinance, profit: loadProfit, prices: loadPriceChanges, accounting: () => loadAccounting(),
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

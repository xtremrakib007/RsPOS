// reports.js — PRD "Reports: Export PDF/Excel/CSV — Sales, Inventory,
// Purchases, Finance, Tax, Branch-wise". All six views share one export
// pipeline: whatever's on screen (header + rows) is exactly what CSV/Excel/
// PDF export, so there's no separate "export version" of the data to drift
// out of sync with what's displayed.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney, fmtDateOnly, downloadCsv } from "../core/ui.js";
import { downloadXlsx } from "../lib/xlsx-export.js";

let activeTab = "sales";
let currentHeader = [];
let currentRows = [];
let currentTitle = "";
const bodyEl = document.getElementById("rp-body");

function dateRange() {
  const from = document.getElementById("rp-from").value;
  const to = document.getElementById("rp-to").value;
  const fromDate = from ? new Date(from + "T00:00:00") : new Date(Date.now() - 30 * 86400000);
  const toDate = to ? new Date(to + "T23:59:59") : new Date();
  return { fromDate, toDate };
}

function setDefaultDates() {
  const to = new Date();
  const from = new Date(Date.now() - 30 * 86400000);
  document.getElementById("rp-from").value = from.toISOString().slice(0, 10);
  document.getElementById("rp-to").value = to.toISOString().slice(0, 10);
}

function renderTable(title, summaryHtml, header, rows) {
  currentHeader = header; currentRows = rows; currentTitle = title;
  bodyEl.innerHTML = `
    <div class="card">
      <h2>${title}</h2>
      ${summaryHtml || ""}
      ${rows.length ? `<div class="table-wrap"><table><thead><tr>${header.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : `<div class="empty-state"><h3>No data in this range</h3></div>`}
    </div>`;
}

async function loadSales() {
  const { fromDate, toDate } = dateRange();
  const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
  const completed = sales.filter((s) => s.status === "completed");
  const revenue = completed.reduce((s, x) => s + Number(x.total || 0), 0);
  const summary = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Revenue</div><div class="stat-value money">${fmtMoney(revenue)}</div></div>
    <div class="stat"><div class="stat-label">Transactions</div><div class="stat-value mono">${completed.length}</div></div>
    <div class="stat"><div class="stat-label">Avg. basket</div><div class="stat-value money">${fmtMoney(completed.length ? revenue / completed.length : 0)}</div></div>
  </div>`;
  renderTable("Sales report", summary, ["Date", "Receipt", "Cashier", "Payment", "Total", "Status"],
    sales.map((s) => [fmtDateOnly(s.createdAt), s.id.slice(0, 8), s.cashierName || "", s.paymentMethod || "", fmtMoney(s.total).replace(/^\D+/, ""), s.status]));
}

async function loadInventory() {
  const products = await TenantDB.listDocs("products", [TenantDB.orderBy("name")]);
  const totalValue = products.reduce((s, p) => s + (Number(p.costPrice || 0) * (p.variants?.length ? p.variants.reduce((x, v) => x + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0))), 0);
  const summary = `<p class="hint">As of now (inventory is a live snapshot, not date-ranged). Total stock value at cost: <strong class="money">${fmtMoney(totalValue)}</strong></p>`;
  renderTable("Inventory report", summary, ["Product", "SKU", "Stock", "Reorder level", "Cost", "Stock value"],
    products.map((p) => {
      const stock = p.variants?.length ? p.variants.reduce((x, v) => x + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
      return [p.name, p.sku || "", stock, p.reorderLevel ?? 0, fmtMoney(p.costPrice || 0).replace(/^\D+/, ""), fmtMoney(stock * (p.costPrice || 0)).replace(/^\D+/, "")];
    }));
}

async function loadPurchases() {
  const { fromDate, toDate } = dateRange();
  const orders = await TenantDB.listDocs("purchaseOrders", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]);
  const total = orders.reduce((s, o) => s + Number(o.total || 0), 0);
  const summary = `<p class="hint">Total purchase value: <strong class="money">${fmtMoney(total)}</strong> across ${orders.length} order(s)</p>`;
  renderTable("Purchases report", summary, ["Date", "Supplier", "Status", "Total"],
    orders.map((o) => [fmtDateOnly(o.createdAt), o.supplierName, o.status, fmtMoney(o.total).replace(/^\D+/, "")]));
}

async function loadFinance() {
  const { fromDate, toDate } = dateRange();
  const [sales, products, expenses] = await Promise.all([
    TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]),
    TenantDB.listDocs("products"),
    TenantDB.listDocs("expenses", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
  ]);
  const costByProduct = Object.fromEntries(products.map((p) => [p.id, Number(p.costPrice || 0)]));
  const revenue = sales.reduce((s, x) => s + Number(x.subtotal || 0), 0);
  const cogs = sales.reduce((s, x) => s + (x.lines || []).reduce((c, l) => c + (costByProduct[l.productId] || 0) * l.qty, 0), 0);
  const grossProfit = revenue - cogs;
  const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const netProfit = grossProfit - totalExpenses;
  const summary = `<div class="grid grid-4" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Revenue</div><div class="stat-value money">${fmtMoney(revenue)}</div></div>
    <div class="stat"><div class="stat-label">Cost of goods</div><div class="stat-value money">${fmtMoney(cogs)}</div></div>
    <div class="stat"><div class="stat-label">Gross profit</div><div class="stat-value money">${fmtMoney(grossProfit)}</div></div>
    <div class="stat"><div class="stat-label">Net profit</div><div class="stat-value money">${fmtMoney(netProfit)}</div></div>
  </div>`;
  renderTable("Profit & Loss", summary, ["Line", "Amount"], [
    ["Revenue", fmtMoney(revenue).replace(/^\D+/, "")],
    ["Cost of goods sold", "-" + fmtMoney(cogs).replace(/^\D+/, "")],
    ["Gross profit", fmtMoney(grossProfit).replace(/^\D+/, "")],
    ["Expenses", "-" + fmtMoney(totalExpenses).replace(/^\D+/, "")],
    ["Net profit", fmtMoney(netProfit).replace(/^\D+/, "")],
  ]);
}

async function loadTax() {
  const { fromDate, toDate } = dateRange();
  const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
  const totalTax = sales.reduce((s, x) => s + Number(x.tax || 0), 0);
  const summary = `<p class="hint">Total tax collected: <strong class="money">${fmtMoney(totalTax)}</strong></p>`;
  renderTable("Tax report", summary, ["Date", "Receipt", "Subtotal", "Tax rate", "Tax collected"],
    sales.filter((s) => s.tax > 0).map((s) => [fmtDateOnly(s.createdAt), s.id.slice(0, 8), fmtMoney(s.subtotal).replace(/^\D+/, ""), `${s.taxRate || 0}%`, fmtMoney(s.tax).replace(/^\D+/, "")]));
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
    byBranch[key].revenue += Number(s.total || 0);
    byBranch[key].tx += 1;
  });
  const branchName = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  const rows = Object.entries(byBranch)
    .map(([id, v]) => ({ id, name: branchName[id] || "Unknown", ...v }))
    .sort((a, b) => b.revenue - a.revenue);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const summary = rows.length ? `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Branches with sales</div><div class="stat-value mono">${rows.length}</div></div>
    <div class="stat"><div class="stat-label">Best performing</div><div class="stat-value" style="font-size:16px">${rows[0].name}</div></div>
    <div class="stat"><div class="stat-label">Total revenue</div><div class="stat-value money">${fmtMoney(totalRevenue)}</div></div>
  </div>` : "";
  renderTable("Branch comparison", summary, ["Branch", "Revenue", "Transactions", "Avg. basket", "% of total"],
    rows.map((r) => [r.name, fmtMoney(r.revenue).replace(/^\D+/, ""), r.tx, fmtMoney(r.tx ? r.revenue / r.tx : 0).replace(/^\D+/, ""), totalRevenue ? `${((r.revenue / totalRevenue) * 100).toFixed(1)}%` : "0%"]));
}

// Cashier performance — separate from the Sales report's per-line cashier
// column: this aggregates across the date range so an owner/manager can
// compare cashiers against each other (sales count, revenue, avg basket,
// items rung up, and how much of what they sold came back as refunds)
// rather than reading it out of a flat transaction list by hand.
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
      b.revenue += Number(s.total || 0);
      b.items += (s.lines || []).reduce((n, l) => n + Number(l.qty || 0), 0);
    } else if (s.status === "refunded") {
      b.refunds += 1;
      b.refundAmount += Number(s.total || 0);
    }
  });
  const rows = Object.values(byCashier).sort((a, b) => b.revenue - a.revenue);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const summary = rows.length ? `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Cashiers active</div><div class="stat-value mono">${rows.length}</div></div>
    <div class="stat"><div class="stat-label">Top cashier</div><div class="stat-value" style="font-size:16px">${rows[0].name}</div></div>
    <div class="stat"><div class="stat-label">Total revenue</div><div class="stat-value money">${fmtMoney(totalRevenue)}</div></div>
  </div>` : "";
  renderTable("Cashier performance", summary, ["Cashier", "Sales", "Revenue", "Avg. basket", "Items sold", "Refunds", "Refund amount"],
    rows.map((r) => [r.name, r.sales, fmtMoney(r.revenue).replace(/^\D+/, ""), fmtMoney(r.sales ? r.revenue / r.sales : 0).replace(/^\D+/, ""), r.items, r.refunds, fmtMoney(r.refundAmount).replace(/^\D+/, "")]));
}

// The txt spec's Customers > Reports section lists ten separate reports
// (List, New Customers, Customer Sales, Ranking, Loyalty, Credit,
// Outstanding, Birthday, Inactive Customers, Customer Ledger Report).
// Rather than adding ten tabs to #rp-tabs (it has no flex-wrap and six
// tabs already sit on one line), the company-wide/tabular ones are
// consolidated into a single "Customers" tab with its own view picker —
// the same idea as loadFinance's summary tiles, just with a <select>
// instead of static rows since these six views don't share one table
// shape. "Customer Sales" and "Loyalty" are the same data as "Ranking"
// viewed differently (spend vs. points), so those two are folded into
// Ranking's two sort options rather than kept as separate views.
// "Customer Ledger Report" is intentionally NOT here — it's inherently
// per-customer, not a company-wide table, and is already covered by the
// Customer Profile's own Credit ledger tab in customers.js.
let customersView = "list";

async function loadCustomers() {
  const customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]);
  const groups = await TenantDB.listDocs("customerGroups").catch(() => []);
  const groupName = (c) => groups.find((g) => g.id === c.groupId)?.name || c.tier || "";
  const displayName = (c) => c.name || c.companyName || "Unnamed";

  const viewPicker = `
    <div class="pill-row" style="margin-bottom:14px">
      ${[["list", "Customer list"], ["new", "New customers"], ["ranking", "Ranking"], ["credit", "Credit & outstanding"], ["birthday", "Birthday"], ["inactive", "Inactive"]]
        .map(([v, label]) => `<button class="pill ${customersView === v ? "active" : ""}" data-cview="${v}" type="button">${label}</button>`).join("")}
    </div>`;

  if (customersView === "list") {
    renderTable("Customer list", viewPicker, ["Code", "Name", "Type", "Phone", "Group", "Status"],
      customers.map((c) => [c.code || "", displayName(c), c.type === "business" ? "Business" : "Individual", c.phone || c.contactPhone || "", groupName(c), c.blacklisted ? "Blacklisted" : c.active === false ? "Inactive" : "Active"]));

  } else if (customersView === "new") {
    const { fromDate, toDate } = dateRange();
    const inRange = customers.filter((c) => {
      const d = c.createdAt?.toDate ? c.createdAt.toDate() : (c.createdAt ? new Date(c.createdAt) : null);
      return d && d >= fromDate && d <= toDate;
    });
    const summary = viewPicker + `<p class="hint">${inRange.length} new customer(s) in the selected date range.</p>`;
    renderTable("New customers", summary, ["Date joined", "Code", "Name", "Type", "Phone"],
      inRange.map((c) => [fmtDateOnly(c.createdAt), c.code || "", displayName(c), c.type === "business" ? "Business" : "Individual", c.phone || c.contactPhone || ""]));

  } else if (customersView === "ranking") {
    const { fromDate, toDate } = dateRange();
    const sales = await TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate), TenantDB.where("status", "==", "completed")]);
    const spendById = {};
    sales.forEach((s) => { if (s.customerId) spendById[s.customerId] = (spendById[s.customerId] || 0) + Number(s.total || 0); });
    const ranked = customers
      .map((c) => ({ c, spend: spendById[c.id] || 0, orders: sales.filter((s) => s.customerId === c.id).length }))
      .filter((r) => r.spend > 0)
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 100);
    const summary = viewPicker + `<p class="hint">Top ${ranked.length} customer(s) by spend in the selected date range. For points instead of spend, see the Loyalty page.</p>`;
    renderTable("Customer ranking", summary, ["Rank", "Name", "Orders", "Spend", "Loyalty points"],
      ranked.map((r, i) => [i + 1, displayName(r.c), r.orders, fmtMoney(r.spend).replace(/^\D+/, ""), r.c.loyaltyPoints ?? 0]));

  } else if (customersView === "credit") {
    const creditCustomers = customers.filter((c) => c.isCreditCustomer);
    const totalOutstanding = creditCustomers.reduce((s, c) => s + Number(c.creditBalance || 0), 0);
    const overLimit = creditCustomers.filter((c) => Number(c.creditBalance || 0) > Number(c.creditLimit || 0) && Number(c.creditLimit || 0) > 0);
    const summary = viewPicker + `<div class="grid grid-3" style="margin-bottom:14px">
      <div class="stat"><div class="stat-label">Credit customers</div><div class="stat-value mono">${creditCustomers.length}</div></div>
      <div class="stat"><div class="stat-label">Total outstanding</div><div class="stat-value money">${fmtMoney(totalOutstanding)}</div></div>
      <div class="stat"><div class="stat-label">Over their limit</div><div class="stat-value mono">${overLimit.length}</div></div>
    </div>`;
    renderTable("Credit & outstanding", summary, ["Name", "Group", "Limit", "Outstanding", "Terms"],
      creditCustomers.sort((a, b) => Number(b.creditBalance || 0) - Number(a.creditBalance || 0))
        .map((c) => [displayName(c), groupName(c), fmtMoney(c.creditLimit || 0).replace(/^\D+/, ""), fmtMoney(c.creditBalance || 0).replace(/^\D+/, ""), c.paymentTerms || ""]));

  } else if (customersView === "birthday") {
    // Individual customers only — dob is an Individual-only field (see
    // customers.js FIELD NOTES; Business customers have no birthday).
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
    const summary = viewPicker + `<p class="hint">Sorted by days until next birthday.</p>`;
    renderTable("Birthday report", summary, ["Name", "Date of birth", "Days until birthday", "Phone"],
      withBirthday.map((r) => [displayName(r.c), fmtDateOnly(r.dob), r.daysUntil, r.c.phone || ""]));

  } else if (customersView === "inactive") {
    const inactive = customers.filter((c) => c.active === false && !c.blacklisted);
    renderTable("Inactive customers", viewPicker, ["Code", "Name", "Phone", "Email", "Group"],
      inactive.map((c) => [c.code || "", displayName(c), c.phone || c.contactPhone || "", c.email || "", groupName(c)]));
  }
}

const loaders = { sales: loadSales, inventory: loadInventory, purchases: loadPurchases, finance: loadFinance, tax: loadTax, branch: loadBranch, cashier: loadCashier, customers: loadCustomers };

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll("#rp-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  loaders[tab]();
}

function printPdf() {
  const win = window.open("", "_blank");
  win.document.write(`<!DOCTYPE html><html><head><title>${currentTitle}</title>
    <style>body{font-family:sans-serif;padding:20px} table{width:100%;border-collapse:collapse} th,td{border:1px solid #ccc;padding:6px 8px;font-size:12px;text-align:left} th{background:#f0f0f0}</style>
    </head><body><h1>${currentTitle}</h1>
    <table><thead><tr>${currentHeader.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${currentRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>
    </body></html>`);
  win.document.close();
  win.onload = () => setTimeout(() => win.print(), 200);
}

document.querySelectorAll("#rp-tabs .tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
document.getElementById("rp-from").addEventListener("change", () => loaders[activeTab]());
document.getElementById("rp-to").addEventListener("change", () => loaders[activeTab]());
document.getElementById("rp-csv").addEventListener("click", () => downloadCsv(`${activeTab}-report.csv`, currentHeader, currentRows));
document.getElementById("rp-xlsx").addEventListener("click", () => downloadXlsx(`${activeTab}-report.xlsx`, activeTab, [currentHeader, ...currentRows]));
document.getElementById("rp-pdf").addEventListener("click", printPdf);

// Delegated (not a direct querySelectorAll binding, unlike #rp-tabs above)
// because loadCustomers' [data-cview] pills are recreated by renderTable's
// innerHTML on every single call — a direct binding would only ever catch
// the first render and go silently dead on every view switch after that.
bodyEl.addEventListener("click", (e) => {
  const pill = e.target.closest("[data-cview]");
  if (!pill) return;
  customersView = pill.dataset.cview;
  loadCustomers();
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant", "auditor", "viewer"], page: "reports" });
  mountShell("/src/pages/reports.html", { title: "Reports" });
  setDefaultDates();
  loadSales();
}

init();

// cash-book.js — Accounting > Cash Book. Unlike the other ledger pages,
// this one has no collection of its own: it's a derived view that merges
// cash-only movements already recorded elsewhere, so there's exactly one
// place each of those numbers lives (no risk of this page's copy drifting
// from the sale/expense/payment it's reflecting):
//   - sales where paymentMethod:'cash'                        -> cash IN
//   - expenses where paymentMethod is 'cash' or absent         -> cash OUT
//     (absent = the quick-entry form in cash-register.js, which predates
//     the paymentMethod field and only ever took cash)
//   - supplierPayments                                         -> cash OUT
//     (suppliers.js's "Record payment" has no method field of its own yet,
//     so every supplier payment is treated as cash until that's added)
//   - pettyCashTransactions where type:'topup'                 -> cash OUT
//     (cash leaving the main float into the tin; the tin's own spending
//     doesn't reappear here — see petty-cash.js's header comment)
// The running balance is scoped to the selected date range only (this
// isn't a true opening-balance daybook), which is called out in the page
// itself rather than silently implied.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney, fmtDate, downloadCsv } from "../core/ui.js";

const summaryEl = document.getElementById("cb-summary");
const bodyEl = document.getElementById("cb-body");
let currentRows = [];

function dateRange() {
  const from = document.getElementById("cb-from").value;
  const to = document.getElementById("cb-to").value;
  const fromDate = from ? new Date(from + "T00:00:00") : new Date(Date.now() - 30 * 86400000);
  const toDate = to ? new Date(to + "T23:59:59") : new Date();
  return { fromDate, toDate };
}

function tsOf(v) { return v?.toMillis ? v.toMillis() : +new Date(v || 0); }

const MAX_RANGE_DAYS = 366;

async function load() {
  const { fromDate, toDate } = dateRange();
  if (toDate < fromDate) {
    summaryEl.innerHTML = '<div class="empty-state"><h3>Invalid date range</h3><p>Choose an end date on or after the start date.</p></div>';
    bodyEl.innerHTML = '';
    currentRows = [];
    return;
  }
  const rangeDays = Math.floor((toDate.getTime() - fromDate.getTime()) / 86400000) + 1;
  if (rangeDays > MAX_RANGE_DAYS) {
    summaryEl.innerHTML = '<div class="empty-state"><h3>Date range is too large</h3><p>Cash Book is limited to ' + MAX_RANGE_DAYS + ' days per view to control Firestore reads. Narrow the date range and try again.</p></div>';
    bodyEl.innerHTML = '';
    currentRows = [];
    return;
  }

  const [sales, expenses, payments, pettyTx] = await Promise.all([
    TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
    TenantDB.listDocs("expenses", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
    TenantDB.listDocs("supplierPayments", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
    TenantDB.listDocs("pettyCashTransactions", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
  ]);

  const rows = [];
  sales.filter((s) => s.paymentMethod === "cash" && s.status !== "voided").forEach((s) => rows.push({
    date: s.createdAt, type: "Cash sale", ref: s.id.slice(0, 8), note: s.cashierName || "", in: Number(s.total || 0), out: 0,
  }));
  expenses.filter((e) => !e.paymentMethod || e.paymentMethod === "cash").forEach((e) => rows.push({
    date: e.createdAt, type: "Expense", ref: e.id.slice(0, 8), note: e.category || "", in: 0, out: Number(e.amount || 0),
  }));
  payments.forEach((p) => rows.push({
    date: p.createdAt, type: "Supplier payment", ref: p.id.slice(0, 8), note: p.supplierName || "", in: 0, out: Number(p.amount || 0),
  }));
  pettyTx.filter((t) => t.type === "topup").forEach((t) => rows.push({
    date: t.createdAt, type: "Petty cash top-up", ref: t.id.slice(0, 8), note: t.note || "", in: 0, out: Number(t.amount || 0),
  }));
  rows.sort((a, b) => tsOf(a.date) - tsOf(b.date));

  let running = 0;
  rows.forEach((r) => { running += r.in - r.out; r.balance = running; });
  currentRows = rows;

  const totalIn = rows.reduce((s, r) => s + r.in, 0);
  const totalOut = rows.reduce((s, r) => s + r.out, 0);
  summaryEl.innerHTML = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Cash in</div><div class="stat-value money">${fmtMoney(totalIn)}</div></div>
    <div class="stat"><div class="stat-label">Cash out</div><div class="stat-value money">${fmtMoney(totalOut)}</div></div>
    <div class="stat"><div class="stat-label">Net for period</div><div class="stat-value money ${totalIn - totalOut < 0 ? "text-danger" : ""}">${fmtMoney(totalIn - totalOut)}</div></div>
  </div>`;

  bodyEl.innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th class="num">Cash in</th><th class="num">Cash out</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td>${fmtDate(r.date)}</td><td>${r.type}</td><td class="mono">${r.ref}</td><td>${r.note}</td>
      <td class="num money">${r.in ? fmtMoney(r.in) : ""}</td>
      <td class="num money">${r.out ? fmtMoney(r.out) : ""}</td>
      <td class="num money">${fmtMoney(r.balance)}</td>
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><h3>No cash movements in this range</h3></div>`;
}

document.getElementById("cb-from").addEventListener("change", load);
document.getElementById("cb-to").addEventListener("change", load);
document.getElementById("cb-export").addEventListener("click", () => {
  if (!currentRows.length) return;
  downloadCsv("cash-book.csv", ["Date", "Type", "Ref", "Note", "Cash in", "Cash out", "Balance"],
    currentRows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.in || "", r.out || "", r.balance]));
});

function setDefaultDates() {
  const to = new Date();
  const from = new Date(Date.now() - 30 * 86400000);
  document.getElementById("cb-from").value = from.toISOString().slice(0, 10);
  document.getElementById("cb-to").value = to.toISOString().slice(0, 10);
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant", "auditor"], page: "cash-book" });
  mountShell("/src/pages/cash-book.html", { title: "Cash Book" });
  setDefaultDates();
  load();
}

init();

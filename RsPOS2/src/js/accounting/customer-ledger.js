// customer-ledger.js — Accounting > Customer Ledger. A full per-customer
// statement: every sale (any payment method, for context) plus every
// creditTransactions row (payments/adjustments against a credit account),
// merged chronologically. Only rows that actually moved creditBalance
// carry a Debit/Credit and feed the running balance — a cash/card/e-wallet
// sale shows in the history for context but is "Paid in full", not a
// balance movement, exactly mirroring what checkout.js itself does to
// creditBalance (see checkout.js's patch.creditBalance branch).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney, fmtDate, downloadCsv, debounce } from "../core/ui.js";

const searchEl = document.getElementById("cl-search");
const selectEl = document.getElementById("cl-customer");
const summaryEl = document.getElementById("cl-summary");
const bodyEl = document.getElementById("cl-body");
let customers = [];
let currentRows = [];
let currentCustomerName = "";

function displayName(c) { return c.name || c.companyName || "Unnamed"; }

function populateSelect(filter) {
  const term = (filter || "").toLowerCase();
  const filtered = !term ? customers : customers.filter((c) => displayName(c).toLowerCase().includes(term) || (c.phone || "").includes(term));
  const prev = selectEl.value;
  selectEl.innerHTML = `<option value="">— Choose a customer —</option>${filtered.map((c) => `<option value="${c.id}">${displayName(c)}</option>`).join("")}`;
  if (filtered.some((c) => c.id === prev)) selectEl.value = prev;
}

async function loadLedger(customerId) {
  const cust = customers.find((c) => c.id === customerId);
  if (!cust) { summaryEl.innerHTML = ""; bodyEl.innerHTML = ""; return; }
  currentCustomerName = displayName(cust);

  const [sales, creditTx] = await Promise.all([
    TenantDB.listDocs("sales", [TenantDB.where("customerId", "==", customerId)]),
    TenantDB.listDocs("creditTransactions", [TenantDB.where("customerId", "==", customerId)]),
  ]);

  const rows = [];
  sales.forEach((s) => {
    const isCredit = s.paymentMethod === "credit";
    rows.push({
      date: s.createdAt, type: "Sale", ref: s.id.slice(0, 8),
      note: isCredit ? "Credit sale" : `Paid — ${s.paymentMethod || ""}`,
      debit: isCredit ? Number(s.total || 0) : 0, credit: 0, affectsBalance: isCredit,
    });
  });
  creditTx.forEach((t) => {
    rows.push({
      date: t.createdAt, type: t.kind === "payment" ? "Payment" : "Adjustment", ref: t.id.slice(0, 8),
      note: t.reason || "",
      debit: t.kind === "adjustment" ? Number(t.amount || 0) : 0,
      credit: t.kind === "payment" ? Number(t.amount || 0) : 0,
      affectsBalance: true,
    });
  });
  rows.sort((a, b) => (a.date?.toMillis ? a.date.toMillis() : +new Date(a.date || 0)) - (b.date?.toMillis ? b.date.toMillis() : +new Date(b.date || 0)));

  let running = 0;
  rows.forEach((r) => { if (r.affectsBalance) running += r.debit - r.credit; r.balance = r.affectsBalance ? running : null; });
  currentRows = rows;

  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  summaryEl.innerHTML = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Current balance owed</div><div class="stat-value money ${Number(cust.creditBalance) > 0 ? "text-danger" : ""}">${fmtMoney(cust.creditBalance || 0)}</div></div>
    <div class="stat"><div class="stat-label">Credit limit</div><div class="stat-value money">${fmtMoney(cust.creditLimit || 0)}</div></div>
    <div class="stat"><div class="stat-label">Lifetime debit / credit</div><div class="stat-value mono">${fmtMoney(totalDebit).replace(/^\D+/, "")} / ${fmtMoney(totalCredit).replace(/^\D+/, "")}</div></div>
  </div>`;

  bodyEl.innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td>${fmtDate(r.date)}</td><td>${r.type}</td><td class="mono">${r.ref}</td><td>${r.note}</td>
      <td class="num money">${r.debit ? fmtMoney(r.debit) : ""}</td>
      <td class="num money">${r.credit ? fmtMoney(r.credit) : ""}</td>
      <td class="num money">${r.balance != null ? fmtMoney(r.balance) : "—"}</td>
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><h3>No transactions for this customer yet</h3></div>`;
}

selectEl.addEventListener("change", () => loadLedger(selectEl.value));
searchEl.addEventListener("input", debounce(() => populateSelect(searchEl.value), 200));
document.getElementById("cl-export").addEventListener("click", () => {
  if (!currentRows.length) return;
  downloadCsv(`customer-ledger-${currentCustomerName}.csv`, ["Date", "Type", "Ref", "Note", "Debit", "Credit", "Balance"],
    currentRows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.debit || "", r.credit || "", r.balance != null ? r.balance : ""]));
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant", "auditor"], page: "customer-ledger" });
  mountShell("/src/pages/customer-ledger.html", { title: "Customer Ledger" });
  customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]);
  populateSelect("");
  const params = new URLSearchParams(location.search);
  if (params.get("customer")) { selectEl.value = params.get("customer"); loadLedger(selectEl.value); }
}

init();

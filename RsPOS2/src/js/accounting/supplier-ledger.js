// supplier-ledger.js — Accounting > Supplier Ledger. The full AP statement
// for one supplier: every supplierInvoice (debit — raises what's owed),
// every supplierPayment (credit — money paid out), and every
// purchaseReturn (credit — a debit note for goods sent back), merged
// chronologically with a running balance that should track
// suppliers.{outstanding} exactly, since those three writers are the only
// things that ever move it (see suppliers.js's header comment).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney, fmtDate, downloadCsv } from "../core/ui.js";

const selectEl = document.getElementById("sl-supplier");
const summaryEl = document.getElementById("sl-summary");
const bodyEl = document.getElementById("sl-body");
let suppliers = [];
let currentRows = [];
let currentSupplierName = "";

async function loadLedger(supplierId) {
  const supplier = suppliers.find((s) => s.id === supplierId);
  if (!supplier) { summaryEl.innerHTML = ""; bodyEl.innerHTML = ""; return; }
  currentSupplierName = supplier.name;

  const [invoices, payments, returns] = await Promise.all([
    TenantDB.listDocs("supplierInvoices", [TenantDB.where("supplierId", "==", supplierId)]),
    TenantDB.listDocs("supplierPayments", [TenantDB.where("supplierId", "==", supplierId)]),
    TenantDB.listDocs("purchaseReturns", [TenantDB.where("supplierId", "==", supplierId)]),
  ]);

  const rows = [];
  invoices.forEach((inv) => rows.push({
    date: inv.createdAt, type: "Invoice", ref: inv.invoiceNo || inv.id.slice(0, 8),
    note: inv.grnId ? `Matched to GRN ${inv.grnId.slice(0, 8)}` : "", debit: Number(inv.amount || 0), credit: 0,
  }));
  payments.forEach((p) => rows.push({
    date: p.createdAt, type: "Payment", ref: p.id.slice(0, 8), note: "", debit: 0, credit: Number(p.amount || 0),
  }));
  returns.forEach((r) => rows.push({
    date: r.createdAt, type: "Return", ref: r.id.slice(0, 8), note: r.reason || "", debit: 0, credit: Number(r.total || 0),
  }));
  rows.sort((a, b) => (a.date?.toMillis ? a.date.toMillis() : +new Date(a.date || 0)) - (b.date?.toMillis ? b.date.toMillis() : +new Date(b.date || 0)));

  let running = 0;
  rows.forEach((r) => { running += r.debit - r.credit; r.balance = running; });
  currentRows = rows;

  const totalInvoiced = invoices.reduce((s, i) => s + Number(i.amount || 0), 0);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const totalReturned = returns.reduce((s, r) => s + Number(r.total || 0), 0);
  summaryEl.innerHTML = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Outstanding balance</div><div class="stat-value money ${Number(supplier.outstanding) > 0 ? "text-danger" : ""}">${fmtMoney(supplier.outstanding || 0)}</div></div>
    <div class="stat"><div class="stat-label">Total invoiced</div><div class="stat-value money">${fmtMoney(totalInvoiced)}</div></div>
    <div class="stat"><div class="stat-label">Total paid / returned</div><div class="stat-value mono">${fmtMoney(totalPaid).replace(/^\D+/, "")} / ${fmtMoney(totalReturned).replace(/^\D+/, "")}</div></div>
  </div>`;

  bodyEl.innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td>${fmtDate(r.date)}</td><td>${r.type}</td><td class="mono">${r.ref}</td><td>${r.note}</td>
      <td class="num money">${r.debit ? fmtMoney(r.debit) : ""}</td>
      <td class="num money">${r.credit ? fmtMoney(r.credit) : ""}</td>
      <td class="num money">${fmtMoney(r.balance)}</td>
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><h3>No transactions for this supplier yet</h3></div>`;
}

selectEl.addEventListener("change", () => loadLedger(selectEl.value));
document.getElementById("sl-export").addEventListener("click", () => {
  if (!currentRows.length) return;
  downloadCsv(`supplier-ledger-${currentSupplierName}.csv`, ["Date", "Type", "Ref", "Note", "Debit", "Credit", "Balance"],
    currentRows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.debit || "", r.credit || "", r.balance]));
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant", "auditor"], page: "supplier-ledger" });
  mountShell("/src/pages/supplier-ledger.html", { title: "Supplier Ledger" });
  suppliers = await TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]);
  selectEl.innerHTML += suppliers.map((s) => `<option value="${s.id}">${s.name}</option>`).join("");
  const params = new URLSearchParams(location.search);
  if (params.get("supplier")) { selectEl.value = params.get("supplier"); loadLedger(selectEl.value); }
}

init();

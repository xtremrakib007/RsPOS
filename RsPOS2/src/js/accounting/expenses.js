// expenses.js — Accounting > Expenses. The full-featured counterpart to
// the quick "Add expense" tab tucked inside cash-register.js (same
// `expenses` collection — a category/amount/note logged there shows up
// here too, just with paymentMethod defaulting to "cash" since that
// quick-entry form predates the field). This page adds a payment method
// (cash / bank / petty cash), date-range filtering, a category breakdown,
// and edit/delete (owner/manager only, matching firestore.rules). Picking
// "Petty cash" as the method also drops a matching entry into
// pettyCashTransactions so the tin's own ledger stays in sync — see
// petty-cash.js's header comment for why that ledger is derived, not
// stored.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate, fmtDateOnly, downloadCsv } from "../core/ui.js";

const listEl = document.getElementById("ex-list");
const summaryEl = document.getElementById("ex-summary");
let expenses = [];
let pettyBalance = 0;

function dateRange() {
  const from = document.getElementById("ex-from").value;
  const to = document.getElementById("ex-to").value;
  const fromDate = from ? new Date(from + "T00:00:00") : null;
  const toDate = to ? new Date(to + "T23:59:59") : null;
  return { fromDate, toDate };
}

function filtered() {
  const { fromDate, toDate } = dateRange();
  return expenses.filter((e) => {
    const ts = e.createdAt?.toDate ? e.createdAt.toDate() : new Date(e.createdAt || 0);
    if (fromDate && ts < fromDate) return false;
    if (toDate && ts > toDate) return false;
    return true;
  });
}

function methodBadge(m) {
  const label = { cash: "Cash", bank: "Bank", pettyCash: "Petty cash" }[m || "cash"] || m;
  return `<span class="badge badge-muted">${label}</span>`;
}

function render() {
  const rows = filtered();
  const total = rows.reduce((s, e) => s + Number(e.amount || 0), 0);
  const byCategory = {};
  rows.forEach((e) => { byCategory[e.category || "Uncategorized"] = (byCategory[e.category || "Uncategorized"] || 0) + Number(e.amount || 0); });
  const topCategories = Object.entries(byCategory).sort((a, b) => b[1] - a[1]).slice(0, 3);

  summaryEl.innerHTML = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Total (selected range)</div><div class="stat-value money">${fmtMoney(total)}</div></div>
    <div class="stat"><div class="stat-label">Entries</div><div class="stat-value mono">${rows.length}</div></div>
    <div class="stat"><div class="stat-label">Top categories</div><div class="stat-value" style="font-size:13px">${topCategories.map(([c, a]) => `${c}: ${fmtMoney(a)}`).join("<br>") || "—"}</div></div>
  </div>`;

  const session = Session.get();
  const canEdit = session?.role === "owner" || session?.role === "manager";

  listEl.innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Category</th><th>Note</th><th>Method</th><th class="num">Amount</th>${canEdit ? "<th></th>" : ""}</tr></thead>
    <tbody>${rows.map((e) => `<tr>
      <td>${fmtDateOnly(e.createdAt)}</td><td>${e.category || "—"}</td><td>${e.note || ""}</td>
      <td>${methodBadge(e.paymentMethod)}</td>
      <td class="num money">${fmtMoney(e.amount)}</td>
      ${canEdit ? `<td style="text-align:right"><button class="btn btn-sm btn-ghost" data-del="${e.id}" type="button">Delete</button></td>` : ""}
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><h3>No expenses in this range</h3></div>`;

  listEl.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const e = expenses.find((x) => x.id === b.dataset.del);
    if (!confirm(`Delete expense "${e.category || ""}" of ${fmtMoney(e.amount)}?`)) return;
    try {
      await TenantDB.deleteDocById("expenses", e.id);
      Toast.ok("Expense deleted");
    } catch (err) {
      Toast.err("Delete failed: " + err.message);
    }
  }));
}

function openNewExpense() {
  Modal.open({
    title: "Add expense",
    bodyHtml: `
      <div class="field"><label>Category</label><input id="ex-cat" placeholder="e.g. Utilities, Rent, Transport" /></div>
      <div class="field"><label>Amount</label><input id="ex-amount" type="number" step="0.01" min="0.01" /></div>
      <div class="field"><label>Payment method</label><select id="ex-method">
        <option value="cash">Cash</option><option value="bank">Bank</option><option value="pettyCash">Petty cash</option>
      </select></div>
      <div class="field"><label>Note</label><input id="ex-note" /></div>
      <div id="ex-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="ex-save" type="button">Save expense</button>`,
    onMount(body, close) {
      body.querySelector("#ex-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#ex-error");
        const category = body.querySelector("#ex-cat").value.trim();
        const amount = Number(body.querySelector("#ex-amount").value || 0);
        const paymentMethod = body.querySelector("#ex-method").value;
        const note = body.querySelector("#ex-note").value.trim();
        if (!category) { errEl.textContent = "Enter a category."; errEl.hidden = false; return; }
        if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than zero."; errEl.hidden = false; return; }
        if (paymentMethod === "pettyCash" && amount > pettyBalance) {
          errEl.textContent = `Amount exceeds the petty cash tin balance (${fmtMoney(pettyBalance)}).`; errEl.hidden = false; return;
        }
        try {
          const expenseId = await TenantDB.createDoc("expenses", { category, amount, paymentMethod, note, branchId: Session.get().branchId || null });
          if (paymentMethod === "pettyCash") {
            await TenantDB.createDoc("pettyCashTransactions", { type: "expense", amount, category, note: note || `Expense ${expenseId.slice(0, 8)}`, expenseId });
          }
          Toast.ok("Expense recorded");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("ex-add").addEventListener("click", openNewExpense);
document.getElementById("ex-from").addEventListener("change", render);
document.getElementById("ex-to").addEventListener("change", render);
document.getElementById("ex-export").addEventListener("click", () => {
  const rows = filtered();
  downloadCsv("expenses.csv", ["Date", "Category", "Note", "Method", "Amount"],
    rows.map((e) => [fmtDateOnly(e.createdAt), e.category || "", e.note || "", e.paymentMethod || "cash", e.amount || 0]));
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant"], page: "expenses" });
  mountShell("/src/pages/expenses.html", { title: "Expenses" });
  const to = new Date(); const from = new Date(Date.now() - 30 * 86400000);
  document.getElementById("ex-from").value = from.toISOString().slice(0, 10);
  document.getElementById("ex-to").value = to.toISOString().slice(0, 10);

  TenantDB.listDocs("pettyCashTransactions").then((txns) => {
    pettyBalance = txns.reduce((s, t) => s + (t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);
  });

  TenantDB.watchDocs("expenses", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], (list) => { expenses = list; render(); });
}

init();

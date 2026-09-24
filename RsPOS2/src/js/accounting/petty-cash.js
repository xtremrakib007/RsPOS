// petty-cash.js — Accounting > Petty Cash. The tin's balance is never
// stored as its own mutable field (that would need a write rule wide
// enough for accountant to touch a shared settings doc, and two people
// topping up at once could race); instead it's always derived by summing
// this append-only pettyCashTransactions ledger, the same pattern
// suppliers.js/customers.js use for their own balances but without even
// the risk of a stale cached number. A top-up is cash moving OUT of the
// main register/bank into the tin (so it shows as a cash-out line in Cash
// Book); an expense paid from the tin does not touch Cash Book again —
// that cash already left the main float the moment it was topped up.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";

const summaryEl = document.getElementById("pc-summary");
const listEl = document.getElementById("pc-list");
let txns = [];

function render() {
  const balance = txns.reduce((s, t) => s + (t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);
  summaryEl.innerHTML = `<div class="grid grid-3" style="margin-bottom:14px">
    <div class="stat"><div class="stat-label">Tin balance</div><div class="stat-value money">${fmtMoney(balance)}</div></div>
    <div class="stat"><div class="stat-label">Total topped up</div><div class="stat-value money">${fmtMoney(txns.filter((t) => t.type === "topup").reduce((s, t) => s + Number(t.amount || 0), 0))}</div></div>
    <div class="stat"><div class="stat-label">Total spent</div><div class="stat-value money">${fmtMoney(txns.filter((t) => t.type === "expense").reduce((s, t) => s + Number(t.amount || 0), 0))}</div></div>
  </div>`;

  let running = 0;
  const withBalance = [...txns].reverse().map((t) => {
    running += t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0);
    return { ...t, balance: running };
  });

  listEl.innerHTML = withBalance.length ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Note</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead>
    <tbody>${withBalance.slice().reverse().map((t) => `<tr>
      <td>${fmtDate(t.createdAt)}</td>
      <td>${t.type === "topup" ? `<span class="badge badge-ok">Top-up</span>` : `<span class="badge badge-warn">Expense</span>`}</td>
      <td>${t.category || "—"}</td><td>${t.note || ""}</td>
      <td class="num money">${t.type === "topup" ? "+" : "-"}${fmtMoney(t.amount)}</td>
      <td class="num money">${fmtMoney(t.balance)}</td>
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><h3>No petty cash activity yet</h3></div>`;
}

function openTopup() {
  Modal.open({
    title: "Top up petty cash",
    bodyHtml: `
      <div class="field"><label>Amount</label><input id="pc-amount" type="number" step="0.01" min="0.01" /></div>
      <div class="field"><label>Note</label><input id="pc-note" placeholder="e.g. Monthly float top-up" /></div>
      <div id="pc-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="pc-save" type="button">Top up</button>`,
    onMount(body, close) {
      body.querySelector("#pc-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#pc-error");
        const amount = Number(body.querySelector("#pc-amount").value || 0);
        if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than zero."; errEl.hidden = false; return; }
        try {
          await TenantDB.createDoc("pettyCashTransactions", { type: "topup", amount, note: body.querySelector("#pc-note").value.trim() });
          Toast.ok("Petty cash topped up");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

function openExpense() {
  const balance = txns.reduce((s, t) => s + (t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);
  Modal.open({
    title: "Record petty cash expense",
    bodyHtml: `
      <p class="hint">Available in tin: <strong class="money">${fmtMoney(balance)}</strong></p>
      <div class="field"><label>Category</label><input id="pc-cat" placeholder="e.g. Stationery, Delivery, Refreshments" /></div>
      <div class="field"><label>Amount</label><input id="pc-amount" type="number" step="0.01" min="0.01" max="${balance}" /></div>
      <div class="field"><label>Note</label><input id="pc-note" /></div>
      <div id="pc-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="pc-save" type="button">Record expense</button>`,
    onMount(body, close) {
      body.querySelector("#pc-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#pc-error");
        const amount = Number(body.querySelector("#pc-amount").value || 0);
        const category = body.querySelector("#pc-cat").value.trim();
        if (!category) { errEl.textContent = "Enter a category."; errEl.hidden = false; return; }
        if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than zero."; errEl.hidden = false; return; }
        if (amount > balance) { errEl.textContent = "Amount exceeds what's currently in the tin."; errEl.hidden = false; return; }
        try {
          await TenantDB.createDoc("pettyCashTransactions", { type: "expense", amount, category, note: body.querySelector("#pc-note").value.trim() });
          Toast.ok("Petty cash expense recorded");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("pc-topup").addEventListener("click", openTopup);
document.getElementById("pc-expense").addEventListener("click", openExpense);

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant"], page: "petty-cash" });
  mountShell("/src/pages/petty-cash.html", { title: "Petty Cash" });
  TenantDB.watchDocs("pettyCashTransactions", [TenantDB.orderBy("createdAt", "asc")], (list) => { txns = list; render(); });
}

init();

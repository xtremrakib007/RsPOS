// cash-register.js — PRD Finance: Cash In/Out, Expenses, Daily & Monthly
// Closing. A session tracks one till drawer from open to close: opening
// float, itemized cash-in/cash-out entries, and a reconciliation step where
// the counted cash is compared against what the sales+float+adjustments say
// should be there (the variance is the whole point of reconciliation, so
// it's shown even when nonzero rather than only surfacing a pass/fail).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";
import { renderCashCount } from "../lib/cash-count.js";
import { printDayClosingReport, printShiftReadingReport } from "../lib/print.js";
import { getTerminalId, todayBusinessDate, currentShift } from "../lib/terminal.js";
import { verifyManagerApproval } from "../lib/manager-approval.js";
import { db } from "../../config/firebase-config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let activeTab = "session";
let openSession = null;
let allSessions = [];
let expenses = [];
let registers = [];
const bodyEl = document.getElementById("cr-body");
// Default RM200 per the original Open Day business rules, now overridable
// per company from Settings > Company profile (openingFloatTarget) — falls
// back to 200 for companies that haven't set one. Fetched once in init();
// the counted float must EQUAL this exactly, not just meet a minimum —
// enforced here and again by firestore.rules so a modified client can't
// skip it.
let OPENING_FLOAT_TARGET = 200;
// Cash variance beyond this triggers the manager-approval gate on Close Day.
const VARIANCE_TOLERANCE = 10;

function cashTotal(entries) { return (entries || []).reduce((s, e) => s + Number(e.amount || 0), 0); }
let openingCountTotal = 0, openingCountBreakdown = {};
let closingCountTotal = 0, closingCountBreakdown = {};
let openRemarks = "";
let selectedRegisterId = null;
const terminalId = getTerminalId();
const REGISTER_STORAGE_KEY = "rspos:registerId";
selectedRegisterId = localStorage.getItem(REGISTER_STORAGE_KEY) || null;

async function salesSummaryFor(session) {
  const sales = await TenantDB.listDocs("sales", [
    TenantDB.where("createdAt", ">=", session.createdAt), TenantDB.where("status", "==", "completed"),
  ]);
  const byMethod = {};
  const add = (method, amount) => { byMethod[method] = +((byMethod[method] || 0) + amount).toFixed(2); };
  sales.forEach((s) => {
    if (s.paymentMethod === "split") (s.splits || []).forEach((sp) => add(sp.method, Number(sp.amount || 0)));
    else add(s.paymentMethod, Number(s.total || 0));
  });
  return byMethod;
}

async function expectedCashFor(session) {
  const sales = await TenantDB.listDocs("sales", [
    TenantDB.where("createdAt", ">=", session.createdAt), TenantDB.where("status", "==", "completed"),
  ]);
  const cashSales = sales.reduce((sum, s) => {
    if (s.paymentMethod === "cash") return sum + Number(s.total || 0);
    if (s.paymentMethod === "split") return sum + (s.splits || []).filter((sp) => sp.method === "cash").reduce((x, sp) => x + Number(sp.amount || 0), 0);
    return sum;
  }, 0);
  return Number(session.openingFloat || 0) + cashSales + cashTotal(session.cashIn) - cashTotal(session.cashOut);
}

async function renderSessionTab() {
  if (!openSession) {
    const businessDate = todayBusinessDate();
    const shift = currentShift();
    const s = Session.get();
    // "Only one Open Day per POS terminal per business day" — checked
    // against the sessions already loaded for this company (any status),
    // matched on this device's terminalId + today's business date. This is
    // a client-side check against the last 100 sessions (see the
    // watchDocs call in init()), not a Firestore rule — a real rule would
    // need a get()-based lookup keyed on terminalId+businessDate, which is
    // a reasonable follow-up but not built here.
    const alreadyOpenedToday = allSessions.find((sess) => sess.terminalId === terminalId && sess.businessDate === businessDate);
    const branchRegisters = registers.filter((r) => r.isActive !== false && (!s?.branchId || r.branchId === s.branchId));
    const detectedRows = `
      <div class="grid grid-2" style="margin-bottom:10px;font-size:13px">
        <div><span class="hint">Outlet</span><br>${s?.branchName || "—"}</div>
        <div><span class="hint">POS Terminal</span><br>${terminalId}</div>
        <div><span class="hint">Cashier</span><br>${s?.name || "—"}</div>
        <div><span class="hint">Shift</span><br>${shift}</div>
        <div><span class="hint">Date</span><br>${businessDate}</div>
      </div>`;

    if (alreadyOpenedToday) {
      bodyEl.innerHTML = `
        <div class="card" style="max-width:420px">
          <h2>Open Day already completed</h2>
          ${detectedRows}
          <p class="hint">This terminal already has an Open Day for today's business date (status: ${alreadyOpenedToday.status}). Only one Open Day is allowed per terminal per business day.</p>
        </div>`;
      return;
    }

    bodyEl.innerHTML = `
      <div class="card" style="max-width:420px">
        <h2>Open Day</h2>
        ${detectedRows}
        <div class="field">
          <label>Register</label>
          ${branchRegisters.length
            ? `<select id="of-register">${branchRegisters.map((r) => `<option value="${r.id}" ${r.id === selectedRegisterId ? "selected" : ""}>${r.name}</option>`).join("")}</select>
               <p class="hint" style="margin-top:4px">Remembered on this device — change it if this terminal has been moved to a different physical till.</p>`
            : `<p class="hint">No registers set up for ${s?.branchName || "this branch"} yet — an owner/manager can add one from Branches &gt; Manage registers. Open Day can proceed without one for now.</p>`}
        </div>
        <p class="hint">Count the opening float note-by-note — total must equal exactly ${fmtMoney(OPENING_FLOAT_TARGET)}.</p>
        <div id="of-count"></div>
        <div class="field" style="margin-top:10px"><label>Remarks (optional)</label><textarea id="of-remarks" rows="2"></textarea></div>
        <div id="of-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="of-open" type="button" style="margin-top:10px">Start Sales</button>
      </div>`;
    if (branchRegisters.length && !branchRegisters.some((r) => r.id === selectedRegisterId)) {
      selectedRegisterId = branchRegisters[0].id;
      document.getElementById("of-register").value = selectedRegisterId;
    }
    if (branchRegisters.length) {
      document.getElementById("of-register").addEventListener("change", (e) => {
        selectedRegisterId = e.target.value;
        localStorage.setItem(REGISTER_STORAGE_KEY, selectedRegisterId);
      });
    }
    renderCashCount(document.getElementById("of-count"), {
      onChange: (total, breakdown) => { openingCountTotal = total; openingCountBreakdown = breakdown; },
    });
    document.getElementById("of-open").addEventListener("click", async () => {
      const errEl = document.getElementById("of-error");
      if (Math.abs(openingCountTotal - OPENING_FLOAT_TARGET) > 0.001) {
        errEl.textContent = `Opening float must equal exactly ${fmtMoney(OPENING_FLOAT_TARGET)} — counted ${fmtMoney(openingCountTotal)}.`;
        errEl.hidden = false;
        return;
      }
      errEl.hidden = true;
      openRemarks = document.getElementById("of-remarks").value.trim();
      const chosenRegister = branchRegisters.find((r) => r.id === selectedRegisterId);
      try {
        await TenantDB.createDoc("cashRegisterSessions", {
          branchId: s.branchId, status: "open", openingFloat: openingCountTotal,
          openingFloatBreakdown: openingCountBreakdown, openedByName: s.name,
          terminalId, businessDate, shift, remarks: openRemarks || null,
          registerId: chosenRegister?.id || null, registerName: chosenRegister?.name || null,
          cashIn: [], cashOut: [],
        });
        Toast.ok("Open Day complete — Start Sales");
      } catch (e) { Toast.err("Failed: " + e.message); }
    });
    return;
  }

  const expected = await expectedCashFor(openSession);
  bodyEl.innerHTML = `
    <div class="grid grid-2">
      <div class="card">
        <h2>Session open since ${fmtDate(openSession.createdAt)}${openSession.registerName ? ` — ${openSession.registerName}` : ""}</h2>
        <div class="grid grid-2" style="margin-bottom:10px">
          <div class="stat"><div class="stat-label">Opening float</div><div class="stat-value money">${fmtMoney(openSession.openingFloat)}</div></div>
          <div class="stat"><div class="stat-label">Expected cash now</div><div class="stat-value money">${fmtMoney(expected)}</div></div>
        </div>
        <h3>Cash in</h3>
        <ul>${(openSession.cashIn || []).map((c) => `<li>${fmtMoney(c.amount)} — ${c.reason}</li>`).join("") || "<li class='hint'>None</li>"}</ul>
        <h3>Cash out</h3>
        <ul>${(openSession.cashOut || []).map((c) => `<li>${fmtMoney(c.amount)} — ${c.reason}</li>`).join("") || "<li class='hint'>None</li>"}</ul>
        <div class="field-row" style="margin-top:12px">
          <button class="btn" id="cr-cashin" type="button">+ Cash in</button>
          <button class="btn" id="cr-cashout" type="button">&minus; Cash out</button>
          <button class="btn btn-sm" id="cr-xreport" type="button">Print X Report</button>
        </div>
      </div>
      <div class="card">
        <h2>Close Day &amp; reconcile</h2>
        <p class="hint">Count the drawer note-by-note. A variance over ${fmtMoney(VARIANCE_TOLERANCE)} needs manager approval before Close Day can complete.</p>
        <div id="cr-count"></div>
        <p class="hint" id="cr-variance"></p>
        <button class="btn btn-primary btn-block" id="cr-close" type="button" style="margin-top:10px">Close Day</button>
      </div>
    </div>`;

  document.getElementById("cr-cashin").addEventListener("click", () => cashMove("cashIn"));
  document.getElementById("cr-cashout").addEventListener("click", () => cashMove("cashOut"));
  document.getElementById("cr-xreport").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = "Loading…";
    const salesByMethod = await salesSummaryFor(openSession).catch(() => ({}));
    printShiftReadingReport(openSession, {
      salesByMethod, expectedAmount: expected,
      companyName: Session.get()?.companyName, branchName: Session.get()?.branchName,
    });
    btn.disabled = false; btn.textContent = "Print X Report";
  });
  closingCountTotal = 0; closingCountBreakdown = {};
  let counted = false;
  renderCashCount(document.getElementById("cr-count"), {
    onChange: (total, breakdown) => {
      counted = true;
      closingCountTotal = total; closingCountBreakdown = breakdown;
      const variance = +(total - expected).toFixed(2);
      document.getElementById("cr-variance").innerHTML = `Variance: <strong class="${variance !== 0 ? "text-danger" : ""}">${fmtMoney(variance)}</strong> ${variance === 0 ? "— balanced" : variance > 0 ? "(over)" : "(short)"}`;
    },
  });
  document.getElementById("cr-close").addEventListener("click", async () => {
    if (!counted) { Toast.err("Count the drawer first."); return; }
    const closedSession = { ...openSession };
    const variance = +(closingCountTotal - expected).toFixed(2);

    let approval = null;
    if (Math.abs(variance) > VARIANCE_TOLERANCE) {
      approval = await requestManagerApproval(variance);
      if (!approval) return; // cancelled or failed — Close Day does not proceed
    }

    try {
      const closePayload = {
        status: "closed", closingCountedAmount: closingCountTotal, closingBreakdown: closingCountBreakdown,
        expectedAmount: expected, variance,
        closedAt: Date.now(), closedByName: Session.get().name,
        ...(approval ? { approvedByName: approval.name, approvedAt: Date.now() } : {}),
      };
      await TenantDB.updateDocById("cashRegisterSessions", openSession.id, closePayload);
      Toast.ok("Day closed");
      const salesByMethod = await salesSummaryFor(closedSession).catch(() => ({}));
      printDayClosingReport({ ...closedSession, ...closePayload }, {
        salesByMethod, openedByName: closedSession.openedByName, closedByName: closePayload.closedByName,
        companyName: Session.get()?.companyName, branchName: Session.get()?.branchName,
      });
    } catch (e) { Toast.err("Failed: " + e.message); }
  });
}

/** Opens a modal asking a manager/owner to enter their own username +
 * password to approve closing over the variance tolerance. Resolves to
 * { name } on success, or null if cancelled/failed (caller must not
 * proceed with Close Day in that case). */
function requestManagerApproval(variance) {
  return new Promise((resolve) => {
    let settled = false;
    Modal.open({
      title: "Manager approval required",
      bodyHtml: `
        <p class="hint">Cash variance of ${fmtMoney(variance)} exceeds the ${fmtMoney(VARIANCE_TOLERANCE)} tolerance. An owner or manager must approve before Close Day can complete.</p>
        <div class="field"><label>Manager username</label><input id="ap-username" autocomplete="off" /></div>
        <div class="field"><label>Manager password</label><input id="ap-password" type="password" /></div>
        <div id="ap-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="ap-approve" type="button">Approve</button>`,
      onMount(body, close) {
        body.querySelector("#ap-approve").addEventListener("click", async () => {
          const errEl = body.querySelector("#ap-error");
          const username = body.querySelector("#ap-username").value;
          const password = body.querySelector("#ap-password").value;
          if (!username || !password) { errEl.textContent = "Enter username and password."; errEl.hidden = false; return; }
          const btn = body.querySelector("#ap-approve");
          btn.disabled = true; btn.textContent = "Verifying…";
          const result = await verifyManagerApproval(username, password);
          btn.disabled = false; btn.textContent = "Approve";
          if (!result.ok) { errEl.textContent = result.error; errEl.hidden = false; return; }
          settled = true;
          close();
          resolve({ name: result.name });
        });
      },
      onClose() { if (!settled) resolve(null); },
    });
  });
}

function cashMove(field) {
  Modal.open({
    title: field === "cashIn" ? "Cash in" : "Cash out",
    bodyHtml: `
      <div class="field"><label>Amount</label><input id="cm-amount" type="number" step="0.01" /></div>
      <div class="field"><label>Reason</label><input id="cm-reason" placeholder="e.g. change top-up, petty cash withdrawal" /></div>
      <div id="cm-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="cm-save" type="button">Save</button>`,
    onMount(body, close) {
      body.querySelector("#cm-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#cm-error");
        const amount = Number(body.querySelector("#cm-amount").value || 0);
        const reason = body.querySelector("#cm-reason").value.trim();
        if (!(amount > 0) || !reason) { errEl.textContent = "Enter an amount and a reason."; errEl.hidden = false; return; }
        try {
          const entries = [...(openSession[field] || []), { amount, reason, at: new Date().toISOString(), by: Session.get().name }];
          await TenantDB.updateDocById("cashRegisterSessions", openSession.id, { [field]: entries });
          Toast.ok("Recorded");
          close();
        } catch (err) { errEl.textContent = "Failed: " + err.message; errEl.hidden = false; }
      });
    },
  });
}

function renderExpensesTab() {
  bodyEl.innerHTML = `
    <div class="card">
      <div class="toolbar"><h2 style="margin:0">Expenses</h2><div class="spacer"></div><button class="btn btn-primary" id="ex-add" type="button">Add expense</button></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Category</th><th>Note</th><th class="num">Amount</th></tr></thead>
        <tbody>${expenses.map((e) => `<tr><td>${fmtDate(e.createdAt)}</td><td>${e.category}</td><td>${e.note || ""}</td><td class="num money">${fmtMoney(e.amount)}</td></tr>`).join("") || `<tr><td colspan="4"><span class="hint">No expenses recorded.</span></td></tr>`}</tbody>
      </table></div>
    </div>`;
  document.getElementById("ex-add").addEventListener("click", () => {
    Modal.open({
      title: "Add expense",
      bodyHtml: `
        <div class="field"><label>Category</label><select id="ex-cat">${["Rent", "Utilities", "Salaries", "Supplies", "Maintenance", "Other"].map((c) => `<option>${c}</option>`).join("")}</select></div>
        <div class="field"><label>Amount</label><input id="ex-amount" type="number" step="0.01" /></div>
        <div class="field"><label>Note</label><input id="ex-note" /></div>
        <div id="ex-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="ex-save" type="button">Save</button>`,
      onMount(body, close) {
        body.querySelector("#ex-save").addEventListener("click", async () => {
          const errEl = body.querySelector("#ex-error");
          const amount = Number(body.querySelector("#ex-amount").value || 0);
          if (!(amount > 0)) { errEl.textContent = "Enter a valid amount."; errEl.hidden = false; return; }
          try {
            await TenantDB.createDoc("expenses", { category: body.querySelector("#ex-cat").value, amount, note: body.querySelector("#ex-note").value.trim(), branchId: Session.get().branchId });
            Toast.ok("Expense recorded");
            close();
          } catch (err) { errEl.textContent = "Failed: " + err.message; errEl.hidden = false; }
        });
      },
    });
  });
}

function renderHistoryTab() {
  bodyEl.innerHTML = `<div class="card"><h2>Session history</h2><div class="table-wrap"><table>
    <thead><tr><th>Opened</th><th>Terminal</th><th>Register</th><th>Shift</th><th>Status</th><th class="num">Float</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Variance</th><th></th></tr></thead>
    <tbody>${allSessions.map((s) => `<tr>
      <td>${fmtDate(s.createdAt)}</td><td>${s.terminalId || "—"}</td><td>${s.registerName || "—"}</td><td>${s.shift || "—"}</td><td><span class="badge ${s.status === "open" ? "badge-warn" : "badge-muted"}">${s.status}</span></td>
      <td class="num money">${fmtMoney(s.openingFloat)}</td><td class="num money">${fmtMoney(s.expectedAmount ?? 0)}</td>
      <td class="num money">${s.closingCountedAmount != null ? fmtMoney(s.closingCountedAmount) : "—"}</td>
      <td class="num money ${s.variance ? "text-danger" : ""}">${s.variance != null ? fmtMoney(s.variance) : "—"}${s.approvedByName ? ` <span class="hint">(approved: ${s.approvedByName})</span>` : ""}</td>
      <td class="num">${s.status === "closed" ? `<button class="btn btn-sm" data-print-session="${s.id}">Print</button>` : ""}</td>
    </tr>`).join("") || `<tr><td colspan="10"><span class="hint">No sessions yet.</span></td></tr>`}</tbody>
  </table></div></div>`;
  bodyEl.querySelectorAll("[data-print-session]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const session = allSessions.find((s) => s.id === btn.dataset.printSession);
      if (!session) return;
      btn.disabled = true; btn.textContent = "Loading…";
      const salesByMethod = await salesSummaryFor(session).catch(() => ({}));
      printDayClosingReport(session, {
        salesByMethod, openedByName: session.openedByName, closedByName: session.closedByName,
        companyName: Session.get()?.companyName, branchName: Session.get()?.branchName,
      });
      btn.disabled = false; btn.textContent = "Print";
    });
  });
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  if (tab === "session") renderSessionTab();
  else if (tab === "expenses") renderExpensesTab();
  else renderHistoryTab();
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "accountant"], page: "cash-register" });
  mountShell("/src/pages/cash-register.html", { title: "Cash Register" });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  try {
    const companySnap = await getDoc(doc(db, "companies", Session.get().companyId));
    const target = companySnap.exists() ? Number(companySnap.data().openingFloatTarget) : NaN;
    if (Number.isFinite(target) && target > 0) OPENING_FLOAT_TARGET = target;
  } catch { /* keep the RM200 default if this fetch fails */ }

  TenantDB.watchDocs("registers", [TenantDB.orderBy("name")], (list) => {
    registers = list;
    if (activeTab === "session" && !openSession) renderSessionTab();
  });

  TenantDB.watchDocs("cashRegisterSessions", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)], (list) => {
    allSessions = list;
    openSession = list.find((s) => s.status === "open") || null;
    if (activeTab === "session") renderSessionTab();
    else if (activeTab === "history") renderHistoryTab();
  });
  TenantDB.watchDocs("expenses", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], (list) => {
    expenses = list;
    if (activeTab === "expenses") renderExpensesTab();
  });
}

init();

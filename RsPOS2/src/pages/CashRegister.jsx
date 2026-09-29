// CashRegister.jsx — ported from src/pages/cash-register.html +
// src/js/cash-register/cash-register.js. A session tracks one till drawer
// from open to close: opening float, itemized cash-in/cash-out entries,
// and a reconciliation step where counted cash is compared against what
// sales+float+adjustments say should be there (variance is shown even
// when nonzero — that's the point of reconciliation).
import React, { useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { pickOpenTill } from "../lib/tillGuard.jsx";
import { paidByMethod, refundedInSession } from "../lib/saleMath.js";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { db } from "../firebase.js";
import { CashCountTable } from "../lib/cashCount.jsx";
import { printDayClosingReport, printShiftReadingReport } from "../lib/print.js";
import { getTerminalId, todayBusinessDate, currentShift } from "../lib/terminal.js";
import { verifyManagerApproval } from "../lib/managerApproval.js";
import { MyApprovalPinCard, isApprover } from "../lib/approvals.jsx";

const VARIANCE_TOLERANCE = 10;
const REGISTER_STORAGE_KEY = "rspos:registerId";

function cashTotal(entries) { return (entries || []).reduce((s, e) => s + Number(e.amount || 0), 0); }

/** Completed sales that belong to one till session. Sales are stamped
 * with cashSessionId at checkout; older sales (from before that field
 * existed) fall back to "same branch, during the session's opening
 * hours" so historic reports still add up. */
async function salesForSession(session) {
  const tsMs = (t) => (t?.toMillis ? t.toMillis() : t ? new Date(t).getTime() : null);
  const [stamped, byTime] = await Promise.all([
    // Refunded sales too: a sale refunded later still took money in this
    // session; takingsByMethod() subtracts only refunds made in this session.
    TenantDB.listDocs("sales", [TenantDB.where("cashSessionId", "==", session.id)]).catch(() => []),
    TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", session.createdAt), TenantDB.where("status", "==", "completed")]).catch(() => []),
  ]);
  const closedAt = tsMs(session.closedAt);
  const legacy = byTime.filter((s) => !s.cashSessionId && !s.terminalId
    && (!session.branchId || !s.branchId || s.branchId === session.branchId)
    && (!closedAt || tsMs(s.createdAt) <= closedAt));
  // A sale fully refunded before refund history existed has no record of
  // when its money went back — leave it out, as cash-up always did.
  const current = stamped.filter((x) => x.status === "completed" || (x.status === "refunded" && Array.isArray(x.refunds) && x.refunds.length));
  return [...current, ...legacy];
}

/** Takings of one till session per payment method: each sale's payments,
 * less money refunded from it while this same session was open (a refund
 * from a later session is a cash-out on that later drawer instead). */
function takingsByMethod(sales, session) {
  const byMethod = {};
  for (const s of sales) {
    for (const [m, v] of Object.entries(paidByMethod(s))) {
      byMethod[m] = +((byMethod[m] || 0) + v - refundedInSession(s, m, session.id)).toFixed(2);
    }
  }
  return byMethod;
}

async function salesSummaryFor(session) {
  return takingsByMethod(await salesForSession(session), session);
}

/** Net 5-sen cash rounding on this session's sales, for the X/Z report. */
async function roundingFor(session) {
  const sales = await salesForSession(session);
  return +sales.reduce((sum, x) => sum + Number(x.roundingAdj || 0), 0).toFixed(2);
}

async function expectedCashFor(session) {
  const cashSales = takingsByMethod(await salesForSession(session), session).cash || 0;
  return Number(session.openingFloat || 0) + cashSales + cashTotal(session.cashIn) - cashTotal(session.cashOut);
}

function ManagerApprovalModal({ variance, onResolve }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [settled, setSettled] = useState(false);

  async function approve() {
    if (!username || !password) { setError("Enter username and password."); return; }
    setVerifying(true);
    const result = await verifyManagerApproval(username, password);
    setVerifying(false);
    if (!result.ok) { setError(result.error); return; }
    setSettled(true);
    onResolve({ name: result.name });
  }

  function handleClose() {
    if (!settled) onResolve(null);
  }

  return (
    <Modal title="Manager approval required" onClose={handleClose}>
      <p className="hint">Cash variance of {fmtMoney(variance)} exceeds the {fmtMoney(VARIANCE_TOLERANCE)} tolerance. An owner or manager must approve before Close Day can complete.</p>
      <div className="field"><label>Manager username</label><input autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></div>
      <div className="field"><label>Manager password</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={verifying} onClick={approve}>{verifying ? "Verifying…" : "Approve"}</button>
    </Modal>
  );
}

function CashMoveModal({ field, onSave, onClose }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!(amt > 0) || !reason.trim()) { setError("Enter an amount and a reason."); return; }
    try {
      await onSave(amt, reason.trim());
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title={field === "cashIn" ? "Cash in" : "Cash out"} onClose={onClose}>
      <div className="field"><label>Amount</label><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Reason</label><input placeholder="e.g. change top-up, petty cash withdrawal" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Save</button>
    </Modal>
  );
}

function AddExpenseModal({ onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [category, setCategory] = useState("Rent");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!(amt > 0)) { setError("Enter a valid amount."); return; }
    try {
      await TenantDB.createDoc("expenses", { category, amount: amt, note: note.trim(), branchId: session.branchId });
      toast.ok("Expense recorded");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="Add expense" onClose={onClose}>
      <div className="field"><label>Category</label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {["Rent", "Utilities", "Salaries", "Supplies", "Maintenance", "Other"].map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="field"><label>Amount</label><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Save</button>
    </Modal>
  );
}

function OpenDayCard({ registers, allSessions, openingFloatTarget }) {
  const toast = useToast();
  const { session: s } = useSession();
  const terminalId = useMemo(() => getTerminalId(), []);
  const businessDate = useMemo(() => todayBusinessDate(), []);
  const shift = useMemo(() => currentShift(), []);
  const [registerId, setRegisterId] = useState(() => localStorage.getItem(REGISTER_STORAGE_KEY) || "");
  const [countTotal, setCountTotal] = useState(0);
  const [countBreakdown, setCountBreakdown] = useState({});
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState("");

  const alreadyOpenedToday = allSessions.find((sess) => sess.terminalId === terminalId && sess.businessDate === businessDate);
  const branchRegisters = registers.filter((r) => r.isActive !== false && (!s?.branchId || r.branchId === s.branchId));

  useEffect(() => {
    if (branchRegisters.length && !branchRegisters.some((r) => r.id === registerId)) {
      setRegisterId(branchRegisters[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registers]);

  function chooseRegister(id) {
    setRegisterId(id);
    localStorage.setItem(REGISTER_STORAGE_KEY, id);
  }

  async function openDay() {
    setError("");
    if (Math.abs(countTotal - openingFloatTarget) > 0.001) {
      setError(`Opening float must equal exactly ${fmtMoney(openingFloatTarget)} — counted ${fmtMoney(countTotal)}.`);
      return;
    }
    const chosenRegister = branchRegisters.find((r) => r.id === registerId);
    try {
      await TenantDB.createDoc("cashRegisterSessions", {
        branchId: s.branchId, status: "open", openingFloat: countTotal,
        openingFloatBreakdown: countBreakdown, openedByName: s.name,
        terminalId, businessDate, shift, remarks: remarks.trim() || null,
        registerId: chosenRegister?.id || null, registerName: chosenRegister?.name || null,
        cashIn: [], cashOut: [],
      });
      toast.ok("Open Day complete — Start Sales");
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  const detectedRows = (
    <div className="grid grid-2" style={{ marginBottom: 10, fontSize: 13 }}>
      <div><span className="hint">Outlet</span><br />{s?.branchName || "—"}</div>
      <div><span className="hint">POS Terminal</span><br />{terminalId}</div>
      <div><span className="hint">Cashier</span><br />{s?.name || "—"}</div>
      <div><span className="hint">Shift</span><br />{shift}</div>
      <div><span className="hint">Date</span><br />{businessDate}</div>
    </div>
  );

  if (alreadyOpenedToday) {
    return (
      <div className="card" style={{ maxWidth: 420 }}>
        <h2>Open Day already completed</h2>
        {detectedRows}
        <p className="hint">This terminal already has an Open Day for today's business date (status: {alreadyOpenedToday.status}). Only one Open Day is allowed per terminal per business day.</p>
      </div>
    );
  }

  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <h2>Open Day</h2>
      {detectedRows}
      <div className="field">
        <label>Register</label>
        {branchRegisters.length ? (
          <>
            <select value={registerId} onChange={(e) => chooseRegister(e.target.value)}>
              {branchRegisters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <p className="hint" style={{ marginTop: 4 }}>Remembered on this device — change it if this terminal has been moved to a different physical till.</p>
          </>
        ) : <p className="hint">No registers set up for {s?.branchName || "this branch"} yet — an owner/manager can add one from Branches &gt; Manage registers. Open Day can proceed without one for now.</p>}
      </div>
      <p className="hint">Count the opening float note-by-note — total must equal exactly {fmtMoney(openingFloatTarget)}.</p>
      <CashCountTable onChange={(total, breakdown) => { setCountTotal(total); setCountBreakdown(breakdown); }} />
      <div className="field" style={{ marginTop: 10 }}><label>Remarks (optional)</label><textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={openDay}>Start Sales</button>
    </div>
  );
}

function OpenSessionView({ openSession }) {
  const toast = useToast();
  const { session } = useSession();
  const [expected, setExpected] = useState(0);
  const [closingTotal, setClosingTotal] = useState(0);
  const [closingBreakdown, setClosingBreakdown] = useState({});
  // Flips true only once CashCountTable's onChange fires from a real edit
  // (see lib/cashCount.jsx) — unlike the ported cash-register.js, where the
  // vanilla renderCashCount() fired onChange once on its own during setup,
  // making this flag (and the "count the drawer first" guard below) always
  // true regardless of what the cashier actually entered.
  const [counted, setCounted] = useState(false);
  const [cashMoveField, setCashMoveField] = useState(null);
  const [approvalVariance, setApprovalVariance] = useState(null);
  const [xLoading, setXLoading] = useState(false);

  useEffect(() => { expectedCashFor(openSession).then(setExpected); }, [openSession]);

  const variance = +(closingTotal - expected).toFixed(2);

  async function saveCashMove(field, amount, reason) {
    const entries = [...(openSession[field] || []), { amount, reason, at: new Date().toISOString(), by: session.name }];
    await TenantDB.updateDocById("cashRegisterSessions", openSession.id, { [field]: entries });
    toast.ok("Recorded");
  }

  async function printX() {
    setXLoading(true);
    const salesByMethod = await salesSummaryFor(openSession).catch(() => ({}));
    const roundingTotal = await roundingFor(openSession).catch(() => 0);
    await printShiftReadingReport(openSession, { salesByMethod, roundingTotal, expectedAmount: expected, companyName: session?.companyName, branchName: session?.branchName })
      .catch((e) => toast.err("Print failed: " + e.message));
    setXLoading(false);
  }

  async function doClose(approval) {
    try {
      const closePayload = {
        status: "closed", closingCountedAmount: closingTotal, closingBreakdown,
        expectedAmount: expected, variance,
        closedAt: Date.now(), closedByName: session.name,
        ...(approval ? { approvedByName: approval.name, approvedAt: Date.now() } : {}),
      };
      await TenantDB.updateDocById("cashRegisterSessions", openSession.id, closePayload);
      toast.ok("Day closed");
      const salesByMethod = await salesSummaryFor(openSession).catch(() => ({}));
      const roundingTotal = await roundingFor(openSession).catch(() => 0);
      await printDayClosingReport({ ...openSession, ...closePayload }, {
        salesByMethod, roundingTotal, openedByName: openSession.openedByName, closedByName: closePayload.closedByName,
        companyName: session?.companyName, branchName: session?.branchName,
      }).catch((e) => toast.err("Day closed, but the Z report didn't print: " + e.message));
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  function closeDay() {
    if (!counted) { toast.err("Count the drawer first."); return; }
    if (Math.abs(variance) > VARIANCE_TOLERANCE) {
      setApprovalVariance(variance);
      return;
    }
    doClose(null);
  }

  return (
    <div className="grid grid-2">
      <div className="card">
        <h2>Session open since {fmtDate(openSession.createdAt)}{openSession.registerName ? ` — ${openSession.registerName}` : ""}</h2>
        <div className="grid grid-2" style={{ marginBottom: 10 }}>
          <div className="stat"><div className="stat-label">Opening float</div><div className="stat-value money">{fmtMoney(openSession.openingFloat)}</div></div>
          <div className="stat"><div className="stat-label">Expected cash now</div><div className="stat-value money">{fmtMoney(expected)}</div></div>
        </div>
        <h3>Cash in</h3>
        <ul>{(openSession.cashIn || []).length ? openSession.cashIn.map((c, i) => <li key={i}>{fmtMoney(c.amount)} — {c.reason}</li>) : <li className="hint">None</li>}</ul>
        <h3>Cash out</h3>
        <ul>{(openSession.cashOut || []).length ? openSession.cashOut.map((c, i) => <li key={i}>{fmtMoney(c.amount)} — {c.reason}</li>) : <li className="hint">None</li>}</ul>
        <div className="field-row" style={{ marginTop: 12 }}>
          <button className="btn" type="button" onClick={() => setCashMoveField("cashIn")}>+ Cash in</button>
          <button className="btn" type="button" onClick={() => setCashMoveField("cashOut")}>&minus; Cash out</button>
          <button className="btn btn-sm" type="button" disabled={xLoading} onClick={printX}>{xLoading ? "Loading…" : "Print X Report"}</button>
        </div>
      </div>
      <div className="card">
        <h2>Close Day &amp; reconcile</h2>
        <p className="hint">Count the drawer note-by-note. A variance over {fmtMoney(VARIANCE_TOLERANCE)} needs manager approval before Close Day can complete.</p>
        <CashCountTable onChange={(total, breakdown) => { setCounted(true); setClosingTotal(total); setClosingBreakdown(breakdown); }} />
        {counted && (
          <p className="hint">Variance: <strong className={variance !== 0 ? "text-danger" : ""}>{fmtMoney(variance)}</strong> {variance === 0 ? "— balanced" : variance > 0 ? "(over)" : "(short)"}</p>
        )}
        <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={closeDay}>Close Day</button>
      </div>
      {cashMoveField && (
        <CashMoveModal field={cashMoveField} onSave={(amt, reason) => saveCashMove(cashMoveField, amt, reason)} onClose={() => setCashMoveField(null)} />
      )}
      {approvalVariance != null && (
        <ManagerApprovalModal variance={approvalVariance} onResolve={(approval) => { setApprovalVariance(null); if (approval) doClose(approval); }} />
      )}
    </div>
  );
}

function ExpensesTab() {
  const [expenses, setExpenses] = useState([]);
  const [showAdd, setShowAdd] = useState(false);

  useEffect(() => TenantDB.watchDocs("expenses", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], setExpenses), []);

  return (
    <div className="card">
      <div className="toolbar"><h2 style={{ margin: 0 }}>Expenses</h2><div className="spacer"></div><button className="btn btn-primary" type="button" onClick={() => setShowAdd(true)}>Add expense</button></div>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Category</th><th>Note</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {expenses.length ? expenses.map((e) => (
            <tr key={e.id}><td>{fmtDate(e.createdAt)}</td><td>{e.category}</td><td>{e.note || ""}</td><td className="num money">{fmtMoney(e.amount)}</td></tr>
          )) : <tr><td colSpan={4}><span className="hint">No expenses recorded.</span></td></tr>}
        </tbody>
      </table></div>
      {showAdd && <AddExpenseModal onClose={() => setShowAdd(false)} />}
    </div>
  );
}

function HistoryTab({ allSessions }) {
  const toast = useToast();
  const { session } = useSession();
  const [printingId, setPrintingId] = useState(null);

  async function printSession(s) {
    setPrintingId(s.id);
    const salesByMethod = await salesSummaryFor(s).catch(() => ({}));
    const roundingTotal = await roundingFor(s).catch(() => 0);
    await printDayClosingReport(s, {
      salesByMethod, roundingTotal, openedByName: s.openedByName, closedByName: s.closedByName,
      companyName: session?.companyName, branchName: session?.branchName,
    }).catch((e) => toast.err("Print failed: " + e.message));
    setPrintingId(null);
  }

  return (
    <div className="card">
      <h2>Session history</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Opened</th><th>Terminal</th><th>Register</th><th>Shift</th><th>Status</th><th className="num">Float</th><th className="num">Expected</th><th className="num">Counted</th><th className="num">Variance</th><th></th></tr></thead>
        <tbody>
          {allSessions.length ? allSessions.map((s) => (
            <tr key={s.id}>
              <td>{fmtDate(s.createdAt)}</td><td>{s.terminalId || "—"}</td><td>{s.registerName || "—"}</td><td>{s.shift || "—"}</td>
              <td><span className={`badge ${s.status === "open" ? "badge-warn" : "badge-muted"}`}>{s.status}</span></td>
              <td className="num money">{fmtMoney(s.openingFloat)}</td><td className="num money">{fmtMoney(s.expectedAmount ?? 0)}</td>
              <td className="num money">{s.closingCountedAmount != null ? fmtMoney(s.closingCountedAmount) : "—"}</td>
              <td className={`num money ${s.variance ? "text-danger" : ""}`}>{s.variance != null ? fmtMoney(s.variance) : "—"}{s.approvedByName && <span className="hint"> (approved: {s.approvedByName})</span>}</td>
              <td className="num">{s.status === "closed" && <button className="btn btn-sm" disabled={printingId === s.id} onClick={() => printSession(s)}>{printingId === s.id ? "Loading…" : "Print"}</button>}</td>
            </tr>
          )) : <tr><td colSpan={10}><span className="hint">No sessions yet.</span></td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}

function CashRegisterInner() {
  const { session } = useSession();
  const [tab, setTab] = useState("session");
  const [registers, setRegisters] = useState([]);
  const [allSessions, setAllSessions] = useState([]);
  const [openingFloatTarget, setOpeningFloatTarget] = useState(200);

  useEffect(() => {
    if (!session?.companyId) return;
    getDoc(doc(db, "companies", session.companyId)).then((snap) => {
      const target = snap.exists() ? Number(snap.data().openingFloatTarget) : NaN;
      if (Number.isFinite(target) && target > 0) setOpeningFloatTarget(target);
    }).catch(() => {});
  }, [session?.companyId]);

  useEffect(() => TenantDB.watchDocs("registers", [TenantDB.orderBy("name")], setRegisters), []);
  useEffect(() => TenantDB.watchDocs("cashRegisterSessions", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)], setAllSessions), []);

  // This till's own open session — never another branch's or terminal's.
  const openSession = pickOpenTill(allSessions);

  return (
    <Shell title="Cash Register">
      <div className="content">
        <div className="tabs">
          <button className={`tab ${tab === "session" ? "active" : ""}`} type="button" onClick={() => setTab("session")}>Till session</button>
          <button className={`tab ${tab === "expenses" ? "active" : ""}`} type="button" onClick={() => setTab("expenses")}>Expenses</button>
          <button className={`tab ${tab === "history" ? "active" : ""}`} type="button" onClick={() => setTab("history")}>Session history</button>
          {isApprover(Session.get()?.role) && <button className={`tab ${tab === "pin" ? "active" : ""}`} type="button" onClick={() => setTab("pin")}>My approval PIN</button>}
        </div>
        {tab === "session" && (openSession
          ? <OpenSessionView openSession={openSession} />
          : <OpenDayCard registers={registers} allSessions={allSessions} openingFloatTarget={openingFloatTarget} />)}
        {tab === "expenses" && <ExpensesTab />}
        {tab === "history" && <HistoryTab allSessions={allSessions} />}
        {tab === "pin" && <MyApprovalPinCard />}
      </div>
    </Shell>
  );
}

export default function CashRegister() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "accountant"]} page="cash-register">
      <CashRegisterInner />
    </RequireAuth>
  );
}

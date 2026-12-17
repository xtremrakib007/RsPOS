// Attendance.jsx — clock in / out at the till. Anyone clocks themselves in
// with one tap; at a shared till, a cashier or above can clock in someone
// else once that person types their own username and password (checked
// without signing the till out, see verifyStaffLogin). Times are the
// server's, so the till's clock can't be moved to change them. Hours per
// person for a date range, exported to CSV for payroll.
// Logic: src/lib/storeExtras.js; writes: src/lib/storeOps.js.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtDate, downloadCsv } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { clockIn, clockOut } from "../lib/storeOps.js";
import { verifyStaffLogin } from "../lib/managerApproval.js";
import { hoursByStaff, openShift, shiftMinutes } from "../lib/storeExtras.js";

const SEE_ALL = ["owner", "manager", "supervisor", "cashier", "accountant", "auditor"];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (min) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
const msOf = (ts) => (ts?.toMillis ? ts.toMillis() : ts ? new Date(ts).getTime() : 0);

function OtherPersonModal({ onClose }) {
  const toast = useToast();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(action) {
    setBusy(true);
    try {
      const who = await verifyStaffLogin(username, password);
      if (!who.ok) { toast.err(who.error); setBusy(false); return; }
      const person = { uid: who.uid, name: who.name, role: who.role };
      if (action === "in") { await clockIn(person); toast.ok(`${who.name} clocked in.`); }
      else { await clockOut(person); toast.ok(`${who.name} clocked out.`); }
      onClose();
    } catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <Modal title="Clock in / out someone else" onClose={onClose}>
      <p className="hint">The person types their own login. It doesn't sign this till out.</p>
      <div className="field"><label>Username</label><input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoFocus /></div>
      <div className="field"><label>Password</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></div>
      <div className="field-row">
        <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={() => go("in")}>Clock in</button>
        <button className="btn btn-block" type="button" disabled={busy} onClick={() => go("out")}>Clock out</button>
      </div>
    </Modal>
  );
}

function AttendanceInner() {
  const toast = useToast();
  const { session } = useSession();
  const seeAll = SEE_ALL.includes(session?.role);
  const canClockOthers = ["owner", "manager", "supervisor", "cashier"].includes(session?.role);
  const [records, setRecords] = useState([]);
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState(false);
  const [now, setNow] = useState(Date.now());
  const first = new Date(); first.setDate(1);
  const [from, setFrom] = useState(ymd(first));
  const [to, setTo] = useState(ymd(new Date()));

  useEffect(() => {
    if (!session?.uid) return;
    const cons = seeAll
      ? [TenantDB.orderBy("inAt", "desc"), TenantDB.limit(2000)]
      : [TenantDB.where("uid", "==", session.uid), TenantDB.limit(500)];
    return TenantDB.watchDocs("attendance", cons, (list) => setRecords(list.sort((a, b) => msOf(b.inAt) - msOf(a.inAt))), () => setRecords([]));
  }, [session?.uid, seeAll]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id); }, []);

  const mine = openShift(records, session?.uid);
  const lo = new Date(from + "T00:00:00").getTime(), hi = new Date(to + "T23:59:59").getTime();
  const inRange = records.filter((r) => { const t = msOf(r.inAt); return t >= lo && t <= hi; });
  const hours = hoursByStaff(inRange, now);
  const onNow = records.filter((r) => !r.outAt && r.status !== "void");

  async function me(action) {
    setBusy(true);
    const person = { uid: session.uid, name: session.name, role: session.role };
    try {
      if (action === "in") { await clockIn(person); toast.ok("Clocked in."); } else { await clockOut(person); toast.ok("Clocked out."); }
    } catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  function exportCsv() {
    downloadCsv(`attendance-${from}-to-${to}.csv`, ["Name", "Role", "Clock in", "Clock out", "Minutes", "Hours"],
      inRange.filter((r) => r.status !== "void").map((r) => {
        const m = shiftMinutes(r, now);
        return [r.name, r.role || "", r.inAt ? fmtDate(r.inAt) : "", r.outAt ? fmtDate(r.outAt) : "(still in)", m, (m / 60).toFixed(2)];
      }), toast);
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Clock in / out</h2>
        <p>{mine ? <>You clocked in at <strong>{fmtDate(mine.inAt)}</strong> ({hm(shiftMinutes(mine, now))} so far).</> : "You're not clocked in."}</p>
        <div className="toolbar">
          {mine
            ? <button className="btn btn-primary" type="button" disabled={busy} onClick={() => me("out")}>Clock out</button>
            : <button className="btn btn-primary" type="button" disabled={busy} onClick={() => me("in")}>Clock in</button>}
          {canClockOthers && <button className="btn" type="button" onClick={() => setOther(true)}>Someone else…</button>}
        </div>
        {seeAll && onNow.length > 0 && <p className="hint">In now: {onNow.map((r) => r.name).join(", ")}</p>}
      </div>

      <div className="card">
        <h2>Hours</h2>
        <div className="toolbar">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>
        {!hours.length ? <div className="empty-state"><h3>No shifts in these dates</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Person</th><th className="num">Shifts</th><th className="num">Hours</th><th></th></tr></thead>
            <tbody>{hours.map((h) => (
              <tr key={h.uid}><td>{h.name}</td><td className="num">{h.shifts}</td><td className="num">{hm(h.minutes)}</td><td>{h.open && <span className="badge badge-ok">in now</span>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {other && <OtherPersonModal onClose={() => setOther(false)} />}
    </div>
  );
}

export default function Attendance() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep", "storekeeper", "delivery_driver", "accountant", "auditor"]} page="attendance">
      <Shell title="Clock In / Out">
        <AttendanceInner />
      </Shell>
    </RequireAuth>
  );
}

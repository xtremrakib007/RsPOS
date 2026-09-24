// CrashLogs.jsx — superadmin-only view over the platform-wide `crashLogs`
// collection (see crashReporter.js for what writes to it, and
// firebase/firestore.rules for why only a superadmin can read it — crash
// stack traces routinely contain internal file paths, variable names, and
// occasionally stray data values, so this is treated the same as any
// other platform-operator-only surface, not something a company owner
// should see even for their own company's crashes).
import React, { useEffect, useMemo, useState } from "react";
import {
  collection, onSnapshot, orderBy, query, limit as fbLimit,
  doc, updateDoc, deleteDoc, serverTimestamp,
} from "firebase/firestore";
import { RequireSuperAdmin } from "../components/RequireAuth.jsx";
import { SuperadminShell } from "../components/SuperadminShell.jsx";
import { db, auth } from "../firebase.js";
import { fmtDate, downloadCsv, useToast } from "../lib/ui.jsx";

const FILTERS = [
  { value: "unresolved", label: "Unresolved" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All" },
];

function CrashLogsInner() {
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState("unresolved");
  const [expanded, setExpanded] = useState(null); // id of the row showing its full stack

  useEffect(() => {
    const q = query(collection(db, "crashLogs"), orderBy("createdAt", "desc"), fbLimit(500));
    const unsub = onSnapshot(q, (snap) => {
      setLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLoaded(true);
    }, (err) => {
      console.error(err);
      toast.err("Couldn't load crash logs — " + (err.message || "check your connection"));
      setLoaded(true);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    if (filter === "all") return logs;
    if (filter === "resolved") return logs.filter((l) => l.resolved);
    return logs.filter((l) => !l.resolved);
  }, [logs, filter]);

  const unresolvedCount = useMemo(() => logs.filter((l) => !l.resolved).length, [logs]);

  async function markResolved(logId, resolved) {
    try {
      await updateDoc(doc(db, "crashLogs", logId), {
        resolved,
        resolvedAt: resolved ? serverTimestamp() : null,
        resolvedBy: resolved ? (auth.currentUser?.email || auth.currentUser?.uid || null) : null,
      });
    } catch (e) {
      toast.err(e.message || "Couldn't update that log.");
    }
  }

  async function removeLog(logId) {
    if (!window.confirm("Delete this crash log permanently?")) return;
    try {
      await deleteDoc(doc(db, "crashLogs", logId));
      toast.ok("Deleted.");
    } catch (e) {
      toast.err(e.message || "Couldn't delete that log.");
    }
  }

  function exportCsv() {
    downloadCsv(
      "crash-logs.csv",
      ["When", "Message", "Source", "User", "Company ID", "URL", "Resolved"],
      filtered.map((l) => [
        fmtDate(l.createdAt), l.message, l.source, l.userName || l.uid || "anonymous",
        l.companyId || "", l.url || "", l.resolved ? "yes" : "no",
      ]),
      toast
    );
  }

  return (
    <SuperadminShell title="Crash Logs">
      <div className="card">
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Crash logs</h2>
          {unresolvedCount > 0 && <span className="badge badge-bad">{unresolvedCount} unresolved</span>}
          <div className="spacer"></div>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
          <button className="btn" type="button" onClick={exportCsv} disabled={!filtered.length}>Export CSV</button>
        </div>

        {!loaded ? (
          <div className="empty-state"><h3>Loading…</h3></div>
        ) : !filtered.length ? (
          <div className="empty-state">
            <h3>{filter === "unresolved" ? "No unresolved crashes" : "No crash logs"}</h3>
            <p className="hint">Crashes across every company's app instance are reported here automatically.</p>
          </div>
        ) : (
          <div className="table-wrap"><table>
            <thead>
              <tr>
                <th>When</th><th>Message</th><th>Source</th><th>User</th><th>Company</th><th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => (
                <React.Fragment key={l.id}>
                  <tr>
                    <td>{fmtDate(l.createdAt)}</td>
                    <td style={{ maxWidth: 420 }}>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        style={{ textAlign: "left", whiteSpace: "normal", padding: 0 }}
                        onClick={() => setExpanded(expanded === l.id ? null : l.id)}
                      >
                        {l.message}
                      </button>
                    </td>
                    <td className="mono">{l.source}</td>
                    <td>{l.userName || (l.uid ? l.uid.slice(0, 8) : "anonymous")}</td>
                    <td className="mono">{l.companyId ? l.companyId.slice(0, 8) : "—"}</td>
                    <td>
                      {l.resolved
                        ? <span className="badge badge-ok">Resolved</span>
                        : <span className="badge badge-bad">Open</span>}
                    </td>
                    <td style={{ display: "flex", gap: 6 }}>
                      <button className="btn-sm" type="button" onClick={() => markResolved(l.id, !l.resolved)}>
                        {l.resolved ? "Reopen" : "Resolve"}
                      </button>
                      <button className="btn-sm btn-outline-danger" type="button" onClick={() => removeLog(l.id)}>Delete</button>
                    </td>
                  </tr>
                  {expanded === l.id && (
                    <tr>
                      <td colSpan={7}>
                        <div style={{ background: "var(--paper)", border: "1px solid var(--line)", borderRadius: "var(--radius)", padding: 12 }}>
                          {l.url && <div className="hint" style={{ marginBottom: 6 }}><strong>URL:</strong> {l.url}</div>}
                          {l.userAgent && <div className="hint" style={{ marginBottom: 6 }}><strong>Device:</strong> {l.userAgent}</div>}
                          {l.resolved && l.resolvedBy && (
                            <div className="hint" style={{ marginBottom: 6 }}>
                              <strong>Resolved by:</strong> {l.resolvedBy} &middot; {fmtDate(l.resolvedAt)}
                            </div>
                          )}
                          <pre className="mono" style={{ whiteSpace: "pre-wrap", fontSize: 12, margin: 0 }}>
                            {l.stack || "No stack trace captured."}
                            {l.componentStack ? `\n\nComponent stack:${l.componentStack}` : ""}
                          </pre>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </SuperadminShell>
  );
}

export default function CrashLogs() {
  return (
    <RequireSuperAdmin>
      <CrashLogsInner />
    </RequireSuperAdmin>
  );
}

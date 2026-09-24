// AuditLog.jsx — ported from src/pages/audit-log.html + src/js/audit/audit-log.js.
// Every create/update/delete going through TenantDB already writes an
// activityLogs entry (see tenantDb.js's writeActivityLog); this is a pure
// read view over that ledger — pattern-level, since it's append-only by
// rule (no edit/delete surface needed or possible).
import React, { useEffect, useMemo, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtDate, downloadCsv, useToast } from "../lib/ui.jsx";

const BADGE_CLASS = { create: "badge-ok", update: "badge-warn", delete: "badge-bad" };

function AuditLogInner() {
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [collectionFilter, setCollectionFilter] = useState("");

  useEffect(() => TenantDB.watchDocs(
    "activityLogs",
    [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)],
    setLogs
  ), []);

  const collections = useMemo(
    () => [...new Set(logs.map((l) => l.collectionPath))].sort(),
    [logs]
  );
  const filtered = collectionFilter ? logs.filter((l) => l.collectionPath === collectionFilter) : logs;

  function exportCsv() {
    downloadCsv(
      "audit-log.csv",
      ["When", "Who", "Action", "Collection", "Doc ID"],
      logs.map((l) => [fmtDate(l.createdAt), l.performedByName || l.performedBy, l.action, l.collectionPath, l.docId]),
      toast
    );
  }

  return (
    <Shell title="Audit Log">
      <div className="content">
        <div className="card">
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Audit log</h2>
            <div className="spacer"></div>
            <select value={collectionFilter} onChange={(e) => setCollectionFilter(e.target.value)}>
              <option value="">All collections</option>
              {collections.map((c) => <option key={c}>{c}</option>)}
            </select>
            <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
          </div>
          {!filtered.length ? (
            <div className="empty-state"><h3>No activity yet</h3></div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Collection</th><th>Doc</th></tr></thead>
              <tbody>
                {filtered.slice(0, 300).map((l) => (
                  <tr key={l.id}>
                    <td>{fmtDate(l.createdAt)}</td>
                    <td>{l.performedByName || l.performedBy}</td>
                    <td><span className={`badge ${BADGE_CLASS[l.action] || "badge-muted"}`}>{l.action}</span></td>
                    <td className="mono">{l.collectionPath}</td>
                    <td className="mono">{(l.docId || "").slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function AuditLog() {
  return (
    <RequireAuth roles={["owner", "manager", "auditor"]} page="audit-log">
      <AuditLogInner />
    </RequireAuth>
  );
}

// audit-log.js — every create/update/delete going through TenantDB has
// already been writing an activityLogs entry since the vertical-slice
// version (see tenant-db.js writeActivityLog); nothing had a UI to read it
// back. This is a pure read view — pattern-level, since that ledger is
// append-only by rule (no edit/delete surface needed or possible).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { fmtDate, downloadCsv } from "../core/ui.js";

let logs = [];
const listEl = document.getElementById("al-list");
const collectionFilter = document.getElementById("al-collection");

function actionBadge(a) {
  const cls = { create: "badge-ok", update: "badge-warn", delete: "badge-bad" }[a] || "badge-muted";
  return `<span class="badge ${cls}">${a}</span>`;
}

function render() {
  const filter = collectionFilter.value;
  const filtered = filter ? logs.filter((l) => l.collectionPath === filter) : logs;
  listEl.innerHTML = filtered.length
    ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Collection</th><th>Doc</th></tr></thead><tbody>
        ${filtered.slice(0, 300).map((l) => `<tr><td>${fmtDate(l.createdAt)}</td><td>${l.performedByName || l.performedBy}</td><td>${actionBadge(l.action)}</td><td class="mono">${l.collectionPath}</td><td class="mono">${(l.docId || "").slice(0, 10)}</td></tr>`).join("")}
      </tbody></table></div>`
    : `<div class="empty-state"><h3>No activity yet</h3></div>`;
}

collectionFilter.addEventListener("change", render);
document.getElementById("al-export").addEventListener("click", () => {
  downloadCsv("audit-log.csv", ["When", "Who", "Action", "Collection", "Doc ID"], logs.map((l) => [fmtDate(l.createdAt), l.performedByName || l.performedBy, l.action, l.collectionPath, l.docId]));
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "auditor"], page: "audit-log" });
  mountShell("/src/pages/audit-log.html", { title: "Audit Log" });
  TenantDB.watchDocs("activityLogs", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], (list) => {
    logs = list;
    const collections = [...new Set(list.map((l) => l.collectionPath))].sort();
    collectionFilter.innerHTML = `<option value="">All collections</option>` + collections.map((c) => `<option>${c}</option>`).join("");
    render();
  });
}

init();

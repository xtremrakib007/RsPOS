// backup-restore.js — Administration: full company data export/import.
//
// Export walks every tenant-scoped collection via TenantDB.listDocs and
// serializes it to one downloadable JSON file (Firestore Timestamps are
// converted to ISO strings so the file is plain, portable JSON — not a
// Firestore-specific format).
//
// Restore is intentionally an upsert, not a wipe-then-replace: importing a
// backup writes each doc back by its original ID via TenantDB.createDoc(id),
// which recreates anything missing and overwrites anything that still
// exists — it never deletes data that isn't in the file. That's the safer
// default for a "point back to an earlier file" recovery action, and it
// reuses the exact same TenantDB choke point (auto-stamping + audit log)
// every other write in the app goes through, so a restore shows up in the
// Audit Log like any other change.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast } from "../core/ui.js";

// Every tenant-scoped collection currently written via TenantDB elsewhere
// in the app (see each feature module's TenantDB.createDoc/listDocs calls).
// activityLogs is deliberately excluded — it's an append-only audit trail,
// not primary data, and restoring it would just recreate old log entries
// under new timestamps rather than preserve history.
const BACKUP_COLLECTIONS = [
  "products", "customers", "customerGroups", "suppliers", "branches", "registers",
  "sales", "heldSales", "quotations", "purchaseOrders", "goodsReceivedNotes",
  "supplierInvoices", "supplierPayments", "purchaseReturns", "inventoryMovements",
  "stockBatches", "stockTransfers", "productSerials", "creditTransactions",
  "cashRegisterSessions", "noSaleEvents", "pettyCashTransactions", "expenses",
  "employees", "members", "settings",
];

const progressEl = document.getElementById("br-progress");
const previewEl = document.getElementById("br-preview");
const fileInput = document.getElementById("br-file");
const confirmInput = document.getElementById("br-confirm-text");
const restoreBtn = document.getElementById("br-restore");
const exportBtn = document.getElementById("br-export");

/** Recursively converts Firestore Timestamps to ISO strings so the export
 * is plain JSON, not tied to the Firestore SDK on read-back. */
function serializable(value) {
  if (value && typeof value.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serializable);
  if (value && typeof value === "object") {
    const out = {};
    for (const k in value) out[k] = serializable(value[k]);
    return out;
  }
  return value;
}

async function exportBackup() {
  exportBtn.disabled = true; exportBtn.textContent = "Exporting…";
  progressEl.textContent = "";
  try {
    const data = {};
    let done = 0;
    for (const col of BACKUP_COLLECTIONS) {
      progressEl.textContent = `Exporting ${col}… (${done}/${BACKUP_COLLECTIONS.length})`;
      const docs = await TenantDB.listDocs(col).catch(() => []);
      data[col] = docs.map(serializable);
      done += 1;
    }
    const payload = {
      appVersion: "rspos-backup-v1",
      exportedAt: new Date().toISOString(),
      companyId: Session.get()?.companyId || "",
      companyName: Session.get()?.companyName || "",
      collections: data,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url; a.download = `rspos-backup-${stamp}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    const totalDocs = Object.values(data).reduce((s, arr) => s + arr.length, 0);
    progressEl.textContent = `Done — ${totalDocs} record(s) exported across ${BACKUP_COLLECTIONS.length} collections.`;
    Toast.ok("Backup downloaded");
  } catch (err) {
    Toast.err("Export failed: " + err.message);
    progressEl.textContent = "Export failed — see the error above.";
  } finally {
    exportBtn.disabled = false; exportBtn.textContent = "Download backup";
  }
}

let pendingParsed = null;

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files[0] || null;
  pendingParsed = null;
  restoreBtn.disabled = true;
  confirmInput.value = "";
  if (!file) { previewEl.hidden = true; return; }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed.collections || typeof parsed.collections !== "object") throw new Error("Not a recognized RsSmart POS backup file");
    pendingParsed = parsed;
    const totalDocs = Object.values(parsed.collections).reduce((s, arr) => s + (arr?.length || 0), 0);
    previewEl.hidden = false;
    previewEl.innerHTML = `<p class="hint">Backup from <strong>${parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : "an unknown date"}</strong>${parsed.companyName ? ` (${escapeHtml(parsed.companyName)})` : ""} — ${totalDocs} record(s) across ${Object.keys(parsed.collections).length} collections.</p>`;
    restoreBtn.disabled = false;
  } catch (err) {
    Toast.err("Could not read file: " + err.message);
    previewEl.hidden = true;
  }
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

restoreBtn.addEventListener("click", async () => {
  if (!pendingParsed) return;
  if (confirmInput.value.trim() !== "RESTORE") {
    Toast.err('Type "RESTORE" in the box to confirm.');
    return;
  }
  if (!confirm("This will overwrite any existing records that share an ID with the backup file, and add back anything the file has that's currently missing. This cannot be undone. Continue?")) return;

  restoreBtn.disabled = true; restoreBtn.textContent = "Restoring…";
  let written = 0, failed = 0;
  try {
    for (const [col, docs] of Object.entries(pendingParsed.collections)) {
      for (const d of docs || []) {
        const { id, ...data } = d;
        if (!id) continue;
        try {
          await TenantDB.createDoc(col, data, id);
          written += 1;
        } catch (err) {
          failed += 1;
          console.error(`restore failed for ${col}/${id}`, err);
        }
        progressEl.textContent = `Restoring… ${written} written${failed ? `, ${failed} failed` : ""}`;
      }
    }
    progressEl.textContent = `Restore complete — ${written} record(s) written${failed ? `, ${failed} failed (see console)` : ""}.`;
    Toast.ok(`Restore complete — ${written} record(s) written`);
  } catch (err) {
    Toast.err("Restore failed: " + err.message);
  } finally {
    restoreBtn.disabled = false; restoreBtn.textContent = "Restore from file";
  }
});

exportBtn.addEventListener("click", exportBackup);

async function init() {
  await requireAuth({ roles: ["owner"], page: "backup" });
  mountShell("/src/pages/backup-restore.html", { title: "Backup & Restore" });
}

init();

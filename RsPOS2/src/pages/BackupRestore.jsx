// BackupRestore.jsx — ported from src/pages/backup-restore.html +
// src/js/admin/backup-restore.js. Export walks every tenant-scoped
// collection via TenantDB.listDocs and serializes it to one downloadable
// JSON file (Firestore Timestamps converted to ISO strings so the file is
// plain, portable JSON). Restore is intentionally an upsert, not a
// wipe-then-replace: it writes each doc back by its original ID via
// TenantDB.createDoc(id), recreating anything missing and overwriting
// anything that still exists — never deleting data that isn't in the
// file. Reuses the same TenantDB choke point (auto-stamping + audit log)
// every other write goes through, so a restore shows up in the Audit Log.
import React, { useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useToast } from "../lib/ui.jsx";
import { Session } from "../lib/session.jsx";

// Every tenant-scoped collection currently written via TenantDB elsewhere
// in the app. activityLogs is deliberately excluded — it's an append-only
// audit trail, not primary data, and restoring it would just recreate old
// log entries under new timestamps rather than preserve history.
const BACKUP_COLLECTIONS = [
  "products", "customers", "customerGroups", "suppliers", "branches", "registers",
  "sales", "heldSales", "quotations", "purchaseOrders", "goodsReceivedNotes",
  "supplierInvoices", "supplierPayments", "purchaseReturns", "inventoryMovements",
  "stockBatches", "stockTransfers", "productSerials", "creditTransactions",
  "cashRegisterSessions", "noSaleEvents", "pettyCashTransactions", "expenses",
  "employees", "members", "settings",
];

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

function BackupRestoreInner() {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [pendingParsed, setPendingParsed] = useState(null);
  const [preview, setPreview] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState("");

  async function exportBackup() {
    setExporting(true);
    setExportProgress("");
    try {
      const data = {};
      let done = 0;
      for (const col of BACKUP_COLLECTIONS) {
        setExportProgress(`Exporting ${col}… (${done}/${BACKUP_COLLECTIONS.length})`);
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
      setExportProgress(`Done — ${totalDocs} record(s) exported across ${BACKUP_COLLECTIONS.length} collections.`);
      toast.ok("Backup downloaded");
    } catch (err) {
      toast.err("Export failed: " + err.message);
      setExportProgress("Export failed — see the error above.");
    }
    setExporting(false);
  }

  async function onFileChange(e) {
    const file = e.target.files[0] || null;
    setPendingParsed(null);
    setConfirmText("");
    setPreview("");
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed.collections || typeof parsed.collections !== "object") throw new Error("Not a recognized RsSmart POS backup file");
      setPendingParsed(parsed);
      const totalDocs = Object.values(parsed.collections).reduce((s, arr) => s + (arr?.length || 0), 0);
      setPreview(`Backup from ${parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : "an unknown date"}${parsed.companyName ? ` (${parsed.companyName})` : ""} — ${totalDocs} record(s) across ${Object.keys(parsed.collections).length} collections.`);
    } catch (err) {
      toast.err("Could not read file: " + err.message);
    }
  }

  async function restore() {
    if (!pendingParsed) return;
    if (confirmText.trim() !== "RESTORE") { toast.err('Type "RESTORE" in the box to confirm.'); return; }
    if (!confirm("This will overwrite any existing records that share an ID with the backup file, and add back anything the file has that's currently missing. This cannot be undone. Continue?")) return;

    setRestoring(true);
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
          setRestoreProgress(`Restoring… ${written} written${failed ? `, ${failed} failed` : ""}`);
        }
      }
      setRestoreProgress(`Restore complete — ${written} record(s) written${failed ? `, ${failed} failed (see console)` : ""}.`);
      toast.ok(`Restore complete — ${written} record(s) written`);
    } catch (err) {
      toast.err("Restore failed: " + err.message);
    }
    setRestoring(false);
  }

  return (
    <Shell title="Backup & Restore">
      <div className="content">
        <div className="card" style={{ maxWidth: 620 }}>
          <h2>Backup</h2>
          <p className="hint">Downloads every record in your company's account — products, customers, sales, purchasing, accounting ledgers, and settings — as one JSON file you keep yourself. This is a snapshot for your own safekeeping; it doesn't replace Firestore's own backups.</p>
          <button className="btn btn-primary btn-block" type="button" disabled={exporting} onClick={exportBackup}>{exporting ? "Exporting…" : "Download backup"}</button>
          <div className="hint" style={{ marginTop: 8 }}>{exportProgress}</div>
        </div>
        <div className="card" style={{ maxWidth: 620 }}>
          <h2>Restore</h2>
          <p className="hint">Restoring from a file <strong>writes back</strong> every record in it — recreating anything missing, and <strong>overwriting</strong> any record that still exists and shares an ID with the file. It never deletes records that simply aren't in the file. This can't be undone.</p>
          <div className="field"><label>Backup file (.json)</label><input type="file" accept="application/json" onChange={onFileChange} /></div>
          {preview && <div className="hint">{preview}</div>}
          <div className="field"><label>Type RESTORE to confirm</label><input placeholder="RESTORE" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} /></div>
          <button className="btn btn-danger btn-block" type="button" disabled={!pendingParsed || restoring} onClick={restore}>{restoring ? "Restoring…" : "Restore from file"}</button>
          {restoreProgress && <div className="hint" style={{ marginTop: 8 }}>{restoreProgress}</div>}
        </div>
      </div>
    </Shell>
  );
}

export default function BackupRestore() {
  return (
    <RequireAuth roles={["owner"]} page="backup">
      <BackupRestoreInner />
    </RequireAuth>
  );
}

// Suppliers.jsx — ported from src/pages/suppliers.html + src/js/suppliers/suppliers.js.
// Outstanding balance is maintained elsewhere, never hand-edited here:
// SupplierInvoices increments it when an AP invoice is raised against a
// received PO/GRN, PurchaseReturns decrements it for goods sent back, and
// this page's own "Record payment" decrements it for money paid out.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney } from "../lib/ui.jsx";

function SupplierEditor({ supplier, onClose }) {
  const toast = useToast();
  const isNew = !supplier;
  const [name, setName] = useState(supplier?.name || "");
  const [phone, setPhone] = useState(supplier?.phone || "");
  const [email, setEmail] = useState(supplier?.email || "");
  const [terms, setTerms] = useState(supplier?.terms || "Net 30");
  const [error, setError] = useState("");

  async function save() {
    const payload = { name: name.trim(), phone: phone.trim(), email: email.trim(), terms: terms.trim() };
    if (!payload.name) { setError("Company name is required."); return; }
    try {
      if (supplier) await TenantDB.updateDocById("suppliers", supplier.id, payload);
      else await TenantDB.createDoc("suppliers", { ...payload, outstanding: 0 });
      toast.ok(`Supplier ${isNew ? "added" : "updated"}`);
      onClose();
    } catch (err) {
      setError("Save failed: " + err.message);
    }
  }

  return (
    <Modal title={isNew ? "Add supplier" : `Edit ${supplier.name}`} onClose={onClose}>
      <div className="field"><label>Company name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field-row">
        <div className="field"><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="field"><label>Email</label><input value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      </div>
      <div className="field"><label>Payment terms</label><input value={terms} onChange={(e) => setTerms(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>{isNew ? "Create" : "Save"}</button>
    </Modal>
  );
}

function PaymentModal({ supplier, onClose }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!(amt > 0)) { setError("Enter a payment amount greater than zero."); return; }
    try {
      await TenantDB.updateDocById("suppliers", supplier.id, { outstanding: Math.max(0, Number(supplier.outstanding || 0) - amt) });
      await TenantDB.createDoc("supplierPayments", { supplierId: supplier.id, supplierName: supplier.name, amount: amt });
      toast.ok("Payment recorded");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title={`Record payment — ${supplier.name}`} onClose={onClose}>
      <p className="hint">Current outstanding: <strong className="money">{fmtMoney(supplier.outstanding || 0)}</strong></p>
      <div className="field"><label>Payment amount</label><input type="number" step="0.01" max={supplier.outstanding} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Record payment</button>
    </Modal>
  );
}

function SuppliersInner() {
  const toast = useToast();
  const [suppliers, setSuppliers] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editing, setEditing] = useState(null); // { mode: "new"|"edit"|"pay", supplier }

  useEffect(() => {
    return TenantDB.watchDocs("suppliers", [TenantDB.orderBy("name"), TenantDB.limit(100)], (rows) => {
      setSuppliers((current) => {
        const firstPageIds = new Set(rows.map((x) => x.id));
        return [...rows, ...current.filter((x) => !firstPageIds.has(x.id))];
      });
      setCursor(rows.length ? rows[rows.length - 1] : null);
      setHasMore(rows.length === 100);
    });
  }, []);

  async function loadMore() {
    if (loadingMore || !hasMore || !cursor) return;
    setLoadingMore(true);
    try {
      const page = await TenantDB.listPage("suppliers", [TenantDB.orderBy("name")], 100, cursor);
      setSuppliers((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setCursor(page.cursor); setHasMore(page.hasMore);
    } finally { setLoadingMore(false); }
  }

  async function del(s) {
    if (!confirm(`Delete supplier "${s.name}"?`)) return;
    try { await TenantDB.deleteDocById("suppliers", s.id); toast.ok("Supplier deleted"); }
    catch (e) { toast.err("Delete failed: " + e.message); }
  }

  return (
    <Shell title="Suppliers">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Suppliers</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => setEditing({ mode: "new" })}>+ Add supplier</button>
        </div>
        {hasMore && <div className="hint" style={{ marginBottom: 10 }}>{suppliers.length} suppliers loaded. Load more to see the rest.</div>}
        {!suppliers.length ? (
          <div className="empty-state"><h3>No suppliers yet</h3></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Phone</th><th>Terms</th><th className="num">Outstanding</th><th></th></tr></thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td className="mono">{s.phone || ""}</td>
                  <td>{s.terms || ""}</td>
                  <td className={`num money ${Number(s.outstanding) > 0 ? "text-danger" : ""}`}>{fmtMoney(s.outstanding || 0)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <Link className="btn btn-sm" to={`/purchase-orders?supplier=${s.id}`}>New PO</Link>{" "}
                    <Link className="btn btn-sm" to={`/supplier-invoices?supplier=${s.id}`}>New invoice</Link>{" "}
                    {Number(s.outstanding) > 0 && <button className="btn btn-sm" type="button" onClick={() => setEditing({ mode: "pay", supplier: s })}>Record payment</button>}{" "}
                    <button className="btn btn-sm" type="button" onClick={() => setEditing({ mode: "edit", supplier: s })}>Edit</button>{" "}
                    <button className="btn btn-sm btn-ghost" type="button" onClick={() => del(s)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {hasMore && <button className="btn" type="button" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading suppliers…" : "Load more suppliers"}</button>}
      </div>
      {editing?.mode === "new" && <SupplierEditor onClose={() => setEditing(null)} />}
      {editing?.mode === "edit" && <SupplierEditor supplier={editing.supplier} onClose={() => setEditing(null)} />}
      {editing?.mode === "pay" && <PaymentModal supplier={editing.supplier} onClose={() => setEditing(null)} />}
    </Shell>
  );
}

export default function Suppliers() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper", "accountant"]} page="suppliers">
      <SuppliersInner />
    </RequireAuth>
  );
}

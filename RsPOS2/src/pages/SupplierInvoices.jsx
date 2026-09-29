// SupplierInvoices.jsx — ported from src/pages/supplier-invoices.html +
// src/js/purchasing/supplier-invoices.js. The actual accounts-payable
// event: a PO records intent and a GRN records what physically arrived,
// neither touches the supplier ledger. Raising an invoice here is what
// does — the 3-way match's third leg (PO -> GRN -> Invoice). "Mark as
// paid" is a reconciliation flag only; it does not itself move
// suppliers.outstanding — only this invoice's creation and Suppliers'
// "Record payment" do that, so the balance is never touched twice.
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { Session } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { db } from "../firebase.js";
import { Modal, useToast, fmtMoney } from "../lib/ui.jsx";

function NewInvoiceModal({ suppliers, grns, prefillSupplierId, prefillGrnId, onLoadMoreGrns, grnsHasMore, grnsLoadingMore, onClose }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState(prefillSupplierId || suppliers[0]?.id || "");
  const prefillGrn = prefillGrnId ? grns.find((g) => g.id === prefillGrnId) : null;
  const [grnId, setGrnId] = useState(prefillGrnId || "");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [amount, setAmount] = useState(prefillGrn ? String(prefillGrn.total ?? "") : "");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState("");

  const unInvoicedGrns = grns.filter((g) => !g.invoiced && (!supplierId || g.supplierId === supplierId));

  function onGrnChange(id) {
    setGrnId(id);
    const g = grns.find((x) => x.id === id);
    if (g) setAmount(String(g.total));
  }

  async function save() {
    const supplier = suppliers.find((s) => s.id === supplierId);
    const amt = Number(amount || 0);
    if (!supplier) { setError("Choose a supplier."); return; }
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    const session = Session.get();
    try {
      await TenantDB.runTransaction(db, async (tx) => {
        const supplierRef = TenantDB.doc(db, "companies", session.companyId, "suppliers", supplierId);
        const supplierSnap = await tx.get(supplierRef);
        if (!supplierSnap.exists()) throw new Error("Supplier no longer exists.");
        let grnRef = null, grnSnap = null;
        if (grnId) {
          grnRef = TenantDB.doc(db, "companies", session.companyId, "goodsReceivedNotes", grnId);
          grnSnap = await tx.get(grnRef);
          if (grnSnap.exists() && grnSnap.data().invoiced) throw new Error("That GRN has already been invoiced.");
        }
        const invoiceRef = TenantDB.doc(TenantDB.companyCollection("supplierInvoices"));
        tx.set(invoiceRef, {
          companyId: session.companyId, supplierId, supplierName: supplier.name,
          grnId: grnId || null, poId: grnSnap?.data()?.poId || null,
          invoiceNo, invoiceDate: invoiceDate || null, dueDate: dueDate || null, amount: amt, status: "unpaid",
          createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
          updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid,
        });
        tx.update(supplierRef, { outstanding: Number(supplierSnap.data().outstanding || 0) + amt, updatedAt: TenantDB.serverTimestamp() });
        if (grnRef) tx.update(grnRef, { invoiced: true, supplierInvoiceId: invoiceRef.id, updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid });
      });
      toast.ok("Supplier invoice recorded — outstanding balance updated");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="New supplier invoice" onClose={onClose}>
      <div className="field"><label>Supplier</label>
        <select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setGrnId(""); }}>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div className="field"><label>Match to GRN (optional)</label>
        <select value={grnId} onChange={(e) => onGrnChange(e.target.value)}>
          <option value="">— No GRN match —</option>
          {unInvoicedGrns.map((g) => <option key={g.id} value={g.id}>{g.id.slice(0, 8)} &middot; {fmtMoney(g.total)}</option>)}
        </select>
        {grnsHasMore && (
          <button className="btn btn-sm" type="button" onClick={onLoadMoreGrns} disabled={grnsLoadingMore} style={{ marginTop: 6 }}>
            {grnsLoadingMore ? "Loading…" : "Load more GRNs"}
          </button>
        )}
      </div>
      <div className="field-row">
        <div className="field"><label>Invoice #</label><input placeholder="Supplier's invoice number" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></div>
        <div className="field"><label>Amount</label><input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      </div>
      <div className="field-row">
        <div className="field"><label>Invoice date</label><input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></div>
        <div className="field"><label>Due date</label><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Record invoice</button>
    </Modal>
  );
}

function SupplierInvoicesInner() {
  const toast = useToast();
  const [params] = useSearchParams();
  const [invoices, setInvoices] = useState([]);
  const [invoicesCursor, setInvoicesCursor] = useState(null);
  const [invoicesHasMore, setInvoicesHasMore] = useState(false);
  const [invoicesLoadingMore, setInvoicesLoadingMore] = useState(false);
  const [suppliers, setSuppliers] = useState([]);
  const [grns, setGrns] = useState([]);
  const [grnsCursor, setGrnsCursor] = useState(null);
  const [grnsHasMore, setGrnsHasMore] = useState(false);
  const [grnsLoadingMore, setGrnsLoadingMore] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    TenantDB.listDocs("suppliers", [TenantDB.orderBy("name"), TenantDB.limit(100)]).then(setSuppliers);
  }, []);
  useEffect(() => TenantDB.listPage("goodsReceivedNotes", [TenantDB.orderBy("createdAt", "desc")], 100).then((page) => {
    setGrns(page.rows);
    setGrnsCursor(page.cursor || null);
    setGrnsHasMore(page.hasMore);
  }), []);
  useEffect(() => TenantDB.watchDocs(
    "supplierInvoices",
    [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)],
    (rows) => {
      setInvoices((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setInvoicesCursor(rows.length ? rows[rows.length - 1] : null);
      setInvoicesHasMore(rows.length === 100);
    }
  ), []);

  const loadMoreInvoices = async () => {
    if (!invoicesCursor || !invoicesHasMore || invoicesLoadingMore) return;
    setInvoicesLoadingMore(true);
    try {
      const page = await TenantDB.listPage("supplierInvoices", [TenantDB.orderBy("createdAt", "desc")], 100, invoicesCursor);
      setInvoices((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        page.rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setInvoicesCursor(page.cursor || null);
      setInvoicesHasMore(page.hasMore);
    } finally { setInvoicesLoadingMore(false); }
  };

  const loadMoreGrns = async () => {
    if (!grnsCursor || !grnsHasMore || grnsLoadingMore) return;
    setGrnsLoadingMore(true);
    try {
      const page = await TenantDB.listPage("goodsReceivedNotes", [TenantDB.orderBy("createdAt", "desc")], 100, grnsCursor);
      setGrns((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        page.rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setGrnsCursor(page.cursor || null);
      setGrnsHasMore(page.hasMore);
    } finally { setGrnsLoadingMore(false); }
  };
  useEffect(() => {
    if (params.get("grn") || params.get("supplier")) setCreating(true);
  }, [params]);

  async function markPaid(id) {
    try {
      await TenantDB.updateDocById("supplierInvoices", id, { status: "paid" });
      toast.ok("Invoice marked paid");
    } catch (err) {
      toast.err("Failed: " + err.message);
    }
  }

  const prefillGrn = params.get("grn");
  const [prefillGrnDoc, setPrefillGrnDoc] = useState(null);

  useEffect(() => {
    if (!prefillGrn) {
      setPrefillGrnDoc(null);
      return;
    }
    const loaded = grns.find((g) => g.id === prefillGrn);
    if (loaded) {
      setPrefillGrnDoc(loaded);
      return;
    }
    TenantDB.getDocById("goodsReceivedNotes", prefillGrn)
      .then((g) => setPrefillGrnDoc(g || null))
      .catch(() => setPrefillGrnDoc(null));
  }, [prefillGrn, grns]);

  const prefillSupplier = prefillGrn
    ? (prefillGrnDoc?.supplierId || grns.find((g) => g.id === prefillGrn)?.supplierId || "")
    : params.get("supplier");

  return (
    <Shell title="Supplier Invoices">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Supplier Invoices</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>+ New invoice</button>
        </div>
        {!invoices.length ? (
          <div className="empty-state"><h3>No supplier invoices yet</h3></div>
        ) : (
          <>
          <div className="table-wrap"><table>
            <thead><tr><th>Invoice #</th><th>Supplier</th><th>Invoice date</th><th>Due date</th><th className="num">Amount</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="mono">{inv.invoiceNo || inv.id.slice(0, 8)}</td>
                  <td>{inv.supplierName}</td>
                  <td>{inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString() : "—"}</td>
                  <td>{inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : "—"}</td>
                  <td className="num money">{fmtMoney(inv.amount)}</td>
                  <td>{inv.status === "paid" ? <span className="badge badge-ok">Paid</span> : <span className="badge badge-warn">Unpaid</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    {inv.status !== "paid" && <button className="btn btn-sm" type="button" onClick={() => markPaid(inv.id)}>Mark paid</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 12 }}>
            <span className="hint">{invoices.length} invoices loaded</span>
            {invoicesHasMore && (
              <button className="btn btn-sm" type="button" onClick={loadMoreInvoices} disabled={invoicesLoadingMore}>
                {invoicesLoadingMore ? "Loading…" : "Load more invoices"}
              </button>
            )}
          </div>
          </>
        )}
      </div>
      {creating && <NewInvoiceModal suppliers={suppliers} grns={grns} prefillSupplierId={prefillSupplier} prefillGrnId={prefillGrn} onLoadMoreGrns={loadMoreGrns} grnsHasMore={grnsHasMore} grnsLoadingMore={grnsLoadingMore} onClose={() => setCreating(false)} />}
    </Shell>
  );
}

export default function SupplierInvoices() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant"]} page="supplier-invoices">
      <SupplierInvoicesInner />
    </RequireAuth>
  );
}

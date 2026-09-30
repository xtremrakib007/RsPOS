// OrderHistory.jsx — the general sales ledger (distinct from a single
// customer's purchase history in CustomerLedger.jsx/customers.jsx, which
// filters this same `sales` collection down to one customerId). Ported
// from src/pages/order-history.html + src/js/pos/order-history.js.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useSession } from "../lib/session.jsx";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { printReceipt, sendWhatsAppReceipt } from "../lib/print.js";
import { submitEInvoice, EINVOICE_STATUS_LABELS, EINVOICE_STATUS_BADGE } from "../lib/einvoice.js";
import { BuyerForm, EMPTY_BUYER } from "../components/BuyerForm.jsx";

function EInvoiceStatus({ sale, onUpdated }) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [buyer, setBuyer] = useState({ ...EMPTY_BUYER, ...(sale.einvoiceBuyer || {}) });
  const status = sale.einvoiceStatus || "not_required";
  if (status === "not_required") return null;
  const canRequest = ["pending", "requested", "rejected"].includes(status);

  async function submit(withBuyer) {
    setSubmitting(true);
    try {
      const result = await submitEInvoice(sale.id, withBuyer ? buyer : null);
      onUpdated({
        ...sale, einvoiceStatus: result.status === "submitted" || result.status === "rejected" ? result.status : "requested",
        einvoiceBuyer: withBuyer ? buyer : sale.einvoiceBuyer, einvoiceUuid: result.uuid || sale.einvoiceUuid, einvoiceError: result.error || null,
      });
      if (result.status === "rejected") toast.err("LHDN rejected this e-Invoice: " + (result.error || "see status"));
      else if (result.status === "submitted") toast.ok("Sent to LHDN");
      else toast.ok(result.error || "Details saved");
      setEditing(false);
    } catch (err) {
      toast.err(err.message);
    }
    setSubmitting(false);
  }

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className="hint">e-Invoice:</span>
        <span className={`badge ${EINVOICE_STATUS_BADGE[status] || "badge-muted"}`}>{EINVOICE_STATUS_LABELS[status] || status}</span>
        {sale.einvoiceBuyer && <span className="hint">for {sale.einvoiceBuyer.name}</span>}
      </div>
      {sale.einvoiceError && (status === "rejected" || status === "requested") && <p className="hint" style={{ color: "var(--bad, #c0392b)" }}>{sale.einvoiceError}</p>}
      {canRequest && !editing && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          <button className="btn btn-sm" type="button" onClick={() => setEditing(true)}>{sale.einvoiceBuyer ? "Edit buyer details" : "Customer wants an e-Invoice"}</button>
          {sale.einvoiceBuyer && <button className="btn btn-sm" type="button" disabled={submitting} onClick={() => submit(false)}>{submitting ? "Sending…" : status === "rejected" ? "Retry" : "Send to LHDN"}</button>}
        </div>
      )}
      {editing && (
        <div style={{ marginTop: 8 }}>
          <BuyerForm value={buyer} onChange={setBuyer} idPrefix="oh" />
          <button className="btn btn-primary btn-block" type="button" disabled={submitting} onClick={() => submit(true)}>{submitting ? "Sending…" : "Save and issue e-Invoice"}</button>
        </div>
      )}
    </div>
  );
}

function ViewSaleModal({ sale, onClose, onUpdated }) {
  const toast = useToast();
  const { session } = useSession();
  const [waOpen, setWaOpen] = useState(false);
  const [phone, setPhone] = useState("");

  function sendWa() {
    const ok = sendWhatsAppReceipt(sale, phone, { companyName: session?.companyName, branchName: session?.branchName });
    if (!ok) { toast.err("Enter a valid phone number."); return; }
    setWaOpen(false);
  }

  return (
    <Modal title={`Receipt ${sale.receiptNo || sale.id.slice(0, 8)}`} onClose={onClose}>
      <table><tbody>
        {sale.lines.map((l, i) => (
          <tr key={i}><td>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td className="num mono">{l.qty}</td><td className="num money">{fmtMoney(l.lineTotal)}</td></tr>
        ))}
      </tbody></table>
      <div style={{ textAlign: "right", marginTop: 10 }}><strong>Total: <span className="money">{fmtMoney(sale.total)}</span></strong></div>
      <button className="btn btn-block" type="button" onClick={() => printReceipt(sale, { companyName: session?.companyName, branchName: session?.branchName }).catch((e) => toast.err("Print failed: " + e.message))}>Print receipt</button>
      {!waOpen ? (
        <button className="btn btn-block" type="button" onClick={() => setWaOpen(true)}>WhatsApp receipt</button>
      ) : (
        <div className="field-row" style={{ marginTop: 8 }}>
          <input placeholder="Customer's WhatsApp number" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button className="btn btn-sm btn-primary" type="button" onClick={sendWa}>Send</button>
        </div>
      )}
      <EInvoiceStatus sale={sale} onUpdated={onUpdated} />
    </Modal>
  );
}

function OrderHistoryInner() {
  const [sales, setSales] = useState([]);
  const [status, setStatus] = useState("");
  const [term, setTerm] = useState("");
  const [viewing, setViewing] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);

  async function loadPage(nextCursor = null, previous = []) {
    setLoadingPage(true);
    try {
      const result = await TenantDB.listPage("sales", [TenantDB.orderBy("createdAt", "desc")], 100, nextCursor);
      setSales(result.rows); setCursor(result.cursor); setHasMore(result.hasMore); setHistory(previous);
    } catch { setSales([]); setHasMore(false); }
    finally { setLoadingPage(false); }
  }
  useEffect(() => { loadPage(); }, []);

  const q = term.toLowerCase().trim();
  const filtered = sales.filter((s) => (!status || s.status === status)
    && (!q || s.id.toLowerCase().includes(q) || String(s.receiptNo || "").toLowerCase().includes(q)));

  return (
    <div className="content">
      <div className="card">
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Order history</h2>
          <div className="spacer"></div>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option>completed</option>
            <option>refunded</option>
          </select>
          <input className="search-input" placeholder="Search receipt number…" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        {loadingPage ? <div className="empty-state"><h3>Loading orders…</h3></div> : !filtered.length ? (
          <div className="empty-state"><h3>No orders match</h3></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Receipt</th><th>Date</th><th>Cashier</th><th>Payment</th><th className="num">Total</th><th>Status</th><th>e-Invoice</th><th></th></tr></thead>
            <tbody>
              {filtered.slice(0, 200).map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.receiptNo || s.id.slice(0, 8)}</td>
                  <td>{fmtDate(s.createdAt)}</td>
                  <td>{s.cashierName || ""}</td>
                  <td>{(s.paymentMethod || "").toUpperCase()}</td>
                  <td className="num money">{fmtMoney(s.total)}</td>
                  <td>
                    {s.status === "completed" && s.refundedTotal
                      ? <span className="badge badge-warn" title={`${fmtMoney(s.refundedTotal)} refunded`}>part-refunded</span>
                      : <span className={`badge ${s.status === "completed" ? "badge-ok" : "badge-bad"}`}>{s.status}</span>}
                  </td>
                  <td>{s.einvoiceStatus && s.einvoiceStatus !== "not_required" ? <span className={`badge ${EINVOICE_STATUS_BADGE[s.einvoiceStatus] || "badge-muted"}`}>{EINVOICE_STATUS_LABELS[s.einvoiceStatus] || s.einvoiceStatus}</span> : <span className="hint">—</span>}</td>
                  <td style={{ textAlign: "right" }}><button className="btn btn-sm" type="button" onClick={() => setViewing(s)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      <div className="toolbar" style={{ marginTop: 10 }}>
        <span className="hint">Showing up to 100 orders per page</span>
        <div className="spacer"></div>
        <button className="btn btn-sm" type="button" disabled={!history.length || loadingPage} onClick={() => { const h = history.slice(0, -1); loadPage(history.length > 1 ? history[history.length - 2] : null, h); }}>Previous</button>
        <button className="btn btn-sm" type="button" disabled={!hasMore || loadingPage} onClick={() => cursor && loadPage(cursor, [...history, cursor])}>Next</button>
      </div>
      {viewing && (
        <ViewSaleModal
          sale={viewing}
          onClose={() => setViewing(null)}
          onUpdated={(updated) => {
            setViewing(updated);
            setSales((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
          }}
        />
      )}
    </div>
  );
}

export default function OrderHistory() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep", "accountant", "auditor", "viewer"]} page="order-history">
      <Shell title="Order History">
        <OrderHistoryInner />
      </Shell>
    </RequireAuth>
  );
}
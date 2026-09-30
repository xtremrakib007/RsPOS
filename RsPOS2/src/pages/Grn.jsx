// Grn.jsx — ported from src/pages/grn.html + src/js/purchasing/grn.js.
// Read-only: a GRN is created automatically by PurchaseOrders.receiveOrder()
// and only ever patched (invoiced/supplierInvoiceId) by SupplierInvoices
// when an invoice is matched against it. This page is purely the audit
// trail of "what physically came in the door and when."
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, fmtMoney, fmtDate } from "../lib/ui.jsx";

function ViewGrnModal({ g, onClose }) {
  return (
    <Modal title={`GRN ${g.id.slice(0, 8)} — ${g.supplierName}`} onClose={onClose}>
      <table><thead><tr><th>Product</th><th className="num">Qty received</th><th className="num">Unit cost</th><th className="num">Line total</th></tr></thead>
        <tbody>
          {g.lines.map((l, i) => (
            <tr key={i}><td>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td className="num mono">{l.qty}</td><td className="num money">{fmtMoney(l.unitCost)}</td><td className="num money">{fmtMoney(l.qty * l.unitCost)}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">{fmtMoney(g.total)}</span></div>
      <p className="hint" style={{ marginTop: 10 }}>Linked PO: {(g.poId || "").slice(0, 8)} &middot; Received {fmtDate(g.createdAt)}</p>
    </Modal>
  );
}

function GrnInner() {
  const [grns, setGrns] = useState([]);
  const [grnsCursor, setGrnsCursor] = useState(null);
  const [grnsHasMore, setGrnsHasMore] = useState(false);
  const [grnsLoadingMore, setGrnsLoadingMore] = useState(false);
  const [viewing, setViewing] = useState(null);

  useEffect(() => TenantDB.watchDocs(
    "goodsReceivedNotes",
    [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)],
    (rows) => {
      setGrns((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setGrnsCursor(rows.length ? rows[rows.length - 1] : null);
      setGrnsHasMore(rows.length === 100);
    }
  ), []);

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
    } finally {
      setGrnsLoadingMore(false);
    }
  };

  return (
    <Shell title="Goods Received Notes">
      <div className="content">
        <h1>Goods Received Notes</h1>
        {!grns.length ? (
          <div className="empty-state"><h3>No goods received yet</h3><p className="hint">Receive a Purchase Order to create one.</p></div>
        ) : (
          <>
          <div className="table-wrap"><table>
            <thead><tr><th>GRN #</th><th>Supplier</th><th>PO #</th><th>Received</th><th className="num">Total</th><th>Invoiced</th><th></th></tr></thead>
            <tbody>
              {grns.map((g) => (
                <tr key={g.id}>
                  <td className="mono">{g.id.slice(0, 8)}</td>
                  <td>{g.supplierName}</td>
                  <td className="mono">{(g.poId || "").slice(0, 8)}</td>
                  <td>{fmtDate(g.createdAt)}</td>
                  <td className="num money">{fmtMoney(g.total)}</td>
                  <td>{g.invoiced ? <span className="badge badge-ok">Invoiced</span> : <span className="badge badge-warn">Not invoiced</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn btn-sm" type="button" onClick={() => setViewing(g)}>View</button>{" "}
                    {!g.invoiced && <Link className="btn btn-sm btn-primary" to={`/supplier-invoices?grn=${g.id}`}>Raise invoice</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 12 }}>
            <span className="hint">{grns.length} GRNs loaded</span>
            {grnsHasMore && (
              <button className="btn btn-sm" type="button" onClick={loadMoreGrns} disabled={grnsLoadingMore}>
                {grnsLoadingMore ? "Loading…" : "Load more GRNs"}
              </button>
            )}
          </div>
          </>
        )}
      </div>
      {viewing && <ViewGrnModal g={viewing} onClose={() => setViewing(null)} />}
    </Shell>
  );
}

export default function Grn() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper", "accountant", "auditor"]} page="grn">
      <GrnInner />
    </RequireAuth>
  );
}

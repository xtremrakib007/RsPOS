// PurchaseReturns.jsx — ported from src/pages/purchase-returns.html +
// src/js/purchasing/purchase-returns.js. Sending goods back to a supplier
// after they were already received. Only POs with status:'received' are
// eligible; a return is capped per line at (received qty - already
// returned qty), computed from prior purchaseReturns docs. On save it
// atomically: decrements stock, writes an inventoryMovements entry per
// line, and reduces the supplier's outstanding balance (a debit note is
// the mirror image of the AP entry SupplierInvoices raises).
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { Session } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { db } from "../firebase.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { planStockChanges, stockVariantId, homeBranchFor } from "../lib/checkout.js";
import { patchFor } from "../lib/stock.js";

function ViewReturnModal({ r, onClose }) {
  return (
    <Modal title={`Return ${r.id.slice(0, 8)} — ${r.supplierName}`} onClose={onClose}>
      <table><thead><tr><th>Product</th><th className="num">Qty returned</th><th className="num">Unit cost</th><th className="num">Line total</th></tr></thead>
        <tbody>
          {r.lines.map((l, i) => (
            <tr key={i}><td>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td className="num mono">{l.qty}</td><td className="num money">{fmtMoney(l.unitCost)}</td><td className="num money">{fmtMoney(l.qty * l.unitCost)}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">-{fmtMoney(r.total)}</span></div>
      <p className="hint" style={{ marginTop: 10 }}>Reason: {r.reason || "—"}</p>
    </Modal>
  );
}

/** Qty already returned per productId for a given PO, across all prior
 * purchaseReturns docs — so a second return against the same PO can't
 * exceed what's left after the first one. */
function alreadyReturnedFor(returns, poId) {
  const totals = {};
  returns.filter((r) => r.poId === poId).forEach((r) => {
    r.lines.forEach((l) => { const k = lineKey(l); totals[k] = (totals[k] || 0) + l.qty; });
  });
  return totals;
}

const lineKey = (l) => `${l.productId}::${l.variantId || ""}`;

function NewReturnModal({ receivedOrders, returns, onLoadMoreOrders, ordersHasMore, ordersLoadingMore, onClose }) {
  const toast = useToast();
  const [poId, setPoId] = useState("");
  const [lineQtys, setLineQtys] = useState([]); // parallel to computed lines
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [poReturns, setPoReturns] = useState([]);
  const [poReturnsLoading, setPoReturnsLoading] = useState(false);

  const selectedPo = receivedOrders.find((o) => o.id === poId) || null;

  useEffect(() => {
    let cancelled = false;
    if (!selectedPo) {
      setPoReturns([]);
      return undefined;
    }
    setPoReturnsLoading(true);
    TenantDB.listDocs("purchaseReturns", [TenantDB.where("poId", "==", selectedPo.id), TenantDB.orderBy("createdAt", "desc")])
      .then((rows) => { if (!cancelled) setPoReturns(rows); })
      .catch(() => { if (!cancelled) setPoReturns([]); })
      .finally(() => { if (!cancelled) setPoReturnsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedPo?.id]);

  const returnedSoFar = selectedPo ? alreadyReturnedFor(poReturns, selectedPo.id) : {};
  // Already-returned quantities are used up line by line, per product AND
  // variant, so returning size S never reduces what's left of size M.
  const lines = [];
  if (selectedPo && !poReturnsLoading) {
    const left = { ...returnedSoFar };
    selectedPo.lines.forEach((l) => {
      const k = lineKey(l);
      const used = Math.min(l.qty, left[k] || 0);
      left[k] = (left[k] || 0) - used;
      const max = +(l.qty - used).toFixed(3);
      if (max > 0) lines.push({ ...l, max });
    });
  }
  const total = lines.reduce((s, l, i) => s + (Number(lineQtys[i]) || 0) * l.unitCost, 0);

  function onPoChange(id) {
    setPoId(id);
    setLineQtys([]);
  }
  function setQty(i, v, max) {
    const q = Math.max(0, Math.min(max, parseFloat(v) || 0));
    const next = [...lineQtys];
    next[i] = q;
    setLineQtys(next);
  }

  async function save() {
    if (!selectedPo) { setError("Choose a purchase order."); return; }
    const returnLines = lines.map((l, i) => ({ ...l, qty: Number(lineQtys[i]) || 0 })).filter((l) => l.qty > 0);
    if (!returnLines.length) { setError("Enter a return quantity for at least one line."); return; }
    const returnTotal = returnLines.reduce((s, l) => s + l.qty * l.unitCost, 0);
    const session = Session.get();
    try {
      await TenantDB.runTransaction(db, async (tx) => {
        // One read and one write per product (a PO can list a product, or
        // several of its variants, on more than one line).
        const productIds = [...new Set(returnLines.map((l) => l.productId))];
        const productRefs = productIds.map((id) => TenantDB.doc(db, "companies", session.companyId, "products", id));
        const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));
        // A PO raised without a supplier has no balance to reduce.
        const supplierRef = selectedPo.supplierId ? TenantDB.doc(db, "companies", session.companyId, "suppliers", selectedPo.supplierId) : null;
        const supplierSnap = supplierRef ? await tx.get(supplierRef) : null;

        const dataById = new Map(productSnaps.filter((sn) => sn.exists()).map((sn) => [sn.id, sn.data()]));
        const companySnap = await tx.get(TenantDB.doc(db, "companies", session.companyId));
        const homeId = await homeBranchFor(session.companyId, companySnap.data() || {});
        // Goods leave from the branch the PO was received into.
        const fromBranch = selectedPo.branchId || session.branchId || null;
        const plan = planStockChanges(returnLines, dataById, -1, { branchId: fromBranch, homeId });
        if (plan.insufficient.length) throw new Error("Can't return more than is in stock — " + plan.insufficient.join("; "));
        returnLines.forEach((l, i) => {
          if (!dataById.has(l.productId)) return;
          tx.set(TenantDB.doc(TenantDB.companyCollection("inventoryMovements")), {
            companyId: session.companyId, branchId: fromBranch, productId: l.productId, variantId: stockVariantId(l),
            productName: l.name, type: "purchase_return", qtyChange: -l.qty, resultingStock: plan.resulting[i] ?? null,
            purchaseOrderId: selectedPo.id, createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
          });
        });
        productIds.forEach((id, i) => {
          const w = plan.work.get(id);
          if (!w) return;
          tx.update(productRefs[i], { ...patchFor(w), updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid });
        });

        if (supplierSnap?.exists()) {
          tx.update(supplierRef, { outstanding: Math.max(0, Number(supplierSnap.data().outstanding || 0) - returnTotal), updatedAt: TenantDB.serverTimestamp() });
        }
        tx.set(TenantDB.doc(TenantDB.companyCollection("purchaseReturns")), {
          companyId: session.companyId, poId: selectedPo.id, supplierId: selectedPo.supplierId || null, supplierName: selectedPo.supplierName || null,
          lines: returnLines.map((l) => ({ productId: l.productId, variantId: l.variantId || null, variantLabel: l.variantLabel || null, name: l.name, qty: l.qty, unitCost: l.unitCost })),
          total: returnTotal, reason: reason.trim(),
          createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
        });
      });
      toast.ok("Purchase return recorded — stock and supplier balance updated");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="New purchase return" wide onClose={onClose}>
      <div className="field"><label>Purchase order (received)</label>
        <select value={poId} onChange={(e) => onPoChange(e.target.value)}>
          <option value="">— Choose a received PO —</option>
          {receivedOrders.map((o) => <option key={o.id} value={o.id}>{o.id.slice(0, 8)} &middot; {o.supplierName} &middot; {fmtMoney(o.total)}</option>)}
        </select>
        {ordersHasMore && (
          <button className="btn btn-sm" type="button" onClick={onLoadMoreOrders} disabled={ordersLoadingMore} style={{ marginTop: 6 }}>
            {ordersLoadingMore ? "Loading…" : "Load more received POs"}
          </button>
        )}
      </div>
      {selectedPo && poReturnsLoading && <p className="hint">Loading previous returns for this PO…</p>}
      {selectedPo && !poReturnsLoading && (
        lines.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Product</th><th className="num">Received</th><th className="num">Available to return</th><th className="num">Return qty</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td className="num mono">{l.qty}</td>
                  <td className="num mono">{l.max}</td>
                  <td className="num"><input type="number" min="0" step="any" max={l.max} value={lineQtys[i] || 0} onChange={(e) => setQty(i, e.target.value, l.max)} style={{ width: 80 }} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <p className="hint">Every line on this PO has already been fully returned.</p>
      )}
      {selectedPo && <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Return total: <span className="money">{fmtMoney(total)}</span></div>}
      <div className="field"><label>Reason</label><input placeholder="e.g. Damaged in transit" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Record return</button>
    </Modal>
  );
}

function PurchaseReturnsInner() {
  const [returns, setReturns] = useState([]);
  const [returnsCursor, setReturnsCursor] = useState(null);
  const [returnsHasMore, setReturnsHasMore] = useState(false);
  const [returnsLoadingMore, setReturnsLoadingMore] = useState(false);
  const [receivedOrders, setReceivedOrders] = useState([]);
  const [ordersCursor, setOrdersCursor] = useState(null);
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [ordersLoadingMore, setOrdersLoadingMore] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    TenantDB.listPage("purchaseOrders", [TenantDB.where("status", "==", "received"), TenantDB.orderBy("receivedAt", "desc")], 100)
      .then((page) => {
        setReceivedOrders(page.rows);
        setOrdersCursor(page.cursor || null);
        setOrdersHasMore(page.hasMore);
      });
  }, []);

  useEffect(() => TenantDB.watchDocs(
    "purchaseReturns",
    [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)],
    (rows) => {
      setReturns((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setReturnsCursor(rows.length ? rows[rows.length - 1] : null);
      setReturnsHasMore(rows.length === 100);
    }
  ), []);

  const loadMoreReceivedOrders = async () => {
    if (!ordersCursor || !ordersHasMore || ordersLoadingMore) return;
    setOrdersLoadingMore(true);
    try {
      const page = await TenantDB.listPage("purchaseOrders", [TenantDB.where("status", "==", "received"), TenantDB.orderBy("receivedAt", "desc")], 100, ordersCursor);
      setReceivedOrders((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        page.rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.receivedAt?.toMillis?.() ?? (a.receivedAt?.seconds ? a.receivedAt.seconds * 1000 : Date.parse(a.receivedAt || "") || 0);
          const bt = b.receivedAt?.toMillis?.() ?? (b.receivedAt?.seconds ? b.receivedAt.seconds * 1000 : Date.parse(b.receivedAt || "") || 0);
          return bt - at;
        });
      });
      setOrdersCursor(page.cursor || null);
      setOrdersHasMore(page.hasMore);
    } finally {
      setOrdersLoadingMore(false);
    }
  };

  const loadMoreReturns = async () => {
    if (!returnsCursor || !returnsHasMore || returnsLoadingMore) return;
    setReturnsLoadingMore(true);
    try {
      const page = await TenantDB.listPage("purchaseReturns", [TenantDB.orderBy("createdAt", "desc")], 100, returnsCursor);
      setReturns((current) => {
        const byId = new Map(current.map((row) => [row.id, row]));
        page.rows.forEach((row) => byId.set(row.id, row));
        return Array.from(byId.values()).sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Date.parse(a.createdAt || "") || 0);
          const bt = b.createdAt?.toMillis?.() ?? (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Date.parse(b.createdAt || "") || 0);
          return bt - at;
        });
      });
      setReturnsCursor(page.cursor || null);
      setReturnsHasMore(page.hasMore);
    } finally {
      setReturnsLoadingMore(false);
    }
  };

  return (
    <Shell title="Purchase Returns">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Purchase Returns</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>+ New return</button>
        </div>
        {!returns.length ? (
          <div className="empty-state"><h3>No purchase returns yet</h3></div>
        ) : (
          <>
          <div className="table-wrap"><table>
            <thead><tr><th>Return #</th><th>Supplier</th><th>PO #</th><th>Date</th><th>Reason</th><th className="num">Total</th><th></th></tr></thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.id.slice(0, 8)}</td>
                  <td>{r.supplierName}</td>
                  <td className="mono">{(r.poId || "").slice(0, 8)}</td>
                  <td>{fmtDate(r.createdAt)}</td>
                  <td>{r.reason || "—"}</td>
                  <td className="num money text-danger">-{fmtMoney(r.total)}</td>
                  <td style={{ textAlign: "right" }}><button className="btn btn-sm" type="button" onClick={() => setViewing(r)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 12 }}>
            <span className="hint">{returns.length} returns loaded</span>
            {returnsHasMore && (
              <button className="btn btn-sm" type="button" onClick={loadMoreReturns} disabled={returnsLoadingMore}>
                {returnsLoadingMore ? "Loading…" : "Load more returns"}
              </button>
            )}
          </div>
          </>
        )}
      </div>
      {viewing && <ViewReturnModal r={viewing} onClose={() => setViewing(null)} />}
      {creating && <NewReturnModal receivedOrders={receivedOrders} returns={returns} onLoadMoreOrders={loadMoreReceivedOrders} ordersHasMore={ordersHasMore} ordersLoadingMore={ordersLoadingMore} onClose={() => setCreating(false)} />}
    </Shell>
  );
}

export default function PurchaseReturns() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper", "accountant"]} page="purchase-returns">
      <PurchaseReturnsInner />
    </RequireAuth>
  );
}

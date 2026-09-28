// PurchaseOrders.jsx — ported from src/pages/purchase-orders.html +
// src/js/purchasing/purchase-orders.js. Creating a PO just records intent
// (no stock/ledger effect yet). Marking a PO "received" atomically restocks
// every line, logs an inventoryMovements entry per line, and writes a
// Goods Received Note that SupplierInvoices later matches an invoice
// against (PO -> GRN -> Invoice 3-way match).
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession, Session } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { db } from "../firebase.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";

function statusClass(status) {
  return { draft: "badge-muted", ordered: "badge-warn", received: "badge-ok", cancelled: "badge-bad" }[status] || "badge-muted";
}

function ViewOrderModal({ order, onClose }) {
  return (
    <Modal title={`PO ${order.id.slice(0, 8)} — ${order.supplierName}`} onClose={onClose}>
      <table><thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Line total</th></tr></thead>
        <tbody>
          {order.lines.map((l, i) => (
            <tr key={i}><td>{l.name}</td><td className="num mono">{l.qty}</td><td className="num money">{fmtMoney(l.unitCost)}</td><td className="num money">{fmtMoney(l.qty * l.unitCost)}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">{fmtMoney(order.total)}</span></div>
      <p className="hint" style={{ marginTop: 10 }}>Status: <span className={`badge ${statusClass(order.status)}`}>{order.status}</span></p>
    </Modal>
  );
}

function NewOrderModal({ suppliers, products, prefillSupplierId, onClose }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState(prefillSupplierId || suppliers[0]?.id || "");
  const [lines, setLines] = useState([]);
  const [error, setError] = useState("");
  const total = lines.reduce((s, l) => s + (l.qty || 0) * (l.unitCost || 0), 0);

  function addLine() {
    if (!products.length) { toast.err("Add a product first."); return; }
    setLines([...lines, { productId: products[0].id, qty: 1, unitCost: products[0].costPrice || 0 }]);
  }
  function updateLine(i, patch) {
    setLines(lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }
  function removeLine(i) {
    setLines(lines.filter((_, idx) => idx !== i));
  }

  async function save() {
    if (!lines.length) { setError("Add at least one product."); return; }
    const supplier = suppliers.find((s) => s.id === supplierId);
    const payload = {
      supplierId, supplierName: supplier?.name || "",
      status: "ordered",
      lines: lines.map((l) => ({ productId: l.productId, name: products.find((p) => p.id === l.productId)?.name || "", qty: l.qty, unitCost: l.unitCost })),
      total,
    };
    try {
      await TenantDB.createDoc("purchaseOrders", payload);
      toast.ok("Purchase order created");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="New purchase order" wide onClose={onClose}>
      <div className="field"><label>Supplier</label>
        <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      {lines.map((l, i) => (
        <div className="field-row" key={i}>
          <div className="field" style={{ flex: 2 }}><label>Product</label>
            <select value={l.productId} onChange={(e) => updateLine(i, { productId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field"><label>Qty</label><input type="number" min="1" value={l.qty || 1} onChange={(e) => updateLine(i, { qty: parseInt(e.target.value) || 0 })} /></div>
          <div className="field"><label>Unit cost</label><input type="number" step="0.01" value={l.unitCost ?? ""} onChange={(e) => updateLine(i, { unitCost: parseFloat(e.target.value) || 0 })} /></div>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => removeLine(i)}>&#10005;</button>
        </div>
      ))}
      <button className="btn btn-sm" type="button" onClick={addLine}>+ Add product</button>
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">{fmtMoney(total)}</span></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Create purchase order</button>
    </Modal>
  );
}

function PurchaseOrdersInner() {
  const toast = useToast();
  const { session } = useSession();
  const [params] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [viewing, setViewing] = useState(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]).then(setSuppliers);
    TenantDB.listDocs("products", [TenantDB.orderBy("name")]).then(setProducts);
  }, []);
  useEffect(() => TenantDB.watchDocs("purchaseOrders", [TenantDB.orderBy("createdAt", "desc")], setOrders), []);
  useEffect(() => {
    if (params.get("supplier")) setCreating(true);
  }, [params]);

  async function receiveOrder(order) {
    if (!confirm(`Mark PO ${order.id.slice(0, 8)} as received? This restocks every line and creates a Goods Received Note.`)) return;
    const s = Session.get();
    const companyId = s.companyId;
    try {
      await TenantDB.runTransaction(db, async (tx) => {
        const poRef = TenantDB.doc(db, "companies", companyId, "purchaseOrders", order.id);
        const poSnap = await tx.get(poRef);
        if (!poSnap.exists() || poSnap.data().status !== "ordered") throw new Error("This order can no longer be received.");

        // One read and ONE write per product, even if the PO lists the same
        // product on several lines — separate writes from the same snapshot
        // would overwrite each other and receive only the last line.
        const productIds = [...new Set(order.lines.map((l) => l.productId))];
        const productRefs = productIds.map((id) => TenantDB.doc(db, "companies", companyId, "products", id));
        const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));
        const work = new Map();
        productSnaps.forEach((snap, i) => {
          if (snap.exists()) work.set(productIds[i], { stock: Number(snap.data().stockQty || 0), cost: Number(snap.data().costPrice || 0) });
        });

        order.lines.forEach((l) => {
          const w = work.get(l.productId);
          if (!w) return;
          const qty = Number(l.qty) || 0;
          const unitCost = Number(l.unitCost);
          // Weighted-average cost: existing stock at its cost plus this
          // delivery at the PO's unit cost. Keeps Dashboard/Reports profit
          // right as supplier prices change. A zero/blank cost is ignored.
          if (qty > 0 && unitCost > 0) {
            const base = Math.max(0, w.stock);
            w.cost = base > 0 ? +(((base * w.cost) + (qty * unitCost)) / (base + qty)).toFixed(4) : unitCost;
          }
          w.stock = +(w.stock + qty).toFixed(3);
          tx.set(TenantDB.doc(TenantDB.companyCollection("inventoryMovements")), {
            companyId, branchId: s.branchId || null, productId: l.productId, variantId: null,
            productName: l.name, type: "purchase", qtyChange: qty, resultingStock: w.stock,
            purchaseOrderId: order.id, createdAt: TenantDB.serverTimestamp(), createdBy: s.uid,
          });
        });
        productIds.forEach((id, i) => {
          const w = work.get(id);
          if (w) tx.update(productRefs[i], { stockQty: w.stock, costPrice: w.cost, updatedAt: TenantDB.serverTimestamp(), updatedBy: s.uid });
        });

        tx.set(TenantDB.doc(TenantDB.companyCollection("goodsReceivedNotes")), {
          companyId, poId: order.id, supplierId: order.supplierId, supplierName: order.supplierName,
          lines: order.lines, total: order.total, invoiced: false, supplierInvoiceId: null,
          createdAt: TenantDB.serverTimestamp(), createdBy: s.uid,
          updatedAt: TenantDB.serverTimestamp(), updatedBy: s.uid,
        });
        tx.update(poRef, { status: "received", receivedAt: TenantDB.serverTimestamp(), receivedBy: s.uid });
      });
      toast.ok("Goods received — stock updated and a GRN was created");
    } catch (err) {
      toast.err("Failed: " + err.message);
    }
  }

  return (
    <Shell title="Purchase Orders">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Purchase Orders</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>+ New purchase order</button>
        </div>
        {!orders.length ? (
          <div className="empty-state"><h3>No purchase orders yet</h3></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>PO #</th><th>Supplier</th><th>Date</th><th>Status</th><th className="num">Total</th><th></th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="mono">{o.id.slice(0, 8)}</td>
                  <td>{o.supplierName}</td>
                  <td>{fmtDate(o.createdAt)}</td>
                  <td><span className={`badge ${statusClass(o.status)}`}>{o.status}</span></td>
                  <td className="num money">{fmtMoney(o.total)}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn btn-sm" type="button" onClick={() => setViewing(o)}>View</button>{" "}
                    {o.status === "ordered" && <button className="btn btn-sm btn-primary" type="button" onClick={() => receiveOrder(o)}>Mark received</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {viewing && <ViewOrderModal order={viewing} onClose={() => setViewing(null)} />}
      {creating && <NewOrderModal suppliers={suppliers} products={products} prefillSupplierId={params.get("supplier")} onClose={() => setCreating(false)} />}
    </Shell>
  );
}

export default function PurchaseOrders() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper"]} page="purchase-orders">
      <PurchaseOrdersInner />
    </RequireAuth>
  );
}

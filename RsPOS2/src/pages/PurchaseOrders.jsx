// PurchaseOrders.jsx — ported from src/pages/purchase-orders.html +
// src/js/purchasing/purchase-orders.js. Creating a PO just records intent
// (no stock/ledger effect yet). Marking a PO "received" atomically restocks
// every line, logs an inventoryMovements entry per line, and writes a
// Goods Received Note that SupplierInvoices later matches an invoice
// against (PO -> GRN -> Invoice 3-way match).
import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession, Session } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { db } from "../firebase.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { planStockChanges, stockVariantId, homeBranchFor } from "../lib/checkout.js";
import { patchFor } from "../lib/stock.js";
import { loadStockContext } from "../lib/stockOps.js";
import { suggestReorder } from "../lib/reorder.js";

function statusClass(status) {
  return { draft: "badge-muted", ordered: "badge-warn", received: "badge-ok", cancelled: "badge-bad" }[status] || "badge-muted";
}

function ViewOrderModal({ order, onClose }) {
  return (
    <Modal title={`PO ${order.id.slice(0, 8)} — ${order.supplierName}`} onClose={onClose}>
      <table><thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Line total</th></tr></thead>
        <tbody>
          {order.lines.map((l, i) => (
            <tr key={i}><td>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td className="num mono">{l.qty}</td><td className="num money">{fmtMoney(l.unitCost)}</td><td className="num money">{fmtMoney(l.qty * l.unitCost)}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">{fmtMoney(order.total)}</span></div>
      <p className="hint" style={{ marginTop: 10 }}>Status: <span className={`badge ${statusClass(order.status)}`}>{order.status}</span>{order.branchName ? ` · Deliver to ${order.branchName}` : ""}</p>
    </Modal>
  );
}

function NewOrderModal({ suppliers, products, suppliersHasMore, productsHasMore, loadingMoreSuppliers, loadingMoreProducts, onLoadMoreSuppliers, onLoadMoreProducts, prefillSupplierId, onClose }) {
  const toast = useToast();
  const [supplierId, setSupplierId] = useState(prefillSupplierId || suppliers[0]?.id || "");
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState(Session.get()?.branchId || "");
  useEffect(() => {
    TenantDB.listDocs("branches").then((b) => {
      const active = b.filter((x) => x.isActive !== false);
      setBranches(active);
      setBranchId((cur) => cur || active[0]?.id || "");
    }).catch(() => {});
  }, []);
  const [lines, setLines] = useState([]);
  const [error, setError] = useState("");
  const total = lines.reduce((s, l) => s + (l.qty || 0) * (l.unitCost || 0), 0);

  const productById = Object.fromEntries(products.map((p) => [p.id, p]));
  const lineFor = (p) => ({ productId: p.id, variantId: p.variants?.length ? p.variants[0].id : null, qty: 1, unitCost: p.costPrice || 0 });

  function addLine() {
    if (!products.length) { toast.err("Add a product first."); return; }
    setLines([...lines, lineFor(products[0])]);
  }
  function updateLine(i, patch) {
    setLines(lines.map((l, idx) => {
      if (idx !== i) return l;
      // Switching product resets the variant and cost to that product's.
      if (patch.productId && patch.productId !== l.productId) return { ...lineFor(productById[patch.productId]), qty: l.qty };
      return { ...l, ...patch };
    }));
  }
  function removeLine(i) {
    setLines(lines.filter((_, idx) => idx !== i));
  }

  async function save() {
    if (!lines.length) { setError("Add at least one product."); return; }
    if (lines.some((l) => !(Number(l.qty) > 0))) { setError("Every line needs a quantity above 0."); return; }
    if (lines.some((l) => productById[l.productId]?.variants?.length && !l.variantId)) { setError("Choose a size/variant for each product that has variants."); return; }
    const supplier = suppliers.find((s) => s.id === supplierId);
    const payload = {
      supplierId, supplierName: supplier?.name || "",
      // Stock arrives at this branch when the PO is received.
      branchId: branchId || null, branchName: branches.find((b) => b.id === branchId)?.name || null,
      status: "ordered",
      lines: lines.map((l) => {
        const p = productById[l.productId];
        const v = l.variantId ? (p?.variants || []).find((x) => x.id === l.variantId) : null;
        return { productId: l.productId, variantId: v?.id || null, variantLabel: v?.label || null, name: p?.name || "", qty: Number(l.qty), unitCost: l.unitCost };
      }),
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
      {branches.length > 0 && (
        <div className="field"><label>Deliver to branch</label>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      {lines.map((l, i) => (
        <div className="field-row" key={i}>
          <div className="field" style={{ flex: 2 }}><label>Product</label>
            <select value={l.productId} onChange={(e) => updateLine(i, { productId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {productById[l.productId]?.variants?.length > 0 && (
            <div className="field"><label>Variant</label>
              <select value={l.variantId || ""} onChange={(e) => updateLine(i, { variantId: e.target.value || null })}>
                {productById[l.productId].variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </div>
          )}
          <div className="field"><label>Qty{["kg", "g"].includes(String(productById[l.productId]?.unit || "").toLowerCase()) ? ` (${productById[l.productId].unit})` : ""}</label>
            <input type="number" min="0" step="any" value={l.qty ?? ""} onChange={(e) => updateLine(i, { qty: e.target.value === "" ? "" : parseFloat(e.target.value) })} /></div>
          <div className="field"><label>Unit cost</label><input type="number" step="0.01" value={l.unitCost ?? ""} onChange={(e) => updateLine(i, { unitCost: parseFloat(e.target.value) || 0 })} /></div>
          <button className="btn btn-sm btn-ghost" type="button" onClick={() => removeLine(i)}>&#10005;</button>
        </div>
      ))}
      <button className="btn btn-sm" type="button" onClick={addLine}>+ Add product</button>
      {(productsHasMore || suppliersHasMore) && <div className="hint" style={{ marginTop: 8 }}>Lists are loaded in pages to keep Firestore reads bounded.</div>}
      {productsHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreProducts} onClick={onLoadMoreProducts}>{loadingMoreProducts ? "Loading products…" : "Load more products"}</button>}
      {suppliersHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreSuppliers} onClick={onLoadMoreSuppliers}>{loadingMoreSuppliers ? "Loading suppliers…" : "Load more suppliers"}</button>}
      <div style={{ textAlign: "right", marginTop: 10, fontWeight: 700 }}>Total: <span className="money">{fmtMoney(total)}</span></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Create purchase order</button>
    </Modal>
  );
}

/** Suggested order: low / running-out products at a branch, grouped by
 * supplier, with the quantity to order (lib/reorder.js). Tick, adjust and
 * create one purchase order per supplier. */
function SuggestModal({ suppliers, products, onLoadAllProducts, loadingAllProducts, onClose }) {
  const toast = useToast();
  const [ctx, setCtx] = useState(null);
  const [branchId, setBranchId] = useState(Session.get()?.branchId || "");
  const [sales, setSales] = useState(null);
  const [picked, setPicked] = useState({}); // key -> { on, qty, supplierId }
  const [busy, setBusy] = useState("");

  useEffect(() => {
    onLoadAllProducts?.();
    loadStockContext().then((c) => { setCtx(c); setBranchId((cur) => cur || c.branches[0]?.id || c.homeId); }).catch(() => setCtx({ branches: [], homeId: "main" }));
    const since = new Date(Date.now() - 30 * 86400000);
    (async () => {
      try {
        const constraints = [TenantDB.where("createdAt", ">=", since), TenantDB.orderBy("createdAt", "desc")];
        const rows = [];
        let cursor = null;
        let more = true;
        while (more) {
          const page = await TenantDB.listPage("sales", constraints, 100, cursor);
          rows.push(...page.rows);
          cursor = page.cursor;
          more = page.hasMore;
        }
        setSales(rows);
      } catch (err) {
        setSales([]);
      }
    })();
  }, []);

  const rows = useMemo(() => (ctx && sales ? suggestReorder({ products, sales, branchId, homeId: ctx.homeId }) : []), [ctx, sales, products, branchId]);
  const keyOf = (r) => `${r.product.id}|${r.variant?.id || ""}`;
  const state = (r) => picked[keyOf(r)] || { on: true, qty: r.suggest, supplierId: r.supplierId };
  const set = (r, patch) => setPicked((p) => ({ ...p, [keyOf(r)]: { ...state(r), ...patch } }));
  const groups = useMemo(() => {
    const g = new Map();
    rows.forEach((r) => { const sid = state(r).supplierId || ""; if (!g.has(sid)) g.set(sid, []); g.get(sid).push(r); });
    return [...g.entries()];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, picked]);

  async function createPo(supplierId, list) {
    const chosen = list.filter((r) => state(r).on && Number(state(r).qty) > 0);
    if (!supplierId) { toast.err("Choose a supplier for these items first."); return; }
    if (!chosen.length) { toast.err("Tick at least one item."); return; }
    const supplier = suppliers.find((x) => x.id === supplierId);
    const branch = ctx.branches.find((b) => b.id === branchId);
    const lines = chosen.map((r) => ({ productId: r.product.id, variantId: r.variant?.id || null, variantLabel: r.variant?.label || null, name: r.product.name, qty: Number(state(r).qty), unitCost: r.unitCost }));
    setBusy(supplierId);
    try {
      await TenantDB.createDoc("purchaseOrders", {
        supplierId, supplierName: supplier?.name || "", branchId: branchId || null, branchName: branch?.name || null,
        status: "ordered", lines, total: Math.round(lines.reduce((s, l) => s + l.qty * l.unitCost, 0) * 100) / 100, source: "suggested",
      });
      toast.ok(`Purchase order created for ${supplier?.name || "supplier"}`);
      setPicked((p) => { const n = { ...p }; chosen.forEach((r) => { n[keyOf(r)] = { ...state(r), on: false, done: true }; }); return n; });
    } catch (e) {
      toast.err("Failed: " + e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Modal title="Suggested order" wide onClose={onClose}>
      <p className="hint">{loadingAllProducts ? "Loading the full product catalog for reorder suggestions…" : "Items at or below their minimum stock, or that will run out within 7 days at the last 30 days' selling rate. Quantity fills up to 'Order up to' (Products → Edit), or 14 days of sales."}</p>
      {ctx?.branches.length > 1 && (
        <div className="field"><label htmlFor="sg-branch">Branch</label>
          <select id="sg-branch" value={branchId} onChange={(e) => { setBranchId(e.target.value); setPicked({}); }}>
            {ctx.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      {!ctx || !sales ? <p className="hint">Working it out…</p> : !rows.length ? <div className="empty-state"><h3>Nothing to reorder</h3><p>Everything is above its minimum and not running out.</p></div> : groups.map(([sid, list]) => {
        const sup = suppliers.find((x) => x.id === sid);
        const total = list.filter((r) => state(r).on).reduce((s, r) => s + Number(state(r).qty || 0) * r.unitCost, 0);
        return (
          <div className="card" key={sid || "none"} style={{ marginBottom: 12 }}>
            <h3 style={{ marginTop: 0 }}>{sup?.name || "No supplier set"}</h3>
            <div className="table-wrap"><table>
              <thead><tr><th></th><th>Product</th><th className="num">In stock</th><th className="num">Min</th><th className="num">Sells/day</th><th className="num">Days left</th><th className="num">Order</th>{!sid && <th>Supplier</th>}</tr></thead>
              <tbody>{list.map((r) => {
                const st = state(r);
                return (
                  <tr key={keyOf(r)} className={st.done ? "text-muted" : ""}>
                    <td><input type="checkbox" aria-label={`Order ${r.product.name}`} checked={!!st.on} disabled={st.done} onChange={(e) => set(r, { on: e.target.checked })} /></td>
                    <td>{r.product.name}{r.variant ? ` (${r.variant.label})` : ""}{st.done ? " — ordered" : ""}</td>
                    <td className={`num ${r.qty <= r.min ? "text-danger" : ""}`}>{r.qty}</td><td className="num">{r.min}</td>
                    <td className="num">{r.perDay || "—"}</td><td className="num">{r.daysLeft ?? "—"}</td>
                    <td className="num"><input type="number" min="0" style={{ width: 80 }} aria-label="Order qty" value={st.qty} disabled={st.done} onChange={(e) => set(r, { qty: e.target.value })} />
                      {r.pack && Number(st.qty) >= r.pack.factor ? <div className="hint">= {Math.floor(Number(st.qty) / r.pack.factor)} {r.pack.name}{Number(st.qty) % r.pack.factor ? ` + ${Number(st.qty) % r.pack.factor}` : ""}</div> : null}</td>
                    {!sid && <td><select aria-label="Supplier" value={st.supplierId || ""} onChange={(e) => set(r, { supplierId: e.target.value })}><option value="">—</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>}
                  </tr>
                );
              })}</tbody>
            </table></div>
            {sid && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
                <span className="spacer" style={{ flex: 1 }}></span>
                <span className="money">{fmtMoney(total)}</span>
                <button className="btn btn-primary btn-sm" type="button" disabled={busy === sid} onClick={() => createPo(sid, list)}>Create PO for {sup?.name || "supplier"}</button>
              </div>
            )}
          </div>
        );
      })}
    </Modal>
  );
}

function PurchaseOrdersInner() {
  const toast = useToast();
  const { session } = useSession();
  const [params] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [ordersCursor, setOrdersCursor] = useState(null);
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [ordersLoadingMore, setOrdersLoadingMore] = useState(false);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [suppliersCursor, setSuppliersCursor] = useState(null);
  const [suppliersHasMore, setSuppliersHasMore] = useState(false);
  const [loadingMoreSuppliers, setLoadingMoreSuppliers] = useState(false);
  const [productsCursor, setProductsCursor] = useState(null);
  const [productsHasMore, setProductsHasMore] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [loadingAllProducts, setLoadingAllProducts] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  useEffect(() => {
    Promise.all([
      TenantDB.listPage("suppliers", [TenantDB.orderBy("name")], 100),
      TenantDB.listPage("products", [TenantDB.orderBy("name")], 100),
    ]).then(([supPage, prodPage]) => {
      setSuppliers(supPage.rows);
      setSuppliersCursor(supPage.cursor);
      setSuppliersHasMore(supPage.hasMore);
      setProducts(prodPage.rows);
      setProductsCursor(prodPage.cursor);
      setProductsHasMore(prodPage.hasMore);
    }).catch(() => {
      setSuppliers([]);
      setProducts([]);
    });
  }, []);

  async function loadMoreSuppliers() {
    if (loadingMoreSuppliers || !suppliersHasMore || !suppliersCursor) return;
    setLoadingMoreSuppliers(true);
    try {
      const page = await TenantDB.listPage("suppliers", [TenantDB.orderBy("name")], 100, suppliersCursor);
      setSuppliers((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setSuppliersCursor(page.cursor);
      setSuppliersHasMore(page.hasMore);
    } finally {
      setLoadingMoreSuppliers(false);
    }
  }

  async function loadMoreProducts() {
    if (loadingMoreProducts || !productsHasMore || !productsCursor) return;
    setLoadingMoreProducts(true);
    try {
      const page = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100, productsCursor);
      setProducts((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setProductsCursor(page.cursor);
      setProductsHasMore(page.hasMore);
    } finally {
      setLoadingMoreProducts(false);
    }
  }

  async function loadAllProducts() {
    if (loadingAllProducts || !productsHasMore) return;
    setLoadingAllProducts(true);
    try {
      let cursor = productsCursor;
      let more = productsHasMore;
      const loaded = [];
      while (more && cursor) {
        const page = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100, cursor);
        loaded.push(...page.rows);
        cursor = page.cursor;
        more = page.hasMore;
      }
      setProducts((rows) => [...new Map([...rows, ...loaded].map((x) => [x.id, x])).values()]);
      setProductsCursor(cursor);
      setProductsHasMore(more);
    } finally {
      setLoadingAllProducts(false);
    }
  }
  useEffect(() => TenantDB.watchDocs("purchaseOrders", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)], (rows) => {
    setOrders((current) => {
      const byId = new Map(current.map((o) => [o.id, o]));
      rows.forEach((o) => byId.set(o.id, o));
      return [...byId.values()].sort((a, b) => {
        const at = a.createdAt?.toMillis?.() ?? new Date(a.createdAt || 0).getTime();
        const bt = b.createdAt?.toMillis?.() ?? new Date(b.createdAt || 0).getTime();
        return bt - at;
      });
    });
    setOrdersCursor(rows.length ? rows[rows.length - 1] : null);
    setOrdersHasMore(rows.length === 100);
  }), []);

  async function loadMoreOrders() {
    if (ordersLoadingMore || !ordersHasMore || !ordersCursor) return;
    setOrdersLoadingMore(true);
    try {
      const page = await TenantDB.listPage("purchaseOrders", [TenantDB.orderBy("createdAt", "desc")], 100, ordersCursor);
      setOrders((current) => {
        const byId = new Map(current.map((o) => [o.id, o]));
        page.rows.forEach((o) => byId.set(o.id, o));
        return [...byId.values()].sort((a, b) => {
          const at = a.createdAt?.toMillis?.() ?? new Date(a.createdAt || 0).getTime();
          const bt = b.createdAt?.toMillis?.() ?? new Date(b.createdAt || 0).getTime();
          return bt - at;
        });
      });
      setOrdersCursor(page.cursor);
      setOrdersHasMore(page.hasMore);
    } finally {
      setOrdersLoadingMore(false);
    }
  }
  useEffect(() => {
    if (params.get("supplier")) setCreating(true);
    if (params.get("suggest")) setSuggesting(true);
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
        // product (or several of its variants) on several lines — separate
        // writes from the same snapshot would overwrite each other.
        const productIds = [...new Set(order.lines.map((l) => l.productId))];
        const productRefs = productIds.map((id) => TenantDB.doc(db, "companies", companyId, "products", id));
        const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));
        const dataById = new Map(productSnaps.filter((sn) => sn.exists()).map((sn) => [sn.id, sn.data()]));
        // Delivered into the PO's receiving branch (older POs: the branch
        // of whoever receives it).
        const companySnap = await tx.get(TenantDB.doc(db, "companies", companyId));
        const homeId = await homeBranchFor(companyId, companySnap.data() || {});
        const receiveBranch = order.branchId || s.branchId || null;
        const plan = planStockChanges(order.lines, dataById, +1, { branchId: receiveBranch, homeId });

        // Weighted-average cost: stock already on hand at its cost plus this
        // delivery at the PO's unit cost. Keeps Dashboard/Reports profit right
        // as supplier prices change. A zero/blank cost is ignored.
        const cost = new Map();
        dataById.forEach((d, id) => {
          const variants = d.variants || [];
          const onHand = variants.length ? variants.reduce((n, v) => n + Number(v.stockQty || 0), 0) : Number(d.stockQty || 0);
          cost.set(id, { onHand: Math.max(0, onHand), cost: Number(d.costPrice || 0) });
        });
        order.lines.forEach((l, i) => {
          const c = cost.get(l.productId);
          if (!c) return;
          const qty = Number(l.qty) || 0;
          const unitCost = Number(l.unitCost);
          if (qty > 0 && unitCost > 0) c.cost = c.onHand > 0 ? +(((c.onHand * c.cost) + (qty * unitCost)) / (c.onHand + qty)).toFixed(4) : unitCost;
          c.onHand += qty;
          tx.set(TenantDB.doc(TenantDB.companyCollection("inventoryMovements")), {
            companyId, branchId: receiveBranch, productId: l.productId, variantId: stockVariantId(l),
            productName: l.name, type: "purchase", qtyChange: qty, resultingStock: plan.resulting[i] ?? null,
            purchaseOrderId: order.id, createdAt: TenantDB.serverTimestamp(), createdBy: s.uid,
          });
        });
        productIds.forEach((id, i) => {
          const w = plan.work.get(id);
          if (!w) return;
          tx.update(productRefs[i], { ...patchFor(w), costPrice: cost.get(id).cost, updatedAt: TenantDB.serverTimestamp(), updatedBy: s.uid });
        });

        tx.set(TenantDB.doc(TenantDB.companyCollection("goodsReceivedNotes")), {
          companyId, poId: order.id, branchId: receiveBranch, supplierId: order.supplierId, supplierName: order.supplierName,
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
          <button className="btn" type="button" onClick={() => setSuggesting(true)}>Suggested order</button>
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
        {ordersHasMore && (
          <div style={{ textAlign: "center", marginTop: 12 }}>
            <button className="btn" type="button" disabled={ordersLoadingMore} onClick={loadMoreOrders}>
              {ordersLoadingMore ? "Loading…" : "Load more purchase orders"}
            </button>
            {!ordersLoadingMore && <div className="hint" style={{ marginTop: 6 }}>{orders.length} orders loaded</div>}
          </div>
        )}
      </div>
      {viewing && <ViewOrderModal order={viewing} onClose={() => setViewing(null)} />}
      {suggesting && <SuggestModal suppliers={suppliers} products={products} onLoadAllProducts={loadAllProducts} loadingAllProducts={loadingAllProducts} onClose={() => setSuggesting(false)} />}
      {creating && <NewOrderModal suppliers={suppliers} products={products} suppliersHasMore={suppliersHasMore} productsHasMore={productsHasMore} loadingMoreSuppliers={loadingMoreSuppliers} loadingMoreProducts={loadingMoreProducts} onLoadMoreSuppliers={loadMoreSuppliers} onLoadMoreProducts={loadMoreProducts} prefillSupplierId={params.get("supplier")} onClose={() => setCreating(false)} />}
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

// Inventory.jsx — ported from src/pages/inventory.html + src/js/inventory/inventory.js.
// Stock levels reads the same products realtime list Products.jsx will use;
// manual adjustments write a signed qtyChange to inventoryMovements
// (type:'adjustment') and patch the product's stockQty in one go, so the
// movement log and the live stock figure can never drift apart. Batches,
// serials, and transfers are separate tabs — see the original's per-tab
// header comments, carried down into each render function below.
import React, { useEffect, useMemo, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtDate, downloadCsv } from "../lib/ui.jsx";

const ADJUST_REASONS = ["Damaged", "Recount / stock take", "Shrinkage", "Theft / loss", "Return to stock", "Other"];
const EXPIRY_WARN_DAYS = 30;

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

function AdjustModal({ product, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [qty, setQty] = useState("");
  const [category, setCategory] = useState(ADJUST_REASONS[0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const change = parseInt(qty);
    const reason = note.trim() ? `${category} — ${note.trim()}` : category;
    if (!change) { setError("Enter a non-zero adjustment."); return; }
    const newStock = Number(product.stockQty || 0) + change;
    if (newStock < 0) { setError("Adjustment would make stock negative."); return; }
    try {
      await TenantDB.updateDocById("products", product.id, { stockQty: newStock });
      await TenantDB.createDoc("inventoryMovements", {
        productId: product.id, variantId: null, productName: product.name,
        type: "adjustment", qtyChange: change, resultingStock: newStock, reason,
        branchId: session?.branchId || null,
      });
      toast.ok("Stock adjusted");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title={`Adjust stock — ${product.name}`} onClose={onClose}>
      <p className="hint">Current stock: <strong>{product.stockQty ?? 0}</strong></p>
      <div className="field"><label>Adjustment</label><input type="number" placeholder="e.g. -5 or 20" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      <div className="field"><label>Reason category</label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {ADJUST_REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      <div className="field"><label>Note (optional)</label><input placeholder="e.g. box crushed in delivery" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Apply adjustment</button>
    </Modal>
  );
}

function LevelsTab({ products }) {
  const [search, setSearch] = useState("");
  const [adjusting, setAdjusting] = useState(null);
  const term = search.toLowerCase().trim();
  const list = term ? products.filter((p) => p.name.toLowerCase().includes(term)) : products;

  return (
    <>
      <div className="toolbar">
        <input placeholder="Search products…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="spacer"></div>
        <button className="btn" type="button" onClick={() => downloadCsv("stock-levels.csv", ["Product", "SKU", "Stock", "Reorder level"], products.map((p) => [p.name, p.sku || "", totalStock(p), p.reorderLevel ?? 0]))}>Export CSV</button>
      </div>
      {!list.length ? <div className="empty-state"><h3>No products</h3></div> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Product</th><th className="num">Stock</th><th className="num">Reorder level</th><th></th><th></th></tr></thead>
          <tbody>
            {list.map((p) => {
              const stock = totalStock(p);
              const low = stock <= Number(p.reorderLevel ?? 0);
              return (
                <tr key={p.id}>
                  <td>{p.name}{p.variants?.length ? <span className="badge badge-muted"> {p.variants.length} variants</span> : null}</td>
                  <td className={`num ${low ? "text-danger" : ""}`}>{stock}</td>
                  <td className="num">{p.reorderLevel ?? 0}</td>
                  <td>{low && <span className="badge badge-warn">Reorder</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    {p.variants?.length ? <span className="hint">Adjust via Products</span> : <button className="btn btn-sm" type="button" onClick={() => setAdjusting(p)}>Adjust</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
      {adjusting && <AdjustModal product={adjusting} onClose={() => setAdjusting(null)} />}
    </>
  );
}

function HistoryTab({ movements }) {
  if (!movements.length) return <div className="empty-state"><h3>No stock movements yet</h3></div>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Date</th><th>Product</th><th>Type</th><th className="num">Change</th><th className="num">Resulting stock</th></tr></thead>
      <tbody>
        {movements.map((m) => (
          <tr key={m.id}>
            <td>{fmtDate(m.createdAt)}</td><td>{m.productName}{m.variantId ? " (variant)" : ""}</td>
            <td><span className={`badge ${m.type === "sale" ? "badge-bad" : m.type === "purchase" ? "badge-ok" : "badge-muted"}`}>{m.type}</span></td>
            <td className={`num mono ${m.qtyChange < 0 ? "text-danger" : ""}`}>{m.qtyChange > 0 ? "+" : ""}{m.qtyChange}</td>
            <td className="num mono">{m.resultingStock ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function ReceiveBatchModal({ products, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [productId, setProductId] = useState(products[0]?.id || "");
  const product = products.find((p) => p.id === productId);
  const conversions = product?.unitConversions || [];
  const [unitFactor, setUnitFactor] = useState(1);
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const qtyEntered = Number(qty || 0);
  const factor = Number(unitFactor || 1) || 1;
  const showHint = factor > 1 && qtyEntered > 0;

  async function save() {
    if (!product || !(qtyEntered > 0)) { setError("Pick a product and enter a quantity greater than 0."); return; }
    const baseQty = qtyEntered * factor;
    const newStock = Number(product.stockQty || 0) + baseQty;
    setSaving(true);
    try {
      await TenantDB.updateDocById("products", product.id, { stockQty: newStock });
      await TenantDB.createDoc("stockBatches", {
        productId: product.id, productName: product.name, batchNo: batchNo.trim() || null,
        expiryDate: expiryDate || null, qtyReceived: baseQty, qtyRemaining: baseQty, costPrice: Number(cost || 0),
        branchId: session?.branchId || null,
      });
      await TenantDB.createDoc("inventoryMovements", {
        productId: product.id, variantId: null, productName: product.name,
        type: "purchase", qtyChange: baseQty, resultingStock: newStock,
        reason: batchNo.trim() ? `Batch ${batchNo.trim()} received` : "Batch received",
        batchNo: batchNo.trim() || null, expiryDate: expiryDate || null, branchId: session?.branchId || null,
      });
      toast.ok("Batch received and stock updated");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Receive batch" onClose={onClose}>
      <div className="field"><label>Product</label>
        <select value={productId} onChange={(e) => { setProductId(e.target.value); setUnitFactor(1); }}>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {conversions.length > 0 && (
        <div className="field"><label>Received as</label>
          <select value={unitFactor} onChange={(e) => setUnitFactor(e.target.value)}>
            <option value="1">{product.unit || "base unit"} (no conversion)</option>
            {conversions.map((c) => <option key={c.name} value={c.factor}>{c.name} = {c.factor} {product.unit || "base units"}</option>)}
          </select>
        </div>
      )}
      <div className="field"><label>Batch / lot number</label><input value={batchNo} onChange={(e) => setBatchNo(e.target.value)} /></div>
      <div className="field"><label>Expiry date</label><input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></div>
      <div className="field-row">
        <div className="field"><label>Quantity received</label><input type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div className="field"><label>Cost price (per base unit)</label><input type="number" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></div>
      </div>
      {showHint && <p className="hint">= {qtyEntered * factor} base units added to stock.</p>}
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save & add to stock"}</button>
    </Modal>
  );
}

function BatchesTab({ products, batches }) {
  const [receiving, setReceiving] = useState(false);
  const now = Date.now();
  const warnCutoff = now + EXPIRY_WARN_DAYS * 86400000;
  const expiredCount = batches.filter((b) => b.expiryDate && new Date(b.expiryDate).getTime() < now && Number(b.qtyRemaining) > 0).length;
  const expiringCount = batches.filter((b) => b.expiryDate && new Date(b.expiryDate).getTime() >= now && new Date(b.expiryDate).getTime() < warnCutoff && Number(b.qtyRemaining) > 0).length;

  return (
    <>
      <div className="toolbar">
        {expiredCount > 0 && <span className="badge badge-bad">{expiredCount} batch{expiredCount === 1 ? "" : "es"} expired</span>}
        {expiringCount > 0 && <span className="badge badge-warn" style={{ marginLeft: 6 }}>{expiringCount} expiring within {EXPIRY_WARN_DAYS} days</span>}
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" onClick={() => setReceiving(true)} disabled={!products.length}>Receive batch</button>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Product</th><th>Batch no.</th><th>Expiry</th><th className="num">Received</th><th className="num">Remaining</th><th>Received</th></tr></thead>
        <tbody>
          {batches.length ? batches.map((b) => {
            const exp = b.expiryDate ? new Date(b.expiryDate).getTime() : null;
            const status = exp == null ? "" : exp < now ? "text-danger" : exp < warnCutoff ? "text-warn" : "";
            return (
              <tr key={b.id}>
                <td>{b.productName}</td><td className="mono">{b.batchNo || "—"}</td>
                <td className={status}>{b.expiryDate || "—"}{exp != null && exp < now ? " (expired)" : ""}</td>
                <td className="num">{b.qtyReceived ?? 0}</td><td className="num">{b.qtyRemaining ?? 0}</td>
                <td>{fmtDate(b.createdAt)}</td>
              </tr>
            );
          }) : <tr><td colSpan="6"><span className="hint">No batches recorded yet.</span></td></tr>}
        </tbody>
      </table></div>
      {receiving && <ReceiveBatchModal products={products} onClose={() => setReceiving(false)} />}
    </>
  );
}

function AddSerialsModal({ product, existingSerials, onClose }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const existing = new Set(existingSerials.map((s) => s.serialNo));
    const dupes = lines.filter((l) => existing.has(l));
    if (!lines.length) { setError("Enter at least one serial number."); return; }
    if (dupes.length) { setError(`Already on file: ${dupes.slice(0, 5).join(", ")}${dupes.length > 5 ? "…" : ""}`); return; }
    setSaving(true);
    try {
      for (const serialNo of lines) {
        await TenantDB.createDoc("productSerials", { productId: product.id, productName: product.name, serialNo, status: "in_stock" });
      }
      const newStock = Number(product.stockQty || 0) + lines.length;
      await TenantDB.updateDocById("products", product.id, { stockQty: newStock });
      await TenantDB.createDoc("inventoryMovements", {
        productId: product.id, variantId: null, productName: product.name,
        type: "purchase", qtyChange: lines.length, resultingStock: newStock, reason: `${lines.length} serial number(s) added`,
      });
      toast.ok(`${lines.length} serial number(s) added`);
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Add serials — ${product.name}`} onClose={onClose}>
      <p className="hint">One serial number per line.</p>
      <div className="field"><textarea rows="8" placeholder={"SN00123\nSN00124\nSN00125"} value={text} onChange={(e) => setText(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Add to stock"}</button>
    </Modal>
  );
}

// Serial numbers (PRD "Inventory: Serial number tracking"). Scoped as a
// manual tracking tool, not wired into POS — see original's header note:
// checkout's cart/line schema has no concept of "which specific unit" was
// sold, only quantities. A serial's status here is set by hand.
function SerialsTab({ products, serials }) {
  const toast = useToast();
  const trackable = products.filter((p) => p.trackSerials);
  const [selectedId, setSelectedId] = useState(null);
  const [adding, setAdding] = useState(false);
  const activeId = selectedId && trackable.some((p) => p.id === selectedId) ? selectedId : trackable[0]?.id;

  if (!trackable.length) {
    return <div className="empty-state"><h3>No serial-tracked products</h3><p>Turn on "Track by serial number" when editing a product to see it here.</p></div>;
  }
  const product = trackable.find((p) => p.id === activeId);
  const forProduct = serials.filter((s) => s.productId === activeId);
  const inStock = forProduct.filter((s) => s.status === "in_stock").length;

  async function mark(id, to) {
    try { await TenantDB.updateDocById("productSerials", id, { status: to }); toast.ok("Updated"); }
    catch (err) { toast.err("Failed: " + err.message); }
  }

  return (
    <>
      <div className="toolbar">
        <select value={activeId || ""} onChange={(e) => setSelectedId(e.target.value)}>
          {trackable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="badge badge-ok" style={{ marginLeft: 8 }}>{inStock} in stock</span>
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" onClick={() => setAdding(true)}>Add serials</button>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Serial number</th><th>Status</th><th>Added</th><th></th></tr></thead>
        <tbody>
          {forProduct.length ? forProduct.map((s) => (
            <tr key={s.id}>
              <td className="mono">{s.serialNo}</td>
              <td><span className={`badge ${s.status === "in_stock" ? "badge-ok" : s.status === "sold" ? "badge-muted" : "badge-warn"}`}>{s.status.replace("_", " ")}</span></td>
              <td>{fmtDate(s.createdAt)}</td>
              <td style={{ textAlign: "right" }}>
                {s.status !== "in_stock" && <button className="btn btn-sm" type="button" onClick={() => mark(s.id, "in_stock")}>Mark in stock</button>}
                {s.status === "in_stock" && <button className="btn btn-sm" type="button" onClick={() => mark(s.id, "sold")}>Mark sold</button>}
              </td>
            </tr>
          )) : <tr><td colSpan="4"><span className="hint">No serials added for this product yet.</span></td></tr>}
        </tbody>
      </table></div>
      {adding && product && <AddSerialsModal product={product} existingSerials={forProduct} onClose={() => setAdding(false)} />}
    </>
  );
}

// Stock transfers — LIMITATION carried from the original: stockQty is a
// single company-wide number, not split per branch, so a transfer here is
// a paperwork/audit record of custody moving between branches for
// reporting purposes only; it deliberately does not touch product.stockQty.
function TransfersTab({ products, transfers, branches }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);

  function newTransfer() {
    if (branches.length < 2) { toast.err("Add at least two branches (Branches page) before logging a transfer."); return; }
    setOpen(true);
  }

  return (
    <>
      <div className="toolbar">
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" onClick={newTransfer}>New transfer</button>
      </div>
      <p className="hint" style={{ margin: "0 0 10px" }}>This logs which branch has custody of stock for reporting. Total stock quantity is still company-wide — a transfer here does not move stock between separate per-branch counts, because none exist yet.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Product</th><th className="num">Qty</th><th>From</th><th>To</th><th>Note</th></tr></thead>
        <tbody>
          {transfers.length ? transfers.map((t) => (
            <tr key={t.id}>
              <td>{fmtDate(t.createdAt)}</td><td>{t.productName}</td><td className="num">{t.qty}</td>
              <td>{t.fromBranchName || "—"}</td><td>{t.toBranchName || "—"}</td><td>{t.note || ""}</td>
            </tr>
          )) : <tr><td colSpan="6"><span className="hint">No transfers logged yet.</span></td></tr>}
        </tbody>
      </table></div>
      {open && <NewTransferModal products={products} branches={branches} onClose={() => setOpen(false)} />}
    </>
  );
}

function NewTransferModal({ products, branches, onClose }) {
  const toast = useToast();
  const [productId, setProductId] = useState(products[0]?.id || "");
  const [fromId, setFromId] = useState(branches[0]?.id || "");
  const [toId, setToId] = useState(branches[1]?.id || branches[0]?.id || "");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const product = products.find((p) => p.id === productId);
    const fromBranch = branches.find((b) => b.id === fromId);
    const toBranch = branches.find((b) => b.id === toId);
    const q = Number(qty || 0);
    if (fromBranch?.id === toBranch?.id) { setError("From and To branches must be different."); return; }
    if (!(q > 0)) { setError("Enter a quantity greater than 0."); return; }
    setSaving(true);
    try {
      await TenantDB.createDoc("stockTransfers", {
        productId: product.id, productName: product.name,
        fromBranchId: fromBranch.id, fromBranchName: fromBranch.name,
        toBranchId: toBranch.id, toBranchName: toBranch.name,
        qty: q, note: note.trim() || null, status: "completed",
      });
      toast.ok("Transfer logged");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="New stock transfer" onClose={onClose}>
      <div className="field"><label>Product</label>
        <select value={productId} onChange={(e) => setProductId(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </div>
      <div className="field-row">
        <div className="field"><label>From branch</label><select value={fromId} onChange={(e) => setFromId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div className="field"><label>To branch</label><select value={toId} onChange={(e) => setToId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
      </div>
      <div className="field"><label>Quantity</label><input type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      <div className="field"><label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Log transfer"}</button>
    </Modal>
  );
}

function InventoryInner() {
  const [tab, setTab] = useState("levels");
  const [products, setProducts] = useState([]);
  const [movements, setMovements] = useState([]);
  const [batches, setBatches] = useState([]);
  const [serials, setSerials] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [branches, setBranches] = useState([]);

  useEffect(() => TenantDB.watchDocs("products", [TenantDB.orderBy("name")], setProducts), []);
  useEffect(() => TenantDB.watchDocs("inventoryMovements", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], setMovements), []);
  useEffect(() => TenantDB.watchDocs("stockBatches", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(300)], setBatches), []);
  useEffect(() => TenantDB.watchDocs("productSerials", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(1000)], setSerials), []);
  useEffect(() => TenantDB.watchDocs("stockTransfers", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], setTransfers), []);
  useEffect(() => TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], setBranches), []);

  const TABS = [
    ["levels", "Stock levels"], ["history", "History"], ["batches", "Batches & expiry"],
    ["serials", "Serial numbers"], ["transfers", "Transfers"],
  ];

  return (
    <Shell title="Inventory">
      <div className="content">
        <h1>Inventory</h1>
        <div className="tabs" style={{ marginBottom: 14 }}>
          {TABS.map(([key, label]) => (
            <button key={key} type="button" className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        <div className="card">
          {tab === "levels" && <LevelsTab products={products} />}
          {tab === "history" && <HistoryTab movements={movements} />}
          {tab === "batches" && <BatchesTab products={products} batches={batches} />}
          {tab === "serials" && <SerialsTab products={products} serials={serials} />}
          {tab === "transfers" && <TransfersTab products={products} transfers={transfers} branches={branches} />}
        </div>
      </div>
    </Shell>
  );
}

export default function Inventory() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper", "supervisor", "auditor", "viewer"]} page="inventory">
      <InventoryInner />
    </RequireAuth>
  );
}

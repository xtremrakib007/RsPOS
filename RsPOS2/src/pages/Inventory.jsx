// Inventory.jsx — ported from src/pages/inventory.html + src/js/inventory/inventory.js.
// Stock levels reads the same products realtime list Products.jsx will use;
// manual adjustments write a signed qtyChange to inventoryMovements
// (type:'adjustment') and patch the product's stockQty in one go, so the
// movement log and the live stock figure can never drift apart. Batches,
// serials, and transfers are separate tabs — see the original's per-tab
// header comments, carried down into each render function below.
import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtDate, fmtMoney, downloadCsv } from "../lib/ui.jsx";
import { db } from "../firebase.js";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { branchQty, branchTotal, resolveHomeBranchId, legacyMigrationPatch, NO_BRANCH } from "../lib/stock.js";
import { changeStock, transferStock, migrateLegacyStock } from "../lib/stockOps.js";
import { StockTakeTab } from "../components/StockTakeTab.jsx";

const ADJUST_REASONS = ["Damaged", "Recount / stock take", "Shrinkage", "Theft / loss", "Return to stock", "Other"];
import { estimateBatches, expiryAlerts } from "../lib/expiry.js";

const EXPIRY_WARN_DAYS = 30;

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

/** Branch context for every Inventory tab: which branches exist, which
 * one legacy stock belongs to, and which one the Stock levels tab shows. */
const StockCtx = React.createContext({ branches: [], homeId: "main", branchId: "", branchName: () => "" });

function AdjustModal({ product, onClose }) {
  const toast = useToast();
  const { branches, homeId, branchId: viewBranch, branchName } = React.useContext(StockCtx);
  const hasVariants = !!product.variants?.length;
  const [branchId, setBranchId] = useState(viewBranch && viewBranch !== "all" ? viewBranch : (branches[0]?.id || homeId));
  const [variantId, setVariantId] = useState(hasVariants ? product.variants[0].id : null);
  const [qty, setQty] = useState("");
  const [category, setCategory] = useState(ADJUST_REASONS[0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const variant = hasVariants ? product.variants.find((v) => v.id === variantId) : null;
  const current = branchQty(product, branchId, homeId, variantId);

  async function save() {
    const change = Number(qty);
    const reason = note.trim() ? `${category} — ${note.trim()}` : category;
    if (!change) { setError("Enter a non-zero adjustment."); return; }
    setSaving(true);
    try {
      await changeStock([{ productId: product.id, variantId, variantLabel: variant?.label, name: product.name, branchId, qty: change }], { type: "adjustment", reason });
      toast.ok("Stock adjusted");
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Adjust stock — ${product.name}`} onClose={onClose}>
      {branches.length > 1 && (
        <div className="field"><label>Branch</label>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      {hasVariants && (
        <div className="field"><label>Variant</label>
          <select value={variantId} onChange={(e) => setVariantId(e.target.value)}>
            {product.variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </div>
      )}
      <p className="hint">Current stock at {branchName(branchId)}: <strong>{current}</strong></p>
      <div className="field"><label>Adjustment</label><input type="number" step="any" placeholder="e.g. -5 or 20" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      <div className="field"><label>Reason category</label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {ADJUST_REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      <div className="field"><label>Note (optional)</label><input placeholder="e.g. box crushed in delivery" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Apply adjustment"}</button>
    </Modal>
  );
}

function LevelsTab({ products, productsHasMore, productsLoadingMore, onLoadMoreProducts }) {
  const { branches, homeId, branchId, setBranchId, branchName } = React.useContext(StockCtx);
  const [search, setSearch] = useState("");
  const [adjusting, setAdjusting] = useState(null);
  const term = search.toLowerCase().trim();
  const list = term ? products.filter((p) => String(p.name || "").toLowerCase().includes(term)) : products;
  const all = branchId === "all";
  const cols = all ? branches : [];
  const qtyOf = (p) => (all ? totalStock(p) : branchTotal(p, branchId, homeId));

  function exportCsv() {
    const header = ["Product", "SKU", ...(all ? branches.map((b) => b.name) : [branchName(branchId)]), ...(all ? ["Total"] : []), "Reorder level"];
    const rows = products.map((p) => [p.name, p.sku || "", ...(all ? branches.map((b) => branchTotal(p, b.id, homeId)) : [qtyOf(p)]), ...(all ? [totalStock(p)] : []), p.reorderLevel ?? 0]);
    downloadCsv("stock-levels.csv", header, rows);
  }

  return (
    <>
      <div className="toolbar">
        <input placeholder="Search products…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {branches.length > 1 && (
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch" style={{ width: "auto" }}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            <option value="all">All branches</option>
          </select>
        )}
        <div className="spacer"></div>
        <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
      </div>
      {!list.length ? <div className="empty-state"><h3>No products</h3></div> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Product</th>
            {all ? cols.map((b) => <th key={b.id} className="num">{b.name}</th>) : null}
            <th className="num">{all ? "Total" : `Stock${branches.length > 1 ? ` (${branchName(branchId)})` : ""}`}</th>
            <th className="num">Reorder level</th><th></th><th></th></tr></thead>
          <tbody>
            {list.map((p) => {
              const stock = qtyOf(p);
              const low = stock <= Number(p.reorderLevel ?? 0);
              return (
                <tr key={p.id}>
                  <td>{p.name}{p.variants?.length ? <span className="badge badge-muted"> {p.variants.length} variants</span> : null}</td>
                  {all ? cols.map((b) => <td key={b.id} className="num">{branchTotal(p, b.id, homeId)}</td>) : null}
                  <td className={`num ${low ? "text-danger" : ""}`}>{stock}</td>
                  <td className="num">{p.reorderLevel ?? 0}</td>
                  <td>{low && <span className="badge badge-warn">Reorder</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn btn-sm" type="button" onClick={() => setAdjusting(p)}>Adjust</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
      {productsHasMore && !term && (
        <div className="toolbar" style={{ marginTop: 12 }}>
          <span className="hint">Showing {products.length} products. Load more to inspect the next page.</span>
          <div className="spacer"></div>
          <button className="btn" type="button" disabled={productsLoadingMore} onClick={onLoadMoreProducts}>
            {productsLoadingMore ? "Loading…" : "Load more products"}
          </button>
        </div>
      )}
      {adjusting && <AdjustModal product={adjusting} onClose={() => setAdjusting(null)} />}
    </>
  );
}

function HistoryTab() {
  const [movements, setMovements] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadPage(nextCursor = null, nextHistory = []) {
    setLoading(true);
    setError("");
    try {
      const page = await TenantDB.listPage("inventoryMovements", [TenantDB.orderBy("createdAt", "desc")], 100, nextCursor);
      setMovements(page.rows);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
      setHistory(nextHistory);
    } catch (err) {
      setError(err.message || "Could not load stock history.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadPage(); }, []);

  return (
    <>
      {error && <div className="error-banner">{error}</div>}
      {loading ? <div className="empty-state">Loading stock history…</div> : !movements.length ? <div className="empty-state"><h3>No stock movements yet</h3></div> : (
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
      )}
      <div className="toolbar" style={{ marginTop: 12 }}>
        <span className="hint">100 stock movements per page</span><div className="spacer"></div>
        <button className="btn" type="button" disabled={loading || history.length === 0} onClick={() => {
          const nextHistory = history.slice(0, -1);
          loadPage(history.length > 1 ? history[history.length - 2] : null, nextHistory);
        }}>Previous</button>
        <button className="btn" type="button" disabled={loading || !hasMore} onClick={() => loadPage(cursor, [...history, cursor])}>Next</button>
      </div>
    </>
  );
}

function ReceiveBatchModal({ products, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const stockCtx = React.useContext(StockCtx);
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
    const branchId = session?.branchId || stockCtx.branches[0]?.id || stockCtx.homeId;
    setSaving(true);
    try {
      await changeStock([{ productId: product.id, name: product.name, branchId, qty: baseQty }], {
        type: "purchase",
        reason: batchNo.trim() ? `Batch ${batchNo.trim()} received` : "Batch received",
        batchNo: batchNo.trim() || null, expiryDate: expiryDate || null,
      });
      await TenantDB.createDoc("stockBatches", {
        productId: product.id, productName: product.name, batchNo: batchNo.trim() || null,
        expiryDate: expiryDate || null, qtyReceived: baseQty, qtyRemaining: baseQty, costPrice: Number(cost || 0),
        branchId,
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

function WriteOffModal({ batch, onClose }) {
  const toast = useToast();
  const { homeId } = React.useContext(StockCtx);
  const [qty, setQty] = useState(String(batch.estLeft));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    const n = Number(qty);
    if (!(n > 0)) { setError("Enter how many to write off."); return; }
    setSaving(true);
    try {
      await changeStock([{ productId: batch.productId, name: batch.productName, branchId: batch.branchId || homeId, qty: -n }], {
        type: "expired", reason: `${batch.status === "expired" ? "Expired" : "Near expiry"} — ${batch.batchNo ? `batch ${batch.batchNo}, ` : ""}exp ${batch.expiryDate}`,
        batchNo: batch.batchNo || null, expiryDate: batch.expiryDate || null,
      });
      await TenantDB.updateDocById("stockBatches", batch.id, { writtenOff: Number(batch.writtenOff || 0) + n });
      toast.ok(`${n} × ${batch.productName} written off`);
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }
  return (
    <Modal title={`Write off — ${batch.productName}`} onClose={onClose}>
      <p className="hint">Takes the units out of stock (logged as <b>expired</b> in History) and off this batch. Value at cost: {fmtMoney(Number(qty || 0) * batch.costPrice)}.</p>
      <div className="field"><label htmlFor="wo-qty">Quantity</label><input id="wo-qty" type="number" min="0" step="1" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Write off"}</button>
    </Modal>
  );
}

function BatchesTab({ products, batches, hasMore, loadingMore, onLoadMore }) {
  const { session } = useSession();
  const { homeId, branchName } = React.useContext(StockCtx);
  const canEdit = ["owner", "manager", "storekeeper", "supervisor"].includes(session?.role);
  const [receiving, setReceiving] = useState(false);
  const [writingOff, setWritingOff] = useState(null);
  const [warnDays, setWarnDays] = useState(EXPIRY_WARN_DAYS);
  const [show, setShow] = useState("attention");
  const estimated = React.useMemo(() => estimateBatches(batches, products, homeId, warnDays), [batches, products, homeId, warnDays]);
  const alerts = expiryAlerts(estimated);
  const expired = alerts.filter((b) => b.status === "expired");
  const soon = alerts.filter((b) => b.status === "soon");
  const valueOf = (list) => list.reduce((s, b) => s + b.estLeft * b.costPrice, 0);
  const rows = show === "attention" ? alerts : estimated;

  function exportCsv() {
    downloadCsv("expiry.csv", ["Product", "Branch", "Batch", "Expiry", "Days left", "Received", "Est. left", "Value at cost"],
      rows.map((b) => [b.productName, branchName(b.branchId || homeId), b.batchNo || "", b.expiryDate || "", b.daysLeft ?? "", b.qtyReceived ?? 0, b.estLeft, (b.estLeft * b.costPrice).toFixed(2)]));
  }

  return (
    <>
      <div className="einv-stats">
        <div><div className="label">Expired, still in stock</div><div className="value text-danger">{expired.length} <span className="hint">({fmtMoney(valueOf(expired))})</span></div></div>
        <div><div className="label">Expiring in {warnDays} days</div><div className="value">{soon.length} <span className="hint">({fmtMoney(valueOf(soon))})</span></div></div>
      </div>
      <div className="toolbar">
        <select value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show">
          <option value="attention">Expired &amp; expiring</option>
          <option value="all">All batches</option>
        </select>
        <select value={warnDays} onChange={(e) => setWarnDays(Number(e.target.value))} aria-label="Warn days">
          {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>Warn {d} days before</option>)}
        </select>
        <div className="spacer"></div>
        <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        {canEdit && <button className="btn btn-primary" type="button" onClick={() => setReceiving(true)} disabled={!products.length}>Receive batch</button>}
      </div>
      <p className="hint">"Est. left" assumes older batches sell first (first in, first out): today's stock is counted against the newest batches. Put older stock at the front of the shelf.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Product</th><th>Branch</th><th>Batch no.</th><th>Expiry</th><th className="num">Received</th><th className="num">Est. left</th><th className="num">Value</th><th></th></tr></thead>
        <tbody>
          {rows.length ? rows.map((b) => {
            const cls = b.status === "expired" ? "text-danger" : b.status === "soon" ? "text-warn" : "";
            return (
              <tr key={b.id}>
                <td>{b.productName}</td><td>{branchName(b.branchId || homeId)}</td><td className="mono">{b.batchNo || "—"}</td>
                <td className={cls}>{b.expiryDate || "—"}{b.status === "expired" ? " (expired)" : b.status === "soon" ? ` (${b.daysLeft} days)` : ""}</td>
                <td className="num">{b.qtyReceived ?? 0}</td><td className="num">{b.estLeft}</td>
                <td className="num money">{fmtMoney(b.estLeft * b.costPrice)}</td>
                <td>{canEdit && b.estLeft > 0 && (b.status === "expired" || b.status === "soon") && <button className="btn btn-sm" type="button" onClick={() => setWritingOff(b)}>Write off</button>}</td>
              </tr>
            );
          }) : <tr><td colSpan="8"><span className="hint">{show === "attention" ? "Nothing expired or expiring soon." : "No batches recorded yet."}</span></td></tr>}
        </tbody>
      </table></div>
      {receiving && <ReceiveBatchModal products={products} onClose={() => setReceiving(false)} />}
      {hasMore && (
        <div className="toolbar" style={{ marginTop: 12 }}>
          <span className="hint">Showing {batches.length} batches.</span><div className="spacer"></div>
          <button className="btn" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? "Loading…" : "Load more batches"}</button>
        </div>
      )}
      {writingOff && <WriteOffModal batch={writingOff} onClose={() => setWritingOff(null)} />}
    </>
  );
}

function AddSerialsModal({ product, existingSerials, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const stockCtx = React.useContext(StockCtx);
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
      await changeStock([{ productId: product.id, name: product.name, branchId: session?.branchId || stockCtx.branches[0]?.id || stockCtx.homeId, qty: lines.length }],
        { type: "purchase", reason: `${lines.length} serial number(s) added` });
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
function SerialsTab({ products, serials, hasMore, loadingMore, onLoadMore }) {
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
      {hasMore && (
        <div className="toolbar" style={{ marginTop: 12 }}>
          <span className="hint">Showing {serials.length} serials.</span><div className="spacer"></div>
          <button className="btn" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? "Loading…" : "Load more serials"}</button>
        </div>
      )}
      {adding && product && <AddSerialsModal product={product} existingSerials={forProduct} onClose={() => setAdding(false)} />}
    </>
  );
}

// Stock transfers move stock from one branch's count to another's in one
// transaction (lib/stockOps.js transferStock) and keep a record here.
function TransfersTab({ products, branches }) {
  const toast = useToast();
  const [transfers, setTransfers] = useState([]);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadPage(nextCursor = null, nextHistory = []) {
    setLoading(true);
    setError("");
    try {
      const page = await TenantDB.listPage("stockTransfers", [TenantDB.orderBy("createdAt", "desc")], 100, nextCursor);
      setTransfers(page.rows);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
      setHistory(nextHistory);
    } catch (err) {
      setError(err.message || "Could not load stock transfers.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadPage(); }, []);

  function newTransfer() {
    if (branches.length < 2) { toast.err("Add at least two branches (Branches page) before transferring stock."); return; }
    setOpen(true);
  }

  return (
    <>
      {error && <div className="error-banner">{error}</div>}
      <div className="toolbar">
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" onClick={newTransfer}>New transfer</button>
      </div>
      <p className="hint" style={{ margin: "0 0 10px" }}>A transfer takes stock off one branch and adds it to another straight away.</p>
      {loading ? <div className="empty-state">Loading transfers…</div> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Product</th><th className="num">Qty</th><th>From</th><th>To</th><th>Note</th></tr></thead>
          <tbody>
            {transfers.length ? transfers.map((t) => (
              <tr key={t.id}>
                <td>{fmtDate(t.createdAt)}</td><td>{t.productName}{t.variantLabel ? ` (${t.variantLabel})` : ""}</td><td className="num">{t.qty}</td>
                <td>{t.fromBranchName || "—"}</td><td>{t.toBranchName || "—"}</td><td>{t.note || ""}{t.applied ? "" : <span className="hint"> (record only — before per-branch stock)</span>}</td>
              </tr>
            )) : <tr><td colSpan="6"><span className="hint">No transfers yet.</span></td></tr>}
          </tbody>
        </table></div>
      )}
      <div className="toolbar" style={{ marginTop: 12 }}>
        <span className="hint">100 transfers per page</span><div className="spacer"></div>
        <button className="btn" type="button" disabled={loading || history.length === 0} onClick={() => {
          const nextHistory = history.slice(0, -1);
          loadPage(history.length > 1 ? history[history.length - 2] : null, nextHistory);
        }}>Previous</button>
        <button className="btn" type="button" disabled={loading || !hasMore} onClick={() => loadPage(cursor, [...history, cursor])}>Next</button>
      </div>
      {open && <NewTransferModal products={products} branches={branches} onClose={() => { setOpen(false); loadPage(history.length ? history[history.length - 1] : null, history); }} />}
    </>
  );
}

function NewTransferModal({ products, branches, onClose }) {
  const toast = useToast();
  const { homeId } = React.useContext(StockCtx);
  const [productId, setProductId] = useState(products[0]?.id || "");
  const product = products.find((p) => p.id === productId);
  const [variantId, setVariantId] = useState(products[0]?.variants?.[0]?.id || null);
  const [fromId, setFromId] = useState(branches[0]?.id || "");
  const [toId, setToId] = useState(branches[1]?.id || branches[0]?.id || "");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const variant = product?.variants?.find((v) => v.id === variantId) || null;
  const available = product ? branchQty(product, fromId, homeId, variant ? variantId : null) : 0;

  async function save() {
    const fromBranch = branches.find((b) => b.id === fromId);
    const toBranch = branches.find((b) => b.id === toId);
    setSaving(true);
    setError("");
    try {
      await transferStock({
        productId: product.id, name: product.name, variantId: variant?.id || null, variantLabel: variant?.label || null,
        qty, fromBranchId: fromBranch?.id, toBranchId: toBranch?.id,
        fromBranchName: fromBranch?.name, toBranchName: toBranch?.name, note: note.trim(),
      });
      toast.ok(`Moved ${qty} ${product.name} to ${toBranch.name}`);
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="New stock transfer" onClose={onClose}>
      <div className="field"><label>Product</label>
        <select value={productId} onChange={(e) => { setProductId(e.target.value); setVariantId(products.find((p) => p.id === e.target.value)?.variants?.[0]?.id || null); }}>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {product?.variants?.length > 0 && (
        <div className="field"><label>Variant</label>
          <select value={variantId || ""} onChange={(e) => setVariantId(e.target.value)}>{product.variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
        </div>
      )}
      <div className="field-row">
        <div className="field"><label>From branch</label><select value={fromId} onChange={(e) => setFromId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div className="field"><label>To branch</label><select value={toId} onChange={(e) => setToId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
      </div>
      <p className="hint">Available at the "from" branch: <strong>{available}</strong></p>
      <div className="field"><label>Quantity</label><input type="number" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      <div className="field"><label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Moving…" : "Transfer stock"}</button>
    </Modal>
  );
}

function InventoryInner() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => params.get("tab") || "levels");
  const [products, setProducts] = useState([]);
  const [productsCursor, setProductsCursor] = useState(null);
  const [productsHasMore, setProductsHasMore] = useState(false);
  const [productsLoadingMore, setProductsLoadingMore] = useState(false);
  const [batches, setBatches] = useState([]);
  const [batchesCursor, setBatchesCursor] = useState(null);
  const [batchesHasMore, setBatchesHasMore] = useState(false);
  const [batchesLoadingMore, setBatchesLoadingMore] = useState(false);
  const [serials, setSerials] = useState([]);
  const [serialsCursor, setSerialsCursor] = useState(null);
  const [serialsHasMore, setSerialsHasMore] = useState(false);
  const [serialsLoadingMore, setSerialsLoadingMore] = useState(false);
  const [branches, setBranches] = useState([]);
  const [stockTakeProducts, setStockTakeProducts] = useState([]);
  const [stockTakeLoading, setStockTakeLoading] = useState(false);
  const [stockTakeLoadError, setStockTakeLoadError] = useState("");
  const [stockTakeLoadedCount, setStockTakeLoadedCount] = useState(0);

  // Inventory uses bounded realtime windows. Full historical data is loaded only
  // when a tab explicitly asks for another page, preventing unbounded listeners.
  useEffect(() => TenantDB.watchDocs("products", [TenantDB.orderBy("name"), TenantDB.limit(100)], (rows) => {
    setProductsCursor(rows.length ? rows[rows.length - 1] : null);
    setProductsHasMore(rows.length === 100);
    setProducts((current) => {
      const firstIds = new Set(rows.map((p) => p.id));
      return [...rows, ...current.filter((p) => !firstIds.has(p.id) && !rows.some((r) => r.id === p.id))];
    });
  }), []);

  async function loadAllStockTakeProducts({ retry = false } = {}) {
    if (stockTakeLoading || (!retry && stockTakeProducts.length)) return;
    setStockTakeLoading(true);
    setStockTakeLoadError("");
    if (retry) {
      setStockTakeProducts([]);
      setStockTakeLoadedCount(0);
    }
    try {
      const all = [];
      let cursor = null;
      do {
        const page = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100, cursor);
        const seen = new Set(all.map((p) => p.id));
        all.push(...page.rows.filter((p) => !seen.has(p.id)));
        setStockTakeLoadedCount(all.length);
        cursor = page.cursor;
        if (!page.hasMore) break;
      } while (cursor);
      setStockTakeProducts(all);
    } catch (err) {
      console.error("Could not load stock-take product catalog:", err);
      setStockTakeLoadError("Could not load the complete product catalog. Check your connection and retry.");
    } finally {
      setStockTakeLoading(false);
    }
  }

  async function loadMoreProducts() {
    if (productsLoadingMore || !productsHasMore || !productsCursor) return;
    setProductsLoadingMore(true);
    try {
      const page = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100, productsCursor);
      setProducts((current) => {
        const seen = new Set(current.map((p) => p.id));
        return [...current, ...page.rows.filter((p) => !seen.has(p.id))];
      });
      setProductsCursor(page.cursor);
      setProductsHasMore(page.hasMore);
    } catch (err) {
      console.error("Could not load more inventory products:", err);
    } finally {
      setProductsLoadingMore(false);
    }
  }
  useEffect(() => TenantDB.watchDocs("stockBatches", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)], (rows) => {
    setBatches((current) => {
      const firstIds = new Set(rows.map((r) => r.id));
      return [...rows, ...current.filter((r) => !firstIds.has(r.id))];
    });
    setBatchesCursor(rows.length ? rows[rows.length - 1] : null);
    setBatchesHasMore(rows.length === 100);
  }), []);
  useEffect(() => TenantDB.watchDocs("productSerials", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(100)], (rows) => {
    setSerials((current) => {
      const firstIds = new Set(rows.map((r) => r.id));
      return [...rows, ...current.filter((r) => !firstIds.has(r.id))];
    });
    setSerialsCursor(rows.length ? rows[rows.length - 1] : null);
    setSerialsHasMore(rows.length === 100);
  }), []);

  async function loadMoreBatches() {
    if (batchesLoadingMore || !batchesHasMore || !batchesCursor) return;
    setBatchesLoadingMore(true);
    try {
      const page = await TenantDB.listPage("stockBatches", [TenantDB.orderBy("createdAt", "desc")], 100, batchesCursor);
      setBatches((current) => {
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...page.rows.filter((r) => !seen.has(r.id))];
      });
      setBatchesCursor(page.cursor);
      setBatchesHasMore(page.hasMore);
    } finally {
      setBatchesLoadingMore(false);
    }
  }

  async function loadMoreSerials() {
    if (serialsLoadingMore || !serialsHasMore || !serialsCursor) return;
    setSerialsLoadingMore(true);
    try {
      const page = await TenantDB.listPage("productSerials", [TenantDB.orderBy("createdAt", "desc")], 100, serialsCursor);
      setSerials((current) => {
        const seen = new Set(current.map((r) => r.id));
        return [...current, ...page.rows.filter((r) => !seen.has(r.id))];
      });
      setSerialsCursor(page.cursor);
      setSerialsHasMore(page.hasMore);
    } finally {
      setSerialsLoadingMore(false);
    }
  }
  useEffect(() => TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], setBranches), []);

  // Per-branch stock: which branch legacy stock belongs to, and which
  // branch the Stock levels tab shows (the user's own, by default).
  const { session } = useSession();
  const [company, setCompany] = useState(null);
  useEffect(() => {
    getDoc(doc(db, "companies", session.companyId)).then((snap) => setCompany(snap.data() || {})).catch(() => setCompany({}));
  }, [session.companyId]);
  const activeBranches = branches.filter((b) => b.isActive !== false);
  const homeId = company ? resolveHomeBranchId(company, branches) : null;
  const [viewBranch, setViewBranch] = useState("");
  const branchId = viewBranch || session.branchId || activeBranches[0]?.id || homeId || NO_BRANCH;
  const branchName = (id) => (id === "all" ? "all branches" : activeBranches.find((b) => b.id === id)?.name || (id === NO_BRANCH ? "the shop" : "this branch"));

  // One-time: write pre-branch stock down as the home branch's count, so
  // every till reads the same per-branch numbers from then on.
  const [migrated, setMigrated] = useState(null);
  useEffect(() => {
    if (!homeId || !products.length || !["owner", "manager"].includes(session.role)) return;
    if (!products.some((p) => legacyMigrationPatch(p, homeId))) return;
    (async () => {
      try {
        if (session.role === "owner" && !company.stockHomeBranchId && homeId !== NO_BRANCH) {
          await updateDoc(doc(db, "companies", session.companyId), { stockHomeBranchId: homeId });
        }
        const n = await migrateLegacyStock(products, homeId);
        if (n) setMigrated({ n, branch: branchName(homeId) });
      } catch (e) {
        console.warn("Stock migration failed", e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeId, products.length]);

  const TABS = [
    ["levels", "Stock levels"], ["stocktake", "Stock take"], ["history", "History"], ["batches", "Batches & expiry"],
    ["serials", "Serial numbers"], ["transfers", "Transfers"],
  ];

  return (
    <Shell title="Inventory">
      <div className="content inventory-screen">
        <div className="page-hero compact-hero"><div><div className="eyebrow">Stock control</div><h1>Inventory</h1><p>Monitor stock, perform counts, manage batches and move inventory between branches.</p></div></div>
        <div className="tabs inventory-tabs" style={{ marginBottom: 14 }}>
          {TABS.map(([key, label]) => (
            <button key={key} type="button" className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        {migrated && (
          <div className="info-banner" style={{ marginBottom: 14 }}>
            Stock is now counted per branch. Existing stock for {migrated.n} product{migrated.n === 1 ? "" : "s"} was assigned to {migrated.branch} — use Transfers to move some to other branches.
          </div>
        )}
        <StockCtx.Provider value={{ branches: activeBranches, homeId: homeId || NO_BRANCH, branchId, setBranchId: setViewBranch, branchName }}>
        <div className="card">
          {tab === "levels" && (
            <LevelsTab
              products={products}
              productsHasMore={productsHasMore}
              productsLoadingMore={productsLoadingMore}
              onLoadMoreProducts={loadMoreProducts}
            />
          )}
          {tab === "stocktake" && (
            <StockTakeTab
              products={stockTakeProducts}
              branches={activeBranches}
              homeId={homeId || NO_BRANCH}
              defaultBranch={session.branchId || activeBranches[0]?.id || homeId || NO_BRANCH}
              loadingProducts={stockTakeLoading}
              loadedProductCount={stockTakeLoadedCount}
              loadError={stockTakeLoadError}
              onLoadProducts={loadAllStockTakeProducts}
              onRetryProducts={() => loadAllStockTakeProducts({ retry: true })}
            />
          )}
          {tab === "history" && <HistoryTab />}
          {tab === "batches" && (
            <BatchesTab products={products} batches={batches} hasMore={batchesHasMore} loadingMore={batchesLoadingMore} onLoadMore={loadMoreBatches} />
          )}
          {tab === "serials" && (
            <SerialsTab products={products} serials={serials} hasMore={serialsHasMore} loadingMore={serialsLoadingMore} onLoadMore={loadMoreSerials} />
          )}
          {tab === "transfers" && <TransfersTab products={products} branches={activeBranches} />}
        </div>
        </StockCtx.Provider>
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

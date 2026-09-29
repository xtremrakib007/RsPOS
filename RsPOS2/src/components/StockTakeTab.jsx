// StockTakeTab.jsx — Inventory → Stock take. A count session for one
// branch (optionally one category): staff scan items (or type counts), the
// app shows each item's variance against the system count, and posting
// the stock take adjusts stock by the difference.
//
// Selling doesn't have to stop while counting. Each item's system count is
// captured the moment it's first counted, and posting applies
// counted − captured to the CURRENT stock — so sales made after an item
// was counted aren't wiped out.
//
// Data: stockTakes/{id} (header) + stockTakes/{id}/lines/{productId|variantId}
// (one small doc per counted item, so big stores never hit the 1 MB doc limit).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { doc, setDoc, updateDoc, deleteDoc, increment, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { TenantDB } from "../lib/tenantDb.js";
import { useSession } from "../lib/session.jsx";
import { Modal, useToast, fmtMoney, fmtDate, downloadCsv } from "../lib/ui.jsx";
import { attachWedge, CameraScannerModal } from "../lib/barcode.jsx";
import { findByBarcode } from "../lib/catalog.js";
import { branchQty } from "../lib/stock.js";
import { changeStock } from "../lib/stockOps.js";
import "../styles/einvoice.css";

const lineKey = (productId, variantId) => `${productId}__${variantId || ""}`;

/** Every countable item of a product: the product itself, or its variants. */
function itemsOf(p) {
  return p.variants?.length ? p.variants.map((v) => ({ product: p, variant: v })) : [{ product: p, variant: null }];
}

function NewStockTakeModal({ branches, defaultBranch, categories, onClose, onCreated }) {
  const toast = useToast();
  const [branchId, setBranchId] = useState(defaultBranch);
  const [category, setCategory] = useState("");
  const [name, setName] = useState(`Stock take ${new Date().toLocaleDateString()}`);
  const [saving, setSaving] = useState(false);

  async function create() {
    setSaving(true);
    try {
      const branch = branches.find((b) => b.id === branchId);
      const id = await TenantDB.createDoc("stockTakes", {
        name: name.trim() || "Stock take", branchId, branchName: branch?.name || "", category: category || null, status: "counting",
      });
      onCreated(id);
    } catch (e) {
      toast.err(e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="New stock take" onClose={onClose}>
      <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      {branches.length > 1 && (
        <div className="field"><label>Branch</label>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
      )}
      <div className="field"><label>Count <span className="hint">(one category at a time is easier in a big shop)</span></label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All products</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <p className="hint">You can keep selling while counting — each item's system count is taken when you count it.</p>
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={create}>{saving ? "Creating…" : "Start counting"}</button>
    </Modal>
  );
}

function PostModal({ take, rows, notCounted, onClose, onPosted }) {
  const toast = useToast();
  const { session } = useSession();
  const [zeroUncounted, setZeroUncounted] = useState(false);
  const [posting, setPosting] = useState(false);
  const changes = rows.filter((r) => Math.abs(r.variance) > 1e-9);
  const zeroing = zeroUncounted ? notCounted.filter((i) => i.current > 0) : [];
  const valueOf = (list, qtyField) => list.reduce((s, r) => s + r[qtyField] * Number(r.cost || 0), 0);

  async function post() {
    setPosting(true);
    try {
      const all = [
        ...changes.map((r) => ({ productId: r.productId, variantId: r.variantId || null, variantLabel: r.variantLabel || null, name: r.name, branchId: take.branchId, qty: r.variance })),
        ...zeroing.map((i) => ({ productId: i.productId, variantId: i.variantId || null, variantLabel: i.variantLabel || null, name: i.name, branchId: take.branchId, qty: -i.current })),
      ];
      // A few dozen items per transaction keeps each under Firestore's limits.
      for (let i = 0; i < all.length; i += 60) {
        await changeStock(all.slice(i, i + 60), { type: "stocktake", reason: `Stock take: ${take.name}`, stockTakeId: take.id }, { allowNegative: true });
      }
      const summary = {
        itemsCounted: rows.length, itemsAdjusted: changes.length, itemsZeroed: zeroing.length,
        varianceQty: +changes.reduce((s, r) => s + r.variance, 0).toFixed(3) - zeroing.reduce((s, i) => s + i.current, 0),
        varianceValue: +(valueOf(changes, "variance") - valueOf(zeroing, "current")).toFixed(2),
      };
      await updateDoc(doc(db, "companies", session.companyId, "stockTakes", take.id), {
        status: "posted", summary, postedAt: serverTimestamp(), postedBy: session.uid, postedByName: session.name,
      });
      toast.ok(`Stock take posted — ${changes.length + zeroing.length} items adjusted.`);
      onPosted();
    } catch (e) {
      toast.err("Posting failed: " + e.message);
      setPosting(false);
    }
  }

  return (
    <Modal title="Post stock take" onClose={onClose}>
      <p>{rows.length} items counted · <strong>{changes.length}</strong> differ from the system.</p>
      <p>Stock value difference: <strong className="money">{fmtMoney(valueOf(changes, "variance"))}</strong> (at cost price).</p>
      {notCounted.length > 0 && (
        <label className="checkbox-row">
          <input type="checkbox" checked={zeroUncounted} onChange={(e) => setZeroUncounted(e.target.checked)} />
          <span>Set the {notCounted.filter((i) => i.current > 0).length} items not counted to 0 <span className="hint">(only if you counted everything in this {take.category ? "category" : "branch"})</span></span>
        </label>
      )}
      <p className="hint">Posting adjusts stock at {take.branchName || "this branch"} by each difference. It can't be undone (you can adjust again afterwards).</p>
      <button className="btn btn-primary btn-block" type="button" disabled={posting} onClick={post}>{posting ? "Posting…" : "Post and adjust stock"}</button>
    </Modal>
  );
}

function CountScreen({ take, products, homeId, onBack }) {
  const toast = useToast();
  const { session } = useSession();
  const [lines, setLines] = useState([]);
  const [term, setTerm] = useState("");
  const [perScan, setPerScan] = useState(1);
  const [scanning, setScanning] = useState(false);
  const [posting, setPosting] = useState(false);
  const [filter, setFilter] = useState("all");
  const inputRef = useRef(null);
  const open = take.status === "counting";
  const canWrite = ["owner", "manager", "storekeeper", "supervisor"].includes(session.role);

  useEffect(() => TenantDB.watchDocs(`stockTakes/${take.id}/lines`, [], setLines), [take.id]);

  const inScope = useMemo(() => products.filter((p) => !take.category || (p.category || "") === take.category), [products, take.category]);
  const byKey = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);

  const rows = lines.map((l) => {
    const p = products.find((x) => x.id === l.productId);
    return { ...l, cost: Number(p?.costPrice || 0), variance: +(Number(l.counted || 0) - Number(l.expected || 0)).toFixed(3) };
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const notCounted = inScope.flatMap(itemsOf)
    .filter(({ product, variant }) => !byKey.has(lineKey(product.id, variant?.id)))
    .map(({ product, variant }) => ({
      productId: product.id, variantId: variant?.id || null, variantLabel: variant?.label || null, name: product.name,
      current: branchQty(product, take.branchId, homeId, variant?.id || null),
    }));

  async function count(product, variant, qty, { set = false } = {}) {
    if (!open || !canWrite) return;
    const key = lineKey(product.id, variant?.id);
    const ref = doc(db, "companies", session.companyId, "stockTakes", take.id, "lines", key);
    const existing = byKey.get(key);
    const base = existing ? {} : {
      productId: product.id, variantId: variant?.id || null, variantLabel: variant?.label || null,
      name: product.name, sku: product.sku || "", unit: product.unit || "pcs",
      // System count when first counted — see the header comment.
      expected: branchQty(product, take.branchId, homeId, variant?.id || null),
      firstCountedAt: serverTimestamp(),
    };
    await setDoc(ref, { ...base, counted: set ? Number(qty) : increment(Number(qty)), countedBy: session.name, updatedAt: serverTimestamp() }, { merge: true });
  }

  function handleCode(code) {
    const c = String(code || "").trim();
    if (!c) return;
    const hit = findByBarcode(products, c);
    if (!hit) { toast.err(`No product has barcode ${c}.`); return; }
    if (take.category && (hit.product.category || "") !== take.category) { toast.err(`${hit.product.name} isn't in ${take.category}.`); return; }
    if (hit.product.variants?.length && !hit.variant) { toast.err(`${hit.product.name} has variants — scan the variant's barcode.`); return; }
    const qty = Number(perScan || 1) * Number(hit.unit?.factor || 1);
    count(hit.product, hit.variant, qty).then(() => {
      toast.ok(`${hit.product.name}${hit.variant ? ` (${hit.variant.label})` : ""} +${qty}`);
    }).catch((e) => toast.err(e.message));
    setTerm("");
  }

  useEffect(() => attachWedge(inputRef.current, handleCode));

  const matches = term.length >= 2 && !/^\d{6,}$/.test(term)
    ? inScope.filter((p) => p.name.toLowerCase().includes(term.toLowerCase()) || (p.sku || "").toLowerCase() === term.toLowerCase()).slice(0, 6)
    : [];

  function exportCsv() {
    downloadCsv(`stock-take-${take.name}.csv`, ["Product", "Variant", "SKU", "System", "Counted", "Difference", "Cost", "Value difference"],
      rows.map((r) => [r.name, r.variantLabel || "", r.sku || "", r.expected, r.counted, r.variance, r.cost, +(r.variance * r.cost).toFixed(2)]));
  }

  async function removeLine(r) {
    await deleteDoc(doc(db, "companies", session.companyId, "stockTakes", take.id, "lines", r.id));
  }

  const shown = filter === "diff" ? rows.filter((r) => Math.abs(r.variance) > 1e-9) : rows;
  const valueDiff = rows.reduce((s, r) => s + r.variance * r.cost, 0);

  return (
    <>
      <div className="toolbar">
        <button className="btn btn-sm" type="button" onClick={onBack}>&larr; All stock takes</button>
        <div className="spacer"></div>
        <button className="btn btn-sm" type="button" onClick={exportCsv} disabled={!rows.length}>Export CSV</button>
        {open && canWrite && <button className="btn btn-sm btn-primary" type="button" disabled={!rows.length} onClick={() => setPosting(true)}>Review &amp; post</button>}
      </div>
      <h2 style={{ margin: "4px 0" }}>{take.name}</h2>
      <p className="hint" style={{ marginTop: 0 }}>{take.branchName}{take.category ? ` · ${take.category}` : " · all products"} · {open ? "counting" : `posted ${fmtDate(take.postedAt)}`}</p>
      <div className="einv-stats">
        <div><div className="label">Counted</div><div className="value">{rows.length}</div></div>
        <div><div className="label">Not counted yet</div><div className="value">{notCounted.length}</div></div>
        <div><div className="label">With a difference</div><div className="value">{rows.filter((r) => Math.abs(r.variance) > 1e-9).length}</div></div>
        <div><div className="label">Value difference</div><div className="value">{fmtMoney(valueDiff)}</div></div>
      </div>
      {open && canWrite && (
        <div className="field-row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 3 }}><label>Scan or search an item</label>
            <input ref={inputRef} className="mono" value={term} placeholder="Scan barcode…" autoComplete="off" autoFocus
              onChange={(e) => setTerm(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1 }}><label>Qty per scan</label>
            <input type="number" min="1" step="any" value={perScan} onChange={(e) => setPerScan(e.target.value)} />
          </div>
          <button className="btn" type="button" style={{ marginBottom: 14 }} onClick={() => setScanning(true)}>&#128247;</button>
        </div>
      )}
      {matches.length > 0 && (
        <div className="hw-found-list" style={{ marginBottom: 10 }}>
          {matches.flatMap(itemsOf).map(({ product, variant }) => (
            <div key={lineKey(product.id, variant?.id)} className="hw-found-row">
              <span>{product.name}{variant ? ` (${variant.label})` : ""}</span>
              <button className="btn btn-sm" type="button" onClick={() => { count(product, variant, Number(perScan || 1)); setTerm(""); }}>+{perScan || 1}</button>
            </div>
          ))}
        </div>
      )}
      <div className="pill-row" style={{ margin: "6px 0 10px" }}>
        <button type="button" className={`pill ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>All counted</button>
        <button type="button" className={`pill ${filter === "diff" ? "active" : ""}`} onClick={() => setFilter("diff")}>Differences only</button>
      </div>
      {!shown.length ? <p className="hint">Nothing counted yet — scan the first item.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Item</th><th className="num">System</th><th className="num">Counted</th><th className="num">Difference</th><th></th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>{r.name}{r.variantLabel ? ` (${r.variantLabel})` : ""}{r.sku ? <div className="hint">{r.sku}</div> : null}</td>
                <td className="num">{r.expected}</td>
                <td className="num">
                  {open && canWrite
                    ? <input key={`${r.id}:${r.counted}`} type="number" step="any" style={{ width: 90, textAlign: "right" }} defaultValue={r.counted}
                        onBlur={(e) => { const v = Number(e.target.value); if (!Number.isNaN(v) && v !== Number(r.counted)) count({ id: r.productId, name: r.name }, r.variantId ? { id: r.variantId, label: r.variantLabel } : null, v, { set: true }); }} />
                    : r.counted}
                </td>
                <td className={`num ${r.variance < 0 ? "text-danger" : ""}`}>{r.variance > 0 ? "+" : ""}{r.variance}</td>
                <td style={{ textAlign: "right" }}>{open && canWrite && <button className="btn btn-sm btn-ghost" type="button" title="Remove this count" onClick={() => removeLine(r)}>&#x2715;</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {scanning && <CameraScannerModal onScan={(code) => { setScanning(false); handleCode(code); }} onClose={() => setScanning(false)} />}
      {posting && <PostModal take={take} rows={rows} notCounted={notCounted} onClose={() => setPosting(false)} onPosted={() => setPosting(false)} />}
    </>
  );
}

export function StockTakeTab({ products, branches, homeId, defaultBranch, loadingProducts, loadedProductCount, loadError, onLoadProducts, onRetryProducts }) {
  const { session } = useSession();
  const [takes, setTakes] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  const canWrite = ["owner", "manager", "storekeeper", "supervisor"].includes(session.role);
  const productLoadRequested = useRef(false);

  useEffect(() => TenantDB.watchDocs("stockTakes", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(50)], setTakes), []);
  useEffect(() => {
    if (productLoadRequested.current) return;
    productLoadRequested.current = true;
    onLoadProducts?.();
  }, [onLoadProducts]);
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
  const current = takes.find((t) => t.id === openId);

  if (loadError) {
    return (
      <div className="empty-state">
        <h3>Stock take catalog could not be loaded</h3>
        <p>{loadError}</p>
        <button className="btn btn-primary" type="button" disabled={loadingProducts} onClick={onRetryProducts}>
          {loadingProducts ? "Retrying…" : "Retry"}
        </button>
      </div>
    );
  }
  if (loadingProducts && !products.length) {
    return (
      <div className="empty-state">
        <h3>Loading the full product catalog…</h3>
        <p className="hint">Loaded {loadedProductCount || 0} products so far. Stock take needs the complete catalog so counts and category scope stay accurate.</p>
      </div>
    );
  }
  if (current) return <CountScreen take={current} products={products} homeId={homeId} onBack={() => setOpenId(null)} />;

  return (
    <>
      <div className="toolbar">
        <p className="hint" style={{ margin: 0 }}>Count what's on the shelf, see the differences, and correct stock in one go.</p>
        <div className="spacer"></div>
        {canWrite && <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>New stock take</button>}
      </div>
      {!takes.length ? <div className="empty-state"><h3>No stock takes yet</h3></div> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>Branch</th><th>Scope</th><th>Status</th><th className="num">Value difference</th><th></th></tr></thead>
          <tbody>
            {takes.map((t) => (
              <tr key={t.id}>
                <td>{t.name}<div className="hint">{fmtDate(t.createdAt)}</div></td>
                <td>{t.branchName}</td>
                <td>{t.category || "All products"}</td>
                <td><span className={`badge ${t.status === "posted" ? "badge-ok" : "badge-warn"}`}>{t.status === "posted" ? "Posted" : "Counting"}</span></td>
                <td className="num money">{t.summary ? fmtMoney(t.summary.varianceValue) : "—"}</td>
                <td style={{ textAlign: "right" }}><button className="btn btn-sm" type="button" onClick={() => setOpenId(t.id)}>{t.status === "counting" && canWrite ? "Count" : "View"}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {creating && <NewStockTakeModal branches={branches} defaultBranch={defaultBranch} categories={categories} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); }} />}
    </>
  );
}

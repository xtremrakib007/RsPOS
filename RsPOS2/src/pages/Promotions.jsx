// Promotions.jsx — CRUD for the `promotions` collection lib/promotions.js
// evaluates. Owner/manager only to create or edit (same tier as
// Products.jsx and Settings.jsx — pricing decisions), but every role that
// can reach the POS screen needs read access to this collection so
// automatic promotions apply for a cashier too — see firestore.rules'
// `promotions` match block, which is member-read / owner-manager-write,
// not owner-manager-read like this page itself.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { PROMO_TYPES, activePromotions } from "../lib/promotions.js";

function ProductPicker({ productIds, setProductIds, products = [] }) {
  const [search, setSearch] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [hits, setHits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [knownProducts, setKnownProducts] = useState(products);

  useEffect(() => {
    let cancelled = false;
    const missing = productIds.filter((id) => !knownProducts.some((p) => p.id === id));
    if (!missing.length) return undefined;
    Promise.all(missing.map((id) => TenantDB.getDocById("products", id).catch(() => null))).then((rows) => {
      if (cancelled) return;
      const found = rows.filter(Boolean);
      if (found.length) setKnownProducts((current) => {
        const merged = new Map(current.map((p) => [p.id, p]));
        found.forEach((p) => merged.set(p.id, p));
        return Array.from(merged.values());
      });
    });
    return () => { cancelled = true; };
  }, [productIds, knownProducts]);

  useEffect(() => {
    const term = search.trim().toLowerCase();
    if (!term) {
      setHits([]);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const [byName, bySku] = await Promise.all([
          TenantDB.prefixLookup("products", "name", term, 10),
          TenantDB.prefixLookup("products", "sku", term, 10),
        ]);
        if (cancelled) return;
        const merged = new Map([...byName, ...bySku].map((p) => [p.id, p]));
        setHits(Array.from(merged.values()).filter((p) => !productIds.includes(p.id)).slice(0, 8));
      } catch {
        if (!cancelled) setHits([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, productIds]);

  const picked = productIds.map((id) => knownProducts.find((p) => p.id === id)).filter(Boolean);

  return (
    <div>
      <div className="field" style={{ position: "relative" }}>
        <label>Products this promotion applies to</label>
        <input className="search-input mono" placeholder="Search product to add…" autoComplete="off" value={search}
          onFocus={() => setShowDropdown(true)}
          onChange={(e) => { setSearch(e.target.value); setShowDropdown(true); }} />
        {showDropdown && search.trim() && (
          <div className="search-dropdown">
            {loading ? <div className="search-dropdown-empty">Searching…</div> :
              hits.length ? hits.map((p) => (
                <div className="search-dropdown-item" key={p.id} onClick={() => {
                  setProductIds([...productIds, p.id]);
                  setKnownProducts((current) => current.some((x) => x.id === p.id) ? current : [...current, p]);
                  setSearch("");
                  setShowDropdown(false);
                }}>
                  <div className="sdi-main"><div className="sdi-name">{p.name}</div><div className="sdi-meta">{p.sku || ""}</div></div>
                  <div className="sdi-side money">{fmtMoney(p.price)}</div>
                </div>
              )) : <div className="search-dropdown-empty">No matching products.</div>}
          </div>
        )}
      </div>
      {picked.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
          {picked.map((p) => (
            <span key={p.id} className="badge badge-muted" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {p.name}
              <button type="button" className="btn-ghost" style={{ padding: 0, border: 0, background: "none", cursor: "pointer" }} onClick={() => setProductIds(productIds.filter((id) => id !== p.id))}>&times;</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PromotionEditor({ promo, products, onClose }) {
  const toast = useToast();
  const [name, setName] = useState(promo?.name || "");
  const [code, setCode] = useState(promo?.code || "");
  const [type, setType] = useState(promo?.type || "percent_off");
  const [value, setValue] = useState(promo?.value ?? "");
  const [appliesTo, setAppliesTo] = useState(promo?.appliesTo || "cart");
  const [productIds, setProductIds] = useState(promo?.productIds || []);
  const [bogoBuyQty, setBogoBuyQty] = useState(promo?.bogoBuyQty ?? 1);
  const [bogoGetQty, setBogoGetQty] = useState(promo?.bogoGetQty ?? 1);
  const [minSubtotal, setMinSubtotal] = useState(promo?.minSubtotal ?? "");
  const [startAt, setStartAt] = useState(promo?.startAt ? promo.startAt.slice(0, 10) : "");
  const [endAt, setEndAt] = useState(promo?.endAt ? promo.endAt.slice(0, 10) : "");
  const [active, setActive] = useState(promo?.active !== false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e) {
    e.preventDefault();
    setError("");
    if (!name.trim()) { setError("Name is required."); return; }
    if (type !== "bogo" && (value === "" || Number(value) <= 0)) { setError("Enter a value greater than 0."); return; }
    if (appliesTo === "products" && !productIds.length) { setError("Pick at least one product, or switch this to \"whole cart.\""); return; }
    setSaving(true);
    const payload = {
      name: name.trim(), code: code.trim() ? code.trim().toUpperCase() : null,
      type, value: type === "bogo" ? null : Number(value),
      appliesTo, productIds: appliesTo === "products" ? productIds : null,
      bogoBuyQty: type === "bogo" ? Number(bogoBuyQty || 1) : null,
      bogoGetQty: type === "bogo" ? Number(bogoGetQty || 1) : null,
      minSubtotal: minSubtotal === "" ? null : Number(minSubtotal),
      startAt: startAt || null, endAt: endAt || null, active,
    };
    try {
      if (promo?.id) await TenantDB.updateDocById("promotions", promo.id, payload);
      else await TenantDB.createDoc("promotions", { ...payload, createdAt: TenantDB.serverTimestamp() });
      toast.ok(promo?.id ? "Promotion updated" : "Promotion created");
      onClose();
    } catch (err) {
      setError("Save failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={promo?.id ? "Edit promotion" : "New promotion"} onClose={onClose}>
      <form onSubmit={save}>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="field-row">
          <div className="field"><label>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {PROMO_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          {type !== "bogo" ? (
            <div className="field"><label>{type === "percent_off" ? "Percent off (%)" : "Amount off"}</label><input type="number" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} required /></div>
          ) : (
            <div className="field"><label>Buy / Get free</label>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="number" min="1" style={{ width: 70 }} value={bogoBuyQty} onChange={(e) => setBogoBuyQty(e.target.value)} />
                <span className="hint">buy,</span>
                <input type="number" min="1" style={{ width: 70 }} value={bogoGetQty} onChange={(e) => setBogoGetQty(e.target.value)} />
                <span className="hint">free</span>
              </div>
            </div>
          )}
        </div>
        <div className="field">
          <label>Applies to</label>
          <select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
            <option value="cart">Whole cart</option>
            <option value="products">Specific products</option>
          </select>
        </div>
        {appliesTo === "products" && <ProductPicker productIds={productIds} setProductIds={setProductIds} products={products} />}
        <div className="field-row">
          <div className="field"><label>Code <span className="hint">(blank = applies automatically, no code needed)</span></label><input className="mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. SAVE10" /></div>
          <div className="field"><label>Minimum cart subtotal <span className="hint">(optional)</span></label><input type="number" step="0.01" value={minSubtotal} onChange={(e) => setMinSubtotal(e.target.value)} /></div>
        </div>
        <div className="field-row">
          <div className="field"><label>Starts <span className="hint">(blank = immediately)</span></label><input type="date" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></div>
          <div className="field"><label>Ends <span className="hint">(blank = no expiry)</span></label><input type="date" value={endAt} onChange={(e) => setEndAt(e.target.value)} /></div>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, margin: "10px 0" }}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Active</span>
        </label>
        <button className="btn btn-primary btn-block" type="submit" disabled={saving}>{saving ? "Saving…" : "Save promotion"}</button>
      </form>
    </Modal>
  );
}

function describe(p) {
  if (p.type === "percent_off") return `${p.value}% off ${p.appliesTo === "products" ? "selected products" : "cart"}`;
  if (p.type === "amount_off") return `${fmtMoney(p.value)} off ${p.appliesTo === "products" ? "selected products" : "cart"}`;
  if (p.type === "bogo") return `Buy ${p.bogoBuyQty || 1}, get ${p.bogoGetQty || 1} free`;
  return p.type;
}

function PromotionsInner() {
  const { session } = useSession();
  const toast = useToast();
  const [promotions, setPromotions] = useState([]);
  const [products, setProducts] = useState([]);
  const [editing, setEditing] = useState(undefined);
  const isOwnerOrManager = session?.role === "owner" || session?.role === "manager";

  useEffect(() => TenantDB.watchDocs("promotions", [TenantDB.orderBy("name")], setPromotions), []);

  async function remove(id) {
    if (!confirm("Delete this promotion? This cannot be undone.")) return;
    try { await TenantDB.deleteDocById("promotions", id); toast.ok("Promotion deleted"); }
    catch (e) { toast.err("Delete failed: " + e.message); }
  }

  const nowActiveIds = new Set(activePromotions(promotions).map((p) => p.id));

  return (
    <Shell title="Promotions">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Promotions</h1>
          <div className="spacer"></div>
          {isOwnerOrManager && <button className="btn btn-primary" type="button" onClick={() => setEditing(null)}>+ New Promotion</button>}
        </div>
        {!promotions.length ? (
          <div className="empty-state"><h3>No promotions yet</h3><p>Automatic promotions apply themselves at checkout; coupon codes are entered by the cashier.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Discount</th><th>Code</th><th>Window</th><th>Status</th>{isOwnerOrManager && <th></th>}</tr></thead>
            <tbody>
              {promotions.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{describe(p)}</td>
                  <td className="mono">{p.code || <span className="hint">auto</span>}</td>
                  <td>{p.startAt || p.endAt ? `${p.startAt ? fmtDate(p.startAt) : "…"} – ${p.endAt ? fmtDate(p.endAt) : "…"}` : <span className="hint">always</span>}</td>
                  <td><span className={`badge ${p.active === false ? "badge-muted" : nowActiveIds.has(p.id) ? "badge-ok" : "badge-warn"}`}>{p.active === false ? "Disabled" : nowActiveIds.has(p.id) ? "Live" : "Scheduled / expired"}</span></td>
                  {isOwnerOrManager && (
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-sm" type="button" onClick={() => setEditing(p)}>Edit</button>{" "}
                      <button className="btn btn-sm btn-ghost" type="button" onClick={() => remove(p.id)}>Delete</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {editing !== undefined && <PromotionEditor promo={editing} products={products} onClose={() => setEditing(undefined)} />}
    </Shell>
  );
}

export default function Promotions() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="promotions">
      <PromotionsInner />
    </RequireAuth>
  );
}

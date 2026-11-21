// Products.jsx — ported from src/pages/products.html + src/js/products/products.js.
// Full CRUD against Firestore, realtime via watchDocs so stock changes
// from POS/inventory modules reflect here instantly. Covers the PRD's
// full product field set (brand, unit, tax override, supplier, product
// image) and variants (Size/Colour/Weight/Pack Size/Carton/Unit, each
// with its own barcode), plus bulk-receiving unit conversions and a
// spreadsheet bulk-import flow.
import React, { useEffect, useRef, useState } from "react";
import { writeBatch, serverTimestamp, doc, getDoc, runTransaction } from "firebase/firestore";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, downloadCsv } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { db, storage } from "../firebase.js";
import { attachWedge, CameraScannerModal } from "../lib/barcode.jsx";
import { readSpreadsheetRows } from "../lib/spreadsheetImport.js";
import { TAX_CATEGORIES } from "../lib/taxEngine.js";
import { bucketFor, branchQty } from "../lib/stock.js";
import { changeStock, loadStockContext } from "../lib/stockOps.js";
import ErpLinkBanner from "../components/ErpLinkBanner.jsx";

const STOCK_REASONS = ["Recount / correction", "Delivery received", "Damaged", "Expired", "Shrinkage", "Theft / loss", "Return to stock", "Other"];
import { homeBranchFor } from "../lib/checkout.js";
import { barcodeOwner } from "../lib/catalog.js";

const IMPORT_COLUMNS = ["name", "sku", "barcode", "altBarcodes", "plu", "category", "brand", "unit", "costPrice", "price", "memberPrice", "wholesalePrice", "dealerPrice", "taxCategory", "taxRateOverride", "supplierName", "reorderLevel", "stockQty"];

function uid(prefix) { return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; }
function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}
function pluInUse(products, code, excludeId) {
  if (!code) return false;
  return products.some((p) => p.id !== excludeId && p.plu === code);
}

function VariantRow({ v, existing, count, onCount, onChange, onRemove }) {
  return (
    <div className="field-row" style={{ alignItems: "flex-end" }}>
      <div className="field"><label>Label</label><input value={v.label || ""} placeholder="e.g. Red / Large" onChange={(e) => onChange({ ...v, label: e.target.value })} /></div>
      <div className="field"><label>Price override</label><input type="number" step="0.01" value={v.priceOverride ?? ""} placeholder="base price" onChange={(e) => onChange({ ...v, priceOverride: e.target.value })} /></div>
      {existing
        ? <div className="field"><label>Stock here</label><input type="number" step="any" min="0" aria-label={`Stock of ${v.label || "variant"}`} value={count ?? ""} onChange={(e) => onCount(e.target.value)} /></div>
        : <div className="field"><label>Opening stock</label><input type="number" step="any" value={v.stockQty ?? 0} onChange={(e) => onChange({ ...v, stockQty: e.target.value })} /></div>}
      <div className="field"><label>Barcode</label><input className="mono" value={v.barcode || ""} placeholder="optional" onChange={(e) => onChange({ ...v, barcode: e.target.value })} /></div>
      <button className="btn btn-sm btn-ghost" type="button" onClick={onRemove}>&#x2715;</button>
    </div>
  );
}

function UnitRow({ u, unitLabel, onChange, onRemove }) {
  return (
    <div className="unit-row">
      <div className="field-row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label>Pack name</label><input value={u.name || ""} placeholder="e.g. Carton, Pack of 6" onChange={(e) => onChange({ ...u, name: e.target.value })} /></div>
        <div className="field"><label>= how many {unitLabel}</label><input type="number" min="2" step="1" value={u.factor ?? ""} onChange={(e) => onChange({ ...u, factor: e.target.value })} /></div>
        <button className="btn btn-sm btn-ghost" type="button" onClick={onRemove}>&#x2715;</button>
      </div>
      <label className="checkbox-row" style={{ margin: "0 0 6px" }}>
        <input type="checkbox" checked={!!u.sell} onChange={(e) => onChange({ ...u, sell: e.target.checked })} />
        <span>Sell this pack at the till</span>
      </label>
      {u.sell && (
        <div className="field-row">
          <div className="field"><label>Pack barcode</label><input className="mono" value={u.barcode || ""} placeholder="optional" onChange={(e) => onChange({ ...u, barcode: e.target.value })} /></div>
          <div className="field"><label>Pack price <span className="hint">(blank = unit price × {u.factor || "n"})</span></label><input type="number" step="0.01" value={u.price ?? ""} onChange={(e) => onChange({ ...u, price: e.target.value })} /></div>
          <div className="field"><label>Wholesale pack price</label><input type="number" step="0.01" value={u.wholesalePrice ?? ""} placeholder="optional" onChange={(e) => onChange({ ...u, wholesalePrice: e.target.value })} /></div>
        </div>
      )}
    </div>
  );
}

function BreakRow({ b, unitLabel, onChange, onRemove }) {
  return (
    <div className="field-row" style={{ alignItems: "flex-end" }}>
      <div className="field"><label>Buy at least ({unitLabel})</label><input type="number" min="2" step="any" value={b.minQty ?? ""} onChange={(e) => onChange({ ...b, minQty: e.target.value })} /></div>
      <div className="field"><label>Price each</label><input type="number" step="0.01" value={b.price ?? ""} onChange={(e) => onChange({ ...b, price: e.target.value })} /></div>
      <button className="btn btn-sm btn-ghost" type="button" onClick={onRemove}>&#x2715;</button>
    </div>
  );
}

function ProductEditor({ product, products, suppliers, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const isNew = !product;
  const [name, setName] = useState(product?.name || "");
  const [sku, setSku] = useState(product?.sku || "");
  const [barcode, setBarcode] = useState(product?.barcode || "");
  const [category, setCategory] = useState(product?.category || "");
  const [brand, setBrand] = useState(product?.brand || "");
  const [unit, setUnit] = useState(product?.unit || "pcs");
  const [plu, setPlu] = useState(product?.plu || "");
  const [costPrice, setCostPrice] = useState(product?.costPrice ?? "");
  const [price, setPrice] = useState(product?.price ?? "");
  const [wholesalePrice, setWholesalePrice] = useState(product?.wholesalePrice ?? "");
  const [memberPrice, setMemberPrice] = useState(product?.memberPrice ?? "");
  const [dealerPrice, setDealerPrice] = useState(product?.dealerPrice ?? "");
  const [altBarcodes, setAltBarcodes] = useState((product?.altBarcodes || []).join("\n"));
  const [qtyBreaks, setQtyBreaks] = useState(() => (product?.qtyBreaks || []).map((b) => ({ ...b })));
  const [taxOverride, setTaxOverride] = useState(product?.taxRateOverride ?? "");
  const [taxCategory, setTaxCategory] = useState(product?.taxCategory || "sales");
  const [supplierId, setSupplierId] = useState(product?.supplierId || "");
  const [reorderLevel, setReorderLevel] = useState(product?.reorderLevel ?? 0);
  const [maxStock, setMaxStock] = useState(product?.maxStock ?? "");
  const [orderInPacks, setOrderInPacks] = useState(!!product?.orderInPacks);
  const [stockQty, setStockQty] = useState(product?.stockQty ?? 0);
  const [trackSerials, setTrackSerials] = useState(!!product?.trackSerials);
  const [openPrice, setOpenPrice] = useState(!!product?.openPrice);
  const [quickKey, setQuickKey] = useState(!!product?.quickKey);
  const [variants, setVariants] = useState(() => (product?.variants || []).map((v) => ({ ...v })));
  const [unitConversions, setUnitConversions] = useState(() => (product?.unitConversions || []).map((u) => ({ ...u })));
  const [imageUrl, setImageUrl] = useState(product?.imageUrl || null);
  const [pendingImageFile, setPendingImageFile] = useState(null);
  const [showScanner, setShowScanner] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const barcodeInputRef = useRef(null);

  // Editing stock of an existing product: the count at one branch (the
  // user's own, or picked), saved as an adjustment with a reason.
  const [stockEdit, setStockEdit] = useState({ ctx: null, branchId: null, original: {}, counts: {} });
  const [stockReason, setStockReason] = useState(STOCK_REASONS[0]);
  const countsFor = (ctx, branchId) => {
    const out = {};
    if (product?.variants?.length) product.variants.forEach((v) => { out[v.id] = branchQty(product, branchId, ctx.homeId, v.id); });
    else out[""] = branchQty(product, branchId, ctx.homeId, null);
    return out;
  };
  useEffect(() => {
    if (!product) return;
    loadStockContext().then((ctx) => {
      const branchId = (ctx.branches.some((b) => b.id === session?.branchId) && session.branchId) || ctx.branches[0]?.id || ctx.homeId;
      const c = countsFor(ctx, branchId);
      setStockEdit({ ctx, branchId, original: c, counts: { ...c } });
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);
  const setCount = (key, val) => setStockEdit((s) => ({ ...s, counts: { ...s.counts, [key]: val } }));
  const setStockBranch = (branchId) => setStockEdit((s) => { const c = countsFor(s.ctx, branchId); return { ...s, branchId, original: c, counts: { ...c } }; });
  const stockChanged = Object.keys(stockEdit.counts).some((k) => stockEdit.counts[k] !== "" && Number(stockEdit.counts[k]) !== Number(stockEdit.original[k]));

  useEffect(() => attachWedge(barcodeInputRef.current, setBarcode), []);

  function updateVariant(i, next) { setVariants((vs) => vs.map((v, idx) => (idx === i ? next : v))); }
  function removeVariant(i) { setVariants((vs) => vs.filter((_, idx) => idx !== i)); }
  function addVariant() { setVariants((vs) => [...vs, { id: uid("var"), label: "New option", skuSuffix: "", priceOverride: null, stockQty: 0, barcode: "" }]); }
  function updateUnit(i, next) { setUnitConversions((us) => us.map((u, idx) => (idx === i ? next : u))); }
  function removeUnit(i) { setUnitConversions((us) => us.filter((_, idx) => idx !== i)); }
  function addUnit() { setUnitConversions((us) => [...us, { id: uid("unit"), name: "", factor: "", sell: true }]); }

  async function save() {
    setError("");
    const cleanVariants = variants.map((v) => ({
      ...v,
      label: (v.label || "").trim(),
      priceOverride: v.priceOverride === "" || v.priceOverride == null ? null : parseFloat(v.priceOverride),
      stockQty: Number(v.stockQty) || 0,
      barcode: (v.barcode || "").trim(),
    }));
    const num = (v) => (v === "" || v == null ? null : Number(v));
    const cleanUnitConversions = unitConversions
      .map((u) => ({
        id: u.id || uid("unit"), name: (u.name || "").trim(), factor: parseInt(u.factor, 10) || 0,
        sell: !!u.sell, barcode: (u.barcode || "").trim(), price: num(u.price), wholesalePrice: num(u.wholesalePrice),
      }))
      .filter((u) => u.name && u.factor > 1);
    const cleanBreaks = qtyBreaks
      .map((b) => ({ minQty: Number(b.minQty), price: Number(b.price) }))
      .filter((b) => b.minQty > 1 && b.price >= 0 && String(b.price) !== "")
      .sort((a, b) => a.minQty - b.minQty);
    const cleanAlt = [...new Set(altBarcodes.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
    const trimmedBarcode = barcode.trim();
    const trimmedPlu = plu.trim();
    const payload = {
      name: name.trim(), sku: sku.trim(), barcode: trimmedBarcode, plu: trimmedPlu,
      category: category.trim(), brand: brand.trim(), unit: unit.trim() || "pcs",
      costPrice: Number(costPrice || 0), price: Number(price),
      wholesalePrice: wholesalePrice === "" ? null : Number(wholesalePrice),
      memberPrice: memberPrice === "" ? null : Number(memberPrice),
      dealerPrice: dealerPrice === "" ? null : Number(dealerPrice),
      altBarcodes: cleanAlt, qtyBreaks: cleanBreaks,
      taxRateOverride: taxOverride === "" ? null : Number(taxOverride),
      taxCategory,
      supplierId: supplierId || null, reorderLevel: Number(reorderLevel || 0),
      maxStock: maxStock === "" ? null : Number(maxStock), orderInPacks,
      stockQty: cleanVariants.length ? 0 : (Number(stockQty) || 0),
      variants: cleanVariants, trackSerials, unitConversions: cleanUnitConversions,
      openPrice, quickKey,
    };
    if (openPrice && price === "") payload.price = 0;
    if (!payload.name || !(payload.price >= 0)) { setError("Name and a valid selling price are required."); return; }
    // Every code this product answers to must be unique across products
    // (and within itself).
    const codes = [trimmedBarcode, ...cleanAlt, ...cleanVariants.map((v) => v.barcode), ...cleanUnitConversions.map((u) => u.barcode)].filter(Boolean);
    if (new Set(codes).size !== codes.length) { setError("The same barcode is entered twice on this product."); return; }
    const clash = codes.map((c) => [c, barcodeOwner(products, c, product?.id)]).find(([, owner]) => owner);
    if (clash) { setError(`Barcode ${clash[0]} is already used by "${clash[1].name}".`); return; }
    if (pluInUse(products, trimmedPlu, product?.id)) { setError("That PLU code is already used by another product."); return; }

    setSaving(true);
    try {
      let id = product?.id;
      // Opening stock lands in the user's branch (or the home branch).
      const companySnap = await getDoc(doc(db, "companies", session.companyId)).catch(() => null);
      const homeId = await homeBranchFor(session.companyId, companySnap?.data?.() || {});
      const bucket = bucketFor(session.branchId || homeId);
      if (isNew) {
        payload.branchStock = payload.stockQty ? { [bucket]: payload.stockQty } : {};
        payload.variants = payload.variants.map((v) => ({ ...v, branchStock: v.stockQty ? { [bucket]: v.stockQty } : {} }));
        id = await TenantDB.createDoc("products", payload);
      } else {
        // Stock is never set from this form once a product exists (it's
        // per branch — Inventory adjusts/transfers it). Re-read the product
        // in a transaction so variants keep their CURRENT stock, not the
        // numbers from when this form was opened (sales since then would
        // otherwise be undone); only brand-new variants take opening stock.
        const ref = doc(db, "companies", session.companyId, "products", id);
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          const cur = snap.exists() ? snap.data() : {};
          const curVariants = Object.fromEntries((cur.variants || []).map((v) => [v.id, v]));
          const { stockQty: _ignored, ...rest } = payload;
          rest.variants = payload.variants.map((v) => {
            const was = curVariants[v.id];
            if (was) return { ...v, stockQty: was.stockQty ?? 0, ...(was.branchStock ? { branchStock: was.branchStock } : {}) };
            return { ...v, branchStock: v.stockQty ? { [bucket]: v.stockQty } : {} };
          });
          tx.update(ref, { ...rest, updatedAt: serverTimestamp(), updatedBy: session.uid });
        });
      }
      // Price history, and a shelf label to reprint when the selling price
      // changed (Barcode Labels → Price changed). Best effort: never blocks
      // the save itself.
      if (!isNew) {
        const priceChanged = Number(product.price) !== payload.price;
        const costChanged = Number(product.costPrice || 0) !== payload.costPrice;
        if (priceChanged || costChanged) {
          await TenantDB.createDoc("priceChanges", {
            productId: id, productName: payload.name,
            oldPrice: Number(product.price), newPrice: payload.price,
            oldCost: Number(product.costPrice || 0), newCost: payload.costPrice,
            changedByName: session.name || session.email || "",
          }).catch(() => {});
        }
        if (priceChanged) {
          await TenantDB.createDoc("labelQueue", { productId: id, productName: payload.name, oldPrice: Number(product.price), newPrice: payload.price }).catch(() => {});
        }
      }

      // Stock typed into the form → adjustment at that branch.
      if (!isNew && stockChanged) {
        const changes = Object.keys(stockEdit.counts)
          .filter((k) => stockEdit.counts[k] !== "" && Number(stockEdit.counts[k]) !== Number(stockEdit.original[k]))
          .filter((k) => !k || payload.variants.some((v) => v.id === k))
          .map((k) => ({ productId: id, variantId: k || null, variantLabel: k ? payload.variants.find((v) => v.id === k)?.label : null, name: payload.name, branchId: stockEdit.branchId, setTo: Number(stockEdit.counts[k]) }));
        if (changes.length) await changeStock(changes, { type: "adjustment", reason: `${stockReason} (edited in product form)` });
      }

      if (pendingImageFile) {
        const path = `companies/${session.companyId}/products/${id}/image.jpg`;
        const r = storageRef(storage, path);
        await uploadBytes(r, pendingImageFile, { contentType: pendingImageFile.type });
        const url = await getDownloadURL(r);
        await TenantDB.updateDocById("products", id, { imageUrl: url });
      }
      toast.ok(`Product ${isNew ? "created" : "updated"}`);
      onClose();
    } catch (err) {
      setError("Save failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={isNew ? "Add product" : `Edit ${product.name}`} wide onClose={onClose}>
      <div className="field-row">
        <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="field"><label>SKU</label><input value={sku} onChange={(e) => setSku(e.target.value)} /></div>
      </div>
      <div className="field-row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label>Barcode</label><input ref={barcodeInputRef} className="mono" placeholder="Scan or type…" autoComplete="off" value={barcode} onChange={(e) => setBarcode(e.target.value)} /></div>
        <button className="btn" type="button" style={{ marginBottom: 14 }} onClick={() => setShowScanner(true)}>&#128247; Scan</button>
      </div>
      <div className="field-row">
        <div className="field"><label>Category</label><input value={category} onChange={(e) => setCategory(e.target.value)} /></div>
        <div className="field"><label>Brand</label><input value={brand} onChange={(e) => setBrand(e.target.value)} /></div>
        <div className="field"><label>Unit</label><input value={unit} placeholder="pcs, kg, box…" onChange={(e) => setUnit(e.target.value)} /></div>
      </div>
      {["kg", "g"].includes(unit.trim().toLowerCase()) && (
        <div className="field"><label>PLU code <span className="hint">(short code for the deli/weigh-scale barcode — lets scanning a weight-embedded label find this product automatically)</span></label>
          <input className="mono" value={plu} placeholder="e.g. 4011" onChange={(e) => setPlu(e.target.value)} />
        </div>
      )}
      <div className="field-row">
        <div className="field"><label>Cost price</label><input type="number" step="0.01" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} /></div>
        <div className="field"><label>Selling price</label><input type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required /></div>
      </div>
      <div className="field-row">
        <div className="field"><label>Member price <span className="hint">(blank = normal price)</span></label><input type="number" step="0.01" value={memberPrice} onChange={(e) => setMemberPrice(e.target.value)} /></div>
        <div className="field"><label>Wholesale price</label><input type="number" step="0.01" value={wholesalePrice} onChange={(e) => setWholesalePrice(e.target.value)} /></div>
        <div className="field"><label>Dealer price</label><input type="number" step="0.01" value={dealerPrice} onChange={(e) => setDealerPrice(e.target.value)} /></div>
      </div>
      <p className="hint" style={{ marginTop: -6 }}>A customer's price level (Customers → Pricing) picks which of these they pay.</p>
      <div className="field"><label>Extra barcodes <span className="hint">(same item from another supplier or old packaging — one per line)</span></label>
        <textarea className="mono" rows={2} value={altBarcodes} onChange={(e) => setAltBarcodes(e.target.value)} />
      </div>
      <div className="field-row">
        <div className="field"><label>Tax category <span className="hint">(which SST rate this product is taxed under — set in Settings &gt; Company profile)</span></label>
          <select value={taxCategory} onChange={(e) => setTaxCategory(e.target.value)}>
            {TAX_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div className="field"><label>Tax % override <span className="hint">(blank = use the category's rate)</span></label><input type="number" step="0.01" value={taxOverride} onChange={(e) => setTaxOverride(e.target.value)} /></div>
      </div>
      <div className="field-row">
        <div className="field"><label>Supplier</label>
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">—</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="field"><label>Minimum stock</label><input type="number" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} /></div>
        <div className="field"><label>Order up to <span className="hint">(blank = by sales)</span></label><input type="number" min="0" value={maxStock} onChange={(e) => setMaxStock(e.target.value)} /></div>
        {!variants.length
          ? (isNew
            ? <div className="field"><label>Opening stock</label><input type="number" step="any" value={stockQty} onChange={(e) => setStockQty(e.target.value)} /></div>
            : <div className="field"><label htmlFor="pe-stock">Stock{stockEdit.ctx?.branches.length > 1 ? " at this branch" : ""}</label><input id="pe-stock" type="number" step="any" min="0" value={stockEdit.counts[""] ?? ""} onChange={(e) => setCount("", e.target.value)} /></div>)
          : <div className="field"><label>Stock</label><input value="per variant below" disabled /></div>}
      </div>
      {!isNew && (
        <div className="field-row">
          {stockEdit.ctx?.branches.length > 1 && (
            <div className="field"><label htmlFor="pe-stock-branch">Stock at branch</label>
              <select id="pe-stock-branch" value={stockEdit.branchId || ""} onChange={(e) => setStockBranch(e.target.value)}>
                {stockEdit.ctx.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}
          {stockChanged && (
            <div className="field"><label htmlFor="pe-stock-reason">Reason for the stock change</label>
              <select id="pe-stock-reason" value={stockReason} onChange={(e) => setStockReason(e.target.value)}>
                {STOCK_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      {!isNew && <p className="hint" style={{ marginTop: -4 }}>Changing stock here records an adjustment in Inventory → History (who, when, why).{" "}<Link to={`/inventory?adjust=${product.id}`}>More stock options</Link></p>}
      <div className="checkbox-row"><input type="checkbox" id="pe-quick" checked={quickKey} onChange={(e) => setQuickKey(e.target.checked)} /><label style={{ margin: 0 }} htmlFor="pe-quick">Show as a quick button on the till (items without a barcode)</label></div>
      <div className="checkbox-row"><input type="checkbox" id="pe-open" checked={openPrice} onChange={(e) => setOpenPrice(e.target.checked)} /><label style={{ margin: 0 }} htmlFor="pe-open">Open price — the cashier keys in the price each time</label></div>
      <div className="checkbox-row"><input type="checkbox" id="pe-track-serials" checked={trackSerials} onChange={(e) => setTrackSerials(e.target.checked)} /><label style={{ margin: 0 }} htmlFor="pe-track-serials">Track by serial number (Inventory &gt; Serials)</label></div>

      <h3 style={{ marginTop: 16 }}>Packs &amp; cartons <span className="hint">(e.g. "Carton = 24 pcs" — sell it at the till with its own barcode and price, and receive deliveries by the carton; stock is always counted in {unit || "base units"})</span></h3>
      {unitConversions.map((u, i) => <UnitRow key={u.id || i} u={u} unitLabel={unit || "base units"} onChange={(next) => updateUnit(i, next)} onRemove={() => removeUnit(i)} />)}
      <button className="btn btn-sm" type="button" onClick={addUnit}>+ Add pack / carton</button>
      {unitConversions.length > 0 && <div className="checkbox-row"><input type="checkbox" id="pe-order-packs" checked={orderInPacks} onChange={(e) => setOrderInPacks(e.target.checked)} /><label style={{ margin: 0 }} htmlFor="pe-order-packs">Suggested orders in whole cartons (largest pack)</label></div>}

      <h3 style={{ marginTop: 16 }}>Quantity prices <span className="hint">(e.g. buy 12 or more at RM 2.30 each — applied automatically at the till)</span></h3>
      {qtyBreaks.map((b, i) => <BreakRow key={i} b={b} unitLabel={unit || "pcs"} onChange={(next) => setQtyBreaks((bs) => bs.map((x, idx) => (idx === i ? next : x)))} onRemove={() => setQtyBreaks((bs) => bs.filter((_, idx) => idx !== i))} />)}
      <button className="btn btn-sm" type="button" onClick={() => setQtyBreaks((bs) => [...bs, { minQty: "", price: "" }])}>+ Add quantity price</button>

      <div className="field">
        <label>Product image</label>
        <input type="file" accept="image/*" onChange={(e) => setPendingImageFile(e.target.files[0] || null)} />
        <div style={{ marginTop: 8 }}>
          {pendingImageFile ? <span className="hint">{pendingImageFile.name} — will upload on save</span>
            : imageUrl ? <img src={imageUrl} style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} alt="" /> : null}
        </div>
      </div>

      <h3 style={{ marginTop: 16 }}>Variants <span className="hint">(leave empty for a simple product — Size, Colour, Weight, Pack Size, Carton, Unit)</span></h3>
      {variants.map((v, i) => {
        const existing = !isNew && (product?.variants || []).some((x) => x.id === v.id);
        return <VariantRow key={v.id || i} v={v} existing={existing} count={existing ? stockEdit.counts[v.id] : undefined} onCount={(val) => setCount(v.id, val)} onChange={(next) => updateVariant(i, next)} onRemove={() => removeVariant(i)} />;
      })}
      <button className="btn btn-sm" type="button" onClick={addVariant}>+ Add variant</button>

      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : (isNew ? "Create product" : "Save changes")}</button>
      {showScanner && <CameraScannerModal onScan={(code) => { setBarcode(code); toast.ok(`Scanned ${code}`); setShowScanner(false); }} onClose={() => setShowScanner(false)} />}
    </Modal>
  );
}

function mapRow(raw, rowNum, suppliers) {
  const get = (key) => {
    const foundKey = Object.keys(raw).find((k) => k.trim().toLowerCase() === key.toLowerCase());
    return foundKey ? String(raw[foundKey]).trim() : "";
  };
  const name = get("name");
  const priceRaw = get("price");
  const price = priceRaw === "" ? NaN : Number(priceRaw);
  const errors = [];
  if (!name) errors.push("missing name");
  if (!(price >= 0)) errors.push("missing/invalid price");

  const supplierName = get("supplierName");
  const supplier = supplierName ? suppliers.find((s) => s.name.toLowerCase() === supplierName.toLowerCase()) : null;

  return {
    rowNum, errors, name,
    doc: {
      name, sku: get("sku"), barcode: get("barcode"), plu: get("plu"), category: get("category"), brand: get("brand"),
      unit: get("unit") || "pcs",
      costPrice: Number(get("costPrice") || 0),
      price: Number.isNaN(price) ? 0 : price,
      wholesalePrice: get("wholesalePrice") ? Number(get("wholesalePrice")) : null,
      memberPrice: get("memberPrice") ? Number(get("memberPrice")) : null,
      dealerPrice: get("dealerPrice") ? Number(get("dealerPrice")) : null,
      altBarcodes: get("altBarcodes") ? get("altBarcodes").split(/[|,;\s]+/).map((x) => x.trim()).filter(Boolean) : [],
      taxRateOverride: get("taxRateOverride") ? Number(get("taxRateOverride")) : null,
      taxCategory: ["sales", "service", "exempt"].includes(get("taxCategory").toLowerCase()) ? get("taxCategory").toLowerCase() : "sales",
      supplierId: supplier?.id || null,
      reorderLevel: Number(get("reorderLevel") || 0),
      stockQty: Number(get("stockQty") || 0),
      variants: [],
    },
    supplierUnmatched: !!supplierName && !supplier,
  };
}

/** Chunked writeBatch (not one createDoc() per row) — hundreds of
 * sequential awaited single-doc writes would be slow and each also fires
 * its own activityLog write; a bulk import instead gets one summary
 * audit-log entry and writes products in batches of 400 (Firestore's
 * batch limit is 500 — 400 leaves headroom). */
async function bulkCreateProducts(rows) {
  const s = Session.get();
  const companySnap = await getDoc(doc(db, "companies", s.companyId)).catch(() => null);
  const bucket = bucketFor(s.branchId || await homeBranchFor(s.companyId, companySnap?.data?.() || {}));
  const CHUNK = 400;
  let created = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const ref = TenantDB.doc(TenantDB.collection("products"));
      batch.set(ref, {
        ...row.doc, branchStock: row.doc.stockQty ? { [bucket]: row.doc.stockQty } : {}, companyId: s.companyId,
        createdAt: serverTimestamp(), createdBy: s.uid,
        updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
    }
    await batch.commit();
    created += chunk.length;
  }
  await TenantDB.createDoc("activityLogs", {
    action: "bulk_import", collectionPath: "products", count: created,
    performedBy: s.uid, performedByName: s.name,
  }).catch((e) => console.warn("bulk import audit log failed", e));
  return created;
}

function downloadImportTemplate(toast) {
  downloadCsv("products-import-template.csv", IMPORT_COLUMNS, [
    ["Sample Cola 500ml", "COLA-500", "8991234567890", "Beverages", "Sample Brand", "pcs", "1.20", "2.50", "", "", "5", "50"],
  ], toast);
}

function ImportModal({ suppliers, onClose }) {
  const toast = useToast();
  const [parsedRows, setParsedRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);

  async function onFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    setError("");
    setPreview({ loading: true });
    try {
      const { rows } = await readSpreadsheetRows(file);
      if (!rows.length) throw new Error("No rows found in that file.");
      const mapped = rows.map((r, i) => mapRow(r, i + 2, suppliers));
      setParsedRows(mapped);
      const bad = mapped.filter((r) => r.errors.length);
      const good = mapped.filter((r) => !r.errors.length);
      const unmatchedSuppliers = good.filter((r) => r.supplierUnmatched).length;
      setPreview({ good, bad, unmatchedSuppliers });
    } catch (err) {
      setError("Couldn't read that file: " + err.message);
      setPreview(null);
    }
  }

  async function doImport() {
    const good = (preview?.good || []);
    if (!good.length) return;
    setImporting(true);
    try {
      const count = await bulkCreateProducts(good);
      toast.ok(`Imported ${count} product${count === 1 ? "" : "s"}`);
      onClose();
    } catch (err) {
      setError("Import failed: " + err.message);
      setImporting(false);
    }
  }

  const good = preview?.good || [];
  const bad = preview?.bad || [];

  return (
    <Modal title="Import products" wide onClose={onClose}>
      <p className="hint">Upload a .csv or Excel file. Columns: <span className="mono">{IMPORT_COLUMNS.join(", ")}</span> — only <strong>name</strong> and <strong>price</strong> are required.{" "}
        <a href="#" onClick={(e) => { e.preventDefault(); downloadImportTemplate(toast); }}>Download a template</a>.</p>
      <div className="field"><input type="file" accept=".csv,.xlsx,.xls" onChange={onFileChange} /></div>
      {preview?.loading && <p className="hint">Reading file…</p>}
      {preview && !preview.loading && (
        <>
          <p>{good.length} of {parsedRows.length} rows look ready to import.{preview.unmatchedSuppliers ? ` ${preview.unmatchedSuppliers} row(s) named a supplier that doesn't match an existing one — they'll import with no supplier set.` : ""}</p>
          {bad.length > 0 && (
            <div className="error-banner" style={{ position: "static", marginBottom: 10 }}>
              {bad.length} row(s) will be skipped: {bad.slice(0, 8).map((r) => `row ${r.rowNum} (${r.errors.join(", ")})`).join("; ")}{bad.length > 8 ? "…" : ""}
            </div>
          )}
          <div className="table-wrap" style={{ maxHeight: 240, overflow: "auto" }}><table>
            <thead><tr><th>Name</th><th>SKU</th><th className="num">Price</th><th className="num">Stock</th></tr></thead>
            <tbody>
              {good.slice(0, 50).map((r, i) => (
                <tr key={i}><td>{r.doc.name}</td><td className="mono">{r.doc.sku}</td><td className="num money">{fmtMoney(r.doc.price)}</td><td className="num">{r.doc.stockQty}</td></tr>
              ))}
            </tbody>
          </table></div>
          {good.length > 50 && <p className="hint">…and {good.length - 50} more.</p>}
        </>
      )}
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={!good.length || importing} onClick={doImport}>
        {importing ? "Importing…" : !preview ? "Choose a file first" : !good.length ? "No valid rows to import" : `Import ${good.length} product${good.length === 1 ? "" : "s"}`}
      </button>
    </Modal>
  );
}

function ProductsInner() {
  const toast = useToast();
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, product = edit
  const [showImport, setShowImport] = useState(false);
  const [prefillBarcode, setPrefillBarcode] = useState(null);

  useEffect(() => TenantDB.watchDocs("products", [TenantDB.orderBy("name")], setProducts), []);
  useEffect(() => { TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]).then(setSuppliers).catch(() => setSuppliers([])); }, []);

  // If Inventory's "Add product" quick-link stashed a scanned barcode for
  // a not-yet-existing product, prefill it into a fresh New Product editor.
  useEffect(() => {
    const stashed = sessionStorage.getItem("rspos:prefillBarcode");
    if (stashed) {
      sessionStorage.removeItem("rspos:prefillBarcode");
      setPrefillBarcode(stashed);
      setEditing(null);
    }
  }, []);

  async function del(product) {
    if (!confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
    try { await TenantDB.deleteDocById("products", product.id); toast.ok("Product deleted"); }
    catch (err) { toast.err("Delete failed: " + err.message); }
  }

  const term = search.toLowerCase().trim();
  const filtered = term
    ? products.filter((p) => p.name.toLowerCase().includes(term) || (p.sku || "").toLowerCase().includes(term) || (p.barcode || "").includes(term))
    : products;

  return (
    <Shell title="Products">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Products</h1>
          <div className="spacer"></div>
          <input className="search-input" id="product-search" placeholder="Search name, SKU, or barcode…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn" type="button" onClick={() => setShowImport(true)}>Import</button>
          <button className="btn btn-primary" type="button" onClick={() => { setEditing(null); }}>+ Add product</button>
        </div>
        <ErpLinkBanner />
        {!filtered.length ? (
          <div className="empty-state"><h3>No products yet</h3><p>Add your first product to start selling.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th></th><th>Name</th><th>SKU</th><th>Category</th><th>Brand</th><th className="num">Price</th><th className="num">Stock</th><th>Variants</th><th></th></tr></thead>
            <tbody>
              {filtered.map((p) => {
                const stock = totalStock(p);
                const low = stock <= Number(p.reorderLevel ?? 0);
                return (
                  <tr key={p.id}>
                    <td>{p.imageUrl
                      ? <img src={p.imageUrl} alt="" style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} />
                      : <div style={{ width: 34, height: 34, borderRadius: 6, background: "var(--paper)", border: "1px solid var(--line)" }}></div>}</td>
                    <td>{p.name}</td>
                    <td className="mono">{p.sku || ""}</td>
                    <td>{p.category || ""}</td>
                    <td>{p.brand || ""}</td>
                    <td className="num money">{fmtMoney(p.price)}</td>
                    <td className={`num ${low ? "text-danger" : ""}`}>{stock}{low ? " ⚠" : ""}</td>
                    <td>{(p.variants && p.variants.length) ? <span className="badge badge-muted">{p.variants.length} variants</span> : "—"}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-sm" type="button" onClick={() => setEditing(p)}>Edit</button>{" "}
                      <button className="btn btn-sm btn-ghost" type="button" onClick={() => del(p)}>Delete</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </div>
      {editing !== undefined && (
        <ProductEditor
          product={editing ? editing : (prefillBarcode ? { barcode: prefillBarcode } : null)}
          products={products} suppliers={suppliers}
          onClose={() => { setEditing(undefined); setPrefillBarcode(null); }}
        />
      )}
      {showImport && <ImportModal suppliers={suppliers} onClose={() => setShowImport(false)} />}
    </Shell>
  );
}

export default function Products() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper", "supervisor"]} page="products">
      <ProductsInner />
    </RequireAuth>
  );
}

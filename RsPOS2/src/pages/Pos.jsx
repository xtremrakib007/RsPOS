// Pos.jsx — PRD "POS Sales Workflow": scan barcode/QR or search by name ->
// auto-add to cart -> re-scan increases quantity -> apply discounts ->
// select payment -> print receipt -> complete sale. This page covers
// everything through the cart; CheckoutModal.jsx (opened inline, below)
// covers payment through print+complete, so the whole sale never leaves
// this page. Ported from src/pages/pos.html + src/js/pos/pos-screen.js,
// following the Dashboard/Phase-3+4 conversion's reference pattern
// (RequireAuth -> Shell -> useEffect/useState -> JSX instead of
// requireAuth -> mountShell -> TenantDB.watchDocs -> DOM render).
//
// One combined search field scans barcodes/QR codes (USB/Bluetooth wedge
// or camera) and searches products *and* customers by name at once, in a
// floating dropdown. Picking a customer from the same search is how a
// sale becomes a credit sale; walk-in/cash sales never need one — see
// lib/checkout.js's credit-limit enforcement, which is the authoritative
// gate.
//
// Every Modal.open(bodyHtml) call site from the original (variant picker,
// not-found flow, calculator, price checker) is rewritten to the real
// <Modal> component with controlled JSX, not mechanically ported, per
// ui.jsx's phase-1 note on that API's shape change.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, debounce } from "../lib/ui.jsx";
import { attachWedge, attachGlobalScanner, CameraScannerModal } from "../lib/barcode.jsx";
import { HardwareManager, useHardware } from "../lib/hardwareManager.js";
import { looksLikeWeightBarcode, decodeWeightBarcode } from "../lib/weightBarcode.js";
import { WeighModal } from "../components/WeighModal.jsx";
import { useOpenTill, TillGuardBlock } from "../lib/tillGuard.jsx";
import { Cart, useCart } from "../lib/cart.jsx";
import { creditStatus, wouldExceed, RequestIncreaseModal } from "../lib/creditLimit.jsx";
import { computeTax, resolveCompanyTax } from "../lib/taxEngine.js";
import { basePriceFor, resolveUnitPrice } from "../lib/pricing.js";
import { findByBarcode, sellUnits, isUnitLineId } from "../lib/catalog.js";
import { computeApplicablePromotions, linesWithPromotions } from "../lib/promotions.js";
import { useSession } from "../lib/session.jsx";
import { db } from "../firebase.js";
import { doc, getDoc } from "firebase/firestore";
import { CheckoutModal } from "./CheckoutModal.jsx";
import { cashRoundingOn } from "../lib/rounding.js";
import { policyFor, useApproval } from "../lib/approvals.jsx";
import { t } from "../lib/i18n.jsx";
import "../styles/pos-sales.css";
import { branchQty, branchTotal, NO_BRANCH } from "../lib/stock.js";
import { homeBranchFor } from "../lib/checkout.js";
import { useCompany } from "../lib/useCompany.jsx";
import { subscriptionState } from "../lib/subscription.js";
import { publishDisplay, lastDisplayMessage, openCustomerDisplay } from "../lib/customerDisplay.js";

const MAX_PRODUCT_RESULTS = 6;
const MAX_CUSTOMER_RESULTS = 5;

// Stock shown at the till is THIS branch's stock (stock.js). PosInner
// sets this once it knows the branch and the company's home branch.
let stockWhere = { branchId: null, homeId: NO_BRANCH };

function totalStock(p) {
  return branchTotal(p, stockWhere.branchId, stockWhere.homeId);
}

function variantStock(p, v) {
  return branchQty(p, stockWhere.branchId, stockWhere.homeId, v.id);
}

/** True for products priced per weight (Unit set to "kg" or "g" on
 * Products), which is what makes the scale's "Weigh" quick action relevant
 * for that product instead of the default qty-1-per-tap add. */
function isWeighed(p) {
  return ["kg", "g"].includes(String(p.unit || "").trim().toLowerCase());
}

/** Cart quantity for a weight, in the product's own selling unit — a
 * product priced per gram gets grams, one priced per kg gets kg. */
function weightQty(product, grams) {
  return String(product.unit || "").trim().toLowerCase() === "g" ? Math.round(grams) : +(grams / 1000).toFixed(3);
}

function weightLabel(grams) {
  return grams >= 1000 ? `${(grams / 1000).toFixed(3)}kg` : `${Math.round(grams)}g`;
}

/** PLUs compared without leading zeros — a weight barcode carries "04011"
 * for a product whose PLU was entered as "4011". */
function samePlu(a, b) {
  const n = (x) => String(x ?? "").trim().replace(/^0+(?=\d)/, "");
  return !!String(a ?? "").trim() && n(a) === n(b);
}

function matchProducts(products, term) {
  const t = term.toLowerCase();
  return products.filter((p) =>
    p.name.toLowerCase().includes(t) ||
    (p.sku || "").toLowerCase().includes(t) ||
    (p.barcode || "").toLowerCase().includes(t) ||
    (p.altBarcodes || []).some((b) => b.toLowerCase().includes(t)) ||
    (p.variants || []).some((v) => (v.barcode || "").toLowerCase().includes(t))
  ).slice(0, MAX_PRODUCT_RESULTS);
}

function matchCustomers(customers, term) {
  const t = term.toLowerCase();
  return customers.filter((c) =>
    c.name.toLowerCase().includes(t) || (c.phone || "").includes(term)
  ).slice(0, MAX_CUSTOMER_RESULTS);
}

/** Same barcode, allowing for UPC-A (12 digits) vs EAN-13 (13 digits,
 * leading 0) — scanners can be set to send either for the same symbol. */
/** Matches a scanned code against a customer's phone, their auto-issued
 * QR/barcode, or their sequential customer code (C-000001…) — every
 * customer gets one of these the moment they're created (see
 * Customers.jsx), so any of the three lets a scan pull them up here. */
function findCustomerByCode(customers, code) {
  return customers.find((c) => (c.phone && c.phone === code) || c.qrCode === code || c.code === code) || null;
}

// ---- Variant picker modal ---------------------------------------------

function VariantPickerModal({ product, onPick, onClose }) {
  return (
    <Modal title={`Choose a variant — ${product.name}`} onClose={onClose}>
      <div className="grid grid-2">
        {product.variants.map((v) => (
          <button key={v.id} className="btn" type="button" style={{ justifyContent: "space-between" }} onClick={() => onPick(v)}>
            <span>{v.label}</span><span className="money">{fmtMoney(v.priceOverride ?? product.price)}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---- Selling unit picker (piece / pack / carton) ------------------------

/** Home delivery details for the sale in progress (saved on the sale as
 * `delivery`, tracked on the Deliveries page). Prefilled from the chosen
 * customer. A delivery fee is just an item: make an open-price
 * "Delivery charge" product and add it from Quick items. */
function DeliveryModal({ customer, current, onSave, onClear, onClose }) {
  const addr = (c) => {
    if (!c) return "";
    if (c.shippingAddress) return c.shippingAddress;
    if (c.billingAddress) return c.billingAddress;
    if (c.companyAddress) return c.companyAddress;
    const a = c.address || {};
    return typeof a === "string" ? a : [a.line1, a.line2, [a.postcode, a.city].filter(Boolean).join(" "), a.state].filter(Boolean).join(", ");
  };
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState(current?.name ?? (customer?.contactPerson || customer?.name || ""));
  const [phone, setPhone] = useState(current?.phone ?? (customer?.contactPhone || customer?.phone || ""));
  const [address, setAddress] = useState(current?.address ?? addr(customer));
  const [date, setDate] = useState(current?.date || today);
  const [slot, setSlot] = useState(current?.slot || "");
  const [note, setNote] = useState(current?.note || "");
  const [error, setError] = useState("");
  function save() {
    if (!address.trim()) { setError("Enter the delivery address."); return; }
    if (!phone.trim()) { setError("Enter a phone number for the driver."); return; }
    onSave({ name: name.trim(), phone: phone.trim(), address: address.trim(), date, slot: slot.trim(), note: note.trim() });
  }
  return (
    <Modal title={t("Home Delivery")} onClose={onClose}>
      <div className="field"><label htmlFor="dl-name">Receiver</label><input id="dl-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label htmlFor="dl-phone">Phone</label><input id="dl-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="field"><label htmlFor="dl-addr">Address</label><textarea id="dl-addr" rows={3} value={address} onChange={(e) => setAddress(e.target.value)} /></div>
      <div className="field-row">
        <div className="field"><label htmlFor="dl-date">Deliver on</label><input id="dl-date" type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label htmlFor="dl-slot">Time</label><input id="dl-slot" placeholder="e.g. 2–4pm" value={slot} onChange={(e) => setSlot(e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="dl-note">Note for driver</label><input id="dl-note" placeholder="e.g. Call when arrive, Blok B lvl 3" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        {current && <button className="btn" type="button" onClick={onClear}>Not a delivery</button>}
        <button className="btn btn-primary" style={{ flex: 1 }} type="button" onClick={save}>Save delivery</button>
      </div>
    </Modal>
  );
}

function UnitPickerModal({ product, customer, onPick, onClose }) {
  const units = sellUnits(product);
  return (
    <Modal title={`Sell ${product.name} by…`} onClose={onClose}>
      <div className="grid grid-2">
        <button className="btn" type="button" style={{ justifyContent: "space-between" }} onClick={() => onPick(null)}>
          <span>1 {product.unit || "pcs"}</span><span className="money">{fmtMoney(resolveUnitPrice({ product, customer }))}</span>
        </button>
        {units.map((u) => (
          <button key={u.id} className="btn" type="button" style={{ justifyContent: "space-between" }} onClick={() => onPick(u)}>
            <span>{u.name} ({Number(u.factor)} {product.unit || "pcs"})</span><span className="money">{fmtMoney(resolveUnitPrice({ product, customer, unit: u }))}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---- Open price (cashier keys in the price) ----------------------------

function OpenPriceModal({ product, onAdd, onClose }) {
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const n = Number(price);
  return (
    <Modal title={product.name} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (n > 0) onAdd(n, note.trim()); }}>
        <div className="field"><label>{t("Price (RM)")}</label>
          <input ref={ref} type="number" inputMode="decimal" min="0" step="0.01" className="mono" style={{ fontSize: 22 }} value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div className="field"><label>Description <span className="hint">(optional, shows on the receipt)</span></label>
          <input value={note} placeholder="e.g. Sawi 500g" onChange={(e) => setNote(e.target.value)} />
        </div>
        <button className="btn btn-primary btn-block" type="submit" disabled={!(n > 0)}>Add {n > 0 ? fmtMoney(n) : ""}</button>
      </form>
    </Modal>
  );
}

// ---- Quick buttons (items without a barcode) ---------------------------

function QuickItemsModal({ products, onPick, onClose }) {
  const quick = products.filter((p) => p.quickKey);
  const cats = [...new Set(quick.map((p) => p.category || "Other"))].sort();
  const [cat, setCat] = useState(cats[0] || "");
  const shown = quick.filter((p) => (p.category || "Other") === cat).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Modal title={t("Quick items")} wide onClose={onClose}>
      {!quick.length ? (
        <p className="hint">No quick items yet. Tick "Show as a quick button" on a product (Products → Edit) — handy for vegetables, bread and other items without a barcode.</p>
      ) : (
        <>
          {cats.length > 1 && (
            <div className="pill-row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
              {cats.map((c) => <button key={c} type="button" className={`pill ${c === cat ? "active" : ""}`} onClick={() => setCat(c)}>{c}</button>)}
            </div>
          )}
          <div className="quick-grid">
            {shown.map((p) => (
              <button key={p.id} type="button" className="quick-key" onClick={() => onPick(p)}>
                {p.imageUrl ? <img src={p.imageUrl} alt="" /> : null}
                <span className="qk-name">{p.name}</span>
                <span className="qk-price">{p.openPrice ? "Key in price" : `${fmtMoney(p.price)}${["kg", "g"].includes(String(p.unit || "").toLowerCase()) ? ` / ${p.unit}` : ""}`}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

// ---- Not-found modal ----------------------------------------------------

function NotFoundModal({ code, onCreate, onRetry, onSearch, onClose }) {
  return (
    <Modal title="Not found" onClose={onClose}>
      <p>No product or customer matches <span className="mono">{code}</span>.</p>
      <div className="grid" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn btn-primary btn-block" type="button" onClick={onCreate}>Create product</button>
        <button className="btn btn-block" type="button" onClick={onRetry}>Retry scan</button>
        <button className="btn btn-block" type="button" onClick={onSearch}>Search instead</button>
      </div>
    </Modal>
  );
}

// ---- Calculator modal ----------------------------------------------------

const CALC_KEYS = ["7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", "0", ".", "=", "+", "C"];

function CalculatorModal({ onClose }) {
  const [expr, setExpr] = useState("");
  function press(key) {
    if (key === "C") { setExpr(""); return; }
    if (key === "=") {
      try {
        const safe = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
        if (!/^[\d+\-*/.\s]+$/.test(safe)) throw new Error("invalid");
        // eslint-disable-next-line no-new-func
        setExpr(String(Function(`"use strict"; return (${safe})`)()));
      } catch { setExpr("Error"); }
      return;
    }
    setExpr((expr === "Error" ? "" : expr) + key);
  }
  return (
    <Modal title="Calculator" onClose={onClose}>
      <div className="calc-display mono">{expr || "0"}</div>
      <div className="calc-grid">
        {CALC_KEYS.map((k) => (
          <button key={k} className="btn calc-key" type="button" onClick={() => press(k)}>{k}</button>
        ))}
      </div>
    </Modal>
  );
}

// ---- Price checker modal ---------------------------------------------

function PriceCheckerModal({ products, onClose }) {
  const [term, setTerm] = useState("");
  const [scanning, setScanning] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => attachWedge(inputRef.current, (code) => setTerm(code)), []);

  const result = useMemo(() => {
    if (!term) return null;
    const byBarcode = findByBarcode(products, term);
    const hit = byBarcode ? byBarcode.product : matchProducts(products, term)[0];
    const variant = byBarcode ? byBarcode.variant : null;
    const unit = byBarcode ? byBarcode.unit : null;
    return hit ? { hit, variant, unit } : { hit: null };
  }, [term, products]);

  return (
    <Modal title="Price Checker" onClose={onClose}>
      <div className="toolbar">
        <input ref={inputRef} className="search-input mono" placeholder="Scan barcode or search product…" autoComplete="off"
          value={term} onChange={(e) => setTerm(e.target.value.trim())} />
        <button className="btn" type="button" title="Scan a product barcode with the camera" onClick={() => setScanning(true)}>&#128247; Scan</button>
      </div>
      <div style={{ marginTop: 14 }}>
        {term && !result?.hit && <p className="hint">No product matches "{term}".</p>}
        {result?.hit && (
          <div className="stat">
            <div className="stat-label">{result.hit.name}{result.variant ? ` (${result.variant.label})` : ""}{result.unit ? ` — ${result.unit.name} (${Number(result.unit.factor)})` : ""}</div>
            <div className="stat-value money">{fmtMoney(resolveUnitPrice({ product: result.hit, variant: result.variant, unit: result.unit }))}</div>
            <div className="stat-sub">{result.variant ? variantStock(result.hit, result.variant) : totalStock(result.hit)} {result.hit.unit || "pcs"} in stock{result.hit.sku ? ` · SKU ${result.hit.sku}` : ""}</div>
            {!result.variant && (
              <div className="hint" style={{ marginTop: 6 }}>
                {sellUnits(result.hit).map((u) => <div key={u.id}>{u.name} ({Number(u.factor)}): {fmtMoney(resolveUnitPrice({ product: result.hit, unit: u }))}</div>)}
                {["memberPrice", "wholesalePrice", "dealerPrice"].filter((f) => result.hit[f] != null && result.hit[f] !== "").map((f) => <div key={f}>{f.replace("Price", "")}: {fmtMoney(result.hit[f])}</div>)}
                {(result.hit.qtyBreaks || []).map((b, i) => <div key={i}>{b.minQty}+ : {fmtMoney(b.price)} each</div>)}
              </div>
            )}
          </div>
        )}
      </div>
      {scanning && <CameraScannerModal onScan={(code) => { setTerm(code); setScanning(false); }} onClose={() => setScanning(false)} />}
    </Modal>
  );
}

// ---- Line discount modal --------------------------------------------------

function LineDiscountModal({ line, product, policy, approve, onClose }) {
  const gross = line.price * line.qty;
  const [mode, setMode] = useState("percent"); // "percent" | "amount"
  const [value, setValue] = useState(line.discountPct ? String(line.discountPct) : "");
  const [price, setPrice] = useState(String(line.price));
  const openPrice = !!product?.openPrice;

  async function apply() {
    const newPrice = Number(price);
    if (!(newPrice >= 0)) return;
    const priceChanged = Math.abs(newPrice - line.price) > 1e-9;
    const base = priceChanged ? newPrice * line.qty : gross;
    const n = Math.max(0, Number(value) || 0);
    const pct = mode === "percent" ? n : (base > 0 ? (n / base) * 100 : 0);
    const what = `${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ""}`;
    if (priceChanged) {
      const ok = openPrice ? { self: true } : await approve("priceChange", `${what}: ${fmtMoney(line.price)} → ${fmtMoney(newPrice)}`);
      if (!ok) return;
      Cart.setPrice(line.productId, line.variantId, newPrice, { approvedBy: ok.self ? null : ok.by, originalPrice: line.originalPrice ?? line.price });
      if (!ok.self) Cart.addApproval({ action: "priceChange", detail: `${what}: ${line.price} → ${newPrice}`, by: ok.by });
    }
    if (Math.abs(pct - (line.discountPct || 0)) > 1e-9) {
      if (pct > Number(policy.discountLimitPct ?? 100) + 1e-9) {
        const ok = await approve("bigDiscount", `${pct.toFixed(1)}% off ${what}`);
        if (!ok) return;
        if (!ok.self) Cart.addApproval({ action: "bigDiscount", detail: `${pct.toFixed(1)}% off ${what}`, by: ok.by });
      }
      Cart.setLineDiscount(line.productId, line.variantId, pct);
    }
    onClose();
  }
  function clear() {
    Cart.setLineDiscount(line.productId, line.variantId, 0);
    onClose();
  }

  return (
    <Modal title={`${t("Price & discount")} — ${line.name}`} onClose={onClose}>
      <div className="field"><label>Unit price {openPrice ? <span className="hint">(open-price item)</span> : <span className="hint">(changing it may need manager approval)</span>}</label>
        <input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
      </div>
      <p className="hint">Line total before discount: <span className="money">{fmtMoney((Number(price) || 0) * line.qty)}</span></p>
      <div className="pill-row" style={{ marginBottom: 10 }}>
        <button type="button" className={`pill ${mode === "percent" ? "active" : ""}`} onClick={() => setMode("percent")}>{t("% Percent")}</button>
        <button type="button" className={`pill ${mode === "amount" ? "active" : ""}`} onClick={() => setMode("amount")}>{t("RM Amount")}</button>
      </div>
      <div className="field">
        <label>{mode === "percent" ? "Discount %" : "Discount amount (RM)"}</label>
        <input type="number" min="0" step="0.01" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <div className="grid grid-2" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn btn-block" type="button" onClick={clear}>{t("Remove discount")}</button>
        <button className="btn btn-primary btn-block" type="button" onClick={apply}>{t("Apply")}</button>
      </div>
    </Modal>
  );
}

// ---- Main screen --------------------------------------------------------

function PosInner() {
  const toast = useToast();
  const navigate = useNavigate();
  const { checking, openTill } = useOpenTill();
  const { lines, subtotal, customerId, delivery } = useCart();
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const { session } = useSession();
  const liveCompany = useCompany(session?.companyId);

  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [lookupHits, setLookupHits] = useState([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [promotions, setPromotions] = useState([]);
  const [rewards, setRewards] = useState([]);
  const [term, setTerm] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [variantPicker, setVariantPicker] = useState(null);
  const [unitPicker, setUnitPicker] = useState(null);
  const [openPriceFor, setOpenPriceFor] = useState(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [notFound, setNotFound] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [priceCheckerOpen, setPriceCheckerOpen] = useState(false);
  const [highlight, setHighlight] = useState(0); // index into the combined [...productHits, ...customerHits] list, for arrow-key navigation
  const [requestingIncrease, setRequestingIncrease] = useState(false);
  const [discountLine, setDiscountLine] = useState(null);
  const [companyTax, setCompanyTax] = useState({ salesTaxRate: 0, serviceTaxRate: 0 });
  const [companyInfo, setCompanyInfo] = useState({});
  const approvalPolicy = policyFor(companyInfo);
  const { approve, approvalModal } = useApproval(approvalPolicy, session?.role);
  const [, setStockReady] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [weighingFor, setWeighingFor] = useState(null); // { product, variant } while the Weigh modal is open

  const searchRef = useRef(null);
  const searchCardRef = useRef(null);
  const { config: hwConfig } = useHardware();
  const scannerCfg = { prefix: hwConfig.scanner.prefix, suffix: hwConfig.scanner.suffix, dedupeMs: hwConfig.scanner.dedupeMs };

  useEffect(() => {
    if (!openTill) return;
    // Keep only small operational lists in memory. The product/customer catalog
    // can be very large, so lookup uses indexed exact/prefix queries below.
    TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100).then((r) => setCustomers(r.rows)).catch(() => setCustomers([]));
    TenantDB.listDocs("promotions", [TenantDB.orderBy("name"), TenantDB.limit(100)]).then(setPromotions).catch(() => setPromotions([]));
    TenantDB.listDocs("loyaltyRewards", [TenantDB.orderBy("pointsCost"), TenantDB.limit(100)]).then(setRewards).catch(() => setRewards([]));
    TenantDB.listPage("products", [TenantDB.orderBy("name")], 100).then((r) => setProducts(r.rows)).catch(() => setProducts([]));
    return undefined;
  }, [openTill]);

  // Auto-focus the scan field as soon as the till is open, so a USB/Bluetooth
  // wedge scanner works the instant the screen is ready — no click needed.
  useEffect(() => {
    if (openTill) searchRef.current?.focus();
  }, [openTill]);

  // A wedge scanner is just a very fast keyboard, so it only works while
  // the search field is actually focused. Cashiers naturally click other
  // things on this screen (cart lines, the numeric pad, "Change customer"),
  // which steals focus away and makes the "next" scan silently do nothing
  // until they click back into the field. This listens for the first
  // keystroke landing anywhere outside an input/textarea (i.e. nowhere in
  // particular) and redirects focus to the scan field before the browser
  // processes it, so the keystroke — and the rest of that scan — lands
  // where it should. It stays out of the way whenever a modal with its own
  // input is open (variant picker, not-found, discount, calculator, price
  // checker, credit-increase request, camera scanner).
  const anyModalOpen = !!(approvalModal || openPriceFor || quickOpen || variantPicker || unitPicker || notFound || scanning || calcOpen || priceCheckerOpen || requestingIncrease || discountLine || checkoutOpen || weighingFor);
  useEffect(() => {
    if (anyModalOpen) return;
    function onGlobalKeyDown(e) {
      const el = searchRef.current;
      if (!el || document.activeElement === el) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 && e.key !== "Enter" && e.key !== "Backspace") return; // ignore Tab/Shift/arrows/etc.
      el.focus();
    }
    document.addEventListener("keydown", onGlobalKeyDown);
    return () => document.removeEventListener("keydown", onGlobalKeyDown);
  }, [anyModalOpen]);

  useEffect(() => {
    const companyId = session?.companyId;
    if (!companyId) return;
    getDoc(doc(db, "companies", companyId))
      .then(async (snap) => {
        const data = snap.exists() ? snap.data() : {};
        setCompanyTax(resolveCompanyTax(data));
        setCompanyInfo(data);
        stockWhere = { branchId: session?.branchId || null, homeId: await homeBranchFor(companyId, data) };
        setStockReady((n) => n + 1); // re-render stock figures with this branch
      })
      .catch(() => setCompanyTax({ salesTaxRate: 0, serviceTaxRate: 0 }));
  }, [session?.companyId, session?.branchId]);
  const localProductHits = term ? matchProducts(products, term) : [];
  const localCustomerHits = term ? matchCustomers(customers, term) : [];
  const productHits = lookupHits.filter((x) => x.kind === "product").map((x) => x.item);
  const customerHits = lookupHits.filter((x) => x.kind === "customer").map((x) => x.item);

  const combinedHits = useMemo(() => [
    ...productHits.map((p) => ({ kind: "product", item: p })),
    ...customerHits.map((c) => ({ kind: "customer", item: c })),
  ], [productHits, customerHits]);

  useEffect(() => {
    const value = term.trim();
    if (!value) { setLookupHits([]); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLookupLoading(true);
      try {
        const [pExact, cExact, pPrefix, cPrefix] = await Promise.all([
          TenantDB.exactLookup("products", ["barcode", "sku"], value),
          TenantDB.exactLookup("customers", ["phone", "qrCode", "code"], value),
          TenantDB.prefixLookup("products", "name", value, 6),
          TenantDB.prefixLookup("customers", "name", value, 5),
        ]);
        if (cancelled) return;
        const productsMap = new Map([...pExact, ...pPrefix].map((p) => [p.id, p]));
        const customersMap = new Map([...cExact, ...cPrefix].map((x) => [x.id, x]));
        setLookupHits([
          ...[...productsMap.values()].slice(0, MAX_PRODUCT_RESULTS).map((item) => ({ kind: "product", item })),
          ...[...customersMap.values()].slice(0, MAX_CUSTOMER_RESULTS).map((item) => ({ kind: "customer", item })),
        ]);
      } catch {
        if (!cancelled) {
          setLookupHits([
            ...localProductHits.map((item) => ({ kind: "product", item })),
            ...localCustomerHits.map((item) => ({ kind: "customer", item })),
          ]);
        }
      } finally { if (!cancelled) setLookupLoading(false); }
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [term]);

  const combinedHits = useMemo(() => lookupHits, [lookupHits]);

  // Enter submits a scan the same way a USB/Bluetooth wedge does (fast
  // typing ending in Enter). This used to ALWAYS treat the field as a
  // literal barcode/phone lookup on Enter, even while the dropdown right
  // below it was showing live name/SKU matches — so typing a product's
  // name and pressing Enter (the natural "type, Enter, next" cashier
  // motion) fell straight through to the "Not found" modal instead of
  // adding the item the dropdown was already showing. Enter now prefers
  // whatever's highlighted in that dropdown; a real scanner's exact
  // barcode still won't fuzzy-match a name/SKU, so scan-then-Enter falls
  // through to the barcode/phone lookup exactly as before.
  //
  // A real scan (characters at scanner speed) or a code that exactly
  // matches a barcode / weight barcode always goes to the barcode lookup,
  // even if the dropdown happens to be open — so a slow Bluetooth scanner
  // can't add whatever row was highlighted instead of the scanned item.
  useEffect(() => attachWedge(searchRef.current, (code, meta) => {
    if (meta?.fromScanner) HardwareManager.markScannerSeen();
    const exact = looksLikeWeightBarcode(code, hwConfig.scanner.weightBarcode) || !!findByBarcode(products, code);
    if (!meta?.fromScanner && !exact && dropdownOpen && (productHits.length || customerHits.length)) {
      pickHighlighted();
      return;
    }
    handleScan(code);
  }, scannerCfg), [products, customers, dropdownOpen, productHits, customerHits, highlight, scannerCfg, hwConfig.scanner.weightBarcode]);

  // Page-wide scan capture for the case the refocus effect above skips:
  // focus sitting in ANOTHER text field (a cart quantity box, a note). A
  // keystroke burst at scanner speed there is undone in that field and
  // sent to the cart instead. Paused while any modal is open (anyModalOpen,
  // above) so a scan can't add items behind a checkout.
  const handleScanRef = useRef(null);
  handleScanRef.current = (code) => { handleScan(code); };
  useEffect(() => {
    if (!openTill || anyModalOpen) return undefined;
    return attachGlobalScanner((code) => { HardwareManager.markScannerSeen(); handleScanRef.current(code); }, { ...scannerCfg, skipEl: () => searchRef.current });
  }, [openTill, anyModalOpen, scannerCfg.prefix, scannerCfg.suffix, scannerCfg.dedupeMs]);

  useEffect(() => {
    function onDocClick(e) {
      if (!e.target.closest?.(".pos-search-card")) setDropdownOpen(false);
    }
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, []);

  // Reads the box's CURRENT value when the debounce fires: a scanner
  // types a code and presses Enter (which clears the box) well inside the
  // 150ms window, and re-opening the dropdown with that stale code would
  // cover the cart after every scan.
  const debouncedRenderDropdown = useMemo(() => debounce(() => {
    const val = (searchRef.current?.value || "").trim();
    setTerm(val);
    setDropdownOpen(!!val);
  }, 150), []);

  useEffect(() => { setHighlight(0); }, [term]);

  function resetSearch() {
    if (searchRef.current) searchRef.current.value = "";
    setTerm("");
    setDropdownOpen(false);
    searchRef.current?.focus();
  }

  /** Confirms the currently-highlighted dropdown row (Enter, or a scanner's
   * wedge-Enter while the dropdown has matches) — a product adds to cart
   * (opening the variant picker first if needed), a customer is selected
   * for a credit sale. Falls through to nothing if the dropdown is empty,
   * so callers check combinedHits.length first. */
  function pickHighlighted() {
    const hit = combinedHits[Math.min(highlight, combinedHits.length - 1)];
    if (!hit) return;
    if (hit.kind === "product") pickProduct(hit.item);
    else selectCustomer(hit.item);
  }

  function onSearchKeyDown(e) {
    if (!dropdownOpen || !combinedHits.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, combinedHits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Escape") {
      setDropdownOpen(false);
    }
    // Enter is handled by attachWedge's keydown listener (registered
    // separately below), not here — this only owns arrow/escape nav.
  }

  function addToCart(product, variant, unit = null) {
    // Open price: the cashier keys in what to charge.
    if (product.openPrice && !variant && !unit) {
      setOpenPriceFor(product);
      return;
    }
    // Sold by weight: ask the scale (or manual entry) instead of adding 1.
    if (isWeighed(product) && !unit) {
      setWeighingFor({ product, variant: variant || null });
      return;
    }
    const stock = variant ? variantStock(product, variant) : totalStock(product);
    // Stock already in the cart for this product (pieces + packs).
    const inCart = Cart.getState().lines
      .filter((l) => l.productId === product.id && (variant ? l.variantId === variant.id : !l.variantId || isUnitLineId(l.variantId)))
      .reduce((sum, l) => sum + Cart.baseQty(l), 0);
    const nextQty = inCart + Number(unit?.factor || 1);
    if (nextQty > stock) {
      toast.err(`Only ${stock} ${product.unit || "pcs"} in stock — adding anyway, but checkout may reject it.`);
    }
    Cart.addItem(product, 1, variant, customer, { unit });
    toast.ok(`${product.name}${variant ? ` (${variant.label})` : ""}${unit ? ` — ${unit.name}` : ""} added`);
  }

  function pickProduct(p) {
    if (p.variants && p.variants.length) setVariantPicker(p);
    else if (sellUnits(p).length) setUnitPicker(p);
    else addToCart(p, null);
    resetSearch();
  }

  function selectCustomer(customer) {
    Cart.setCustomer(customer.id, repriceForCustomer(customer));
    toast.ok(`${customer.name} selected — this is now a credit sale.`);
    resetSearch();
  }

  async function handleScan(code) {
    const wbCfg = hwConfig.scanner.weightBarcode;
    const decoded = looksLikeWeightBarcode(code, wbCfg) ? decodeWeightBarcode(code, wbCfg) : null;
    let product = decoded ? products.find((p) => samePlu(p.plu, decoded.pluCode)) : null;
    if (decoded && !product) {
      const matches = await TenantDB.exactLookup("products", ["plu"], decoded.pluCode).catch(() => []);
      product = matches.find((p) => samePlu(p.plu, decoded.pluCode)) || null;
    }
    if (decoded && product) {
      if (decoded.mode === "weight-grams") {
        const qty = weightQty(product, decoded.grams);
        Cart.addWeighedItem(product, qty, Number(product.price), weightLabel(decoded.grams));
        toast.ok(`${product.name} — ${weightLabel(decoded.grams)} added`);
      } else {
        const totalPrice = decoded.priceCents / 100;
        Cart.addWeighedItem(product, 1, totalPrice, "weighed pack");
        toast.ok(`${product.name} — ${fmtMoney(totalPrice)} added`);
      }
      resetSearch();
      return;
    }
    const localHit = findByBarcode(products, code);
    if (localHit) { addToCart(localHit.product, localHit.variant, localHit.unit); resetSearch(); return; }
    const [productGroups, customerMatches] = await Promise.all([
      Promise.all([
        TenantDB.exactLookup("products", ["barcode", "sku"], code),
        TenantDB.listDocs("products", [TenantDB.where("altBarcodes", "array-contains", code), TenantDB.limit(10)]),
      ]).catch(() => []).then((groups) => groups.flat()),
      TenantDB.exactLookup("customers", ["phone", "qrCode", "code"], code).catch(() => []),
    ]);
    const exactProducts = [...new Map(productGroups.map((p) => [p.id, p])).values()];
    const exactProduct = exactProducts[0];
    if (exactProduct) {
      const hit = findByBarcode([exactProduct], code);
      addToCart(exactProduct, hit?.variant || null, hit?.unit || null);
      resetSearch();
      return;
    }
    const customerHit = customerMatches[0] || findCustomerByCode(customers, code);
    if (customerHit) { selectCustomer(customerHit); return; }
    setNotFound(decoded
      ? `${code} — no product has this barcode, and no product has PLU ${decoded.pluCode} (read from it as a weight label).`
      : code);
  }

  /** Lowers a line's quantity (0 removes it) — a manager approves it when
   * the company's till approvals say so. */
  async function lowerQty(line, qty) {
    const what = `${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ""}`;
    const ok = await approve("removeItem", qty > 0 ? `${what}: ${line.qty} → ${qty}` : `${what} ×${line.qty}`);
    if (!ok) return;
    const removed = +(line.qty - Math.max(0, qty)).toFixed(3);
    Cart.setQty(line.productId, line.variantId, qty);
    if (!ok.self) {
      Cart.addApproval({ action: "removeItem", detail: `${what} −${removed}`, by: ok.by });
      TenantDB.createDoc("voidEvents", { kind: "item", items: [{ name: what, qty: removed, price: line.price }], value: +(removed * line.price).toFixed(2), approvedBy: ok.by, cashierName: session?.name || "" }).catch(() => {});
    }
  }

  async function voidSale() {
    const { lines: ls } = Cart.getState();
    if (!ls.length || !window.confirm("Void this sale and clear the cart?")) return;
    const value = +ls.reduce((sum, l) => sum + Cart.lineTotal(l), 0).toFixed(2);
    const ok = await approve("voidSale", `${ls.length} item(s), ${fmtMoney(value)}`);
    if (!ok) return;
    TenantDB.createDoc("voidEvents", {
      kind: "sale", items: ls.map((l) => ({ name: `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""}`, qty: l.qty, price: l.price })),
      value, approvedBy: ok.by, selfApproved: !!ok.self, cashierName: session?.name || "",
    }).catch(() => {});
    Cart.clear();
    toast.info("Sale voided.");
  }

  async function holdSale() {
    const { lines: l, customerId: cid } = Cart.getState();
    await TenantDB.createDoc("heldSales", { lines: l, customerId: cid || null });
    Cart.clear();
    toast.ok("Sale held. Find it under Held Sales.");
  }

  /** Quick action: pop the drawer with no sale attached. Logged as its own
   * noSaleEvents doc (separate from `sales`) so it's a reviewable event
   * rather than an unrecorded drawer-pop. */
  async function noSale() {
    let approvedBy = null;
    if (!HardwareManager.canManuallyOpenDrawer(session?.role)) {
      // Not allowed on their own — a manager can approve it with a PIN.
      if (!approvalPolicy.enabled || !approvalPolicy.noSale) {
        toast.err("You don't have permission to open the drawer without a sale.");
        return;
      }
      const ok = await approve("noSale");
      if (!ok) return;
      approvedBy = ok.by;
    }
    try {
      await TenantDB.createDoc("noSaleEvents", approvedBy ? { approvedBy } : {});
      const res = await HardwareManager.openDrawer();
      if (res.ok) toast.ok("Drawer opened — no sale recorded.");
      else toast.err(`No-sale recorded, but the drawer didn't open: ${res.message}`);
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  const customer = customerId ? customers.find((c) => c.id === customerId) : null;
  /** Builds a Cart.setCustomer() repriceFn for a given (possibly null —
   * walk-in/cash) customer: looks each line's product back up (Cart only
   * stores the id, not the doc) and re-resolves its price via
   * resolveUnitPrice(), so switching a cart between a wholesale customer,
   * a customer with a specific negotiated price, and walk-in retail all
   * reprice existing lines consistently instead of only applying to
   * items added after the switch. Returns null (leave price as-is) for
   * a line whose product isn't in the currently-loaded `products` list —
   * safer than guessing than silently repricing off stale data. */
  function repriceForCustomer(targetCustomer) {
    return (line) => {
      const product = products.find((p) => p.id === line.productId);
      if (!product) return null;
      if (/^(wb|op)-/.test(String(line.variantId || ""))) return null; // weighed label / open price: price was keyed or printed
      const unit = line.unitId ? (product.unitConversions || []).find((u) => u.id === line.unitId) : null;
      if (line.unitId && !unit) return null;
      const variant = line.variantId && !line.unitId ? (product.variants || []).find((v) => v.id === line.variantId) : null;
      return basePriceFor({ product, variant, customer: targetCustomer, unit });
    };
  }
  const hasLines = lines.length > 0;
  const totalItems = lines.reduce((s, l) => s + Number(l.qty || 0), 0);
  const discountTotal = lines.reduce((s, l) => s + (l.price * l.qty - Cart.lineTotal(l)), 0);
  // Automatic promotions only — a cashier enters a coupon code at
  // checkout (CheckoutModal.jsx), not on this screen, so this preview
  // shows what applies without one. taxableLines feeds computeTax so the
  // live total already reflects tax on the promo-discounted amount, same
  // as what checkout.js will actually charge.
  const promoResult = computeApplicablePromotions(lines, promotions, null, Cart.lineTotal);
  const taxableLines = linesWithPromotions(lines, promoResult.byLine, Cart.lineTotal);
  const { salesTax, serviceTax, tax: taxAmount } = computeTax(taxableLines, companyTax, Cart.lineTotal);
  const grandTotal = +(subtotal - promoResult.totalDiscount + taxAmount).toFixed(2);

  // Customer-facing display (second screen): mirror the cart as it changes.
  useEffect(() => {
    const base = { companyName: session?.companyName || "", logoUrl: companyInfo.logoUrl || null, currencyPrefix: fmtMoney(0).replace(/[\d.\s]+$/, "") };
    if (!lines.length) {
      if (lastDisplayMessage()?.type !== "done") publishDisplay({ type: "idle", ...base });
      return;
    }
    publishDisplay({
      type: "cart", ...base,
      lines: lines.map((l) => ({ name: `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""}`, qty: l.qty, total: Cart.lineTotal(l) })),
      itemCount: +totalItems.toFixed(3), discount: +(discountTotal + promoResult.totalDiscount).toFixed(2), tax: taxAmount, total: grandTotal,
      customerName: customer?.name || null,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, grandTotal, customer?.id, companyInfo.logoUrl]);

  /** Numeric keypad taps behave like typing into the item-code/search
   * field above — "00" appends two digits at once, everything else is
   * appended as-is and re-triggers the same live product/customer search
   * a keyboard would. */
  function pressKey(k) {
    const el = searchRef.current;
    const next = (el?.value || "") + k;
    if (el) el.value = next;
    debouncedRenderDropdown(next);
    el?.focus();
  }

  if (checking) return null;
  if (!openTill) {
    return (
      <div className="content">
        <TillGuardBlock action="sell" />
      </div>
    );
  }

  return (
    <div className="content pos-sales">
      <div className="card ps-search-card" ref={searchCardRef} style={{ padding: 12 }}>
        <div className="ps-search-row">
          <div className="ps-search-wrap">
            <input
              ref={searchRef}
              className="mono"
              placeholder={t("Enter ITEM CODE or Scan Product")}
              autoComplete="off"
              onChange={(e) => debouncedRenderDropdown(e.target.value.trim())}
              onFocus={(e) => { if (e.target.value.trim()) { setTerm(e.target.value.trim()); setDropdownOpen(true); } }}
              onKeyDown={onSearchKeyDown}
            />
            <span className="ps-scan-ico">&#9776;&#9636;</span>
            {dropdownOpen && (
              <div className="search-dropdown">
                {!productHits.length && !customerHits.length ? (
                  <div className="search-dropdown-empty">No products or customers match "{term}". Press Enter to try it as a barcode.</div>
                ) : (
                  <>
                    {productHits.length > 0 && (
                      <>
                        <div className="search-dropdown-section">Products</div>
                        {productHits.map((p, i) => {
                          const stock = totalStock(p);
                          const low = stock <= Number(p.reorderLevel ?? 0);
                          return (
                            <div key={p.id} className={`search-dropdown-item ${highlight === i ? "active" : ""}`}
                              onMouseEnter={() => setHighlight(i)} onClick={() => pickProduct(p)}>
                              <div className="sdi-main">
                                <div className="sdi-name">{p.name}</div>
                                <div className="sdi-meta">{p.sku || p.barcode || ""}</div>
                              </div>
                              <div className="sdi-side">
                                <div className="money">{fmtMoney(p.price)}{isWeighed(p) ? `/${p.unit}` : ""}</div>
                                {low && <div className="stock-low">{stock} left</div>}
                                {isWeighed(p) && (
                                  <button className="btn btn-sm" type="button" title="Weigh on scale"
                                    onClick={(e) => { e.stopPropagation(); setWeighingFor({ product: p, variant: null }); }}>
                                    &#9878; Weigh
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    )}
                    {customerHits.length > 0 && (
                      <>
                        <div className="search-dropdown-section">Customers — select for credit sale</div>
                        {customerHits.map((c, i) => {
                          const idx = productHits.length + i;
                          return (
                            <div key={c.id} className={`search-dropdown-item ${highlight === idx ? "active" : ""}`}
                              onMouseEnter={() => setHighlight(idx)} onClick={() => selectCustomer(c)}>
                              <div className="sdi-main">
                                <div className="sdi-name">{c.name}</div>
                                <div className="sdi-meta">{c.phone || ""}</div>
                              </div>
                              <div className="sdi-side hint">Use for this sale</div>
                            </div>
                          );
                        })}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <button className="btn" type="button" title="Items without a barcode" onClick={() => setQuickOpen(true)}>{t("Quick items")}</button>
          <button className="btn" type="button" title="Scan with camera" onClick={() => setScanning(true)}>&#128247;</button>
        </div>
        <div className="pos-customer-row" style={{ marginTop: 8 }}>
          {customer ? (
            <>
              <span className="hint">Credit sale — {customer.name}{customer.phone ? ` (${customer.phone})` : ""}</span>
              <button className="btn btn-sm" type="button" onClick={() => { searchRef.current.value = ""; searchRef.current?.focus(); toast.info("Search the customer's name or phone above, then tap them to add to this sale."); }}>{t("Change customer")}</button>
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => { Cart.setCustomer(null, repriceForCustomer(null)); toast.info("Switched to cash / walk-in sale."); }}>{t("Use walk-in / cash")}</button>
            </>
          ) : (
            <>
              <span className="hint">{t("Cash sale — walk-in customer")}</span>
              <button className="btn btn-sm" type="button" onClick={() => { searchRef.current.value = ""; searchRef.current?.focus(); toast.info("Search the customer's name or phone above, then tap them to add to this sale."); }}>{t("Select customer for credit")}</button>
            </>
          )}
        </div>
        {delivery && (
          <div className="pos-customer-row pos-delivery-row" style={{ marginTop: 6 }}>
            <span className="hint">&#128666; {t("Home Delivery")}: {delivery.name ? `${delivery.name}, ` : ""}{delivery.address} · {delivery.date}{delivery.slot ? ` ${delivery.slot}` : ""}</span>
            <button className="btn btn-sm" type="button" onClick={() => setDeliveryOpen(true)}>Edit</button>
          </div>
        )}
        {customer && (() => {
          const status = creditStatus(customer);
          if (!status.nearLimit) return null;
          const exceedsThisSale = wouldExceed(customer, subtotal);
          return (
            <div className={exceedsThisSale || status.atLimit ? "error-banner" : "warn-banner"}
              style={{ marginTop: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <span>
                {status.atLimit
                  ? <>{customer.name} is already at their credit limit — outstanding <strong className="money">{fmtMoney(status.balance)}</strong> of {fmtMoney(status.limit)}.</>
                  : exceedsThisSale
                    ? <>This sale would put {customer.name} over their credit limit — only <strong className="money">{fmtMoney(status.available)}</strong> available of {fmtMoney(status.limit)}.</>
                    : <>{customer.name} is close to their credit limit — <strong className="money">{fmtMoney(status.balance)}</strong> of {fmtMoney(status.limit)} used.</>}
              </span>
              <button className="btn btn-sm" type="button" onClick={() => setRequestingIncrease(true)}>Request higher limit</button>
            </div>
          );
        })()}
      </div>

      <div className="ps-main-grid">
        <div className="ps-cart-panel">
          <div className="ps-cart-scroll">
            <table className="ps-cart-table">
              <thead>
                <tr>
                  <th>{t("Product Name/Desc")}</th>
                  <th className="num">{t("Unit Price")}</th>
                  <th className="center">{t("Qty")}</th>
                  <th className="num">{t("Discount")}</th>
                  <th className="num">{t("Total")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.length ? lines.map((l) => {
                  const gross = l.price * l.qty;
                  const discAmt = gross - Cart.lineTotal(l);
                  return (
                    <tr key={Cart.lineKey(l.productId, l.variantId)}>
                      <td>
                        <div className="ps-prod-name">{l.name}{l.variantLabel && <span style={{ opacity: 0.8 }}> ({l.variantLabel})</span>}</div>
                        {(products.find((p) => p.id === l.productId)?.sku || products.find((p) => p.id === l.productId)?.barcode) && (
                          <div className="ps-prod-code">{products.find((p) => p.id === l.productId)?.sku || products.find((p) => p.id === l.productId)?.barcode}</div>
                        )}
                      </td>
                      <td className="num money">{fmtMoney(l.price)}</td>
                      <td className="center">
                        <div className="ps-qty-stepper">
                          <button type="button" aria-label="Less" onClick={() => lowerQty(l, l.qty - 1)}>&minus;</button>
                          <span>{l.qty}</span>
                          <button type="button" onClick={() => Cart.setQty(l.productId, l.variantId, l.qty + 1)}>+</button>
                        </div>
                      </td>
                      <td className="num">
                        {discAmt > 0
                          ? <button className="ps-discount-amt" type="button" onClick={() => setDiscountLine(l)}>{fmtMoney(discAmt)}</button>
                          : <button className="ps-discount-btn" type="button" title="Add discount" onClick={() => setDiscountLine(l)}>+</button>}
                      </td>
                      <td className="num money">{fmtMoney(Cart.lineTotal(l))}</td>
                    </tr>
                  );
                }) : (
                  <tr><td colSpan={5}><div className="ps-empty-cart">{t("Scan a barcode/QR, or search above to add a product.")}</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ps-side-panel">
          <div className="ps-action-grid">
            <button className="ps-action-tile" type="button" onClick={() => navigate("/refunds")}>
              <span className="ico">&#8617;</span>{t("Return")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => { toast.info("Find the original receipt, then press Exchange — it refunds it and starts the new sale."); navigate("/refunds"); }}>
              <span className="ico">&#8646;</span>{t("Exchange")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => setPriceCheckerOpen(true)}>
              <span className="ico">&#128269;</span>{t("Price Inquiry")}
            </button>
            <button className={`ps-action-tile ${delivery ? "active" : ""}`} type="button" onClick={() => setDeliveryOpen(true)}>
              <span className="ico">&#128666;</span>{t("Home Delivery")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => { searchRef.current?.focus(); toast.info("Scan or search the customer's phone/loyalty code to attach them to this sale."); }}>
              <span className="ico">&#128100;</span>{t("Loyalty ID")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => navigate("/loyalty")}>
              <span className="ico">&#11119;</span>{t("Loyalty Update")}
            </button>
            <button className="ps-action-tile danger" type="button" disabled={!hasLines}
              onClick={voidSale}>
              <span className="ico">&#9940;</span>{t("Void")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => setCalcOpen(true)}>
              <span className="ico">%</span>{t("Total")}
            </button>
            <button className="ps-action-tile" type="button" onClick={() => { openCustomerDisplay().then((w) => { if (!w) toast.err("Allow pop-ups for this site to open the customer display."); }); }}>
              <span className="ico">&#128250;</span>{t("Customer display")}
            </button>
          </div>

          <div className="ps-keypad">
            {["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "00"].map((k) => (
              <button key={k} className="ps-key" type="button" onClick={() => pressKey(k)}>{k}</button>
            ))}
          </div>

          <div className="ps-quick-row" style={{ marginTop: 10 }}>
            <button className="btn btn-sm" type="button" onClick={noSale}>{t("No Sale")}</button>
            <button className="btn btn-sm" type="button" disabled={!hasLines} onClick={holdSale}>{t("Hold")}</button>
          </div>
        </div>
      </div>

      <div className="ps-footer-bar">
        <div className="ps-totals-card">
          <div><div className="stat-label">{t("Sub Total")}</div><div className="stat-value">{fmtMoney(subtotal)}</div></div>
          <div><div className="stat-label">{t("Discount")}</div><div className="stat-value">{fmtMoney(discountTotal)}</div></div>
          <div><div className="stat-label">{t("Promo")}</div><div className="stat-value">{fmtMoney(promoResult.totalDiscount)}</div></div>
          <div><div className="stat-label">{t("Sales Tax")}</div><div className="stat-value">{fmtMoney(salesTax)}</div></div>
          <div><div className="stat-label">{t("Service Tax")}</div><div className="stat-value">{fmtMoney(serviceTax)}</div></div>
          <div><div className="stat-label">{t("Total Items")}</div><div className="stat-value">{totalItems}</div></div>
        </div>
        <button className="ps-total-box" type="button" disabled={!hasLines} onClick={() => {
          const sub = subscriptionState(liveCompany);
          if (liveCompany && !sub.canSell) { toast.err(sub.message); return; }
          setCheckoutOpen(true);
        }}>
          <span className="ps-total-label">{t("Total Amount")}</span>
          <span className="ps-total-value">{fmtMoney(grandTotal)}</span>
        </button>
      </div>

      <div className="ps-meta-strip">
        <span>POS Name: <b>{session?.branchName || "—"}</b></span>
        <span>{t("Cashier: ")}<b>{session?.name || session?.email || "—"}</b></span>
        <span>{t("Receipt No: ")}<b>{t("Assigned at checkout")}</b></span>
      </div>

      {quickOpen && (
        <QuickItemsModal products={products} onClose={() => { setQuickOpen(false); searchRef.current?.focus(); }}
          onPick={(p) => { setQuickOpen(false); pickProduct(p); }} />
      )}
      {openPriceFor && (
        <OpenPriceModal product={openPriceFor} onClose={() => setOpenPriceFor(null)}
          onAdd={(price, note) => { Cart.addOpenPriceItem(openPriceFor, price, note); toast.ok(`${openPriceFor.name} ${fmtMoney(price)} added`); setOpenPriceFor(null); searchRef.current?.focus(); }} />
      )}
      {unitPicker && (
        <UnitPickerModal product={unitPicker} customer={customer} onClose={() => setUnitPicker(null)}
          onPick={(u) => { addToCart(unitPicker, null, u); setUnitPicker(null); }} />
      )}
      {variantPicker && (
        <VariantPickerModal product={variantPicker} onClose={() => setVariantPicker(null)}
          onPick={(v) => { addToCart(variantPicker, v); setVariantPicker(null); }} />
      )}
      {notFound && (
        <NotFoundModal code={notFound} onClose={() => setNotFound(null)}
          onCreate={() => { sessionStorage.setItem("rspos:prefillBarcode", notFound); setNotFound(null); navigate("/products"); }}
          onRetry={() => { setNotFound(null); searchRef.current?.focus(); }}
          onSearch={() => { const code = notFound; setNotFound(null); if (searchRef.current) searchRef.current.value = code; setTerm(code); setDropdownOpen(true); searchRef.current?.focus(); }} />
      )}
      {scanning && <CameraScannerModal onScan={(code) => { handleScan(code); setScanning(false); }} onClose={() => setScanning(false)} />}
      {calcOpen && <CalculatorModal onClose={() => setCalcOpen(false)} />}
      {deliveryOpen && (
        <DeliveryModal customer={customer} current={delivery} onClose={() => setDeliveryOpen(false)}
          onClear={() => { Cart.setDelivery(null); setDeliveryOpen(false); }}
          onSave={(d) => { Cart.setDelivery(d); setDeliveryOpen(false); toast.ok("Delivery details added to this sale"); }} />
      )}
      {priceCheckerOpen && <PriceCheckerModal products={products} onClose={() => setPriceCheckerOpen(false)} />}
      {requestingIncrease && customer && <RequestIncreaseModal customer={customer} onClose={() => setRequestingIncrease(false)} />}
      {discountLine && <LineDiscountModal line={discountLine} product={products.find((p) => p.id === discountLine.productId)} policy={approvalPolicy} approve={approve} onClose={() => setDiscountLine(null)} />}
      {weighingFor && (
        <WeighModal
          product={weighingFor.product}
          config={hwConfig.scale}
          onConfirm={(grams) => {
            Cart.addItem(weighingFor.product, weightQty(weighingFor.product, grams), weighingFor.variant);
            toast.ok(`${weighingFor.product.name} — ${weightLabel(grams)} added`);
            setWeighingFor(null);
            searchRef.current?.focus();
          }}
          onClose={() => setWeighingFor(null)}
        />
      )}
      {checkoutOpen && (
        <CheckoutModal
          lines={lines}
          subtotal={subtotal}
          companyTax={companyTax}
          cashRounding={cashRoundingOn(companyInfo)}
          promotions={promotions}
          rewards={rewards}
          customerId={customerId}
          customers={customers}
          onClose={() => setCheckoutOpen(false)}
        />
      )}
      {/* Last, so it sits above any window that asked for it. */}
      {approvalModal}
    </div>
  );
}

export default function Pos() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="pos">
      <Shell title="SALES">
        <PosInner />
      </Shell>
    </RequireAuth>
  );
}

// Quotations.jsx — ported from src/pages/quotations.html + src/js/quotations/quotations.js.
// firestore.rules already had a `quotations` collection stubbed; this
// builds the page on the same RequireAuth + TenantDB pattern as every
// other module.
//
// A quotation is a priced, time-boxed offer — not yet a sale, so it never
// touches stock or the sales collection. "Convert to Sale" hands its line
// items to the same Cart the POS screen uses and sends the cashier to
// /pos to actually complete it there (so stock decrement, credit checks,
// loyalty accrual etc. all still go through checkout.js's one transaction
// — this page never duplicates that logic).
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate, debounce } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { Cart, useCart } from "../lib/cart.jsx";
import { computeTax, resolveCompanyTax } from "../lib/taxEngine.js";
import { resolveUnitPrice } from "../lib/pricing.js";
import { printQuotation } from "../lib/print.js";
import { db } from "../firebase.js";

const DEFAULT_VALIDITY_DAYS = 14;
const STATUS_BADGE = { draft: "badge-muted", sent: "badge-warn", converted: "badge-ok", expired: "badge-bad" };

function lineTotal(l) {
  const gross = l.price * l.qty;
  return +(gross - gross * ((l.discountPct || 0) / 100)).toFixed(2);
}
function isExpired(q) {
  return q.status !== "converted" && q.validUntil && new Date(q.validUntil).getTime() < Date.now();
}
function effectiveStatus(q) { return isExpired(q) ? "expired" : q.status; }

function NewQuotationModal({ customers, products, companyTax, onClose }) {
  const toast = useToast();
  const [customerId, setCustomerId] = useState("");
  const [walkinName, setWalkinName] = useState("");
  const [validUntil, setValidUntil] = useState(() => new Date(Date.now() + DEFAULT_VALIDITY_DAYS * 86400000).toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([]);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const customer = customerId ? customers.find((c) => c.id === customerId) : null;

  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const { salesTax, serviceTax, tax } = computeTax(lines, companyTax, lineTotal);
  const total = +(subtotal + tax).toFixed(2);

  const doSearch = useMemo(() => debounce((term) => {
    if (!term) { setHits([]); setShowDropdown(false); return; }
    const t = term.toLowerCase();
    setHits(products.filter((p) =>
      p.name.toLowerCase().includes(t) || (p.sku || "").toLowerCase().includes(t) || (p.barcode || "").toLowerCase().includes(t)
    ).slice(0, 6));
    setShowDropdown(true);
  }, 150), [products]);

  function onSearchChange(e) {
    setSearch(e.target.value);
    doSearch(e.target.value.trim());
  }

  function addProduct(p) {
    setLines((ls) => {
      const idx = ls.findIndex((l) => l.productId === p.id && !l.variantId);
      if (idx >= 0) {
        const next = [...ls];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [...ls, { productId: p.id, variantId: null, name: p.name, variantLabel: null, price: resolveUnitPrice({ product: p, customer }), qty: 1, discountPct: 0, taxCategory: p.taxCategory || "sales", taxRateOverride: p.taxRateOverride ?? null }];
    });
    setSearch(""); setShowDropdown(false);
  }

  function setQty(idx, qty) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, qty: Math.max(1, Number(qty) || 1) } : l)));
  }
  function removeLine(idx) {
    setLines((ls) => ls.filter((_, i) => i !== idx));
  }

  async function save() {
    setError("");
    if (!lines.length) { setError("Add at least one product."); return; }
    setSaving(true);
    try {
      await TenantDB.createDoc("quotations", {
        customerId: customerId || null,
        customerName: customer ? customer.name : (walkinName.trim() || "Walk-in"),
        lines: lines.map((l) => ({ ...l, lineTotal: lineTotal(l) })),
        subtotal, tax, taxBreakdown: { salesTax, serviceTax }, total,
        validUntil: validUntil || null,
        notes: notes.trim() || null,
        status: "draft",
      });
      toast.ok("Quotation saved");
      onClose();
    } catch (e) {
      setError("Failed: " + e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="New Quotation" wide onClose={onClose}>
      <div className="field-row">
        <div className="field">
          <label>Customer</label>
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Walk-in (enter name below)</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {!customerId && (
          <div className="field">
            <label>Walk-in name</label>
            <input placeholder="Optional — shown on the printed quote" value={walkinName} onChange={(e) => setWalkinName(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label>Valid until</label>
          <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </div>
      </div>
      <div className="field" style={{ position: "relative" }}>
        <label>Add product</label>
        <input className="search-input mono" placeholder="Search product by name/SKU/barcode…" autoComplete="off" value={search} onChange={onSearchChange} />
        {showDropdown && (
          <div className="search-dropdown">
            {hits.length ? hits.map((p) => (
              <div className="search-dropdown-item" key={p.id} onClick={() => addProduct(p)}>
                <div className="sdi-main"><div className="sdi-name">{p.name}</div><div className="sdi-meta">{p.sku || p.barcode || ""}</div></div>
                <div className="sdi-side money">{fmtMoney(p.price)}</div>
              </div>
            )) : <div className="search-dropdown-empty">No products match "{search}".</div>}
          </div>
        )}
      </div>
      {lines.length ? (
        <div className="table-wrap"><table>
          <thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Line total</th><th></th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.name}</td>
                <td className="num"><input type="number" min="1" style={{ width: 56 }} value={l.qty} onChange={(e) => setQty(i, e.target.value)} /></td>
                <td className="num money">{fmtMoney(l.price)}</td>
                <td className="num money">{fmtMoney(lineTotal(l))}</td>
                <td><button className="btn btn-sm btn-ghost" type="button" onClick={() => removeLine(i)}>&times;</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : <p className="hint">No items yet — search above to add products.</p>}
      <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span className="money">{fmtMoney(subtotal)}</span></div>
      {salesTax > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: 12 }}><span>Sales Tax</span><span className="money">{fmtMoney(salesTax)}</span></div>}
      {serviceTax > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: 12 }}><span>Service Tax</span><span className="money">{fmtMoney(serviceTax)}</span></div>}
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: 8 }}>
        <span>Total</span><span className="money">{fmtMoney(total)}</span>
      </div>
      <div className="field" style={{ marginTop: 10 }}><label>Notes</label><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} disabled={saving} onClick={save}>{saving ? "Saving…" : "Save Draft"}</button>
    </Modal>
  );
}

function QuotationsInner() {
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useSession();
  const cart = useCart();
  const [quotes, setQuotes] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [customersCursor, setCustomersCursor] = useState(null);
  const [customersHasMore, setCustomersHasMore] = useState(false);
  const [loadingMoreCustomers, setLoadingMoreCustomers] = useState(false);
  const [products, setProducts] = useState([]);
  const [productsCursor, setProductsCursor] = useState(null);
  const [productsHasMore, setProductsHasMore] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [companyTax, setCompanyTax] = useState({ salesTaxRate: 0, serviceTaxRate: 0 });
  const [statusFilter, setStatusFilter] = useState("");
  const [showNew, setShowNew] = useState(false);

  useEffect(() => {
    Promise.all([
      TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100),
      TenantDB.listPage("products", [TenantDB.orderBy("name")], 100),
    ]).then(([customerPage, productPage]) => {
      setCustomers(customerPage.rows);
      setCustomersCursor(customerPage.cursor);
      setCustomersHasMore(customerPage.hasMore);
      setProducts(productPage.rows);
      setProductsCursor(productPage.cursor);
      setProductsHasMore(productPage.hasMore);
    }).catch(() => { setCustomers([]); setProducts([]); });
    if (session?.companyId) {
      getDoc(doc(db, "companies", session.companyId)).then((snap) => setCompanyTax(resolveCompanyTax(snap.data()))).catch(() => {});
    }
  }, [session?.companyId]);

  useEffect(() => TenantDB.watchDocs(
    "quotations",
    [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(300)],
    setQuotes
  ), []);

  async function loadMoreCustomers() {
    if (loadingMoreCustomers || !customersHasMore || !customersCursor) return;
    setLoadingMoreCustomers(true);
    try {
      const page = await TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100, customersCursor);
      setCustomers((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setCustomersCursor(page.cursor);
      setCustomersHasMore(page.hasMore);
    } finally { setLoadingMoreCustomers(false); }
  }

  async function loadMoreProducts() {
    if (loadingMoreProducts || !productsHasMore || !productsCursor) return;
    setLoadingMoreProducts(true);
    try {
      const page = await TenantDB.listPage("products", [TenantDB.orderBy("name")], 100, productsCursor);
      setProducts((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setProductsCursor(page.cursor);
      setProductsHasMore(page.hasMore);
    } finally { setLoadingMoreProducts(false); }
  }

  const filtered = quotes.filter((q) => !statusFilter || effectiveStatus(q) === statusFilter);

  function print(q) {
    printQuotation(q, { companyName: session?.companyName, branchName: session?.branchName }).catch((e) => toast.err("Print failed: " + e.message));
  }

  async function markSent(id) {
    try { await TenantDB.updateDocById("quotations", id, { status: "sent" }); toast.ok("Marked as sent"); }
    catch (e) { toast.err("Failed: " + e.message); }
  }

  async function convertToSale(q) {
    if (cart.lines.length && !confirm("This will replace the current cart. Continue?")) return;
    try {
      await TenantDB.updateDocById("quotations", q.id, { status: "converted", convertedAt: TenantDB.serverTimestamp() });
      Cart.loadLines(q.lines.map((l) => ({ ...l })), q.customerId || null);
      toast.ok("Loaded into cart — complete the sale at checkout.");
      navigate("/pos");
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  async function remove(id) {
    if (!confirm("Delete this quotation? This cannot be undone.")) return;
    try { await TenantDB.deleteDocById("quotations", id); toast.ok("Quotation deleted"); }
    catch (e) { toast.err("Delete failed: " + e.message); }
  }

  return (
    <Shell title="Quotations">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Quotations</h1>
          <div className="spacer"></div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="sent">Sent</option>
            <option value="converted">Converted</option>
            <option value="expired">Expired</option>
          </select>
          <button className="btn btn-primary" type="button" onClick={() => setShowNew(true)}>+ New Quotation</button>
        </div>
        {!filtered.length ? (
          <div className="empty-state"><h3>No quotations</h3><p>Create one with "New Quotation" above.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Quote #</th><th>Date</th><th>Customer</th><th>Valid until</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {filtered.map((q) => {
                const status = effectiveStatus(q);
                return (
                  <tr key={q.id}>
                    <td className="mono">{q.id.slice(0, 8)}</td>
                    <td>{fmtDate(q.createdAt)}</td>
                    <td>{q.customerName || "Walk-in"}</td>
                    <td>{q.validUntil ? fmtDate(q.validUntil) : "—"}</td>
                    <td className="num money">{fmtMoney(q.total)}</td>
                    <td><span className={`badge ${STATUS_BADGE[status] || "badge-muted"}`}>{status}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-sm" type="button" onClick={() => print(q)}>Print</button>{" "}
                      {status === "draft" && <button className="btn btn-sm" type="button" onClick={() => markSent(q.id)}>Mark Sent</button>}{" "}
                      {(status === "draft" || status === "sent") && <button className="btn btn-sm btn-primary" type="button" onClick={() => convertToSale(q)}>Convert to Sale</button>}{" "}
                      {status !== "converted" && <button className="btn btn-sm btn-ghost" type="button" onClick={() => remove(q.id)}>Delete</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </div>
      {showNew && <NewQuotationModal customers={customers} products={products} companyTax={companyTax} onClose={() => setShowNew(false)} />}
      {(customersHasMore || productsHasMore) && (
        <div className="content" style={{ paddingTop: 0 }}>
          <div className="hint">Customer and product catalogs are loaded in pages to control Firestore reads.</div>
          {customersHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreCustomers} onClick={loadMoreCustomers}>{loadingMoreCustomers ? "Loading customers…" : "Load more customers"}</button>}{" "}
          {productsHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreProducts} onClick={loadMoreProducts}>{loadingMoreProducts ? "Loading products…" : "Load more products"}</button>}
        </div>
      )}
    </Shell>
  );
}

export default function Quotations() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="quotations">
      <QuotationsInner />
    </RequireAuth>
  );
}

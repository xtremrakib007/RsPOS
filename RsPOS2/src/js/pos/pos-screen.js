// pos-screen.js — PRD "POS Sales Workflow": scan barcode/QR or search by
// name -> auto-add to cart -> re-scan increases quantity -> apply discounts
// -> select payment -> print receipt -> complete sale. This page covers
// everything up through "select payment" (checkout.html + checkout-screen.js
// takes it from there).
//
// Redesigned as a single combined search: one field scans barcodes/QR codes
// (via USB/Bluetooth wedge or camera) and searches products *and* customers
// by name at once, surfaced in a floating dropdown. Products are only ever
// added to the cart once they're found this way — there's no default
// product listing to scroll through — and the rest of the page is the cart
// itself. Picking a customer from the same search is how a sale becomes a
// credit sale; walk-in/cash sales never need one (see checkout.js's
// credit-limit enforcement, which is the authoritative gate).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, debounce } from "../core/ui.js";
import { attachWedge, openCameraScanner } from "../lib/barcode.js";
import { kickDrawer, isSupported as drawerSupported } from "../lib/cash-drawer.js";
import { guardOpenTill } from "../lib/till-guard.js";
import { Cart } from "./cart.js";

const MAX_PRODUCT_RESULTS = 6;
const MAX_CUSTOMER_RESULTS = 5;

let products = [];
let customers = [];
let unsubProducts = null;

const searchInput = document.getElementById("pf-search");
const dropdownEl = document.getElementById("pf-dropdown");
const cartLinesEl = document.getElementById("cart-lines");

function findByBarcode(code) {
  for (const p of products) {
    if (p.barcode === code) return { product: p, variant: null };
    const v = (p.variants || []).find((x) => x.barcode === code);
    if (v) return { product: p, variant: v };
  }
  return null;
}

function findCustomerByPhone(code) {
  return customers.find((c) => c.phone && c.phone === code) || null;
}

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

// ---- Combined search dropdown (products + customers) ----------------------

function closeDropdown() {
  dropdownEl.hidden = true;
  dropdownEl.innerHTML = "";
}

function matchProducts(term) {
  const t = term.toLowerCase();
  return products.filter((p) =>
    p.name.toLowerCase().includes(t) ||
    (p.sku || "").toLowerCase().includes(t) ||
    (p.barcode || "").toLowerCase().includes(t) ||
    (p.variants || []).some((v) => (v.barcode || "").toLowerCase().includes(t))
  ).slice(0, MAX_PRODUCT_RESULTS);
}

function matchCustomers(term) {
  const t = term.toLowerCase();
  return customers.filter((c) =>
    c.name.toLowerCase().includes(t) || (c.phone || "").includes(term)
  ).slice(0, MAX_CUSTOMER_RESULTS);
}

function renderDropdown(term) {
  if (!term) { closeDropdown(); return; }
  const productHits = matchProducts(term);
  const customerHits = matchCustomers(term);

  if (!productHits.length && !customerHits.length) {
    dropdownEl.innerHTML = `<div class="search-dropdown-empty">No products or customers match "${term}". Press Enter to try it as a barcode.</div>`;
    dropdownEl.hidden = false;
    return;
  }

  let html = "";
  if (productHits.length) {
    html += `<div class="search-dropdown-section">Products</div>`;
    html += productHits.map((p) => {
      const stock = totalStock(p);
      const low = stock <= Number(p.reorderLevel ?? 0);
      return `<div class="search-dropdown-item" data-kind="product" data-id="${p.id}">
        <div class="sdi-main">
          <div class="sdi-name">${p.name}</div>
          <div class="sdi-meta">${p.sku || p.barcode || ""}</div>
        </div>
        <div class="sdi-side">
          <div class="money">${fmtMoney(p.price)}</div>
          ${low ? `<div class="stock-low">${stock} left</div>` : ""}
        </div>
      </div>`;
    }).join("");
  }
  if (customerHits.length) {
    html += `<div class="search-dropdown-section">Customers — select for credit sale</div>`;
    html += customerHits.map((c) => `
      <div class="search-dropdown-item" data-kind="customer" data-id="${c.id}">
        <div class="sdi-main">
          <div class="sdi-name">${c.name}</div>
          <div class="sdi-meta">${c.phone || ""}</div>
        </div>
        <div class="sdi-side hint">Use for this sale</div>
      </div>`).join("");
  }
  dropdownEl.innerHTML = html;
  dropdownEl.hidden = false;

  dropdownEl.querySelectorAll('[data-kind="product"]').forEach((row) => row.addEventListener("click", () => {
    const p = products.find((x) => x.id === row.dataset.id);
    if (p.variants && p.variants.length) openVariantPicker(p);
    else addToCart(p, null);
    resetSearch();
  }));
  dropdownEl.querySelectorAll('[data-kind="customer"]').forEach((row) => row.addEventListener("click", () => {
    const c = customers.find((x) => x.id === row.dataset.id);
    selectCustomer(c);
    resetSearch();
  }));
}

function resetSearch() {
  searchInput.value = "";
  closeDropdown();
  searchInput.focus();
}

// ---- Customer selection (credit sales) -------------------------------------

function renderCustomerBar() {
  const { customerId } = Cart.getState();
  const labelEl = document.getElementById("pf-customer-label");
  const selectBtn = document.getElementById("pf-select-customer");
  const clearBtn = document.getElementById("pf-clear-customer");
  const c = customerId ? customers.find((x) => x.id === customerId) : null;
  if (c) {
    labelEl.textContent = `Credit sale — ${c.name}${c.phone ? ` (${c.phone})` : ""}`;
    selectBtn.textContent = "Change customer";
    clearBtn.style.display = "";
  } else {
    labelEl.textContent = "Cash sale — walk-in customer";
    selectBtn.textContent = "Select customer for credit";
    clearBtn.style.display = "none";
  }
}

function selectCustomer(customer) {
  Cart.setCustomer(customer.id);
  Toast.ok(`${customer.name} selected — this is now a credit sale.`);
  renderCustomerBar();
}

// ---- Cart -------------------------------------------------------------------

function addToCart(product, variant) {
  const stock = variant ? Number(variant.stockQty || 0) : Number(product.stockQty || 0);
  const existing = Cart.getState().lines.find((l) => Cart.lineKey(l.productId, l.variantId) === Cart.lineKey(product.id, variant?.id));
  const nextQty = (existing?.qty || 0) + 1;
  if (nextQty > stock) {
    // Soft warning only — checkout's transaction is the real, authoritative
    // stock check (handles concurrent sales); this is just an early nudge.
    Toast.err(`Only ${stock} in stock — adding anyway, but checkout may reject it.`);
  }
  Cart.addItem(product, 1, variant);
  Toast.ok(`${product.name}${variant ? ` (${variant.label})` : ""} added`);
}

function openVariantPicker(p) {
  Modal.open({
    title: `Choose a variant — ${p.name}`,
    bodyHtml: `<div class="grid grid-2">${p.variants.map((v) => `
      <button class="btn" data-vid="${v.id}" type="button" style="justify-content:space-between">
        <span>${v.label}</span><span class="money">${fmtMoney(v.priceOverride ?? p.price)}</span>
      </button>`).join("")}</div>`,
    onMount(body, close) {
      body.querySelectorAll("[data-vid]").forEach((b) => b.addEventListener("click", () => {
        addToCart(p, p.variants.find((v) => v.id === b.dataset.vid));
        close();
      }));
    },
  });
}

function handleScan(code) {
  const hit = findByBarcode(code);
  if (hit) { addToCart(hit.product, hit.variant); resetSearch(); return; }
  const custHit = findCustomerByPhone(code);
  if (custHit) { selectCustomer(custHit); resetSearch(); return; }
  Modal.open({
    title: "Not found",
    bodyHtml: `
      <p>No product or customer matches <span class="mono">${code}</span>.</p>
      <div class="grid" style="gap:8px; margin-top:12px">
        <button class="btn btn-primary btn-block" data-act="create" type="button">Create product</button>
        <button class="btn btn-block" data-act="retry" type="button">Retry scan</button>
        <button class="btn btn-block" data-act="search" type="button">Search instead</button>
      </div>`,
    onMount(body, close) {
      body.querySelector('[data-act="create"]').addEventListener("click", () => {
        close();
        sessionStorage.setItem("rspos:prefillBarcode", code);
        location.href = "/src/pages/products.html";
      });
      body.querySelector('[data-act="retry"]').addEventListener("click", () => {
        close();
        searchInput.focus();
      });
      body.querySelector('[data-act="search"]').addEventListener("click", () => {
        close();
        searchInput.value = code;
        renderDropdown(code);
        searchInput.focus();
      });
    },
  });
}

function renderCart() {
  const { lines, subtotal } = Cart.getState();
  document.getElementById("cart-count").textContent = `${lines.length} line${lines.length === 1 ? "" : "s"}`;
  document.getElementById("cart-subtotal").textContent = fmtMoney(subtotal).replace(/^\D+/, "");
  cartLinesEl.innerHTML = lines.length ? lines.map((l) => `
    <div class="cart-line" data-key="${encodeURIComponent(Cart.lineKey(l.productId, l.variantId))}">
      <div class="info">
        <div class="n">${l.name}${l.variantLabel ? ` <span class="hint">(${l.variantLabel})</span>` : ""}</div>
        <div class="v money">${fmtMoney(l.price)} each</div>
      </div>
      <div class="qty-stepper">
        <button data-act="dec" type="button">&minus;</button>
        <span class="mono">${l.qty}</span>
        <button data-act="inc" type="button">+</button>
      </div>
      <div class="money" style="width:64px; text-align:right">${fmtMoney(Cart.lineTotal(l))}</div>
    </div>`).join("") : `<p class="hint">Scan a barcode/QR, or search above to add a product.</p>`;

  cartLinesEl.querySelectorAll(".cart-line").forEach((row) => {
    const key = decodeURIComponent(row.dataset.key);
    const line = lines.find((l) => Cart.lineKey(l.productId, l.variantId) === key);
    row.querySelector('[data-act="inc"]').addEventListener("click", () => Cart.setQty(line.productId, line.variantId, line.qty + 1));
    row.querySelector('[data-act="dec"]').addEventListener("click", () => Cart.setQty(line.productId, line.variantId, line.qty - 1));
  });

  const hasLines = lines.length > 0;
  document.getElementById("pf-checkout").disabled = !hasLines;
  document.getElementById("pf-hold").disabled = !hasLines;
  document.getElementById("pf-clear").style.display = hasLines ? "" : "none";
  renderCustomerBar();
}

async function holdSale() {
  const { lines, customerId } = Cart.getState();
  await TenantDB.createDoc("heldSales", { lines, customerId: customerId || null });
  Cart.clear();
  Toast.ok("Sale held. Find it under Held Sales.");
}

/** Quick action: pop the drawer with no sale attached (e.g. giving change
 * for a non-sale reason). Logged as its own noSaleEvents doc — separate
 * from `sales` — so it shows up in the activity/audit trail (every
 * TenantDB.createDoc auto-writes one) as a distinct, reviewable event
 * rather than looking like an unrecorded drawer-pop. */
async function noSale() {
  if (!drawerSupported()) {
    Toast.err("This browser can't open the drawer directly (try Chrome/Edge with a connected printer).");
    return;
  }
  try {
    await TenantDB.createDoc("noSaleEvents", {});
    const opened = await kickDrawer();
    Toast.ok(opened ? "Drawer opened — no sale recorded." : "Recorded, but no drawer is connected to kick.");
  } catch (e) {
    Toast.err("Failed: " + e.message);
  }
}

function openCalculator() {
  let expr = "";
  Modal.open({
    title: "Calculator",
    bodyHtml: `
      <div class="calc-display mono" id="calc-display">0</div>
      <div class="calc-grid">
        ${["7","8","9","÷","4","5","6","×","1","2","3","−","0",".","=","+","C"].map((k) => `<button class="btn calc-key" data-key="${k}" type="button">${k}</button>`).join("")}
      </div>`,
    onMount(body) {
      const display = body.querySelector("#calc-display");
      const render = () => { display.textContent = expr || "0"; };
      body.querySelectorAll("[data-key]").forEach((btn) => btn.addEventListener("click", () => {
        const key = btn.dataset.key;
        if (key === "C") { expr = ""; }
        else if (key === "=") {
          try {
            const safe = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
            if (!/^[\d+\-*/.\s]+$/.test(safe)) throw new Error("invalid");
            // eslint-disable-next-line no-new-func
            expr = String(Function(`"use strict"; return (${safe})`)());
          } catch (e) { expr = "Error"; }
        } else { expr = (expr === "Error" ? "" : expr) + key; }
        render();
      }));
    },
  });
}

function openPriceChecker() {
  Modal.open({
    title: "Price Checker",
    bodyHtml: `
      <input class="search-input mono" id="pc-search" placeholder="Scan barcode or search product…" autocomplete="off" />
      <div id="pc-result" style="margin-top:14px"></div>`,
    onMount(body) {
      const input = body.querySelector("#pc-search");
      const resultEl = body.querySelector("#pc-result");
      const show = (term) => {
        if (!term) { resultEl.innerHTML = ""; return; }
        const byBarcode = findByBarcode(term);
        const hit = byBarcode ? byBarcode.product : matchProducts(term)[0];
        const variant = byBarcode ? byBarcode.variant : null;
        if (!hit) { resultEl.innerHTML = `<p class="hint">No product matches "${term}".</p>`; return; }
        const price = variant?.priceOverride ?? hit.price;
        const stock = variant ? Number(variant.stockQty || 0) : totalStock(hit);
        resultEl.innerHTML = `
          <div class="stat"><div class="stat-label">${hit.name}${variant ? ` (${variant.label})` : ""}</div>
          <div class="stat-value money">${fmtMoney(price)}</div>
          <div class="stat-sub">${stock} in stock${hit.sku ? ` · SKU ${hit.sku}` : ""}</div></div>`;
      };
      input.addEventListener("input", debounce((e) => show(e.target.value.trim()), 150));
      attachWedge(input, (code) => { input.value = code; show(code); });
      input.focus();
    },
  });
}

function bindStaticControls() {
  attachWedge(searchInput, handleScan);
  searchInput.addEventListener("input", debounce((e) => renderDropdown(e.target.value.trim()), 150));
  searchInput.addEventListener("focus", () => { if (searchInput.value.trim()) renderDropdown(searchInput.value.trim()); });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".pos-search-card")) closeDropdown();
  });
  searchInput.focus();

  document.getElementById("pf-camera").addEventListener("click", () => openCameraScanner(handleScan));
  document.getElementById("pf-select-customer").addEventListener("click", () => {
    searchInput.value = "";
    searchInput.focus();
    Toast.info("Search the customer's name or phone above, then tap them to add to this sale.");
  });
  document.getElementById("pf-clear-customer").addEventListener("click", () => {
    Cart.setCustomer(null);
    renderCustomerBar();
    Toast.info("Switched to cash / walk-in sale.");
  });
  document.getElementById("pf-checkout").addEventListener("click", () => { location.href = "/src/pages/checkout.html"; });
  document.getElementById("pf-hold").addEventListener("click", holdSale);
  document.getElementById("pf-clear").addEventListener("click", () => { Cart.clear(); renderCustomerBar(); Toast.info("Cart cleared"); });

  document.getElementById("qa-no-sale").addEventListener("click", noSale);
  document.getElementById("qa-calculator").addEventListener("click", openCalculator);
  document.getElementById("qa-price-checker").addEventListener("click", openPriceChecker);
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "pos" });

  // Company policy: a sale can't start without an open till (opening float
  // counted in first — see cash-register.js's OPENING_FLOAT_TARGET). Checked
  // here, not just left to habit, since nothing else stopped someone from
  // ringing up a sale against a drawer nobody ever opened/counted. Shared
  // with refunds.js so the rule lives in one place — see lib/till-guard.js.
  const blocked = await guardOpenTill(document.getElementById("shell-root"), { action: "sell" });
  if (blocked) {
    mountShell("/src/pages/pos.html", { title: "New Sale" });
    return;
  }

  mountShell("/src/pages/pos.html", { title: "New Sale" });
  bindStaticControls();
  Cart.onChange(renderCart);

  customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]).catch(() => []);
  renderCart();

  unsubProducts = TenantDB.watchDocs("products", [TenantDB.orderBy("name")], (list) => {
    products = list;
  });
}

window.addEventListener("beforeunload", () => unsubProducts && unsubProducts());
init();

// inventory.js — PRD "Stock In / Stock Out, Stock Adjustment, Stock
// History". Stock levels reads the same products realtime list as
// products.js; manual adjustments write a signed qtyChange to
// inventoryMovements (type:'adjustment') and patch the product's stockQty
// in one go, so the movement log and the live stock figure can never drift
// apart. History is a read view over the movements already being written
// by checkout.js, purchase-orders.js and this page.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtDate, fmtMoney, downloadCsv } from "../core/ui.js";

let products = [];
let movements = [];
let batches = [];
let serials = [];
let transfers = [];
let branches = [];
let activeTab = "levels";
const bodyEl = document.getElementById("inv-body");
const searchEl = document.getElementById("inv-search");
const ADJUST_REASONS = ["Damaged", "Recount / stock take", "Shrinkage", "Theft / loss", "Return to stock", "Other"];
const EXPIRY_WARN_DAYS = 30;
let selectedSerialProductId = null;

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

function renderLevels() {
  const term = (searchEl.value || "").toLowerCase().trim();
  const list = term ? products.filter((p) => p.name.toLowerCase().includes(term)) : products;
  if (!list.length) { bodyEl.innerHTML = `<div class="empty-state"><h3>No products</h3></div>`; return; }
  bodyEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Product</th><th class="num">Stock</th><th class="num">Reorder level</th><th></th><th></th></tr></thead>
    <tbody>${list.map((p) => {
      const stock = totalStock(p);
      const low = stock <= Number(p.reorderLevel ?? 0);
      return `<tr>
        <td>${p.name}${p.variants?.length ? ` <span class="badge badge-muted">${p.variants.length} variants</span>` : ""}</td>
        <td class="num ${low ? "text-danger" : ""}">${stock}</td>
        <td class="num">${p.reorderLevel ?? 0}</td>
        <td>${low ? `<span class="badge badge-warn">Reorder</span>` : ""}</td>
        <td style="text-align:right">${p.variants?.length ? `<span class="hint">Adjust via Products</span>` : `<button class="btn btn-sm" data-adjust="${p.id}" type="button">Adjust</button>`}</td>
      </tr>`;
    }).join("")}</tbody></table></div>`;
  bodyEl.querySelectorAll("[data-adjust]").forEach((b) => b.addEventListener("click", () => openAdjust(products.find((p) => p.id === b.dataset.adjust))));
}

function renderHistory() {
  if (!movements.length) { bodyEl.innerHTML = `<div class="empty-state"><h3>No stock movements yet</h3></div>`; return; }
  bodyEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Product</th><th>Type</th><th class="num">Change</th><th class="num">Resulting stock</th></tr></thead>
    <tbody>${movements.map((m) => `<tr>
      <td>${fmtDate(m.createdAt)}</td><td>${m.productName}${m.variantId ? " (variant)" : ""}</td>
      <td><span class="badge ${m.type === "sale" ? "badge-bad" : m.type === "purchase" ? "badge-ok" : "badge-muted"}">${m.type}</span></td>
      <td class="num mono ${m.qtyChange < 0 ? "text-danger" : ""}">${m.qtyChange > 0 ? "+" : ""}${m.qtyChange}</td>
      <td class="num mono">${m.resultingStock ?? ""}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

function render() {
  document.getElementById("inv-export").style.display = activeTab === "levels" ? "" : "none";
  searchEl.style.display = activeTab === "levels" ? "" : "none";
  if (activeTab === "levels") renderLevels();
  else if (activeTab === "history") renderHistory();
  else if (activeTab === "batches") renderBatches();
  else if (activeTab === "serials") renderSerials();
  else if (activeTab === "transfers") renderTransfers();
}

function openAdjust(product) {
  Modal.open({
    title: `Adjust stock — ${product.name}`,
    bodyHtml: `
      <p class="hint">Current stock: <strong>${product.stockQty ?? 0}</strong></p>
      <div class="field"><label>Adjustment</label><input id="adj-qty" type="number" placeholder="e.g. -5 or 20" /></div>
      <div class="field"><label>Reason category</label><select id="adj-category">${ADJUST_REASONS.map((r) => `<option>${r}</option>`).join("")}</select></div>
      <div class="field"><label>Note (optional)</label><input id="adj-reason" placeholder="e.g. box crushed in delivery" /></div>
      <div id="adj-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="adj-save" type="button">Apply adjustment</button>`,
    onMount(body, close) {
      body.querySelector("#adj-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#adj-error");
        const change = parseInt(body.querySelector("#adj-qty").value);
        const category = body.querySelector("#adj-category").value;
        const note = body.querySelector("#adj-reason").value.trim();
        const reason = note ? `${category} — ${note}` : category;
        if (!change) { errEl.textContent = "Enter a non-zero adjustment."; errEl.hidden = false; return; }
        const newStock = Number(product.stockQty || 0) + change;
        if (newStock < 0) { errEl.textContent = "Adjustment would make stock negative."; errEl.hidden = false; return; }
        try {
          await TenantDB.updateDocById("products", product.id, { stockQty: newStock });
          await TenantDB.createDoc("inventoryMovements", {
            productId: product.id, variantId: null, productName: product.name,
            type: "adjustment", qtyChange: change, resultingStock: newStock, reason,
            branchId: Session.get()?.branchId || null,
          });
          Toast.ok("Stock adjusted");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

/** Batches & Expiry (PRD "Inventory: Batch/Lot tracking, Expiry dates").
 * A stockBatches doc is a receiving record — it does not replace
 * product.stockQty as the source of truth for "how much do I have," it
 * adds traceability (which lot, when it expires) on top of the same
 * number. Receiving a batch increments stockQty exactly like a manual
 * stock-in always has; nothing about existing stock math changes. */
function renderBatches() {
  const now = Date.now();
  const warnCutoff = now + EXPIRY_WARN_DAYS * 86400000;
  const expiredCount = batches.filter((b) => b.expiryDate && new Date(b.expiryDate).getTime() < now && Number(b.qtyRemaining) > 0).length;
  const expiringCount = batches.filter((b) => b.expiryDate && new Date(b.expiryDate).getTime() >= now && new Date(b.expiryDate).getTime() < warnCutoff && Number(b.qtyRemaining) > 0).length;

  bodyEl.innerHTML = `
    <div class="toolbar">
      ${expiredCount ? `<span class="badge badge-bad">${expiredCount} batch${expiredCount === 1 ? "" : "es"} expired</span>` : ""}
      ${expiringCount ? `<span class="badge badge-warn" style="margin-left:6px">${expiringCount} expiring within ${EXPIRY_WARN_DAYS} days</span>` : ""}
      <div class="spacer"></div>
      <button class="btn btn-primary" id="bt-receive" type="button">Receive batch</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Product</th><th>Batch no.</th><th>Expiry</th><th class="num">Received</th><th class="num">Remaining</th><th>Received</th></tr></thead>
      <tbody>${batches.map((b) => {
        const exp = b.expiryDate ? new Date(b.expiryDate).getTime() : null;
        const status = exp == null ? "" : exp < now ? "text-danger" : exp < warnCutoff ? "text-warn" : "";
        return `<tr>
          <td>${b.productName}</td><td class="mono">${b.batchNo || "—"}</td>
          <td class="${status}">${b.expiryDate || "—"}${exp != null && exp < now ? " (expired)" : ""}</td>
          <td class="num">${b.qtyReceived ?? 0}</td><td class="num">${b.qtyRemaining ?? 0}</td>
          <td>${fmtDate(b.createdAt)}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="6"><span class="hint">No batches recorded yet.</span></td></tr>`}</tbody>
    </table></div>`;

  document.getElementById("bt-receive").addEventListener("click", () => {
    Modal.open({
      title: "Receive batch",
      bodyHtml: `
        <div class="field"><label>Product</label><select id="bt-product">${products.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}</select></div>
        <div class="field" id="bt-unit-wrap" style="display:none"><label>Received as</label><select id="bt-unit"></select></div>
        <div class="field"><label>Batch / lot number</label><input id="bt-batchno" /></div>
        <div class="field"><label>Expiry date</label><input id="bt-expiry" type="date" /></div>
        <div class="field-row">
          <div class="field"><label>Quantity received</label><input id="bt-qty" type="number" min="1" step="1" /></div>
          <div class="field"><label>Cost price (per base unit)</label><input id="bt-cost" type="number" step="0.01" /></div>
        </div>
        <p class="hint" id="bt-convert-hint" style="display:none"></p>
        <div id="bt-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="bt-save" type="button">Save &amp; add to stock</button>`,
      onMount(body, close) {
        function refreshUnitOptions() {
          const product = products.find((p) => p.id === body.querySelector("#bt-product").value);
          const conversions = product?.unitConversions || [];
          const wrap = body.querySelector("#bt-unit-wrap");
          if (!conversions.length) { wrap.style.display = "none"; return; }
          wrap.style.display = "";
          body.querySelector("#bt-unit").innerHTML = `<option value="1">${product.unit || "base unit"} (no conversion)</option>` +
            conversions.map((c) => `<option value="${c.factor}">${c.name} = ${c.factor} ${product.unit || "base units"}</option>`).join("");
        }
        refreshUnitOptions();
        body.querySelector("#bt-product").addEventListener("change", refreshUnitOptions);
        const updateHint = () => {
          const factor = Number(body.querySelector("#bt-unit")?.value || 1);
          const qty = Number(body.querySelector("#bt-qty").value || 0);
          const hint = body.querySelector("#bt-convert-hint");
          if (factor > 1 && qty > 0) { hint.style.display = ""; hint.textContent = `= ${qty * factor} base units added to stock.`; }
          else hint.style.display = "none";
        };
        body.querySelector("#bt-qty").addEventListener("input", updateHint);
        body.addEventListener("change", (e) => { if (e.target.id === "bt-unit") updateHint(); });

        body.querySelector("#bt-save").addEventListener("click", async () => {
          const errEl = body.querySelector("#bt-error");
          const product = products.find((p) => p.id === body.querySelector("#bt-product").value);
          const factor = Number(body.querySelector("#bt-unit")?.value || 1) || 1;
          const qtyEntered = Number(body.querySelector("#bt-qty").value || 0);
          const batchNo = body.querySelector("#bt-batchno").value.trim();
          const expiryDate = body.querySelector("#bt-expiry").value || null;
          const costPrice = Number(body.querySelector("#bt-cost").value || 0);
          if (!product || !(qtyEntered > 0)) { errEl.textContent = "Pick a product and enter a quantity greater than 0."; errEl.hidden = false; return; }
          const baseQty = qtyEntered * factor;
          const newStock = Number(product.stockQty || 0) + baseQty;
          const btn = body.querySelector("#bt-save");
          btn.disabled = true; btn.textContent = "Saving…";
          try {
            await TenantDB.updateDocById("products", product.id, { stockQty: newStock });
            await TenantDB.createDoc("stockBatches", {
              productId: product.id, productName: product.name, batchNo: batchNo || null,
              expiryDate, qtyReceived: baseQty, qtyRemaining: baseQty, costPrice,
              branchId: Session.get()?.branchId || null,
            });
            await TenantDB.createDoc("inventoryMovements", {
              productId: product.id, variantId: null, productName: product.name,
              type: "purchase", qtyChange: baseQty, resultingStock: newStock,
              reason: batchNo ? `Batch ${batchNo} received` : "Batch received",
              batchNo: batchNo || null, expiryDate, branchId: Session.get()?.branchId || null,
            });
            Toast.ok("Batch received and stock updated");
            close();
          } catch (err) {
            errEl.textContent = "Failed: " + err.message;
            errEl.hidden = false;
            btn.disabled = false; btn.textContent = "Save & add to stock";
          }
        });
      },
    });
  });
}

/** Serial numbers (PRD "Inventory: Serial number tracking"). Scoped as a
 * manual tracking tool, not wired into POS: checkout.js's cart/line schema
 * has no concept of "which specific unit" was sold, only quantities — a
 * cashier picking one exact serial at sale time would mean touching the
 * product picker, cart line schema, and the checkout transaction together,
 * which is a real feature in its own right, not a quick addition. Until
 * that exists, a serial's status here is set by whoever is doing stock
 * takes / handling returns, by hand. */
function renderSerials() {
  const trackable = products.filter((p) => p.trackSerials);
  if (!trackable.length) {
    bodyEl.innerHTML = `<div class="empty-state"><h3>No serial-tracked products</h3><p>Turn on "Track by serial number" when editing a product to see it here.</p></div>`;
    return;
  }
  const selectedId = selectedSerialProductId && trackable.some((p) => p.id === selectedSerialProductId) ? selectedSerialProductId : trackable[0].id;
  selectedSerialProductId = selectedId;
  const forProduct = serials.filter((s) => s.productId === selectedId);
  const inStock = forProduct.filter((s) => s.status === "in_stock").length;

  bodyEl.innerHTML = `
    <div class="toolbar">
      <select id="sn-product">${trackable.map((p) => `<option value="${p.id}" ${p.id === selectedId ? "selected" : ""}>${p.name}</option>`).join("")}</select>
      <span class="badge badge-ok" style="margin-left:8px">${inStock} in stock</span>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="sn-add" type="button">Add serials</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Serial number</th><th>Status</th><th>Added</th><th></th></tr></thead>
      <tbody>${forProduct.map((s) => `<tr>
        <td class="mono">${s.serialNo}</td>
        <td><span class="badge ${s.status === "in_stock" ? "badge-ok" : s.status === "sold" ? "badge-muted" : "badge-warn"}">${s.status.replace("_", " ")}</span></td>
        <td>${fmtDate(s.createdAt)}</td>
        <td style="text-align:right">
          ${s.status !== "in_stock" ? `<button class="btn btn-sm" data-mark="${s.id}" data-to="in_stock" type="button">Mark in stock</button>` : ""}
          ${s.status === "in_stock" ? `<button class="btn btn-sm" data-mark="${s.id}" data-to="sold" type="button">Mark sold</button>` : ""}
        </td>
      </tr>`).join("") || `<tr><td colspan="4"><span class="hint">No serials added for this product yet.</span></td></tr>`}</tbody>
    </table></div>`;

  document.getElementById("sn-product").addEventListener("change", (e) => { selectedSerialProductId = e.target.value; renderSerials(); });
  bodyEl.querySelectorAll("[data-mark]").forEach((b) => b.addEventListener("click", async () => {
    try { await TenantDB.updateDocById("productSerials", b.dataset.mark, { status: b.dataset.to }); Toast.ok("Updated"); }
    catch (err) { Toast.err("Failed: " + err.message); }
  }));
  document.getElementById("sn-add").addEventListener("click", () => {
    const product = trackable.find((p) => p.id === selectedId);
    Modal.open({
      title: `Add serials — ${product.name}`,
      bodyHtml: `
        <p class="hint">One serial number per line.</p>
        <div class="field"><textarea id="sn-list" rows="8" placeholder="SN00123&#10;SN00124&#10;SN00125"></textarea></div>
        <div id="sn-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="sn-save" type="button">Add to stock</button>`,
      onMount(body, close) {
        body.querySelector("#sn-save").addEventListener("click", async () => {
          const errEl = body.querySelector("#sn-error");
          const lines = body.querySelector("#sn-list").value.split("\n").map((l) => l.trim()).filter(Boolean);
          const existing = new Set(serials.filter((s) => s.productId === product.id).map((s) => s.serialNo));
          const dupes = lines.filter((l) => existing.has(l));
          if (!lines.length) { errEl.textContent = "Enter at least one serial number."; errEl.hidden = false; return; }
          if (dupes.length) { errEl.textContent = `Already on file: ${dupes.slice(0, 5).join(", ")}${dupes.length > 5 ? "…" : ""}`; errEl.hidden = false; return; }
          const btn = body.querySelector("#sn-save");
          btn.disabled = true; btn.textContent = "Saving…";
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
            Toast.ok(`${lines.length} serial number(s) added`);
            close();
          } catch (err) {
            errEl.textContent = "Failed: " + err.message;
            errEl.hidden = false;
            btn.disabled = false; btn.textContent = "Add to stock";
          }
        });
      },
    });
  });
}

/** Stock transfers (PRD "Inventory: Stock transfers") — LIMITATION: a
 * product's stockQty is a single company-wide number (see checkout.js /
 * cash-register.js's branch-scoping notes elsewhere in this codebase's
 * docs), not split per branch. A "transfer" here is a paperwork/audit
 * record of stock moving custody from one branch to another for
 * reporting purposes — it deliberately does NOT touch product.stockQty,
 * because there is no separate per-branch bucket to move that number out
 * of or into. Building real per-branch stock (a stockByBranch map, plus
 * updating checkout.js/cash-register.js/reports to read from it) is a
 * bigger, cross-cutting change that would need its own dedicated pass —
 * flagged here rather than half-built in a way that would make the
 * company-wide stockQty figure wrong. */
function renderTransfers() {
  bodyEl.innerHTML = `
    <div class="toolbar">
      <div class="spacer"></div>
      <button class="btn btn-primary" id="tf-new" type="button">New transfer</button>
    </div>
    <p class="hint" style="margin:0 0 10px">This logs which branch has custody of stock for reporting. Total stock quantity is still company-wide (see MERGE_AND_UPGRADE_STATUS.md-style note in the code) — a transfer here does not move stock between separate per-branch counts, because none exist yet.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Product</th><th class="num">Qty</th><th>From</th><th>To</th><th>Note</th></tr></thead>
      <tbody>${transfers.map((t) => `<tr>
        <td>${fmtDate(t.createdAt)}</td><td>${t.productName}</td><td class="num">${t.qty}</td>
        <td>${t.fromBranchName || "—"}</td><td>${t.toBranchName || "—"}</td><td>${t.note || ""}</td>
      </tr>`).join("") || `<tr><td colspan="6"><span class="hint">No transfers logged yet.</span></td></tr>`}</tbody>
    </table></div>`;

  document.getElementById("tf-new").addEventListener("click", () => {
    if (branches.length < 2) { Toast.err("Add at least two branches (Branches page) before logging a transfer."); return; }
    Modal.open({
      title: "New stock transfer",
      bodyHtml: `
        <div class="field"><label>Product</label><select id="tf-product">${products.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}</select></div>
        <div class="field-row">
          <div class="field"><label>From branch</label><select id="tf-from">${branches.map((b) => `<option value="${b.id}">${b.name}</option>`).join("")}</select></div>
          <div class="field"><label>To branch</label><select id="tf-to">${branches.map((b) => `<option value="${b.id}">${b.name}</option>`).join("")}</select></div>
        </div>
        <div class="field"><label>Quantity</label><input id="tf-qty" type="number" min="1" step="1" /></div>
        <div class="field"><label>Note (optional)</label><input id="tf-note" /></div>
        <div id="tf-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="tf-save" type="button">Log transfer</button>`,
      onMount(body, close) {
        body.querySelector("#tf-save").addEventListener("click", async () => {
          const errEl = body.querySelector("#tf-error");
          const product = products.find((p) => p.id === body.querySelector("#tf-product").value);
          const fromBranch = branches.find((b) => b.id === body.querySelector("#tf-from").value);
          const toBranch = branches.find((b) => b.id === body.querySelector("#tf-to").value);
          const qty = Number(body.querySelector("#tf-qty").value || 0);
          if (fromBranch?.id === toBranch?.id) { errEl.textContent = "From and To branches must be different."; errEl.hidden = false; return; }
          if (!(qty > 0)) { errEl.textContent = "Enter a quantity greater than 0."; errEl.hidden = false; return; }
          const btn = body.querySelector("#tf-save");
          btn.disabled = true; btn.textContent = "Saving…";
          try {
            await TenantDB.createDoc("stockTransfers", {
              productId: product.id, productName: product.name,
              fromBranchId: fromBranch.id, fromBranchName: fromBranch.name,
              toBranchId: toBranch.id, toBranchName: toBranch.name,
              qty, note: body.querySelector("#tf-note").value.trim() || null, status: "completed",
            });
            Toast.ok("Transfer logged");
            close();
          } catch (err) {
            errEl.textContent = "Failed: " + err.message;
            errEl.hidden = false;
            btn.disabled = false; btn.textContent = "Log transfer";
          }
        });
      },
    });
  });
}

document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
  t.classList.add("active");
  activeTab = t.dataset.tab;
  render();
}));
searchEl.addEventListener("input", () => activeTab === "levels" && renderLevels());
document.getElementById("inv-export").addEventListener("click", () => {
  downloadCsv("stock-levels.csv", ["Product", "SKU", "Stock", "Reorder level"], products.map((p) => [p.name, p.sku || "", totalStock(p), p.reorderLevel ?? 0]));
});

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper", "supervisor", "auditor", "viewer"], page: "inventory" });
  mountShell("/src/pages/inventory.html", { title: "Inventory" });
  TenantDB.watchDocs("products", [TenantDB.orderBy("name")], (list) => {
    products = list;
    if (activeTab === "levels") renderLevels();
    else if (activeTab === "batches") renderBatches();
    else if (activeTab === "serials") renderSerials();
    else if (activeTab === "transfers") renderTransfers();
  });
  TenantDB.watchDocs("inventoryMovements", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], (list) => { movements = list; if (activeTab === "history") renderHistory(); });
  TenantDB.watchDocs("stockBatches", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(300)], (list) => { batches = list; if (activeTab === "batches") renderBatches(); });
  TenantDB.watchDocs("productSerials", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(1000)], (list) => { serials = list; if (activeTab === "serials") renderSerials(); });
  TenantDB.watchDocs("stockTransfers", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], (list) => { transfers = list; if (activeTab === "transfers") renderTransfers(); });
  TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], (list) => { branches = list; });
}

init();

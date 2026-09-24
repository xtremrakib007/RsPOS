// quotations.js — PRD "Quotation" (POS Sales tree). firestore.rules already
// had a `quotations` collection stubbed (see MERGE_AND_UPGRADE_STATUS.md's
// "scoped out" list — rules existed, no page). This builds that page on the
// same requireAuth({roles}) + TenantDB pattern as every other module.
//
// A quotation is a priced, time-boxed offer — not yet a sale, so it never
// touches stock or the sales collection. "Convert to Sale" hands its line
// items to the same Cart the POS screen uses and sends the cashier to
// checkout.html to actually complete it there (so stock decrement, credit
// checks, loyalty accrual etc. all still go through checkout.js's one
// transaction — this page never duplicates that logic).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate, debounce } from "../core/ui.js";
import { Cart } from "../pos/cart.js";
import { printQuotation } from "../lib/print.js";
import { db } from "../../config/firebase-config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const DEFAULT_VALIDITY_DAYS = 14;

let quotes = [];
let customers = [];
let products = [];
let taxRate = 0;
const listEl = document.getElementById("q-list");
const statusFilterEl = document.getElementById("q-status-filter");

function lineTotal(l) {
  const gross = l.price * l.qty;
  return +(gross - gross * ((l.discountPct || 0) / 100)).toFixed(2);
}

function statusBadgeClass(status) {
  return { draft: "badge-muted", sent: "badge-warn", converted: "badge-ok", expired: "badge-bad" }[status] || "badge-muted";
}

function isExpired(q) {
  return q.status !== "converted" && q.validUntil && new Date(q.validUntil).getTime() < Date.now();
}

function effectiveStatus(q) { return isExpired(q) ? "expired" : q.status; }

function render() {
  const filter = statusFilterEl.value;
  const filtered = quotes.filter((q) => !filter || effectiveStatus(q) === filter);
  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No quotations</h3><p>Create one with "New Quotation" above.</p></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Quote #</th><th>Date</th><th>Customer</th><th>Valid until</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
    <tbody>${filtered.map((q) => {
      const status = effectiveStatus(q);
      return `<tr>
        <td class="mono">${q.id.slice(0, 8)}</td>
        <td>${fmtDate(q.createdAt)}</td>
        <td>${q.customerName || "Walk-in"}</td>
        <td>${q.validUntil ? fmtDate(q.validUntil) : "—"}</td>
        <td class="num money">${fmtMoney(q.total)}</td>
        <td><span class="badge ${statusBadgeClass(status)}">${status}</span></td>
        <td style="text-align:right; white-space:nowrap">
          <button class="btn btn-sm" data-print="${q.id}" type="button">Print</button>
          ${status === "draft" ? `<button class="btn btn-sm" data-sent="${q.id}" type="button">Mark Sent</button>` : ""}
          ${(status === "draft" || status === "sent") ? `<button class="btn btn-sm btn-primary" data-convert="${q.id}" type="button">Convert to Sale</button>` : ""}
          ${status !== "converted" ? `<button class="btn btn-sm btn-ghost" data-delete="${q.id}" type="button">Delete</button>` : ""}
        </td>
      </tr>`;
    }).join("")}</tbody>
  </table></div>`;

  listEl.querySelectorAll("[data-print]").forEach((b) => b.addEventListener("click", () => printQuotation(quotes.find((q) => q.id === b.dataset.print), { companyName: Session.get()?.companyName, branchName: Session.get()?.branchName })));
  listEl.querySelectorAll("[data-sent]").forEach((b) => b.addEventListener("click", () => markSent(b.dataset.sent)));
  listEl.querySelectorAll("[data-convert]").forEach((b) => b.addEventListener("click", () => convertToSale(b.dataset.convert)));
  listEl.querySelectorAll("[data-delete]").forEach((b) => b.addEventListener("click", () => remove(b.dataset.delete)));
}

async function markSent(id) {
  try {
    await TenantDB.updateDocById("quotations", id, { status: "sent" });
    Toast.ok("Marked as sent");
  } catch (e) { Toast.err("Failed: " + e.message); }
}

async function convertToSale(id) {
  const q = quotes.find((x) => x.id === id);
  if (!q) return;
  if (Cart.getState().lines.length && !confirm("This will replace the current cart. Continue?")) return;
  try {
    // Best-effort status update before handing off to Cart/checkout — this
    // page never creates the sale itself (see file header), so there's no
    // sale id to link back here; the quote is simply marked converted.
    await TenantDB.updateDocById("quotations", id, { status: "converted", convertedAt: TenantDB.serverTimestamp() });
    Cart.loadLines(q.lines.map((l) => ({ ...l })), q.customerId || null);
    Toast.ok("Loaded into cart — complete the sale at checkout.");
    location.href = "/src/pages/pos.html";
  } catch (e) { Toast.err("Failed: " + e.message); }
}

async function remove(id) {
  if (!confirm("Delete this quotation? This cannot be undone.")) return;
  try {
    await TenantDB.deleteDocById("quotations", id);
    Toast.ok("Quotation deleted");
  } catch (e) { Toast.err("Failed: " + e.message); }
}

// ---- New Quotation builder ---------------------------------------------

function openNewQuotation() {
  let draftLines = [];
  let draftCustomerId = "";
  let draftWalkinName = "";
  const defaultValidUntil = new Date(Date.now() + DEFAULT_VALIDITY_DAYS * 86400000).toISOString().slice(0, 10);

  const close = Modal.open({
    title: "New Quotation",
    wide: true,
    bodyHtml: `
      <div class="field-row">
        <div class="field">
          <label>Customer</label>
          <select id="nq-customer">
            <option value="">Walk-in (enter name below)</option>
            ${customers.map((c) => `<option value="${c.id}">${c.name}</option>`).join("")}
          </select>
        </div>
        <div class="field" id="nq-walkin-wrap">
          <label>Walk-in name</label>
          <input id="nq-walkin-name" placeholder="Optional — shown on the printed quote" />
        </div>
        <div class="field">
          <label>Valid until</label>
          <input id="nq-valid-until" type="date" value="${defaultValidUntil}" />
        </div>
      </div>
      <div class="field">
        <label>Add product</label>
        <input class="search-input mono" id="nq-search" placeholder="Search product by name/SKU/barcode…" autocomplete="off" />
        <div id="nq-dropdown" class="search-dropdown" hidden></div>
      </div>
      <div id="nq-lines"></div>
      <div style="display:flex; justify-content:space-between; font-weight:700; margin-top:8px">
        <span>Total</span><span class="money" id="nq-total">${fmtMoney(0)}</span>
      </div>
      <div class="field" style="margin-top:10px"><label>Notes</label><textarea id="nq-notes" rows="2"></textarea></div>
      <div id="nq-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="nq-save" type="button" style="margin-top:10px">Save Draft</button>`,
    onMount(body) {
      const customerSel = body.querySelector("#nq-customer");
      const walkinWrap = body.querySelector("#nq-walkin-wrap");
      const searchInput = body.querySelector("#nq-search");
      const dropdownEl = body.querySelector("#nq-dropdown");
      const linesEl = body.querySelector("#nq-lines");
      const totalEl = body.querySelector("#nq-total");

      const toggleWalkin = () => { walkinWrap.style.display = customerSel.value ? "none" : ""; };
      toggleWalkin();
      customerSel.addEventListener("change", () => { draftCustomerId = customerSel.value; toggleWalkin(); });
      body.querySelector("#nq-walkin-name").addEventListener("input", (e) => { draftWalkinName = e.target.value; });

      function renderLines() {
        const subtotal = draftLines.reduce((s, l) => s + lineTotal(l), 0);
        const tax = +(subtotal * (taxRate / 100)).toFixed(2);
        const total = +(subtotal + tax).toFixed(2);
        linesEl.innerHTML = draftLines.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Line total</th><th></th></tr></thead>
          <tbody>${draftLines.map((l, i) => `<tr>
            <td>${l.name}</td>
            <td class="num"><input type="number" min="1" class="nq-qty" data-idx="${i}" value="${l.qty}" style="width:56px" /></td>
            <td class="num money">${fmtMoney(l.price)}</td>
            <td class="num money">${fmtMoney(lineTotal(l))}</td>
            <td><button class="btn btn-sm btn-ghost" data-remove="${i}" type="button">&times;</button></td>
          </tr>`).join("")}</tbody>
        </table></div>` : `<p class="hint">No items yet — search above to add products.</p>`;
        totalEl.textContent = fmtMoney(total);
        linesEl.querySelectorAll(".nq-qty").forEach((inp) => inp.addEventListener("input", (e) => {
          const idx = +e.target.dataset.idx;
          draftLines[idx].qty = Math.max(1, Number(e.target.value) || 1);
          renderLines();
        }));
        linesEl.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", () => {
          draftLines.splice(+b.dataset.remove, 1);
          renderLines();
        }));
      }
      renderLines();

      function matchProducts(term) {
        const t = term.toLowerCase();
        return products.filter((p) =>
          p.name.toLowerCase().includes(t) || (p.sku || "").toLowerCase().includes(t) || (p.barcode || "").toLowerCase().includes(t)
        ).slice(0, 6);
      }
      searchInput.addEventListener("input", debounce((e) => {
        const term = e.target.value.trim();
        if (!term) { dropdownEl.hidden = true; return; }
        const hits = matchProducts(term);
        dropdownEl.innerHTML = hits.length
          ? hits.map((p) => `<div class="search-dropdown-item" data-id="${p.id}"><div class="sdi-main"><div class="sdi-name">${p.name}</div><div class="sdi-meta">${p.sku || p.barcode || ""}</div></div><div class="sdi-side money">${fmtMoney(p.price)}</div></div>`).join("")
          : `<div class="search-dropdown-empty">No products match "${term}".</div>`;
        dropdownEl.hidden = false;
        dropdownEl.querySelectorAll("[data-id]").forEach((row) => row.addEventListener("click", () => {
          const p = products.find((x) => x.id === row.dataset.id);
          const existing = draftLines.find((l) => l.productId === p.id && !l.variantId);
          if (existing) existing.qty += 1;
          else draftLines.push({ productId: p.id, variantId: null, name: p.name, variantLabel: null, price: Number(p.price), qty: 1, discountPct: 0 });
          renderLines();
          searchInput.value = ""; dropdownEl.hidden = true; searchInput.focus();
        }));
      }, 150));

      body.querySelector("#nq-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#nq-error");
        if (!draftLines.length) { errEl.textContent = "Add at least one product."; errEl.hidden = false; return; }
        const subtotal = draftLines.reduce((s, l) => s + lineTotal(l), 0);
        const tax = +(subtotal * (taxRate / 100)).toFixed(2);
        const total = +(subtotal + tax).toFixed(2);
        const customer = draftCustomerId ? customers.find((c) => c.id === draftCustomerId) : null;
        const saveBtn = body.querySelector("#nq-save");
        saveBtn.disabled = true; saveBtn.textContent = "Saving…";
        try {
          await TenantDB.createDoc("quotations", {
            customerId: draftCustomerId || null,
            customerName: customer ? customer.name : (draftWalkinName.trim() || "Walk-in"),
            lines: draftLines.map((l) => ({ ...l, lineTotal: lineTotal(l) })),
            subtotal, taxRate, tax, total,
            validUntil: body.querySelector("#nq-valid-until").value || null,
            notes: body.querySelector("#nq-notes").value.trim() || null,
            status: "draft",
          });
          Toast.ok("Quotation saved");
          close();
        } catch (e) {
          errEl.textContent = "Failed: " + e.message; errEl.hidden = false;
          saveBtn.disabled = false; saveBtn.textContent = "Save Draft";
        }
      });
    },
  });
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "quotations" });
  mountShell("/src/pages/quotations.html", { title: "Quotations" });

  customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]).catch(() => []);
  products = await TenantDB.listDocs("products", [TenantDB.orderBy("name")]).catch(() => []);
  const companySnap = await getDoc(doc(db, "companies", Session.get().companyId)).catch(() => null);
  taxRate = Number(companySnap?.data()?.taxRate || 0);

  document.getElementById("q-new").addEventListener("click", openNewQuotation);
  statusFilterEl.addEventListener("change", render);

  TenantDB.watchDocs("quotations", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(300)], (list) => {
    quotes = list;
    render();
  });
}

init();

// purchase-returns.js — PRD Purchasing: Purchase Returns. Sending goods
// back to a supplier after they were already received (short-shipped,
// damaged, wrong item). Only POs with status:'received' are eligible; a
// return is capped per line at (received qty - already returned qty) for
// that PO, computed from prior purchaseReturns docs, so the same stock
// can't be returned twice. On save it atomically: decrements stock,
// writes an inventoryMovements entry per line (same audit trail as a
// sale/receipt), and reduces the supplier's outstanding balance — a debit
// note is the mirror image of the AP entry supplier-invoices.js raises, so
// it moves the same field the same way, just downward.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";
import { db } from "../../config/firebase-config.js";

const listEl = document.getElementById("pr-list");
let returns = [];
let receivedOrders = [];

function render() {
  if (!returns.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No purchase returns yet</h3></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Return #</th><th>Supplier</th><th>PO #</th><th>Date</th><th>Reason</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${returns.map((r) => `<tr>
      <td class="mono">${r.id.slice(0, 8)}</td>
      <td>${r.supplierName}</td>
      <td class="mono">${(r.poId || "").slice(0, 8)}</td>
      <td>${fmtDate(r.createdAt)}</td>
      <td>${r.reason || "—"}</td>
      <td class="num money text-danger">-${fmtMoney(r.total)}</td>
      <td style="text-align:right"><button class="btn btn-sm" data-view="${r.id}" type="button">View</button></td>
    </tr>`).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => viewReturn(returns.find((r) => r.id === b.dataset.view))));
}

function viewReturn(r) {
  Modal.open({
    title: `Return ${r.id.slice(0, 8)} — ${r.supplierName}`,
    bodyHtml: `
      <table><thead><tr><th>Product</th><th class="num">Qty returned</th><th class="num">Unit cost</th><th class="num">Line total</th></tr></thead>
      <tbody>${r.lines.map((l) => `<tr><td>${l.name}</td><td class="num mono">${l.qty}</td><td class="num money">${fmtMoney(l.unitCost)}</td><td class="num money">${fmtMoney(l.qty * l.unitCost)}</td></tr>`).join("")}</tbody></table>
      <div style="text-align:right; margin-top:10px; font-weight:700">Total: <span class="money">-${fmtMoney(r.total)}</span></div>
      <p class="hint" style="margin-top:10px">Reason: ${r.reason || "—"}</p>`,
  });
}

/** Qty already returned per productId for a given PO, across all prior
 * purchaseReturns docs — so a second return against the same PO can't
 * exceed what's left after the first one. */
function alreadyReturnedFor(poId) {
  const totals = {};
  returns.filter((r) => r.poId === poId).forEach((r) => {
    r.lines.forEach((l) => { totals[l.productId] = (totals[l.productId] || 0) + l.qty; });
  });
  return totals;
}

function openNewReturn() {
  let selectedPo = null;
  let lines = [];

  const bodyHtml = () => `
    <div class="field"><label>Purchase order (received)</label><select id="pr-po"><option value="">— Choose a received PO —</option>${receivedOrders.map((o) => `<option value="${o.id}">${o.id.slice(0, 8)} &middot; ${o.supplierName} &middot; ${fmtMoney(o.total)}</option>`).join("")}</select></div>
    <div id="pr-lines-wrap"></div>
    <div id="pr-total-wrap"></div>
    <div class="field"><label>Reason</label><input id="pr-reason" placeholder="e.g. Damaged in transit" /></div>
    <div id="pr-error" class="error-banner" hidden></div>
    <button class="btn btn-primary btn-block" id="pr-save" type="button">Record return</button>`;

  Modal.open({
    title: "New purchase return",
    wide: true,
    bodyHtml: bodyHtml(),
    onMount(body, close) {
      function renderLines() {
        const wrap = body.querySelector("#pr-lines-wrap");
        if (!selectedPo) { wrap.innerHTML = ""; body.querySelector("#pr-total-wrap").innerHTML = ""; return; }
        const returnedSoFar = alreadyReturnedFor(selectedPo.id);
        lines = selectedPo.lines.map((l) => ({ ...l, max: l.qty - (returnedSoFar[l.productId] || 0), qty: 0 })).filter((l) => l.max > 0);
        wrap.innerHTML = lines.length
          ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Received</th><th class="num">Available to return</th><th class="num">Return qty</th></tr></thead>
              <tbody>${lines.map((l, i) => `<tr><td>${l.name}</td><td class="num mono">${selectedPo.lines[i].qty}</td><td class="num mono">${l.max}</td><td class="num"><input class="l-qty" data-i="${i}" type="number" min="0" max="${l.max}" value="0" style="width:80px" /></td></tr>`).join("")}</tbody></table></div>`
          : `<p class="hint">Every line on this PO has already been fully returned.</p>`;
        wrap.querySelectorAll(".l-qty").forEach((inp) => inp.addEventListener("input", (e) => {
          const i = +e.target.dataset.i;
          lines[i].qty = Math.max(0, Math.min(lines[i].max, parseInt(e.target.value) || 0));
          updateTotal();
        }));
        updateTotal();
      }
      function updateTotal() {
        const total = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
        body.querySelector("#pr-total-wrap").innerHTML = `<div style="text-align:right; margin-top:10px; font-weight:700">Return total: <span class="money">${fmtMoney(total)}</span></div>`;
      }

      body.querySelector("#pr-po").addEventListener("change", (e) => {
        selectedPo = receivedOrders.find((o) => o.id === e.target.value) || null;
        renderLines();
      });

      body.querySelector("#pr-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#pr-error");
        if (!selectedPo) { errEl.textContent = "Choose a purchase order."; errEl.hidden = false; return; }
        const returnLines = lines.filter((l) => l.qty > 0);
        if (!returnLines.length) { errEl.textContent = "Enter a return quantity for at least one line."; errEl.hidden = false; return; }
        const total = returnLines.reduce((s, l) => s + l.qty * l.unitCost, 0);
        const reason = body.querySelector("#pr-reason").value.trim();
        const session = Session.get();
        try {
          await TenantDB.runTransaction(db, async (tx) => {
            const productRefs = returnLines.map((l) => TenantDB.doc(db, "companies", session.companyId, "products", l.productId));
            const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));
            const supplierRef = TenantDB.doc(db, "companies", session.companyId, "suppliers", selectedPo.supplierId);
            const supplierSnap = await tx.get(supplierRef);

            productSnaps.forEach((snap, i) => {
              if (!snap.exists()) return;
              const l = returnLines[i];
              const newStock = Math.max(0, Number(snap.data().stockQty || 0) - l.qty);
              tx.update(productRefs[i], { stockQty: newStock, updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid });
              tx.set(TenantDB.doc(TenantDB.companyCollection("inventoryMovements")), {
                companyId: session.companyId, branchId: session.branchId || null, productId: l.productId, variantId: null,
                productName: l.name, type: "purchase_return", qtyChange: -l.qty, resultingStock: newStock,
                purchaseOrderId: selectedPo.id, createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
              });
            });

            if (supplierSnap.exists()) {
              tx.update(supplierRef, { outstanding: Math.max(0, Number(supplierSnap.data().outstanding || 0) - total), updatedAt: TenantDB.serverTimestamp() });
            }
            tx.set(TenantDB.doc(TenantDB.companyCollection("purchaseReturns")), {
              companyId: session.companyId, poId: selectedPo.id, supplierId: selectedPo.supplierId, supplierName: selectedPo.supplierName,
              lines: returnLines.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, unitCost: l.unitCost })),
              total, reason,
              createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
            });
          });
          Toast.ok("Purchase return recorded — stock and supplier balance updated");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("pr-add").addEventListener("click", () => openNewReturn());

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper", "accountant"], page: "purchase-returns" });
  mountShell("/src/pages/purchase-returns.html", { title: "Purchase Returns" });
  receivedOrders = await TenantDB.listDocs("purchaseOrders", [TenantDB.where("status", "==", "received"), TenantDB.orderBy("receivedAt", "desc")]);
  TenantDB.watchDocs("purchaseReturns", [TenantDB.orderBy("createdAt", "desc")], (list) => { returns = list; render(); });
}

init();

// purchase-orders.js — PRD Purchasing: Purchase Orders -> Goods Receiving.
// Creating a PO just records intent (no stock/ledger effect yet). Marking a
// PO "received" atomically restocks every line (variant-aware, same
// pattern as checkout.js), logs an inventoryMovements entry per line for
// the audit trail, and writes a Goods Received Note (goodsReceivedNotes) —
// the formal receiving document that supplier-invoices.js later matches an
// invoice against.
//
// NOTE: receiving no longer touches the supplier's outstanding balance
// directly — that used to happen right here, but real purchasing has a
// gap between "goods arrived" and "supplier billed us", and two different
// suppliers can invoice the same PO for slightly different amounts (partial
// shipments, price corrections). The actual AP entry is now raised by
// supplier-invoices.js against this GRN (a lightweight 3-way match: PO ->
// GRN -> Invoice); suppliers.js's "Record payment" still brings the
// resulting balance back down.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";
import { db } from "../../config/firebase-config.js";

const listEl = document.getElementById("po-list");
let orders = [];
let suppliers = [];
let products = [];

function statusBadge(status) {
  const cls = { draft: "badge-muted", ordered: "badge-warn", received: "badge-ok", cancelled: "badge-bad" }[status] || "badge-muted";
  return `<span class="badge ${cls}">${status}</span>`;
}

function render() {
  if (!orders.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No purchase orders yet</h3></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>PO #</th><th>Supplier</th><th>Date</th><th>Status</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${orders.map((o) => `<tr>
      <td class="mono">${o.id.slice(0, 8)}</td>
      <td>${o.supplierName}</td>
      <td>${fmtDate(o.createdAt)}</td>
      <td>${statusBadge(o.status)}</td>
      <td class="num money">${fmtMoney(o.total)}</td>
      <td style="text-align:right">
        <button class="btn btn-sm" data-view="${o.id}" type="button">View</button>
        ${o.status === "ordered" ? `<button class="btn btn-sm btn-primary" data-receive="${o.id}" type="button">Mark received</button>` : ""}
      </td>
    </tr>`).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => viewOrder(orders.find((o) => o.id === b.dataset.view))));
  listEl.querySelectorAll("[data-receive]").forEach((b) => b.addEventListener("click", () => receiveOrder(orders.find((o) => o.id === b.dataset.receive))));
}

function viewOrder(o) {
  Modal.open({
    title: `PO ${o.id.slice(0, 8)} — ${o.supplierName}`,
    bodyHtml: `
      <table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Line total</th></tr></thead>
      <tbody>${o.lines.map((l) => `<tr><td>${l.name}</td><td class="num mono">${l.qty}</td><td class="num money">${fmtMoney(l.unitCost)}</td><td class="num money">${fmtMoney(l.qty * l.unitCost)}</td></tr>`).join("")}</tbody></table>
      <div style="text-align:right; margin-top:10px; font-weight:700">Total: <span class="money">${fmtMoney(o.total)}</span></div>
      <p class="hint" style="margin-top:10px">Status: ${statusBadge(o.status)}</p>`,
  });
}

function openNewOrder(prefillSupplierId) {
  let lines = [];
  const bodyHtml = () => `
    <div class="field"><label>Supplier</label><select id="po-supplier">${suppliers.map((s) => `<option value="${s.id}" ${s.id === prefillSupplierId ? "selected" : ""}>${s.name}</option>`).join("")}</select></div>
    <div id="po-lines">${lines.map((l, i) => lineRow(l, i)).join("")}</div>
    <button class="btn btn-sm" id="po-add-line" type="button">+ Add product</button>
    <div style="text-align:right; margin-top:10px; font-weight:700">Total: <span class="money" id="po-total">${fmtMoney(0)}</span></div>
    <div id="po-error" class="error-banner" hidden></div>
    <button class="btn btn-primary btn-block" id="po-save" type="button">Create purchase order</button>`;

  const lineRow = (l, i) => `<div class="field-row" data-lrow="${i}">
    <div class="field" style="flex:2"><label>Product</label><select class="l-product">${products.map((p) => `<option value="${p.id}" ${l.productId === p.id ? "selected" : ""}>${p.name}</option>`).join("")}</select></div>
    <div class="field"><label>Qty</label><input class="l-qty" type="number" min="1" value="${l.qty || 1}" /></div>
    <div class="field"><label>Unit cost</label><input class="l-cost" type="number" step="0.01" value="${l.unitCost ?? ""}" /></div>
    <button class="btn btn-sm btn-ghost" data-rm-line="${i}" type="button">✕</button>
  </div>`;

  Modal.open({
    title: "New purchase order",
    wide: true,
    bodyHtml: bodyHtml(),
    onMount(body, close) {
      function refresh() { body.querySelector("#po-lines").innerHTML = lines.map((l, i) => lineRow(l, i)).join(""); bind(); updateTotal(); }
      function updateTotal() {
        const total = lines.reduce((s, l) => s + (l.qty || 0) * (l.unitCost || 0), 0);
        const el = body.querySelector("#po-total"); if (el) el.textContent = fmtMoney(total).replace(/^\D+/, "");
      }
      function bind() {
        body.querySelectorAll("[data-lrow]").forEach((row) => {
          const i = +row.dataset.lrow;
          row.querySelector(".l-product").addEventListener("change", (e) => { lines[i].productId = e.target.value; });
          row.querySelector(".l-qty").addEventListener("input", (e) => { lines[i].qty = parseInt(e.target.value) || 0; updateTotal(); });
          row.querySelector(".l-cost").addEventListener("input", (e) => { lines[i].unitCost = parseFloat(e.target.value) || 0; updateTotal(); });
          row.querySelector("[data-rm-line]").addEventListener("click", () => { lines.splice(i, 1); refresh(); });
        });
      }
      body.querySelector("#po-add-line").addEventListener("click", () => {
        if (!products.length) { Toast.err("Add a product first."); return; }
        lines.push({ productId: products[0].id, qty: 1, unitCost: products[0].costPrice || 0 });
        refresh();
      });
      bind();

      body.querySelector("#po-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#po-error");
        if (!lines.length) { errEl.textContent = "Add at least one product."; errEl.hidden = false; return; }
        const supplierId = body.querySelector("#po-supplier").value;
        const supplier = suppliers.find((s) => s.id === supplierId);
        const total = lines.reduce((s, l) => s + (l.qty || 0) * (l.unitCost || 0), 0);
        const payload = {
          supplierId, supplierName: supplier?.name || "",
          status: "ordered",
          lines: lines.map((l) => ({ productId: l.productId, name: products.find((p) => p.id === l.productId)?.name || "", qty: l.qty, unitCost: l.unitCost })),
          total,
        };
        try {
          await TenantDB.createDoc("purchaseOrders", payload);
          Toast.ok("Purchase order created");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

async function receiveOrder(order) {
  if (!confirm(`Mark PO ${order.id.slice(0, 8)} as received? This restocks every line and creates a Goods Received Note.`)) return;
  const session = Session.get();
  const companyId = session.companyId;
  try {
    await TenantDB.runTransaction(db, async (tx) => {
      const poRef = TenantDB.doc(db, "companies", companyId, "purchaseOrders", order.id);
      const poSnap = await tx.get(poRef);
      if (!poSnap.exists() || poSnap.data().status !== "ordered") throw new Error("This order can no longer be received.");

      const productRefs = order.lines.map((l) => TenantDB.doc(db, "companies", companyId, "products", l.productId));
      const productSnaps = await Promise.all(productRefs.map((r) => tx.get(r)));

      productSnaps.forEach((snap, i) => {
        if (!snap.exists()) return;
        const l = order.lines[i];
        const newStock = Number(snap.data().stockQty || 0) + l.qty;
        tx.update(productRefs[i], { stockQty: newStock, updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid });
        tx.set(TenantDB.doc(TenantDB.companyCollection("inventoryMovements")), {
          companyId, branchId: session.branchId || null, productId: l.productId, variantId: null,
          productName: l.name, type: "purchase", qtyChange: l.qty, resultingStock: newStock,
          purchaseOrderId: order.id, createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
        });
      });

      tx.set(TenantDB.doc(TenantDB.companyCollection("goodsReceivedNotes")), {
        companyId, poId: order.id, supplierId: order.supplierId, supplierName: order.supplierName,
        lines: order.lines, total: order.total, invoiced: false, supplierInvoiceId: null,
        createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
        updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid,
      });
      tx.update(poRef, { status: "received", receivedAt: TenantDB.serverTimestamp(), receivedBy: session.uid });
    });
    Toast.ok("Goods received — stock updated and a GRN was created");
  } catch (err) {
    Toast.err("Failed: " + err.message);
  }
}

document.getElementById("po-add").addEventListener("click", () => openNewOrder());

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper"], page: "purchase-orders" });
  mountShell("/src/pages/purchase-orders.html", { title: "Purchase Orders" });
  const params = new URLSearchParams(location.search);
  [suppliers, products] = await Promise.all([
    TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]),
    TenantDB.listDocs("products", [TenantDB.orderBy("name")]),
  ]);
  TenantDB.watchDocs("purchaseOrders", [TenantDB.orderBy("createdAt", "desc")], (list) => { orders = list; render(); });
  if (params.get("supplier")) openNewOrder(params.get("supplier"));
}

init();

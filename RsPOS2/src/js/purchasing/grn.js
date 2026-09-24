// grn.js — Goods Received Notes. Read-only: a GRN is created automatically
// by purchase-orders.js's receiveOrder() and only ever patched (the
// invoiced/supplierInvoiceId fields) by supplier-invoices.js when an
// invoice is matched against it. This page is purely the audit trail of
// "what physically came in the door and when" — the financial event
// against it lives in Supplier Invoices.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { Modal, fmtMoney, fmtDate } from "../core/ui.js";

const listEl = document.getElementById("grn-list");
let grns = [];

function render() {
  if (!grns.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No goods received yet</h3><p class="hint">Receive a Purchase Order to create one.</p></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>GRN #</th><th>Supplier</th><th>PO #</th><th>Received</th><th class="num">Total</th><th>Invoiced</th><th></th></tr></thead>
    <tbody>${grns.map((g) => `<tr>
      <td class="mono">${g.id.slice(0, 8)}</td>
      <td>${g.supplierName}</td>
      <td class="mono">${(g.poId || "").slice(0, 8)}</td>
      <td>${fmtDate(g.createdAt)}</td>
      <td class="num money">${fmtMoney(g.total)}</td>
      <td>${g.invoiced ? `<span class="badge badge-ok">Invoiced</span>` : `<span class="badge badge-warn">Not invoiced</span>`}</td>
      <td style="text-align:right">
        <button class="btn btn-sm" data-view="${g.id}" type="button">View</button>
        ${!g.invoiced ? `<a class="btn btn-sm btn-primary" href="/src/pages/supplier-invoices.html?grn=${g.id}">Raise invoice</a>` : ""}
      </td>
    </tr>`).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => viewGrn(grns.find((g) => g.id === b.dataset.view))));
}

function viewGrn(g) {
  Modal.open({
    title: `GRN ${g.id.slice(0, 8)} — ${g.supplierName}`,
    bodyHtml: `
      <table><thead><tr><th>Product</th><th class="num">Qty received</th><th class="num">Unit cost</th><th class="num">Line total</th></tr></thead>
      <tbody>${g.lines.map((l) => `<tr><td>${l.name}</td><td class="num mono">${l.qty}</td><td class="num money">${fmtMoney(l.unitCost)}</td><td class="num money">${fmtMoney(l.qty * l.unitCost)}</td></tr>`).join("")}</tbody></table>
      <div style="text-align:right; margin-top:10px; font-weight:700">Total: <span class="money">${fmtMoney(g.total)}</span></div>
      <p class="hint" style="margin-top:10px">Linked PO: ${(g.poId || "").slice(0, 8)} &middot; Received ${fmtDate(g.createdAt)}</p>`,
  });
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper", "accountant", "auditor"], page: "grn" });
  mountShell("/src/pages/grn.html", { title: "Goods Received Notes" });
  TenantDB.watchDocs("goodsReceivedNotes", [TenantDB.orderBy("createdAt", "desc")], (list) => { grns = list; render(); });
}

init();

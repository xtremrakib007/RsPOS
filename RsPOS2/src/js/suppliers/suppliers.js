// suppliers.js — PRD "Supplier Module": Outstanding Payments, Purchase
// History. (The full statement view — every invoice/payment/return in one
// running-balance table — lives in accounting/supplier-ledger.js.)
// Outstanding balance is maintained elsewhere, never hand-edited here:
// supplier-invoices.js increments it when an AP invoice is raised against a
// received PO/GRN, purchase-returns.js decrements it for goods sent back,
// and this page's own "Record payment" decrements it for money paid out —
// a purchase-history link jumps straight to this supplier's filtered PO
// list.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";

const tbody = document.getElementById("suppliers-tbody");
let suppliers = [];

function render() {
  if (!suppliers.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><h3>No suppliers yet</h3></div></td></tr>`;
    return;
  }
  tbody.innerHTML = suppliers.map((s) => `<tr>
    <td>${s.name}</td><td class="mono">${s.phone || ""}</td><td>${s.terms || ""}</td>
    <td class="num money ${Number(s.outstanding) > 0 ? "text-danger" : ""}">${fmtMoney(s.outstanding || 0)}</td>
    <td style="text-align:right; white-space:nowrap">
      <a class="btn btn-sm" href="/src/pages/purchase-orders.html?supplier=${s.id}">New PO</a>
      <a class="btn btn-sm" href="/src/pages/supplier-invoices.html?supplier=${s.id}">New invoice</a>
      ${Number(s.outstanding) > 0 ? `<button class="btn btn-sm" data-pay="${s.id}" type="button">Record payment</button>` : ""}
      <button class="btn btn-sm" data-edit="${s.id}" type="button">Edit</button>
      <button class="btn btn-sm btn-ghost" data-del="${s.id}" type="button">Delete</button>
    </td>
  </tr>`).join("");

  tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openEditor(suppliers.find((s) => s.id === b.dataset.edit))));
  tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const s = suppliers.find((x) => x.id === b.dataset.del);
    if (!confirm(`Delete supplier "${s.name}"?`)) return;
    await TenantDB.deleteDocById("suppliers", s.id).then(() => Toast.ok("Supplier deleted")).catch((e) => Toast.err("Delete failed: " + e.message));
  }));
  tbody.querySelectorAll("[data-pay]").forEach((b) => b.addEventListener("click", () => openPayment(suppliers.find((s) => s.id === b.dataset.pay))));
}

function openEditor(supplier) {
  const isNew = !supplier;
  Modal.open({
    title: isNew ? "Add supplier" : `Edit ${supplier.name}`,
    bodyHtml: `
      <div class="field"><label>Company name</label><input id="se-name" value="${supplier?.name || ""}" /></div>
      <div class="field-row">
        <div class="field"><label>Phone</label><input id="se-phone" value="${supplier?.phone || ""}" /></div>
        <div class="field"><label>Email</label><input id="se-email" value="${supplier?.email || ""}" /></div>
      </div>
      <div class="field"><label>Payment terms</label><input id="se-terms" value="${supplier?.terms || "Net 30"}" /></div>
      <div id="se-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="se-save" type="button">${isNew ? "Create" : "Save"}</button>`,
    onMount(body, close) {
      body.querySelector("#se-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#se-error");
        const payload = {
          name: body.querySelector("#se-name").value.trim(),
          phone: body.querySelector("#se-phone").value.trim(),
          email: body.querySelector("#se-email").value.trim(),
          terms: body.querySelector("#se-terms").value.trim(),
        };
        if (!payload.name) { errEl.textContent = "Company name is required."; errEl.hidden = false; return; }
        try {
          if (supplier) await TenantDB.updateDocById("suppliers", supplier.id, payload);
          else await TenantDB.createDoc("suppliers", { ...payload, outstanding: 0 });
          Toast.ok(`Supplier ${isNew ? "added" : "updated"}`);
          close();
        } catch (err) {
          errEl.textContent = "Save failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

function openPayment(supplier) {
  Modal.open({
    title: `Record payment — ${supplier.name}`,
    bodyHtml: `
      <p class="hint">Current outstanding: <strong class="money">${fmtMoney(supplier.outstanding || 0)}</strong></p>
      <div class="field"><label>Payment amount</label><input id="pay-amount" type="number" step="0.01" max="${supplier.outstanding}" /></div>
      <div id="pay-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="pay-save" type="button">Record payment</button>`,
    onMount(body, close) {
      body.querySelector("#pay-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#pay-error");
        const amount = Number(body.querySelector("#pay-amount").value || 0);
        if (!(amount > 0)) { errEl.textContent = "Enter a payment amount greater than zero."; errEl.hidden = false; return; }
        try {
          await TenantDB.updateDocById("suppliers", supplier.id, { outstanding: Math.max(0, Number(supplier.outstanding || 0) - amount) });
          await TenantDB.createDoc("supplierPayments", { supplierId: supplier.id, supplierName: supplier.name, amount });
          Toast.ok("Payment recorded");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("sm-add").addEventListener("click", () => openEditor(null));

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper", "accountant"], page: "suppliers" });
  mountShell("/src/pages/suppliers.html", { title: "Suppliers" });
  TenantDB.watchDocs("suppliers", [TenantDB.orderBy("name")], (list) => {
    suppliers = list;
    render();
  });
}

init();

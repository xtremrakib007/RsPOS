// supplier-invoices.js — the actual accounts-payable event. A Purchase
// Order records intent and a GRN records what physically arrived; neither
// touches the supplier ledger. Raising an invoice here is what does — it's
// the 3-way match's third leg (PO -> GRN -> Invoice), matching the real
// gap between goods arriving and the supplier actually billing for them
// (and letting an invoice differ slightly from the PO/GRN total, e.g. a
// price correction or partial billing, without that discrepancy ever
// having silently lived on the supplier's balance before anyone saw a
// bill). "Mark as paid" here is a reconciliation flag only, for matching a
// specific invoice against later payments — it does not itself move
// suppliers.outstanding; only suppliers.js's "Record payment" and this
// invoice's own creation do that, so the balance is never touched twice
// for the same money.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate } from "../core/ui.js";
import { db } from "../../config/firebase-config.js";

const listEl = document.getElementById("si-list");
let invoices = [];
let suppliers = [];
let grns = [];

function statusBadge(status) {
  return status === "paid" ? `<span class="badge badge-ok">Paid</span>` : `<span class="badge badge-warn">Unpaid</span>`;
}

function render() {
  if (!invoices.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No supplier invoices yet</h3></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Invoice #</th><th>Supplier</th><th>Invoice date</th><th>Due date</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead>
    <tbody>${invoices.map((inv) => `<tr>
      <td class="mono">${inv.invoiceNo || inv.id.slice(0, 8)}</td>
      <td>${inv.supplierName}</td>
      <td>${inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString() : "—"}</td>
      <td>${inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : "—"}</td>
      <td class="num money">${fmtMoney(inv.amount)}</td>
      <td>${statusBadge(inv.status)}</td>
      <td style="text-align:right">
        ${inv.status !== "paid" ? `<button class="btn btn-sm" data-mark="${inv.id}" type="button">Mark paid</button>` : ""}
      </td>
    </tr>`).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-mark]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await TenantDB.updateDocById("supplierInvoices", b.dataset.mark, { status: "paid" });
      Toast.ok("Invoice marked paid");
    } catch (err) {
      Toast.err("Failed: " + err.message);
    }
  }));
}

function openNewInvoice(prefillSupplierId, prefillGrnId) {
  const bodyHtml = () => {
    const unInvoicedGrns = grns.filter((g) => !g.invoiced && (!prefillSupplierId || g.supplierId === prefillSupplierId));
    return `
    <div class="field"><label>Supplier</label><select id="si-supplier">${suppliers.map((s) => `<option value="${s.id}" ${s.id === prefillSupplierId ? "selected" : ""}>${s.name}</option>`).join("")}</select></div>
    <div class="field"><label>Match to GRN (optional)</label><select id="si-grn"><option value="">— No GRN match —</option>${unInvoicedGrns.map((g) => `<option value="${g.id}" data-amount="${g.total}" ${g.id === prefillGrnId ? "selected" : ""}>${g.id.slice(0, 8)} &middot; ${fmtMoney(g.total)}</option>`).join("")}</select></div>
    <div class="field-row">
      <div class="field"><label>Invoice #</label><input id="si-number" placeholder="Supplier's invoice number" /></div>
      <div class="field"><label>Amount</label><input id="si-amount" type="number" step="0.01" value="${prefillGrnId ? (grns.find((g) => g.id === prefillGrnId)?.total ?? "") : ""}" /></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Invoice date</label><input id="si-date" type="date" value="${new Date().toISOString().slice(0, 10)}" /></div>
      <div class="field"><label>Due date</label><input id="si-due" type="date" /></div>
    </div>
    <div id="si-error" class="error-banner" hidden></div>
    <button class="btn btn-primary btn-block" id="si-save" type="button">Record invoice</button>`;
  };

  Modal.open({
    title: "New supplier invoice",
    bodyHtml: bodyHtml(),
    onMount(body, close) {
      body.querySelector("#si-grn").addEventListener("change", (e) => {
        const amt = e.target.selectedOptions[0]?.dataset.amount;
        if (amt) body.querySelector("#si-amount").value = amt;
      });
      body.querySelector("#si-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#si-error");
        const supplierId = body.querySelector("#si-supplier").value;
        const supplier = suppliers.find((s) => s.id === supplierId);
        const grnId = body.querySelector("#si-grn").value || null;
        const amount = Number(body.querySelector("#si-amount").value || 0);
        const invoiceNo = body.querySelector("#si-number").value.trim();
        const invoiceDate = body.querySelector("#si-date").value || null;
        const dueDate = body.querySelector("#si-due").value || null;
        if (!supplier) { errEl.textContent = "Choose a supplier."; errEl.hidden = false; return; }
        if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than zero."; errEl.hidden = false; return; }
        const session = Session.get();
        try {
          await TenantDB.runTransaction(db, async (tx) => {
            const supplierRef = TenantDB.doc(db, "companies", session.companyId, "suppliers", supplierId);
            const supplierSnap = await tx.get(supplierRef);
            if (!supplierSnap.exists()) throw new Error("Supplier no longer exists.");
            let grnRef = null, grnSnap = null;
            if (grnId) {
              grnRef = TenantDB.doc(db, "companies", session.companyId, "goodsReceivedNotes", grnId);
              grnSnap = await tx.get(grnRef);
              if (grnSnap.exists() && grnSnap.data().invoiced) throw new Error("That GRN has already been invoiced.");
            }
            const invoiceRef = TenantDB.doc(TenantDB.companyCollection("supplierInvoices"));
            tx.set(invoiceRef, {
              companyId: session.companyId, supplierId, supplierName: supplier.name,
              grnId, poId: grnSnap?.data()?.poId || null,
              invoiceNo, invoiceDate, dueDate, amount, status: "unpaid",
              createdAt: TenantDB.serverTimestamp(), createdBy: session.uid,
              updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid,
            });
            tx.update(supplierRef, { outstanding: Number(supplierSnap.data().outstanding || 0) + amount, updatedAt: TenantDB.serverTimestamp() });
            if (grnRef) tx.update(grnRef, { invoiced: true, supplierInvoiceId: invoiceRef.id, updatedAt: TenantDB.serverTimestamp(), updatedBy: session.uid });
          });
          Toast.ok("Supplier invoice recorded — outstanding balance updated");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("si-add").addEventListener("click", () => openNewInvoice());

async function init() {
  await requireAuth({ roles: ["owner", "manager", "accountant"], page: "supplier-invoices" });
  mountShell("/src/pages/supplier-invoices.html", { title: "Supplier Invoices" });
  const params = new URLSearchParams(location.search);
  [suppliers, grns] = await Promise.all([
    TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]),
    TenantDB.listDocs("goodsReceivedNotes", [TenantDB.orderBy("createdAt", "desc")]),
  ]);
  TenantDB.watchDocs("supplierInvoices", [TenantDB.orderBy("createdAt", "desc")], (list) => { invoices = list; render(); });
  if (params.get("grn")) {
    const grn = grns.find((g) => g.id === params.get("grn"));
    openNewInvoice(grn?.supplierId, params.get("grn"));
  } else if (params.get("supplier")) {
    openNewInvoice(params.get("supplier"));
  }
}

init();

// order-history.js — the general sales ledger (distinct from a single
// customer's purchase history in customers.js, which filters this same
// `sales` collection down to one customerId).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Modal, Toast, fmtMoney, fmtDate } from "../core/ui.js";
import { printReceipt, sendWhatsAppReceipt } from "../lib/print.js";

let sales = [];
const listEl = document.getElementById("oh-list");
const statusEl = document.getElementById("oh-status");
const searchEl = document.getElementById("oh-search");

function render() {
  const status = statusEl.value;
  const term = (searchEl.value || "").toLowerCase().trim();
  const filtered = sales.filter((s) => (!status || s.status === status) && (!term || s.id.toLowerCase().includes(term)));
  listEl.innerHTML = filtered.length
    ? `<div class="table-wrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Cashier</th><th>Payment</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
        ${filtered.slice(0, 200).map((s) => `<tr>
          <td class="mono">${s.id.slice(0, 8)}</td><td>${fmtDate(s.createdAt)}</td><td>${s.cashierName || ""}</td><td>${(s.paymentMethod || "").toUpperCase()}</td>
          <td class="num money">${fmtMoney(s.total)}</td><td><span class="badge ${s.status === "completed" ? "badge-ok" : "badge-bad"}">${s.status}</span></td>
          <td style="text-align:right"><button class="btn btn-sm" data-view="${s.id}" type="button">View</button></td>
        </tr>`).join("")}
      </tbody></table></div>`
    : `<div class="empty-state"><h3>No orders match</h3></div>`;
  listEl.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => viewSale(sales.find((s) => s.id === b.dataset.view))));
}

function viewSale(sale) {
  Modal.open({
    title: `Receipt ${sale.id.slice(0, 8)}`,
    bodyHtml: `
      <table><tbody>${sale.lines.map((l) => `<tr><td>${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""}</td><td class="num mono">${l.qty}</td><td class="num money">${fmtMoney(l.lineTotal)}</td></tr>`).join("")}</tbody></table>
      <div style="text-align:right; margin-top:10px"><strong>Total: <span class="money">${fmtMoney(sale.total)}</span></strong></div>
      <button class="btn btn-block" id="oh-print" type="button">Print receipt</button>
      <button class="btn btn-block" id="oh-whatsapp" type="button">WhatsApp receipt</button>`,
    onMount(body) {
      body.querySelector("#oh-print").addEventListener("click", () => printReceipt(sale, { companyName: Session.get()?.companyName, branchName: Session.get()?.branchName }));
      body.querySelector("#oh-whatsapp").addEventListener("click", () => {
        const phone = prompt("Customer's WhatsApp number:", "");
        if (phone === null) return;
        const ok = sendWhatsAppReceipt(sale, phone, { companyName: Session.get()?.companyName, branchName: Session.get()?.branchName });
        if (!ok) Toast.err("Enter a valid phone number.");
      });
    },
  });
}

statusEl.addEventListener("change", render);
searchEl.addEventListener("input", render);

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep", "accountant", "auditor", "viewer"], page: "order-history" });
  mountShell("/src/pages/order-history.html", { title: "Order History" });
  TenantDB.watchDocs("sales", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(300)], (list) => { sales = list; render(); });
}

init();

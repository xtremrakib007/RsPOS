// refunds.js — PRD "Refunds & Exchanges". Full-sale refund is implemented
// as a real, transactional operation (see checkout.js's refundSale —
// restocks every line variant-aware, reverses loyalty points and credit
// balance). An "exchange" here means refund-then-start-a-new-sale for the
// same customer, which covers uneven exchanges correctly without needing
// a separate swap-item code path; line-level partial refunds are a
// reasonable next step, noted rather than half-built (see
// MERGE_AND_UPGRADE_STATUS.md).
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Cart } from "./cart.js";
import { refundSale } from "./checkout.js";
import { mountShell } from "../core/shell.js";
import { Toast, fmtMoney, fmtDate, debounce } from "../core/ui.js";
import { guardOpenTill } from "../lib/till-guard.js";

let sales = [];
const listEl = document.getElementById("rf-list");
const searchEl = document.getElementById("rf-search");

function render() {
  const term = (searchEl.value || "").toLowerCase().trim();
  const filtered = term ? sales.filter((s) => s.id.toLowerCase().includes(term) || (s.cashierName || "").toLowerCase().includes(term)) : sales;
  if (!filtered.length) { listEl.innerHTML = `<div class="empty-state"><h3>No matching sales</h3></div>`; return; }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
    <tbody>${filtered.slice(0, 100).map((s) => `<tr>
      <td class="mono">${s.id.slice(0, 8)}</td><td>${fmtDate(s.createdAt)}</td><td>${(s.lines || []).length}</td>
      <td class="num money">${fmtMoney(s.total)}</td>
      <td><span class="badge ${s.status === "completed" ? "badge-ok" : "badge-bad"}">${s.status}</span></td>
      <td style="text-align:right">${s.status === "completed" ? `<button class="btn btn-sm btn-danger" data-refund="${s.id}" type="button">Refund</button> <button class="btn btn-sm" data-exchange="${s.id}" type="button">Exchange</button>` : ""}</td>
    </tr>`).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-refund]").forEach((b) => b.addEventListener("click", () => doRefund(b.dataset.refund)));
  listEl.querySelectorAll("[data-exchange]").forEach((b) => b.addEventListener("click", () => doExchange(b.dataset.exchange)));
}

async function doRefund(saleId) {
  if (!confirm("Refund this sale in full? Stock will be restored and any loyalty points or credit reversed.")) return;
  try {
    await refundSale(saleId);
    Toast.ok("Sale refunded");
  } catch (err) {
    Toast.err("Refund failed: " + err.message);
  }
}

async function doExchange(saleId) {
  const sale = sales.find((s) => s.id === saleId);
  if (!confirm("Refund this sale and start a new sale for the exchange?")) return;
  try {
    await refundSale(saleId);
    Cart.clear();
    if (sale.customerId) Cart.setCustomer(sale.customerId);
    Toast.ok("Refunded — starting the exchange sale");
    location.href = "/src/pages/pos.html";
  } catch (err) {
    Toast.err("Refund failed: " + err.message);
  }
}

searchEl.addEventListener("input", debounce(render, 150));

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor"], page: "refunds" });

  // A refund moves cash out of the drawer just like a sale moves it in, so
  // it needs the same open-till precondition — see lib/till-guard.js (shared
  // with pos-screen.js so the rule can't drift between the two pages).
  const blocked = await guardOpenTill(document.getElementById("shell-root"), { action: "refund" });
  if (blocked) {
    mountShell("/src/pages/refunds.html", { title: "Refunds" });
    return;
  }

  mountShell("/src/pages/refunds.html", { title: "Refunds" });
  TenantDB.watchDocs("sales", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], (list) => { sales = list; render(); });
}

init();

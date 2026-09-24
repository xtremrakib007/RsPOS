// held-sales.js — PRD "Hold / Resume Bill". Held sales are persisted via
// TenantDB (heldSales collection, already ruled for owner/manager/cashier)
// so they survive a tab reload or a different cashier picking the till back
// up — unlike a purely in-memory or localStorage-only park.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";
import { Toast, fmtMoney, fmtDate } from "../core/ui.js";
import { Cart } from "./cart.js";

const listEl = document.getElementById("held-list");
let held = [];

function lineTotal(l) {
  const gross = l.price * l.qty;
  return +(gross - gross * ((l.discountPct || 0) / 100)).toFixed(2);
}

function render() {
  if (!held.length) {
    listEl.innerHTML = `<div class="empty-state"><h3>No held sales</h3><p>Hold a cart from the New Sale screen to pause it here.</p></div>`;
    return;
  }
  listEl.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Held at</th><th>Items</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${held.map((h) => {
      const total = (h.lines || []).reduce((s, l) => s + lineTotal(l), 0);
      return `<tr>
        <td>${fmtDate(h.createdAt)}</td>
        <td>${(h.lines || []).length} item${(h.lines || []).length === 1 ? "" : "s"}</td>
        <td class="num money">${fmtMoney(total)}</td>
        <td style="text-align:right"><button class="btn btn-sm" data-resume="${h.id}" type="button">Resume</button> <button class="btn btn-sm btn-ghost" data-drop="${h.id}" type="button">Discard</button></td>
      </tr>`;
    }).join("")}</tbody></table></div>`;

  listEl.querySelectorAll("[data-resume]").forEach((b) => b.addEventListener("click", () => resume(b.dataset.resume)));
  listEl.querySelectorAll("[data-drop]").forEach((b) => b.addEventListener("click", () => drop(b.dataset.drop)));
}

async function resume(id) {
  const h = held.find((x) => x.id === id);
  if (Cart.getState().lines.length && !confirm("This will replace the current cart. Continue?")) return;
  Cart.loadLines(h.lines, h.customerId || null);
  await TenantDB.deleteDocById("heldSales", id);
  location.href = "/src/pages/pos.html";
}

async function drop(id) {
  if (!confirm("Discard this held sale? This cannot be undone.")) return;
  await TenantDB.deleteDocById("heldSales", id);
  Toast.info("Held sale discarded");
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "held-sales" });
  mountShell("/src/pages/held-sales.html", { title: "Held Sales" });
  TenantDB.watchDocs("heldSales", [TenantDB.orderBy("createdAt", "desc")], (list) => {
    held = list;
    render();
  });
}

init();

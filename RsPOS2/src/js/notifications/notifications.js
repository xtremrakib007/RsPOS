// notifications.js — PRD "Low Stock Alerts". Computed live from the real
// products list (same rule as the dashboard KPI) rather than a separately
// persisted/stale notifications record, so it can never show a low-stock
// warning for an item that's since been restocked. Sync status has its own
// place already (the sync-strip in the topbar, every page); a generic
// "system updates" feed would have nothing real to show without a content
// source, so it's left out rather than faked — see MERGE_AND_UPGRADE_STATUS.md.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { mountShell } from "../core/shell.js";

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

function render(products) {
  const low = products.filter((p) => totalStock(p) <= Number(p.reorderLevel ?? 0));
  const listEl = document.getElementById("notif-list");
  listEl.innerHTML = low.length
    ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Stock</th><th class="num">Minimum</th><th></th></tr></thead><tbody>
        ${low.map((p) => `<tr><td>${p.name}</td><td class="num text-danger">${totalStock(p)}</td><td class="num">${p.reorderLevel ?? 0}</td><td style="text-align:right"><a class="btn btn-sm" href="/src/pages/purchase-orders.html">Reorder</a></td></tr>`).join("")}
      </tbody></table></div>`
    : `<div class="empty-state"><h3>All stocked up</h3><p>Nothing is below its minimum stock level right now.</p></div>`;
}

async function init() {
  await requireAuth({});
  mountShell("/src/pages/notifications.html", { title: "Notifications" });
  TenantDB.watchDocs("products", [], render);
}

init();

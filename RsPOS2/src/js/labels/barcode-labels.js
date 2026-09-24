// barcode-labels.js — PRD "Print Price Tag / Barcode Label". Ported from
// the original prototype's barcode-labels.js, wired to real product data
// and lib/print.js's real (not simulated) browser-print pipeline.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { fmtMoney } from "../core/ui.js";
import { printBarcodeLabels } from "../lib/print.js";

let products = [];
const tbody = document.getElementById("bl-tbody");
const searchEl = document.getElementById("bl-search");

function render() {
  const term = (searchEl.value || "").toLowerCase().trim();
  const list = term ? products.filter((p) => p.name.toLowerCase().includes(term)) : products;
  tbody.innerHTML = list.map((p) => `<tr>
    <td>${p.name}</td><td class="mono">${p.barcode || p.sku || "—"}</td><td class="num money">${fmtMoney(p.price)}</td>
    <td class="num"><input type="number" min="1" max="200" value="6" style="width:64px" data-count="${p.id}" /></td>
    <td style="text-align:right"><button class="btn btn-sm" data-print="${p.id}" type="button" ${!p.barcode && !p.sku ? "disabled title='No barcode or SKU set'" : ""}>Print labels</button></td>
  </tr>`).join("") || `<tr><td colspan="5"><div class="empty-state"><h3>No products</h3></div></td></tr>`;

  tbody.querySelectorAll("[data-print]").forEach((b) => b.addEventListener("click", () => {
    const p = products.find((x) => x.id === b.dataset.print);
    const count = Number(tbody.querySelector(`[data-count="${p.id}"]`).value) || 1;
    printBarcodeLabels(p, count, Session.get()?.companyName);
  }));
}

searchEl.addEventListener("input", render);

async function init() {
  await requireAuth({ roles: ["owner", "manager", "storekeeper"], page: "barcode-labels" });
  mountShell("/src/pages/barcode-labels.html", { title: "Barcode Labels" });
  TenantDB.watchDocs("products", [TenantDB.orderBy("name")], (list) => { products = list; render(); });
}

init();

// products.js — full CRUD against Firestore, realtime via watchDocs so
// stock changes from POS/inventory modules reflect here instantly.
//
// Extended from the vertical-slice version to cover the PRD's full product
// field set (brand, unit, tax override, supplier, product image) and
// variants (Size/Colour/Weight/Pack Size/Carton/Unit, each with its own
// barcode) — the original version only had name/sku/barcode/category/
// price/cost/stockQty/reorderLevel.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, el, downloadCsv } from "../core/ui.js";
import { attachWedge, openCameraScanner } from "../lib/barcode.js";
import { readSpreadsheetRows } from "../lib/spreadsheet-import.js";
import { storage, db } from "../../config/firebase-config.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// Canonical import columns (case-insensitive, trimmed header match).
// name + price are the only required ones; everything else is optional and
// defaults sensibly. supplierName is resolved against the suppliers already
// loaded for this company by name (case-insensitive) — unmatched names are
// left blank rather than blocking the row, since a typo'd supplier
// shouldn't sink an otherwise-good product row.
const IMPORT_COLUMNS = ["name", "sku", "barcode", "category", "brand", "unit", "costPrice", "price", "taxRateOverride", "supplierName", "reorderLevel", "stockQty"];

let unsubscribe = null;
let products = [];
let suppliers = [];

const tbody = document.getElementById("products-tbody");
const searchInput = document.getElementById("product-search");

function uid(prefix) { return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; }

function totalStock(p) {
  return (p.variants && p.variants.length) ? p.variants.reduce((s, v) => s + Number(v.stockQty || 0), 0) : Number(p.stockQty || 0);
}

function render(list) {
  tbody.innerHTML = "";
  const term = (searchInput.value || "").toLowerCase().trim();
  const filtered = term
    ? list.filter((p) => p.name.toLowerCase().includes(term) || (p.sku || "").toLowerCase().includes(term) || (p.barcode || "").includes(term))
    : list;

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><h3>No products yet</h3><p>Add your first product to start selling.</p></div></td></tr>`;
    return;
  }

  for (const p of filtered) {
    const stock = totalStock(p);
    const low = stock <= Number(p.reorderLevel ?? 0);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${p.imageUrl ? `<img src="${p.imageUrl}" alt="" style="width:34px;height:34px;object-fit:cover;border-radius:6px;border:1px solid var(--line)" />` : `<div style="width:34px;height:34px;border-radius:6px;background:var(--paper);border:1px solid var(--line)"></div>`}</td>
      <td>${p.name}</td>
      <td class="mono">${p.sku || ""}</td>
      <td>${p.category || ""}</td>
      <td>${p.brand || ""}</td>
      <td class="num money">${fmtMoney(p.price)}</td>
      <td class="num ${low ? "text-danger" : ""}">${stock}${low ? " ⚠" : ""}</td>
      <td>${(p.variants && p.variants.length) ? `<span class="badge badge-muted">${p.variants.length} variants</span>` : "—"}</td>
      <td style="text-align:right; white-space:nowrap">
        <button class="btn btn-sm" data-action="edit" data-id="${p.id}" type="button">Edit</button>
        <button class="btn btn-sm btn-ghost" data-action="delete" data-id="${p.id}" type="button">Delete</button>
      </td>`;
    tbody.appendChild(tr);
  }
}

tbody.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.dataset.id;
  const product = products.find((p) => p.id === id);
  if (btn.dataset.action === "edit") openEditor(product);
  else if (btn.dataset.action === "delete") {
    if (!confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
    try { await TenantDB.deleteDocById("products", id); Toast.ok("Product deleted"); }
    catch (err) { Toast.err("Delete failed: " + err.message); }
  }
});

document.getElementById("pm-add").addEventListener("click", () => openEditor(null));
document.getElementById("pm-import").addEventListener("click", () => openImportModal());
searchInput.addEventListener("input", () => render(products));

function barcodeInUse(code, excludeId) {
  if (!code) return false;
  return products.some((p) => {
    if (p.id === excludeId) return false;
    if (p.barcode === code) return true;
    return (p.variants || []).some((v) => v.barcode === code);
  });
}

function openEditor(product) {
  const isNew = !product;
  let variants = product ? JSON.parse(JSON.stringify(product.variants || [])) : [];
  let unitConversions = product ? JSON.parse(JSON.stringify(product.unitConversions || [])) : [];
  let imageUrl = product?.imageUrl || null;
  let pendingImageFile = null;

  const variantRow = (v, i) => `<div class="field-row" data-vrow="${i}" style="align-items:flex-end">
      <div class="field"><label>Label</label><input class="v-label" value="${v.label || ""}" placeholder="e.g. Red / Large" /></div>
      <div class="field"><label>Price override</label><input class="v-price" type="number" step="0.01" value="${v.priceOverride ?? ""}" placeholder="base price" /></div>
      <div class="field"><label>Stock</label><input class="v-stock" type="number" value="${v.stockQty ?? 0}" /></div>
      <div class="field"><label>Barcode</label><input class="v-barcode mono" value="${v.barcode || ""}" placeholder="optional" /></div>
      <button class="btn btn-sm btn-ghost" data-rm-variant="${i}" type="button">✕</button>
    </div>`;

  const bodyHtml = `
    <div class="field-row">
      <div class="field"><label>Name</label><input id="pe-name" value="${product?.name || ""}" required /></div>
      <div class="field"><label>SKU</label><input id="pe-sku" value="${product?.sku || ""}" /></div>
    </div>
    <div class="field-row" style="align-items:flex-end">
      <div class="field"><label>Barcode</label><input id="pe-barcode" class="mono" value="${product?.barcode || ""}" placeholder="Scan or type…" autocomplete="off" /></div>
      <button class="btn" type="button" id="pe-scan" style="margin-bottom:14px">&#128247; Scan</button>
    </div>
    <div class="field-row">
      <div class="field"><label>Category</label><input id="pe-category" value="${product?.category || ""}" /></div>
      <div class="field"><label>Brand</label><input id="pe-brand" value="${product?.brand || ""}" /></div>
      <div class="field"><label>Unit</label><input id="pe-unit" value="${product?.unit || "pcs"}" placeholder="pcs, kg, box…" /></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Cost price</label><input id="pe-cost" type="number" step="0.01" value="${product?.costPrice ?? ""}" /></div>
      <div class="field"><label>Selling price</label><input id="pe-price" type="number" step="0.01" value="${product?.price ?? ""}" required /></div>
      <div class="field"><label>Tax % (blank = company default)</label><input id="pe-tax" type="number" step="0.01" value="${product?.taxRateOverride ?? ""}" /></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Supplier</label><select id="pe-supplier"><option value="">—</option>${suppliers.map((s) => `<option value="${s.id}" ${product?.supplierId === s.id ? "selected" : ""}>${s.name}</option>`).join("")}</select></div>
      <div class="field"><label>Minimum stock</label><input id="pe-reorder" type="number" value="${product?.reorderLevel ?? 0}" /></div>
      ${!variants.length ? `<div class="field" id="pe-stock-field"><label>Opening / current stock</label><input id="pe-stock" type="number" value="${product?.stockQty ?? 0}" /></div>` : `<div class="field"><label>Stock</label><input value="tracked per variant below" disabled /></div>`}
    </div>
    <div class="checkbox-row"><input type="checkbox" id="pe-track-serials" ${product?.trackSerials ? "checked" : ""} /><label style="margin:0" for="pe-track-serials">Track by serial number (Inventory &gt; Serials)</label></div>
    <h3 style="margin-top:16px">Bulk receiving units <span class="hint">(optional — e.g. "Carton = 24 pcs" so Inventory &gt; Batches can convert a bulk delivery into base-unit stock automatically)</span></h3>
    <div id="pe-units">${(product?.unitConversions || []).map((u, i) => `<div class="field-row" data-urow="${i}" style="align-items:flex-end">
      <div class="field"><label>Unit name</label><input class="u-name" value="${u.name || ""}" placeholder="e.g. Carton" /></div>
      <div class="field"><label>= how many ${product?.unit || "base units"}</label><input class="u-factor" type="number" min="1" step="1" value="${u.factor ?? ""}" /></div>
      <button class="btn btn-sm btn-ghost" data-rm-unit="${i}" type="button">✕</button>
    </div>`).join("")}</div>
    <button class="btn btn-sm" id="pe-add-unit" type="button">+ Add bulk unit</button>
    <div class="field">
      <label>Product image</label>
      <input id="pe-image" type="file" accept="image/*" />
      <div id="pe-image-preview" style="margin-top:8px">${imageUrl ? `<img src="${imageUrl}" style="width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--line)" />` : ""}</div>
    </div>

    <h3 style="margin-top:16px">Variants <span class="hint">(leave empty for a simple product — Size, Colour, Weight, Pack Size, Carton, Unit)</span></h3>
    <div id="pe-variants">${variants.map((v, i) => variantRow(v, i)).join("")}</div>
    <button class="btn btn-sm" id="pe-add-variant" type="button">+ Add variant</button>

    <div id="pe-error" class="error-banner" hidden></div>
    <button class="btn btn-primary btn-block" id="pe-save" type="button">${isNew ? "Create product" : "Save changes"}</button>`;

  Modal.open({
    title: isNew ? "Add product" : `Edit ${product.name}`,
    wide: true,
    bodyHtml,
    onMount(body, close) {
      function refreshVariants() {
        body.querySelector("#pe-variants").innerHTML = variants.map((v, i) => variantRow(v, i)).join("");
        bindVariantRows();
      }
      function bindVariantRows() {
        body.querySelectorAll("[data-rm-variant]").forEach((b) => b.addEventListener("click", () => { variants.splice(+b.dataset.rmVariant, 1); refreshVariants(); }));
      }
      bindVariantRows();
      body.querySelector("#pe-add-variant").addEventListener("click", () => {
        variants.push({ id: uid("var"), label: "New option", skuSuffix: "", priceOverride: null, stockQty: 0, barcode: "" });
        refreshVariants();
      });
      function refreshUnits() {
        body.querySelector("#pe-units").innerHTML = unitConversions.map((u, i) => `<div class="field-row" data-urow="${i}" style="align-items:flex-end">
          <div class="field"><label>Unit name</label><input class="u-name" value="${u.name || ""}" placeholder="e.g. Carton" /></div>
          <div class="field"><label>= how many base units</label><input class="u-factor" type="number" min="1" step="1" value="${u.factor ?? ""}" /></div>
          <button class="btn btn-sm btn-ghost" data-rm-unit="${i}" type="button">✕</button>
        </div>`).join("");
        bindUnitRows();
      }
      function bindUnitRows() {
        body.querySelectorAll("[data-rm-unit]").forEach((b) => b.addEventListener("click", () => { unitConversions.splice(+b.dataset.rmUnit, 1); refreshUnits(); }));
      }
      bindUnitRows();
      body.querySelector("#pe-add-unit").addEventListener("click", () => {
        unitConversions.push({ name: "", factor: "" });
        refreshUnits();
      });
      body.querySelector("#pe-scan").addEventListener("click", () => openCameraScanner((code) => {
        body.querySelector("#pe-barcode").value = code;
        Toast.ok(`Scanned ${code}`);
      }));
      body.querySelector("#pe-image").addEventListener("change", (e) => {
        pendingImageFile = e.target.files[0] || null;
        if (pendingImageFile) {
          body.querySelector("#pe-image-preview").innerHTML = `<span class="hint">${pendingImageFile.name} — will upload on save</span>`;
        }
      });

      body.querySelector("#pe-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#pe-error");
        errEl.hidden = true;
        body.querySelectorAll("[data-vrow]").forEach((row, i) => {
          variants[i] = {
            ...variants[i],
            label: row.querySelector(".v-label").value.trim(),
            priceOverride: row.querySelector(".v-price").value ? parseFloat(row.querySelector(".v-price").value) : null,
            stockQty: parseInt(row.querySelector(".v-stock").value) || 0,
            barcode: row.querySelector(".v-barcode").value.trim(),
          };
        });
        body.querySelectorAll("[data-urow]").forEach((row, i) => {
          unitConversions[i] = {
            name: row.querySelector(".u-name").value.trim(),
            factor: parseInt(row.querySelector(".u-factor").value) || 0,
          };
        });
        const cleanUnitConversions = unitConversions.filter((u) => u.name && u.factor > 1);

        const barcode = body.querySelector("#pe-barcode").value.trim();
        const doc = {
          name: body.querySelector("#pe-name").value.trim(),
          sku: body.querySelector("#pe-sku").value.trim(),
          barcode,
          category: body.querySelector("#pe-category").value.trim(),
          brand: body.querySelector("#pe-brand").value.trim(),
          unit: body.querySelector("#pe-unit").value.trim() || "pcs",
          costPrice: Number(body.querySelector("#pe-cost").value || 0),
          price: Number(body.querySelector("#pe-price").value),
          taxRateOverride: body.querySelector("#pe-tax").value ? Number(body.querySelector("#pe-tax").value) : null,
          supplierId: body.querySelector("#pe-supplier").value || null,
          reorderLevel: Number(body.querySelector("#pe-reorder").value || 0),
          stockQty: variants.length ? 0 : (Number(body.querySelector("#pe-stock")?.value) || 0),
          variants,
          trackSerials: body.querySelector("#pe-track-serials").checked,
          unitConversions: cleanUnitConversions,
        };
        if (!doc.name || !(doc.price >= 0)) { errEl.textContent = "Name and a valid selling price are required."; errEl.hidden = false; return; }
        const dupe = barcodeInUse(barcode, product?.id) || variants.some((v) => v.barcode && barcodeInUse(v.barcode, product?.id));
        if (dupe) { errEl.textContent = "That barcode is already used by another product or variant."; errEl.hidden = false; return; }

        const saveBtn = body.querySelector("#pe-save");
        saveBtn.disabled = true; saveBtn.textContent = "Saving…";
        try {
          let id = product?.id;
          if (isNew) id = await TenantDB.createDoc("products", doc);
          else await TenantDB.updateDocById("products", id, doc);

          if (pendingImageFile) {
            const path = `companies/${Session.get().companyId}/products/${id}/image.jpg`;
            const r = storageRef(storage, path);
            await uploadBytes(r, pendingImageFile, { contentType: pendingImageFile.type });
            const url = await getDownloadURL(r);
            await TenantDB.updateDocById("products", id, { imageUrl: url });
          }
          Toast.ok(`Product ${isNew ? "created" : "updated"}`);
          close();
        } catch (err) {
          errEl.textContent = "Save failed: " + err.message;
          errEl.hidden = false;
          saveBtn.disabled = false; saveBtn.textContent = isNew ? "Create product" : "Save changes";
        }
      });
    },
  });
}

function downloadImportTemplate() {
  downloadCsv("products-import-template.csv", IMPORT_COLUMNS, [
    ["Sample Cola 500ml", "COLA-500", "8991234567890", "Beverages", "Sample Brand", "pcs", "1.20", "2.50", "", "", "5", "50"],
  ]);
}

function mapRow(raw, rowNum) {
  const get = (key) => {
    // Header match is case-insensitive/trimmed — spreadsheet users rename
    // columns constantly, so match loosely rather than demanding an exact
    // case-sensitive header.
    const foundKey = Object.keys(raw).find((k) => k.trim().toLowerCase() === key.toLowerCase());
    return foundKey ? String(raw[foundKey]).trim() : "";
  };
  const name = get("name");
  const priceRaw = get("price");
  const price = priceRaw === "" ? NaN : Number(priceRaw);
  const errors = [];
  if (!name) errors.push("missing name");
  if (!(price >= 0)) errors.push("missing/invalid price");

  const supplierName = get("supplierName");
  const supplier = supplierName ? suppliers.find((s) => s.name.toLowerCase() === supplierName.toLowerCase()) : null;

  return {
    rowNum, errors, name,
    doc: {
      name, sku: get("sku"), barcode: get("barcode"), category: get("category"), brand: get("brand"),
      unit: get("unit") || "pcs",
      costPrice: Number(get("costPrice") || 0),
      price: Number.isNaN(price) ? 0 : price,
      taxRateOverride: get("taxRateOverride") ? Number(get("taxRateOverride")) : null,
      supplierId: supplier?.id || null,
      reorderLevel: Number(get("reorderLevel") || 0),
      stockQty: Number(get("stockQty") || 0),
      variants: [],
    },
    supplierUnmatched: !!supplierName && !supplier,
  };
}

/** Chunked writeBatch (not one createDoc() per row) — hundreds of
 * sequential awaited single-doc writes would be slow and each also fires
 * its own activityLog write; a bulk import instead gets one summary
 * audit-log entry and writes products in batches of 400 (Firestore's
 * batch limit is 500 — 400 leaves headroom). */
async function bulkCreateProducts(rows) {
  const s = Session.get();
  const CHUNK = 400;
  let created = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const ref = TenantDB.doc(TenantDB.collection("products"));
      batch.set(ref, {
        ...row.doc, companyId: s.companyId,
        createdAt: serverTimestamp(), createdBy: s.uid,
        updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
    }
    await batch.commit();
    created += chunk.length;
  }
  await TenantDB.createDoc("activityLogs", {
    action: "bulk_import", collectionPath: "products", count: created,
    performedBy: s.uid, performedByName: s.name,
  }).catch((e) => console.warn("bulk import audit log failed", e));
  return created;
}

function openImportModal() {
  let parsedRows = [];
  Modal.open({
    title: "Import products",
    wide: true,
    bodyHtml: `
      <p class="hint">Upload a .csv or Excel file. Columns: <span class="mono">${IMPORT_COLUMNS.join(", ")}</span> — only <strong>name</strong> and <strong>price</strong> are required.
        <a href="#" id="im-template">Download a template</a>.</p>
      <div class="field"><input id="im-file" type="file" accept=".csv,.xlsx,.xls" /></div>
      <div id="im-preview"></div>
      <div id="im-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="im-save" type="button" disabled>Choose a file first</button>`,
    onMount(body, close) {
      body.querySelector("#im-template").addEventListener("click", (e) => { e.preventDefault(); downloadImportTemplate(); });
      const saveBtn = body.querySelector("#im-save");
      const errEl = body.querySelector("#im-error");

      body.querySelector("#im-file").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        errEl.hidden = true;
        body.querySelector("#im-preview").innerHTML = `<p class="hint">Reading file…</p>`;
        try {
          const { rows } = await readSpreadsheetRows(file);
          if (!rows.length) throw new Error("No rows found in that file.");
          parsedRows = rows.map((r, i) => mapRow(r, i + 2)); // +2: header is row 1, data starts row 2
          const bad = parsedRows.filter((r) => r.errors.length);
          const good = parsedRows.filter((r) => !r.errors.length);
          const unmatchedSuppliers = good.filter((r) => r.supplierUnmatched).length;

          body.querySelector("#im-preview").innerHTML = `
            <p>${good.length} of ${parsedRows.length} rows look ready to import.${unmatchedSuppliers ? ` ${unmatchedSuppliers} row(s) named a supplier that doesn't match an existing one — they'll import with no supplier set.` : ""}</p>
            ${bad.length ? `<div class="error-banner" style="position:static;margin-bottom:10px">${bad.length} row(s) will be skipped: ${bad.slice(0, 8).map((r) => `row ${r.rowNum} (${r.errors.join(", ")})`).join("; ")}${bad.length > 8 ? "…" : ""}</div>` : ""}
            <div class="table-wrap" style="max-height:240px;overflow:auto"><table>
              <thead><tr><th>Name</th><th>SKU</th><th class="num">Price</th><th class="num">Stock</th></tr></thead>
              <tbody>${good.slice(0, 50).map((r) => `<tr><td>${r.doc.name}</td><td class="mono">${r.doc.sku}</td><td class="num money">${fmtMoney(r.doc.price)}</td><td class="num">${r.doc.stockQty}</td></tr>`).join("")}</tbody>
            </table></div>
            ${good.length > 50 ? `<p class="hint">…and ${good.length - 50} more.</p>` : ""}`;

          if (good.length) { saveBtn.disabled = false; saveBtn.textContent = `Import ${good.length} product${good.length === 1 ? "" : "s"}`; }
          else { saveBtn.disabled = true; saveBtn.textContent = "No valid rows to import"; }
        } catch (err) {
          errEl.textContent = "Couldn't read that file: " + err.message;
          errEl.hidden = false;
          body.querySelector("#im-preview").innerHTML = "";
        }
      });

      saveBtn.addEventListener("click", async () => {
        const good = parsedRows.filter((r) => !r.errors.length);
        if (!good.length) return;
        saveBtn.disabled = true; saveBtn.textContent = "Importing…";
        try {
          const count = await bulkCreateProducts(good);
          Toast.ok(`Imported ${count} product${count === 1 ? "" : "s"}`);
          close();
        } catch (err) {
          errEl.textContent = "Import failed: " + err.message;
          errEl.hidden = false;
          saveBtn.disabled = false; saveBtn.textContent = `Import ${good.length} products`;
        }
      });
    },
  });
}

async function init() {
  const session = await requireAuth({ roles: ["owner", "manager", "storekeeper", "supervisor"], page: "products" });
  mountShell("/src/pages/products.html", { title: "Products" });
  suppliers = await TenantDB.listDocs("suppliers", [TenantDB.orderBy("name")]).catch(() => []);
  unsubscribe = TenantDB.watchDocs("products", [TenantDB.orderBy("name")], (list) => {
    products = list;
    render(products);
  });

  const prefillBarcode = sessionStorage.getItem("rspos:prefillBarcode");
  if (prefillBarcode) {
    sessionStorage.removeItem("rspos:prefillBarcode");
    openEditor(null);
    document.getElementById("pe-barcode").value = prefillBarcode;
  }
}

window.addEventListener("beforeunload", () => unsubscribe && unsubscribe());
init();

// customers.js — full Customer Module, extending the prior real-CRUD
// vertical slice to cover the PRD's Customers section end to end:
// dashboard KPIs, Individual/Business customer types with the full field
// set, managed Customer Groups (replacing the old free-text tier),
// filters, extended search, Credit Management (manual payment/adjustment
// against an append-only ledger, blacklisting), a tabbed Customer Profile,
// and Bulk Actions (export, import, change group, activate/deactivate,
// delete, print QR/barcode labels).
//
// Deliberately NOT duplicated here (already live elsewhere, same data):
//   - Loyalty earn-rate config, manual point adjustment, top-points list
//     -> loyalty.js. This page still SHOWS a customer's point balance
//        (read-only) and links out; it doesn't re-implement accrual.
//   - Company-wide "Top customers" widget -> dashboard.js.
//   - Sales/Finance/Tax reporting -> reports.js (this pass adds a
//     "Customers" tab there — see reports.js/reports.html).
//
// Data model additions (see firestore.rules for the matching security
// rules added alongside this):
//   customers/{id}        - extended field set (see FIELD NOTES below).
//                            groupId replaces the old free-text `tier`;
//                            `tier` is still read as a fallback for any
//                            customer created before this pass.
//   customerGroups/{id}   - { name } managed list, owner/manager write,
//                            same shape/rule pattern as rolePermissions.
//   creditTransactions/{id} - append-only ledger, one row per manual
//                            payment collection or credit adjustment.
//                            Mirrors supplierPayments' shape exactly (see
//                            suppliers.js "Record payment"). NOT written
//                            by checkout.js — a credit *sale* still only
//                            touches customers.creditBalance via the
//                            existing field-scoped rule.
//
// FIELD NOTES on the extended customer doc:
//   type: "individual" | "business"
//   code: human-readable customer code, auto-assigned on create (C-000123)
//   Individual: name, phone, altPhone, email, icNumber, dob, gender,
//     nationality, maritalStatus, occupation, photoUrl,
//     address{line1,line2,city,state,postcode,country},
//     emergency{name,relationship,phone}
//   Business: name (=company name), regNo, sstNo, companyAddress,
//     billingAddress, shippingAddress, contactPerson, contactPhone, email
//   Shared: groupId, isCreditCustomer, creditLimit, creditBalance,
//     paymentTerms, loyaltyPoints, qrCode (a scan-lookup value — NOT a
//     generated image; see "Scan lookup" note below), whatsapp,
//     preferredBranchId, preferredPayment, marketingConsent, remarks,
//     active, blacklisted
//
// Scan lookup, not image generation: the txt spec's "QR Code" / "Barcode"
// fields read like a generated code *image* per customer, but every other
// scan-capable field in this app (product barcodes) stores a plain string
// value that a USB/Bluetooth/camera scanner reads back at the point of
// sale (see lib/barcode.js) — there's no "generate a QR image for this
// customer" feature anywhere else to be consistent with, and POS lookup is
// what the field is actually for (scan a loyalty card / member QR to pull
// up the customer at checkout). Built the same way: one text field, a
// camera-scan button, and (for bulk printing) lib/print.js renders it as
// an actual QR/CODE128 image on a label sheet — the image exists at print
// time, generated from the stored value, same as product barcode labels.
//
// SCOPED OUT of this pass (noted, not silently dropped):
//   - Reward Catalogue / point redemption against a catalogue, Bonus
//     Campaigns, Birthday Rewards automation: these are genuinely new
//     loyalty *engine* features (a redemption flow, a campaign scheduler),
//     not a Customers-page gap — a natural follow-up to loyalty.js itself,
//     not built here to avoid half-building loyalty.js's own next slice.
//   - Duplicate Detection / Required Fields / Number Format as *configurable
//     Settings*: duplicate phone/email is checked at save time (hard rule,
//     see checkDuplicate()) and the customer code format is fixed
//     (C-000001 style) rather than admin-configurable — making both a
//     Settings > Customers tab is a reasonable next step but is new
//     Settings surface, not a Customers-page change.
//   - A company-wide combined credit ledger across ALL customers (as
//     opposed to one customer's own ledger, which the Profile's Credit
//     tab and the new Reports > Customers > Ledger view both cover) is
//     left for reports.js's own next pass.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney, fmtDate, downloadCsv, debounce } from "../core/ui.js";
import { attachWedge, openCameraScanner } from "../lib/barcode.js";
import { readSpreadsheetRows } from "../lib/spreadsheet-import.js";
import { printCustomerLabels } from "../lib/print.js";
import { storage, db } from "../../config/firebase-config.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { writeBatch, serverTimestamp, doc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const IMPORT_COLUMNS = ["type", "name", "phone", "email", "icNumber", "companyName", "regNo", "groupName", "creditLimit", "city", "state"];

let unsubscribe = null;
let customers = [];
let groups = [];
let branches = [];

// Filter/search state, all client-side (same scale assumption as
// products.js/employees.js — a tenant's customer list is loaded in full
// via watchDocs and filtered in memory, not server-paginated).
const state = {
  search: "",
  type: "all",        // all | individual | business
  groupId: "all",
  creditOnly: false,
  activeState: "active", // active | inactive | blacklisted | all
  selected: new Set(), // customer IDs checked for bulk actions
};

const tbody = document.getElementById("customers-tbody");
const searchInput = document.getElementById("customer-search");
const pillsEl = document.getElementById("cm-pills");
const groupSelectEl = document.getElementById("cm-group-filter");
const bulkBarEl = document.getElementById("cm-bulk-bar");
const kpiEl = document.getElementById("cm-kpis");
const selectAllEl = document.getElementById("cm-select-all");

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function displayName(c) { return c.name || c.companyName || "Unnamed"; }
function groupName(c) {
  const g = groups.find((x) => x.id === c.groupId);
  return g ? g.name : (c.tier || ""); // fall back to pre-migration free-text tier
}
function nextCustomerCode() {
  const max = customers.reduce((m, c) => {
    const n = /^C-(\d+)$/.exec(c.code || "");
    return n ? Math.max(m, parseInt(n[1], 10)) : m;
  }, 0);
  return `C-${String(max + 1).padStart(6, "0")}`;
}

// ---------------------------------------------------------------- KPIs ---
function renderKpis() {
  if (!kpiEl) return;
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const total = customers.length;
  const newToday = customers.filter((c) => {
    const d = c.createdAt?.toDate ? c.createdAt.toDate() : (c.createdAt ? new Date(c.createdAt) : null);
    return d && d >= todayStart;
  }).length;
  const active = customers.filter((c) => c.active !== false && !c.blacklisted).length;
  const inactive = total - active;
  const creditCustomers = customers.filter((c) => c.isCreditCustomer);
  const totalOutstanding = creditCustomers.reduce((s, c) => s + Number(c.creditBalance || 0), 0);
  const loyaltyMembers = customers.filter((c) => Number(c.loyaltyPoints || 0) > 0).length;
  const totalPoints = customers.reduce((s, c) => s + Number(c.loyaltyPoints || 0), 0);

  const tiles = [
    ["Total customers", total, "mono"],
    ["New today", newToday, "mono"],
    ["Active", active, "mono"],
    ["Inactive", inactive, "mono"],
    ["Credit customers", creditCustomers.length, "mono"],
    ["Outstanding credit", fmtMoney(totalOutstanding), "money" + (totalOutstanding > 0 ? " text-danger" : "")],
    ["Loyalty members", loyaltyMembers, "mono"],
    ["Reward points", totalPoints.toLocaleString(), "mono"],
  ];
  kpiEl.innerHTML = tiles.map(([label, value, cls]) => `
    <div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${cls}">${value}</div></div>`).join("");
}

// -------------------------------------------------------------- Pills ---
function renderPills() {
  if (!pillsEl) return;
  const chips = [["all", "All types"], ["individual", "Individual"], ["business", "Business"]];
  pillsEl.innerHTML = `
    <div class="pill-row" style="margin-bottom:8px">
      ${chips.map(([v, label]) => `<button class="pill ${state.type === v ? "active" : ""}" data-type="${v}" type="button">${label}</button>`).join("")}
      <button class="pill ${state.creditOnly ? "active" : ""}" data-credit type="button">Credit customers</button>
      <button class="pill ${state.activeState === "active" ? "active" : ""}" data-active-state="active" type="button">Active</button>
      <button class="pill ${state.activeState === "inactive" ? "active" : ""}" data-active-state="inactive" type="button">Inactive</button>
      <button class="pill ${state.activeState === "blacklisted" ? "active" : ""}" data-active-state="blacklisted" type="button">Blacklisted</button>
      <button class="pill ${state.activeState === "all" ? "active" : ""}" data-active-state="all" type="button">All statuses</button>
    </div>`;
  pillsEl.querySelectorAll("[data-type]").forEach((b) => b.addEventListener("click", () => { state.type = b.dataset.type; renderPills(); render(); }));
  pillsEl.querySelector("[data-credit]").addEventListener("click", () => { state.creditOnly = !state.creditOnly; renderPills(); render(); });
  pillsEl.querySelectorAll("[data-active-state]").forEach((b) => b.addEventListener("click", () => { state.activeState = b.dataset.activeState; renderPills(); render(); }));
}

function renderGroupFilter() {
  if (!groupSelectEl) return;
  groupSelectEl.innerHTML = `<option value="all">All groups</option>` + groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  groupSelectEl.value = state.groupId;
}

// ------------------------------------------------------------- Filter ---
function filteredList() {
  const term = state.search.toLowerCase().trim();
  return customers.filter((c) => {
    if (state.type !== "all" && (c.type || "individual") !== state.type) return false;
    if (state.groupId !== "all" && c.groupId !== state.groupId) return false;
    if (state.creditOnly && !c.isCreditCustomer) return false;
    if (state.activeState === "active" && (c.active === false || c.blacklisted)) return false;
    if (state.activeState === "inactive" && !(c.active === false && !c.blacklisted)) return false;
    if (state.activeState === "blacklisted" && !c.blacklisted) return false;
    if (!term) return true;
    const haystack = [
      displayName(c), c.phone, c.altPhone, c.email, c.code, c.companyName,
      c.icNumber, c.regNo, c.qrCode, c.contactPerson,
    ].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(term);
  });
}

// -------------------------------------------------------------- Table ---
function statusBadge(c) {
  if (c.blacklisted) return `<span class="badge badge-bad">Blacklisted</span>`;
  if (c.active === false) return `<span class="badge badge-muted">Inactive</span>`;
  return `<span class="badge badge-ok">Active</span>`;
}

function render() {
  const filtered = filteredList();
  // Drop any selections that scrolled out of the current filter so the
  // bulk-action bar's count always matches what's actually checkable.
  for (const id of [...state.selected]) if (!filtered.some((c) => c.id === id)) state.selected.delete(id);

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state"><h3>No customers found</h3><p>${customers.length ? "Try a different search or filter." : "Add your first customer to start."}</p></div></td></tr>`;
  } else {
    tbody.innerHTML = filtered.map((c) => {
      const overLimit = Number(c.creditBalance || 0) > Number(c.creditLimit || 0) * 0.9 && Number(c.creditLimit || 0) > 0;
      const gName = groupName(c);
      return `<tr>
        <td><input type="checkbox" data-select="${c.id}" ${state.selected.has(c.id) ? "checked" : ""} /></td>
        <td><a href="#" data-profile="${c.id}">${esc(displayName(c))}</a>${gName ? ` <span class="badge badge-muted">${esc(gName)}</span>` : ""}${c.type === "business" ? ` <span class="badge badge-muted">Business</span>` : ""}</td>
        <td class="mono">${esc(c.code || "")}</td>
        <td class="mono">${esc(c.phone || c.contactPhone || "")}</td>
        <td>${esc(c.email || "")}</td>
        <td class="num mono">${c.loyaltyPoints ?? 0}</td>
        <td class="num money">${c.isCreditCustomer ? fmtMoney(c.creditLimit || 0) : "—"}</td>
        <td class="num money ${overLimit ? "text-danger" : ""}">${c.isCreditCustomer ? fmtMoney(c.creditBalance || 0) : "—"}</td>
        <td>${statusBadge(c)}</td>
        <td style="text-align:right; white-space:nowrap">
          <button class="btn btn-sm" data-action="edit" data-id="${c.id}" type="button">Edit</button>
          <button class="btn btn-sm btn-ghost" data-action="delete" data-id="${c.id}" type="button">Delete</button>
        </td>
      </tr>`;
    }).join("");
  }
  selectAllEl.checked = filtered.length > 0 && filtered.every((c) => state.selected.has(c.id));
  renderBulkBar(filtered.length);
}

function renderBulkBar(visibleCount) {
  if (!bulkBarEl) return;
  const n = state.selected.size;
  if (!n) { bulkBarEl.hidden = true; return; }
  bulkBarEl.hidden = false;
  bulkBarEl.innerHTML = `
    <span>${n} of ${visibleCount} selected</span>
    <div class="spacer"></div>
    <button class="btn btn-sm" id="bulk-export" type="button">Export</button>
    <button class="btn btn-sm" id="bulk-group" type="button">Change group</button>
    <button class="btn btn-sm" id="bulk-activate" type="button">Activate</button>
    <button class="btn btn-sm" id="bulk-deactivate" type="button">Deactivate</button>
    <button class="btn btn-sm" id="bulk-labels" type="button">Print QR labels</button>
    <button class="btn btn-sm btn-ghost" id="bulk-delete" type="button">Delete</button>
    <button class="btn btn-sm btn-ghost" id="bulk-clear" type="button">Clear</button>`;
  bulkBarEl.querySelector("#bulk-export").addEventListener("click", bulkExport);
  bulkBarEl.querySelector("#bulk-group").addEventListener("click", bulkChangeGroup);
  bulkBarEl.querySelector("#bulk-activate").addEventListener("click", () => bulkSetActive(true));
  bulkBarEl.querySelector("#bulk-deactivate").addEventListener("click", () => bulkSetActive(false));
  bulkBarEl.querySelector("#bulk-labels").addEventListener("click", bulkPrintLabels);
  bulkBarEl.querySelector("#bulk-delete").addEventListener("click", bulkDelete);
  bulkBarEl.querySelector("#bulk-clear").addEventListener("click", () => { state.selected.clear(); render(); });
}

// -------------------------------------------------------------- Events ---
tbody.addEventListener("click", async (e) => {
  const chk = e.target.closest("[data-select]");
  if (chk) { if (chk.checked) state.selected.add(chk.dataset.select); else state.selected.delete(chk.dataset.select); renderBulkBar(filteredList().length); return; }
  const prof = e.target.closest("[data-profile]");
  if (prof) { e.preventDefault(); openProfile(customers.find((c) => c.id === prof.dataset.profile)); return; }
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.dataset.id;
  const cust = customers.find((c) => c.id === id);
  if (btn.dataset.action === "edit") openEditor(cust);
  else if (btn.dataset.action === "delete") {
    if (!confirm(`Delete customer "${displayName(cust)}"? This cannot be undone.`)) return;
    await TenantDB.deleteDocById("customers", id).then(() => Toast.ok("Customer deleted")).catch((err) => Toast.err("Delete failed: " + err.message));
  }
});

selectAllEl.addEventListener("change", () => {
  const filtered = filteredList();
  if (selectAllEl.checked) filtered.forEach((c) => state.selected.add(c.id));
  else filtered.forEach((c) => state.selected.delete(c.id));
  render();
});

document.getElementById("cm-add").addEventListener("click", () => openEditor(null));
document.getElementById("cm-import").addEventListener("click", () => openImportModal());
document.getElementById("cm-groups").addEventListener("click", () => openGroupsModal());
searchInput.addEventListener("input", debounce(() => { state.search = searchInput.value; render(); }, 150));
groupSelectEl.addEventListener("change", () => { state.groupId = groupSelectEl.value; render(); });

// --------------------------------------------------------- Bulk actions ---
function selectedCustomers() { return customers.filter((c) => state.selected.has(c.id)); }

function bulkExport() {
  const rows = selectedCustomers();
  downloadCsv("customers-export.csv",
    ["Code", "Type", "Name", "Phone", "Email", "Group", "Credit limit", "Credit balance", "Loyalty points", "Status"],
    rows.map((c) => [c.code || "", c.type || "individual", displayName(c), c.phone || c.contactPhone || "", c.email || "", groupName(c), c.creditLimit || 0, c.creditBalance || 0, c.loyaltyPoints || 0, c.blacklisted ? "Blacklisted" : c.active === false ? "Inactive" : "Active"]));
}

function bulkChangeGroup() {
  const rows = selectedCustomers();
  Modal.open({
    title: `Change group for ${rows.length} customer(s)`,
    bodyHtml: `
      <div class="field"><label>Move to group</label>
        <select id="bg-group"><option value="">— No group —</option>${groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select>
      </div>
      <button class="btn btn-primary btn-block" id="bg-save" type="button">Apply to ${rows.length} customer(s)</button>`,
    onMount(body, close) {
      body.querySelector("#bg-save").addEventListener("click", async () => {
        const groupId = body.querySelector("#bg-group").value || null;
        const btn = body.querySelector("#bg-save");
        btn.disabled = true; btn.textContent = "Applying…";
        try {
          await Promise.all(rows.map((c) => TenantDB.updateDocById("customers", c.id, { groupId })));
          Toast.ok(`Group updated for ${rows.length} customer(s)`);
          state.selected.clear();
          close();
        } catch (err) {
          Toast.err("Failed: " + err.message);
          btn.disabled = false; btn.textContent = `Apply to ${rows.length} customer(s)`;
        }
      });
    },
  });
}

async function bulkSetActive(active) {
  const rows = selectedCustomers();
  if (!confirm(`${active ? "Activate" : "Deactivate"} ${rows.length} customer(s)?`)) return;
  try {
    await Promise.all(rows.map((c) => TenantDB.updateDocById("customers", c.id, { active })));
    Toast.ok(`${rows.length} customer(s) ${active ? "activated" : "deactivated"}`);
    state.selected.clear();
  } catch (err) { Toast.err("Failed: " + err.message); }
}

async function bulkDelete() {
  const rows = selectedCustomers();
  if (!confirm(`Delete ${rows.length} customer(s)? This cannot be undone.`)) return;
  try {
    await Promise.all(rows.map((c) => TenantDB.deleteDocById("customers", c.id)));
    Toast.ok(`${rows.length} customer(s) deleted`);
    state.selected.clear();
  } catch (err) { Toast.err("Failed: " + err.message); }
}

function bulkPrintLabels() {
  const rows = selectedCustomers().filter((c) => c.qrCode || c.code);
  if (!rows.length) { Toast.err("None of the selected customers have a QR code or customer code to print."); return; }
  printCustomerLabels(rows, Session.get()?.companyName);
}

// ------------------------------------------------------------ Groups ---
function openGroupsModal() {
  const isOwnerMgr = ["owner", "manager"].includes(Session.get()?.role);
  const rowHtml = (g) => `<div class="field-row" data-grow="${g.id}" style="align-items:center">
      <div class="field" style="margin:0;flex:1"><input class="g-name" value="${esc(g.name)}" ${isOwnerMgr ? "" : "disabled"} /></div>
      <span class="hint" style="min-width:70px">${customers.filter((c) => c.groupId === g.id).length} members</span>
      ${isOwnerMgr ? `<button class="btn btn-sm btn-ghost" data-rm-group="${g.id}" type="button">Delete</button>` : ""}
    </div>`;
  Modal.open({
    title: "Customer groups",
    bodyHtml: `
      <div id="gm-list" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">${groups.map(rowHtml).join("") || `<p class="hint">No groups yet.</p>`}</div>
      ${isOwnerMgr ? `
        <div class="field-row" style="align-items:flex-end">
          <div class="field" style="margin:0;flex:1"><label>New group name</label><input id="gm-new-name" placeholder="e.g. Wholesale, VIP" /></div>
          <button class="btn" id="gm-add" type="button">Add</button>
        </div>
        <div id="gm-error" class="error-banner" hidden></div>` : `<p class="hint">Only an owner or manager can edit groups.</p>`}`,
    onMount(body, close) {
      if (!isOwnerMgr) return;
      const errEl = body.querySelector("#gm-error");
      body.querySelectorAll("[data-rm-group]").forEach((b) => b.addEventListener("click", async () => {
        const gid = b.dataset.rmGroup;
        const inUse = customers.filter((c) => c.groupId === gid).length;
        if (inUse && !confirm(`${inUse} customer(s) are in this group. Delete it anyway? They'll show as ungrouped.`)) return;
        try {
          await TenantDB.deleteDocById("customerGroups", gid);
          groups = groups.filter((g) => g.id !== gid);
          Toast.ok("Group deleted");
          close(); openGroupsModal();
        } catch (err) { Toast.err("Delete failed: " + err.message); }
      }));
      body.querySelectorAll(".g-name").forEach((input, i) => input.addEventListener("change", async () => {
        const g = groups[i];
        const name = input.value.trim();
        if (!name || name === g.name) return;
        try { await TenantDB.updateDocById("customerGroups", g.id, { name }); g.name = name; Toast.ok("Group renamed"); }
        catch (err) { Toast.err("Rename failed: " + err.message); input.value = g.name; }
      }));
      body.querySelector("#gm-add").addEventListener("click", async () => {
        const name = body.querySelector("#gm-new-name").value.trim();
        errEl.hidden = true;
        if (!name) { errEl.textContent = "Group name is required."; errEl.hidden = false; return; }
        if (groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) { errEl.textContent = "A group with that name already exists."; errEl.hidden = false; return; }
        try {
          const id = await TenantDB.createDoc("customerGroups", { name });
          groups.push({ id, name });
          Toast.ok("Group added");
          close(); openGroupsModal();
        } catch (err) { errEl.textContent = "Failed: " + err.message; errEl.hidden = false; }
      });
    },
  });
}

// ------------------------------------------------------------- Editor ---
function checkDuplicate(payload, excludeId) {
  const phone = (payload.phone || payload.contactPhone || "").trim();
  const email = (payload.email || "").trim().toLowerCase();
  return customers.find((c) => {
    if (c.id === excludeId) return false;
    const cPhone = (c.phone || c.contactPhone || "").trim();
    const cEmail = (c.email || "").trim().toLowerCase();
    return (phone && cPhone && cPhone === phone) || (email && cEmail && cEmail === email);
  });
}

function openEditor(cust) {
  const isNew = !cust;
  let type = cust?.type || "individual";
  let photoUrl = cust?.photoUrl || null;
  let pendingPhotoFile = null;

  function individualFields(c) {
    return `
      <div class="field-row">
        <div class="field"><label>Full name *</label><input id="c-name" value="${esc(c?.name || "")}" required /></div>
        <div class="field"><label>IC / Passport no.</label><input id="c-ic" class="mono" value="${esc(c?.icNumber || "")}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Date of birth</label><input id="c-dob" type="date" value="${c?.dob || ""}" /></div>
        <div class="field"><label>Gender</label><select id="c-gender">${["", "Male", "Female", "Other"].map((g) => `<option ${c?.gender === g ? "selected" : ""}>${g || "—"}</option>`).join("")}</select></div>
        <div class="field"><label>Marital status</label><select id="c-marital">${["", "Single", "Married", "Divorced", "Widowed"].map((g) => `<option ${c?.maritalStatus === g ? "selected" : ""}>${g || "—"}</option>`).join("")}</select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Nationality</label><input id="c-nationality" value="${esc(c?.nationality || "")}" /></div>
        <div class="field"><label>Occupation</label><input id="c-occupation" value="${esc(c?.occupation || "")}" /></div>
      </div>
      <h3 style="margin-top:16px">Emergency contact</h3>
      <div class="field-row">
        <div class="field"><label>Name</label><input id="c-em-name" value="${esc(c?.emergency?.name || "")}" /></div>
        <div class="field"><label>Relationship</label><input id="c-em-rel" value="${esc(c?.emergency?.relationship || "")}" /></div>
        <div class="field"><label>Phone</label><input id="c-em-phone" value="${esc(c?.emergency?.phone || "")}" /></div>
      </div>`;
  }

  function businessFields(c) {
    return `
      <div class="field-row">
        <div class="field"><label>Company name *</label><input id="c-name" value="${esc(c?.name || "")}" required /></div>
        <div class="field"><label>Registration no.</label><input id="c-regno" class="mono" value="${esc(c?.regNo || "")}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>SST no.</label><input id="c-sstno" class="mono" value="${esc(c?.sstNo || "")}" /></div>
      </div>
      <h3 style="margin-top:16px">Contact person</h3>
      <div class="field-row">
        <div class="field"><label>Name</label><input id="c-contact-name" value="${esc(c?.contactPerson || "")}" /></div>
        <div class="field"><label>Phone</label><input id="c-contact-phone" value="${esc(c?.contactPhone || "")}" /></div>
      </div>
      <h3 style="margin-top:16px">Company address</h3>
      <div class="field"><input id="c-caddr" value="${esc(c?.companyAddress || "")}" placeholder="Registered address" /></div>
      <div class="field-row">
        <div class="field"><label>Billing address</label><input id="c-baddr" value="${esc(c?.billingAddress || "")}" /></div>
        <div class="field"><label>Shipping address</label><input id="c-saddr" value="${esc(c?.shippingAddress || "")}" /></div>
      </div>`;
  }

  function sharedTopFields(c) {
    return `
      <div class="field-row">
        <div class="field"><label>${type === "business" ? "General phone" : "Mobile number *"}</label><input id="c-phone" value="${esc(c?.phone || "")}" ${type === "individual" ? "required" : ""} /></div>
        <div class="field"><label>Alternate phone</label><input id="c-altphone" value="${esc(c?.altPhone || "")}" /></div>
        <div class="field"><label>Email</label><input id="c-email" type="email" value="${esc(c?.email || "")}" /></div>
      </div>`;
  }

  function addressFields(c) {
    if (type === "business") return "";
    return `
      <h3 style="margin-top:16px">Address</h3>
      <div class="field"><input id="c-addr1" value="${esc(c?.address?.line1 || "")}" placeholder="Address line 1" /></div>
      <div class="field"><input id="c-addr2" value="${esc(c?.address?.line2 || "")}" placeholder="Address line 2" /></div>
      <div class="field-row">
        <div class="field"><label>City</label><input id="c-city" value="${esc(c?.address?.city || "")}" /></div>
        <div class="field"><label>State</label><input id="c-state" value="${esc(c?.address?.state || "")}" /></div>
        <div class="field"><label>Postcode</label><input id="c-postcode" value="${esc(c?.address?.postcode || "")}" /></div>
      </div>
      <div class="field"><label>Country</label><input id="c-country" value="${esc(c?.address?.country || "Malaysia")}" /></div>`;
  }

  function sharedLowerFields(c) {
    return `
      <h3 style="margin-top:16px">Loyalty &amp; group</h3>
      <div class="field-row">
        <div class="field"><label>Customer group</label><select id="c-group"><option value="">— No group —</option>${groups.map((g) => `<option value="${g.id}" ${c?.groupId === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Preferred branch</label><select id="c-branch"><option value="">—</option>${branches.map((b) => `<option value="${b.id}" ${c?.preferredBranchId === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Preferred payment</label><select id="c-paypref">${["", "Cash", "Card", "E-wallet", "Credit"].map((p) => `<option ${c?.preferredPayment === p ? "selected" : ""}>${p || "—"}</option>`).join("")}</select></div>
      </div>

      <h3 style="margin-top:16px">Credit</h3>
      <div class="checkbox-row"><input type="checkbox" id="c-iscredit" ${c?.isCreditCustomer ? "checked" : ""} /><label for="c-iscredit" style="margin:0">Credit customer</label></div>
      <div class="field-row">
        <div class="field"><label>Credit limit</label><input id="c-creditlimit" type="number" step="0.01" value="${c?.creditLimit ?? 0}" /></div>
        <div class="field"><label>Payment terms</label><input id="c-terms" value="${esc(c?.paymentTerms || "")}" placeholder="e.g. Net 30" /></div>
      </div>

      <h3 style="margin-top:16px">Identification &amp; contact</h3>
      <div class="field-row" style="align-items:flex-end">
        <div class="field"><label>QR / barcode <span class="hint">(scan lookup at checkout)</span></label><input id="c-qrcode" class="mono" value="${esc(c?.qrCode || "")}" placeholder="Scan or type…" autocomplete="off" /></div>
        <button class="btn" type="button" id="c-scan" style="margin-bottom:14px">&#128247; Scan</button>
      </div>
      <div class="field-row">
        <div class="field"><label>WhatsApp number</label><input id="c-whatsapp" value="${esc(c?.whatsapp || "")}" /></div>
      </div>
      <div class="field">
        <label>Photo</label>
        <input id="c-photo" type="file" accept="image/*" />
        <div id="c-photo-preview" style="margin-top:8px">${photoUrl ? `<img src="${photoUrl}" style="width:56px;height:56px;object-fit:cover;border-radius:50%;border:1px solid var(--line)" />` : ""}</div>
      </div>
      <div class="field"><label>Remarks</label><input id="c-remarks" value="${esc(c?.remarks || "")}" /></div>
      <div class="checkbox-row"><input type="checkbox" id="c-marketing" ${c?.marketingConsent ? "checked" : ""} /><label for="c-marketing" style="margin:0">Consents to marketing communications</label></div>
      <div class="field-row" style="align-items:center">
        <div class="checkbox-row" style="margin:0"><input type="checkbox" id="c-active" ${c?.active !== false ? "checked" : ""} /><label for="c-active" style="margin:0">Active</label></div>
        <div class="checkbox-row" style="margin:0"><input type="checkbox" id="c-blacklisted" ${c?.blacklisted ? "checked" : ""} /><label for="c-blacklisted" style="margin:0">Blacklisted</label></div>
      </div>`;
  }

  function fieldsHtml(c) {
    return `
      ${type === "business" ? businessFields(c) : individualFields(c)}
      ${sharedTopFields(c)}
      ${addressFields(c)}
      ${sharedLowerFields(c)}`;
  }

  function fullBodyHtml(c) {
    return `
      <div class="field"><label>Customer type</label>
        <select id="c-type">
          <option value="individual" ${type === "individual" ? "selected" : ""}>Individual</option>
          <option value="business" ${type === "business" ? "selected" : ""}>Business</option>
        </select>
      </div>
      <div id="c-type-fields">${fieldsHtml(c)}</div>
      <div id="c-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="c-save" type="button">${isNew ? "Create customer" : "Save changes"}</button>`;
  }

  Modal.open({
    title: isNew ? "Add customer" : `Edit ${displayName(cust)}`,
    wide: true,
    bodyHtml: fullBodyHtml(cust),
    onMount(body, close) {
      bindDynamicFields();

      function bindDynamicFields() {
        body.querySelector("#c-type").addEventListener("change", (e) => {
          // Switching type re-renders the type-specific half of the form
          // (Individual vs Business fields), but everything shared across
          // both — name, phone, email, group, credit, QR code, etc. —
          // should carry over whatever the person already typed rather
          // than snapping back to the original cust (or blank, for a new
          // customer). Read the live DOM values before the type-specific
          // fields go away, and seed the re-render with those instead of
          // the untouched `cust`.
          const q = (id) => body.querySelector(id);
          const carried = {
            ...cust,
            name: q("#c-name")?.value ?? cust?.name,
            phone: q("#c-phone")?.value ?? cust?.phone,
            altPhone: q("#c-altphone")?.value ?? cust?.altPhone,
            email: q("#c-email")?.value ?? cust?.email,
            groupId: q("#c-group")?.value || cust?.groupId,
            preferredBranchId: q("#c-branch")?.value || cust?.preferredBranchId,
            preferredPayment: q("#c-paypref")?.value ?? cust?.preferredPayment,
            isCreditCustomer: q("#c-iscredit") ? q("#c-iscredit").checked : cust?.isCreditCustomer,
            creditLimit: q("#c-creditlimit")?.value ?? cust?.creditLimit,
            paymentTerms: q("#c-terms")?.value ?? cust?.paymentTerms,
            qrCode: q("#c-qrcode")?.value ?? cust?.qrCode,
            whatsapp: q("#c-whatsapp")?.value ?? cust?.whatsapp,
            remarks: q("#c-remarks")?.value ?? cust?.remarks,
            marketingConsent: q("#c-marketing") ? q("#c-marketing").checked : cust?.marketingConsent,
            active: q("#c-active") ? q("#c-active").checked : cust?.active,
            blacklisted: q("#c-blacklisted") ? q("#c-blacklisted").checked : cust?.blacklisted,
          };
          type = e.target.value;
          body.querySelector("#c-type-fields").innerHTML = fieldsHtml(carried);
          bindFieldEvents();
        });
        bindFieldEvents();
      }
      function bindFieldEvents() {
        const scanBtn = body.querySelector("#c-scan");
        if (scanBtn) scanBtn.addEventListener("click", () => openCameraScanner((code) => {
          body.querySelector("#c-qrcode").value = code;
          Toast.ok(`Scanned ${code}`);
        }));
        const qrInput = body.querySelector("#c-qrcode");
        if (qrInput) attachWedge(qrInput, (code) => { qrInput.value = code; });
        const photoInput = body.querySelector("#c-photo");
        if (photoInput) photoInput.addEventListener("change", (e) => {
          pendingPhotoFile = e.target.files[0] || null;
          if (pendingPhotoFile) body.querySelector("#c-photo-preview").innerHTML = `<span class="hint">${esc(pendingPhotoFile.name)} — will upload on save</span>`;
        });
      }

      body.querySelector("#c-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#c-error");
        errEl.hidden = true;
        const q = (id) => body.querySelector(id);
        const isBusiness = type === "business";

        const payload = {
          type,
          name: (q("#c-name")?.value || "").trim(),
          phone: (q("#c-phone")?.value || "").trim(),
          altPhone: (q("#c-altphone")?.value || "").trim(),
          email: (q("#c-email")?.value || "").trim(),
          groupId: q("#c-group")?.value || null,
          preferredBranchId: q("#c-branch")?.value || null,
          preferredPayment: q("#c-paypref")?.value || "",
          isCreditCustomer: !!q("#c-iscredit")?.checked,
          creditLimit: Number(q("#c-creditlimit")?.value || 0),
          paymentTerms: (q("#c-terms")?.value || "").trim(),
          qrCode: (q("#c-qrcode")?.value || "").trim(),
          whatsapp: (q("#c-whatsapp")?.value || "").trim(),
          remarks: (q("#c-remarks")?.value || "").trim(),
          marketingConsent: !!q("#c-marketing")?.checked,
          active: !!q("#c-active")?.checked,
          blacklisted: !!q("#c-blacklisted")?.checked,
        };

        if (isBusiness) {
          Object.assign(payload, {
            regNo: (q("#c-regno")?.value || "").trim(),
            sstNo: (q("#c-sstno")?.value || "").trim(),
            contactPerson: (q("#c-contact-name")?.value || "").trim(),
            contactPhone: (q("#c-contact-phone")?.value || "").trim(),
            companyAddress: (q("#c-caddr")?.value || "").trim(),
            billingAddress: (q("#c-baddr")?.value || "").trim(),
            shippingAddress: (q("#c-saddr")?.value || "").trim(),
          });
        } else {
          Object.assign(payload, {
            icNumber: (q("#c-ic")?.value || "").trim(),
            dob: q("#c-dob")?.value || "",
            gender: q("#c-gender")?.value || "",
            maritalStatus: q("#c-marital")?.value || "",
            nationality: (q("#c-nationality")?.value || "").trim(),
            occupation: (q("#c-occupation")?.value || "").trim(),
            emergency: {
              name: (q("#c-em-name")?.value || "").trim(),
              relationship: (q("#c-em-rel")?.value || "").trim(),
              phone: (q("#c-em-phone")?.value || "").trim(),
            },
            address: {
              line1: (q("#c-addr1")?.value || "").trim(),
              line2: (q("#c-addr2")?.value || "").trim(),
              city: (q("#c-city")?.value || "").trim(),
              state: (q("#c-state")?.value || "").trim(),
              postcode: (q("#c-postcode")?.value || "").trim(),
              country: (q("#c-country")?.value || "").trim(),
            },
          });
        }

        if (!payload.name) { errEl.textContent = `${isBusiness ? "Company" : "Full"} name is required.`; errEl.hidden = false; return; }
        if (!isBusiness && !payload.phone) { errEl.textContent = "Mobile number is required."; errEl.hidden = false; return; }
        const dupe = checkDuplicate(payload, cust?.id);
        if (dupe) { errEl.textContent = `This phone or email already belongs to "${displayName(dupe)}".`; errEl.hidden = false; return; }
        // Unchecking "Credit customer" while a balance is still owed would
        // hide that debt from both the table (shows "—" for non-credit
        // rows) and the dashboard's outstanding-credit KPI (filters on
        // isCreditCustomer) without actually clearing it in Firestore —
        // the money would still be owed, just invisible. Require the
        // balance to be settled via Record payment first.
        if (!payload.isCreditCustomer && cust && Number(cust.creditBalance || 0) > 0) {
          errEl.textContent = `Can't turn off Credit customer with an outstanding balance of ${fmtMoney(cust.creditBalance)}. Record the payment first, then update this.`;
          errEl.hidden = false;
          return;
        }

        const saveBtn = body.querySelector("#c-save");
        saveBtn.disabled = true; saveBtn.textContent = "Saving…";
        try {
          let id = cust?.id;
          if (isNew) {
            payload.code = nextCustomerCode();
            payload.loyaltyPoints = 0;
            payload.creditBalance = 0;
            id = await TenantDB.createDoc("customers", payload);
          } else {
            await TenantDB.updateDocById("customers", id, payload);
          }
          if (pendingPhotoFile) {
            const path = `companies/${Session.get().companyId}/customers/${id}/photo.jpg`;
            const r = storageRef(storage, path);
            await uploadBytes(r, pendingPhotoFile, { contentType: pendingPhotoFile.type });
            const url = await getDownloadURL(r);
            await TenantDB.updateDocById("customers", id, { photoUrl: url });
          }
          Toast.ok(`Customer ${isNew ? "created" : "updated"}`);
          close();
        } catch (err) {
          errEl.textContent = "Save failed: " + err.message;
          errEl.hidden = false;
          saveBtn.disabled = false; saveBtn.textContent = isNew ? "Create customer" : "Save changes";
        }
      });
    },
  });
}

// ------------------------------------------------------------- Import ---
function downloadImportTemplate() {
  downloadCsv("customers-import-template.csv", IMPORT_COLUMNS, [
    ["individual", "Ahmad bin Ali", "0123456789", "ahmad@example.com", "", "", "", "Retail", "0", "Kuala Lumpur", "Selangor"],
    ["business", "", "", "info@abctrading.com", "", "ABC Trading Sdn Bhd", "202301012345", "Wholesale", "5000", "Johor Bahru", "Johor"],
  ]);
}

function mapImportRow(raw, rowNum) {
  const get = (key) => {
    const foundKey = Object.keys(raw).find((k) => k.trim().toLowerCase() === key.toLowerCase());
    return foundKey ? String(raw[foundKey]).trim() : "";
  };
  const type = get("type").toLowerCase() === "business" ? "business" : "individual";
  const name = type === "business" ? get("companyName") : get("name");
  const errors = [];
  if (!name) errors.push(`missing ${type === "business" ? "companyName" : "name"}`);
  if (type === "individual" && !get("phone")) errors.push("missing phone");

  const groupNameRaw = get("groupName");
  const group = groupNameRaw ? groups.find((g) => g.name.toLowerCase() === groupNameRaw.toLowerCase()) : null;

  const docBase = {
    type, name,
    phone: get("phone"),
    email: get("email"),
    groupId: group?.id || null,
    creditLimit: Number(get("creditLimit") || 0),
    isCreditCustomer: Number(get("creditLimit") || 0) > 0,
    address: { city: get("city"), state: get("state") },
    loyaltyPoints: 0,
    creditBalance: 0,
    active: true,
  };
  if (type === "business") { docBase.companyName = name; docBase.regNo = get("regNo"); }
  else { docBase.icNumber = get("icNumber"); }

  return { rowNum, errors, name, doc: docBase, groupUnmatched: !!groupNameRaw && !group };
}

async function bulkCreateCustomers(rows) {
  const s = Session.get();
  const CHUNK = 400;
  let created = 0;
  let nextCodeNum = customers.reduce((m, c) => { const n = /^C-(\d+)$/.exec(c.code || ""); return n ? Math.max(m, parseInt(n[1], 10)) : m; }, 0) + 1;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const ref = TenantDB.doc(TenantDB.collection("customers"));
      batch.set(ref, {
        ...row.doc, code: `C-${String(nextCodeNum++).padStart(6, "0")}`,
        companyId: s.companyId,
        createdAt: serverTimestamp(), createdBy: s.uid,
        updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
    }
    await batch.commit();
    created += chunk.length;
  }
  await TenantDB.createDoc("activityLogs", {
    action: "bulk_import", collectionPath: "customers", count: created,
    performedBy: s.uid, performedByName: s.name,
  }).catch((e) => console.warn("bulk import audit log failed", e));
  return created;
}

function openImportModal() {
  let parsedRows = [];
  Modal.open({
    title: "Import customers",
    wide: true,
    bodyHtml: `
      <p class="hint">Upload a .csv or Excel file. Columns: <span class="mono">${IMPORT_COLUMNS.join(", ")}</span> — <strong>type</strong> + <strong>name</strong> (individual) or <strong>companyName</strong> (business) are required, plus <strong>phone</strong> for individuals.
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
          parsedRows = rows.map((r, i) => mapImportRow(r, i + 2));
          const bad = parsedRows.filter((r) => r.errors.length);
          const good = parsedRows.filter((r) => !r.errors.length);
          const unmatchedGroups = good.filter((r) => r.groupUnmatched).length;
          // Informational only — matches an existing customer by phone or
          // email, same fields checkDuplicate() uses for the single-record
          // editor. Not a blocker: unlike that editor, bulk import doesn't
          // reject on match (mirrors products.js's own bulk import, which
          // likewise skips per-row dedup checks — see mapImportRow's
          // comment). This just tells the person up front how many rows
          // would land as duplicates, so they can decide whether to keep
          // going or fix the file first.
          const possibleDupes = good.filter((r) => checkDuplicate(r.doc, null)).length;

          body.querySelector("#im-preview").innerHTML = `
            <p>${good.length} of ${parsedRows.length} rows look ready to import.${unmatchedGroups ? ` ${unmatchedGroups} row(s) named a group that doesn't match an existing one — they'll import ungrouped.` : ""}</p>
            ${possibleDupes ? `<div class="error-banner" style="position:static;margin-bottom:10px">${possibleDupes} row(s) share a phone or email with an existing customer and will import as separate, duplicate records.</div>` : ""}
            ${bad.length ? `<div class="error-banner" style="position:static;margin-bottom:10px">${bad.length} row(s) will be skipped: ${bad.slice(0, 8).map((r) => `row ${r.rowNum} (${r.errors.join(", ")})`).join("; ")}${bad.length > 8 ? "…" : ""}</div>` : ""}
            <div class="table-wrap" style="max-height:240px;overflow:auto"><table>
              <thead><tr><th>Type</th><th>Name</th><th>Phone</th><th>Credit limit</th></tr></thead>
              <tbody>${good.slice(0, 50).map((r) => `<tr><td>${r.doc.type}</td><td>${esc(r.doc.name)}</td><td class="mono">${esc(r.doc.phone || "")}</td><td class="num money">${fmtMoney(r.doc.creditLimit)}</td></tr>`).join("")}</tbody>
            </table></div>
            ${good.length > 50 ? `<p class="hint">…and ${good.length - 50} more.</p>` : ""}`;

          if (good.length) { saveBtn.disabled = false; saveBtn.textContent = `Import ${good.length} customer${good.length === 1 ? "" : "s"}`; }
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
          const count = await bulkCreateCustomers(good);
          Toast.ok(`Imported ${count} customer${count === 1 ? "" : "s"}`);
          close();
        } catch (err) {
          errEl.textContent = "Import failed: " + err.message;
          errEl.hidden = false;
          saveBtn.disabled = false; saveBtn.textContent = `Import ${good.length} customers`;
        }
      });
    },
  });
}

// ----------------------------------------------------- Credit actions ---
/** Records a manual credit-limit payment/collection or goodwill/penalty
 * adjustment. Uses a Firestore transaction (unlike suppliers.js's simple
 * read-then-write "Record payment") because, unlike a supplier payment —
 * which only one back-office person ever records — a customer's credit
 * balance can also move from a concurrent POS credit sale via checkout.js
 * at the same moment a manager is recording a collection here; a
 * transaction guarantees the balance is read and written atomically
 * against whatever checkout.js may have just committed, rather than this
 * modal's stale in-memory balance silently overwriting a sale that landed
 * in between. */
async function recordCreditTransaction(cust, { kind, amount, reason }) {
  const s = Session.get();
  const custRef = doc(db, "companies", s.companyId, "customers", cust.id);
  const delta = kind === "payment" ? -Math.abs(amount) : Math.abs(amount); // payment reduces balance owed; adjustment (debit) increases it
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(custRef);
    if (!snap.exists()) throw new Error("Customer no longer exists.");
    const newBalance = Math.max(0, Number(snap.data().creditBalance || 0) + delta);
    tx.update(custRef, { creditBalance: newBalance, updatedAt: serverTimestamp(), updatedBy: s.uid });
  });
  await TenantDB.createDoc("creditTransactions", {
    customerId: cust.id, customerName: displayName(cust), kind, amount: Math.abs(amount), reason: reason || "",
  });
}

function openCreditActionModal(cust, kind) {
  const isPayment = kind === "payment";
  Modal.open({
    title: `${isPayment ? "Record payment" : "Adjust credit balance"} — ${displayName(cust)}`,
    bodyHtml: `
      <p class="hint">Current outstanding balance: <strong class="money">${fmtMoney(cust.creditBalance || 0)}</strong> of a ${fmtMoney(cust.creditLimit || 0)} limit.</p>
      <div class="field"><label>${isPayment ? "Payment amount" : "Adjustment amount"}</label><input id="ca-amount" type="number" step="0.01" min="0.01" ${isPayment ? `max="${cust.creditBalance || 0}"` : ""} /></div>
      ${!isPayment ? `<p class="hint">A positive adjustment increases the amount owed (e.g. a correction); to reduce it, use Record payment instead.</p>` : ""}
      <div class="field"><label>${isPayment ? "Reference / note" : "Reason"}</label><input id="ca-reason" placeholder="${isPayment ? "e.g. Bank transfer ref" : "e.g. Billing correction"}" /></div>
      <div id="ca-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="ca-save" type="button">${isPayment ? "Record payment" : "Apply adjustment"}</button>`,
    onMount(body, close) {
      body.querySelector("#ca-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#ca-error");
        errEl.hidden = true;
        const amount = Number(body.querySelector("#ca-amount").value || 0);
        const reason = body.querySelector("#ca-reason").value.trim();
        if (!(amount > 0)) { errEl.textContent = "Enter an amount greater than zero."; errEl.hidden = false; return; }
        if (isPayment && amount > Number(cust.creditBalance || 0)) { errEl.textContent = "Payment can't exceed the outstanding balance."; errEl.hidden = false; return; }
        const btn = body.querySelector("#ca-save");
        btn.disabled = true; btn.textContent = "Saving…";
        try {
          await recordCreditTransaction(cust, { kind: isPayment ? "payment" : "adjustment", amount, reason });
          Toast.ok(isPayment ? "Payment recorded" : "Credit adjusted");
          close();
        } catch (err) {
          errEl.textContent = "Failed: " + err.message;
          errEl.hidden = false;
          btn.disabled = false; btn.textContent = isPayment ? "Record payment" : "Apply adjustment";
        }
      });
    },
  });
}

// ------------------------------------------------------------- Profile ---
async function openProfile(cust) {
  if (!cust) return;
  const [sales, creditTx] = await Promise.all([
    TenantDB.listDocs("sales", [TenantDB.where("customerId", "==", cust.id), TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(50)]),
    cust.isCreditCustomer ? TenantDB.listDocs("creditTransactions", [TenantDB.where("customerId", "==", cust.id), TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(50)]) : Promise.resolve([]),
  ]);
  const totalSpend = sales.filter((s) => s.status === "completed").reduce((s, x) => s + Number(x.total || 0), 0);
  const canManageCredit = ["owner", "manager"].includes(Session.get()?.role);

  function overviewHtml() {
    return `
      <div class="grid grid-3" style="margin-bottom:14px">
        <div class="stat"><div class="stat-label">Lifetime spend</div><div class="stat-value money">${fmtMoney(totalSpend)}</div></div>
        <div class="stat"><div class="stat-label">Orders</div><div class="stat-value mono">${sales.length}</div></div>
        <div class="stat"><div class="stat-label">Loyalty points</div><div class="stat-value mono">${cust.loyaltyPoints ?? 0}</div></div>
      </div>
      <div class="grid grid-2">
        <div>
          <h3 style="margin-top:0">Details</h3>
          <div style="font-size:13px;line-height:1.9">
            <div><span class="text-muted">Code</span> <span class="mono">${esc(cust.code || "—")}</span></div>
            <div><span class="text-muted">Type</span> ${cust.type === "business" ? "Business" : "Individual"}</div>
            <div><span class="text-muted">Phone</span> ${esc(cust.phone || cust.contactPhone || "—")}</div>
            <div><span class="text-muted">Email</span> ${esc(cust.email || "—")}</div>
            <div><span class="text-muted">Group</span> ${esc(groupName(cust) || "—")}</div>
            <div><span class="text-muted">Status</span> ${statusBadge(cust)}</div>
            ${cust.remarks ? `<div><span class="text-muted">Remarks</span> ${esc(cust.remarks)}</div>` : ""}
          </div>
        </div>
        <div>
          <h3 style="margin-top:0">Credit</h3>
          ${cust.isCreditCustomer ? `
            <div style="font-size:13px;line-height:1.9">
              <div><span class="text-muted">Limit</span> <strong class="money">${fmtMoney(cust.creditLimit || 0)}</strong></div>
              <div><span class="text-muted">Outstanding</span> <strong class="money ${Number(cust.creditBalance || 0) > 0 ? "text-danger" : ""}">${fmtMoney(cust.creditBalance || 0)}</strong></div>
              <div><span class="text-muted">Terms</span> ${esc(cust.paymentTerms || "—")}</div>
            </div>
            ${canManageCredit ? `
              <div style="margin-top:10px;display:flex;gap:8px">
                <button class="btn btn-sm" id="pf-record-payment" type="button">Record payment</button>
                <button class="btn btn-sm btn-ghost" id="pf-adjust-credit" type="button">Adjust</button>
              </div>` : ""}
          ` : `<p class="hint">Not a credit customer.</p>`}
        </div>
      </div>`;
  }

  function historyHtml() {
    return sales.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Items</th><th class="num">Total</th><th>Status</th></tr></thead>
        <tbody>${sales.map((s) => `<tr><td>${fmtDate(s.createdAt)}</td><td>${(s.lines || []).length}</td><td class="num money">${fmtMoney(s.total)}</td><td><span class="badge ${s.status === "completed" ? "badge-ok" : s.status === "refunded" ? "badge-bad" : "badge-muted"}">${s.status}</span></td></tr>`).join("")}</tbody>
      </table></div>` : `<div class="empty-state"><h3>No purchases yet</h3></div>`;
  }

  function creditHtml() {
    if (!cust.isCreditCustomer) return `<p class="hint">Not a credit customer.</p>`;
    return creditTx.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Type</th><th class="num">Amount</th><th>Note</th></tr></thead>
        <tbody>${creditTx.map((t) => `<tr><td>${fmtDate(t.createdAt)}</td><td><span class="badge ${t.kind === "payment" ? "badge-ok" : "badge-warn"}">${t.kind === "payment" ? "Payment" : "Adjustment"}</span></td><td class="num money">${fmtMoney(t.amount)}</td><td>${esc(t.reason || "")}</td></tr>`).join("")}</tbody>
      </table></div>` : `<div class="empty-state"><h3>No credit transactions yet</h3></div>`;
  }

  const close = Modal.open({
    title: displayName(cust),
    wide: true,
    bodyHtml: `
      <div class="tabs" id="pf-tabs">
        <button class="tab active" data-tab="overview" type="button">Overview</button>
        <button class="tab" data-tab="history" type="button">Purchase history</button>
        ${cust.isCreditCustomer ? `<button class="tab" data-tab="credit" type="button">Credit ledger</button>` : ""}
      </div>
      <div id="pf-body">${overviewHtml()}</div>`,
    onMount(body) {
      function bindOverviewActions() {
        const payBtn = body.querySelector("#pf-record-payment");
        const adjBtn = body.querySelector("#pf-adjust-credit");
        if (payBtn) payBtn.addEventListener("click", () => { close(); openCreditActionModal(cust, "payment"); });
        if (adjBtn) adjBtn.addEventListener("click", () => { close(); openCreditActionModal(cust, "adjustment"); });
      }
      bindOverviewActions();
      body.querySelectorAll("#pf-tabs .tab").forEach((t) => t.addEventListener("click", () => {
        body.querySelectorAll("#pf-tabs .tab").forEach((x) => x.classList.toggle("active", x === t));
        const tab = t.dataset.tab;
        body.querySelector("#pf-body").innerHTML = tab === "overview" ? overviewHtml() : tab === "history" ? historyHtml() : creditHtml();
        if (tab === "overview") bindOverviewActions();
      }));
    },
  });
}

// --------------------------------------------------------------- Init ---
async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "customers" });
  mountShell("/src/pages/customers.html", { title: "Customers" });

  [groups, branches] = await Promise.all([
    TenantDB.listDocs("customerGroups", [TenantDB.orderBy("name")]).catch(() => []),
    TenantDB.listDocs("branches", [TenantDB.orderBy("name")]).catch(() => []),
  ]);
  renderGroupFilter();

  unsubscribe = TenantDB.watchDocs("customers", [TenantDB.orderBy("name")], (list) => {
    customers = list;
    renderKpis();
    render();
  });
  renderPills();
}

window.addEventListener("beforeunload", () => unsubscribe && unsubscribe());
init();

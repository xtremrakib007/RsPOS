// settings.js — Settings screen (PRD: tax rate, currency, receipt template,
// branch defaults). Company-level fields (name, currency, taxRate, address,
// registration/tax number, logo) live on the root companies/{companyId} doc
// — the same doc checkout.js reads taxRate from — so this page is what
// actually makes tax-inclusive checkout correct; before this existed, tax
// could only ever compute as 0. Printer/receipt preferences are tenant-
// scoped operational settings, stored via TenantDB under settings/company.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast } from "../core/ui.js";
import { db, storage } from "../../config/firebase-config.js";
import { doc, getDoc, setDoc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { ROLE_LABELS, ALL_ROLES } from "../core/shell.js";
import { PAGE_KEYS, PAGE_LABELS, mergePermissions } from "../core/permissions.js";
import { isSupported as drawerSupported, connectDrawer, kickDrawer } from "../lib/cash-drawer.js";

const bodyEl = document.getElementById("settings-body");
const CONFIGURABLE_ROLES = ALL_ROLES.filter((r) => r !== "owner");
let activeTab = "company";
let company = {};
let printerCfg = {};
let currentRoleTab = CONFIGURABLE_ROLES[0];
let currentRolePermDoc = null;

async function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll("#settings-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  if (tab === "roles" && Session.get()?.role === "owner") await loadRolePermDoc(currentRoleTab);
  renderBody();
}

async function loadRolePermDoc(role) {
  try {
    const snap = await getDoc(doc(db, "companies", Session.get().companyId, "rolePermissions", role));
    currentRolePermDoc = snap.exists() ? snap.data() : null;
  } catch (e) {
    console.warn("rolePermissions fetch failed", e);
    currentRolePermDoc = null;
  }
}

function renderBody() {
  bodyEl.innerHTML = activeTab === "company" ? companyTabHtml() : activeTab === "printer" ? printerTabHtml() : rolesTabHtml();
  bindTab();
}

function companyTabHtml() {
  const isOwner = Session.get()?.role === "owner";
  return `
    <div class="card" style="max-width:620px">
      <h2>Company profile</h2>
      ${!isOwner ? `<p class="hint">Only the company admin can edit these — you're viewing them read-only.</p>` : ""}
      <div class="field"><label>Registered name</label><input id="cs-name" value="${company.name || ""}" ${isOwner ? "" : "disabled"} /></div>
      <div class="field-row">
        <div class="field"><label>Registration number</label><input id="cs-reg" value="${company.registrationNo || ""}" ${isOwner ? "" : "disabled"} /></div>
        <div class="field"><label>Tax / SST number</label><input id="cs-taxno" value="${company.taxNo || ""}" placeholder="optional" ${isOwner ? "" : "disabled"} /></div>
      </div>
      <div class="field"><label>Address</label><input id="cs-addr" value="${company.address || ""}" ${isOwner ? "" : "disabled"} /></div>
      <div class="field-row">
        <div class="field"><label>Phone</label><input id="cs-phone" value="${company.phone || ""}" ${isOwner ? "" : "disabled"} /></div>
        <div class="field"><label>Currency</label><select id="cs-currency" ${isOwner ? "" : "disabled"}>${["MYR", "USD", "SGD", "IDR"].map((c) => `<option ${company.currency === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
      </div>
      <div class="field"><label>Tax rate applied at checkout (%)</label><input id="cs-taxrate" type="number" step="0.01" value="${company.taxRate ?? 0}" ${isOwner ? "" : "disabled"} /></div>
      <div class="field"><label>Opening float target (RM) <span class="hint">— the exact amount a cashier must count at Open Day</span></label><input id="cs-float-target" type="number" step="0.01" min="0" value="${company.openingFloatTarget ?? 200}" ${isOwner ? "" : "disabled"} /></div>
      <div class="field">
        <label>Company logo</label>
        <input id="cs-logo" type="file" accept="image/*" ${isOwner ? "" : "disabled"} />
        <div style="margin-top:8px">${company.logoUrl ? `<img src="${company.logoUrl}" style="height:48px;border-radius:6px" />` : ""}</div>
      </div>
      <div id="cs-error" class="error-banner" hidden></div>
      ${isOwner ? `<button class="btn btn-primary btn-block" id="cs-save" type="button">Save changes</button>` : ""}
    </div>`;
}

function printerTabHtml() {
  return `
    <div class="card" style="max-width:480px">
      <h2>Receipt printer</h2>
      <p class="hint">Printing goes through your browser's print dialog, which works with any 58mm/80mm thermal printer or regular printer already set up on this device or network — no pairing flow needed here. Paper width just controls the receipt layout width.</p>
      <div class="field"><label>Paper width</label><select id="pr-width">${["58mm", "80mm"].map((w) => `<option ${printerCfg.paperWidth === w ? "selected" : ""}>${w}</option>`).join("")}</select></div>
      <div class="field"><label>Printer label <span class="hint">(for your reference only)</span></label><input id="pr-name" value="${printerCfg.printerName || ""}" placeholder="e.g. Counter 1 — EPSON TM-T82" /></div>
      <div class="field"><label>Receipt footer message</label><input id="pr-footer" value="${printerCfg.footerMessage || "Thank you!"}" /></div>
      <label style="display:flex;align-items:center;gap:10px;font-weight:400;padding:6px 4px">
        <input type="checkbox" id="pr-show-logo" ${printerCfg.showLogoOnReceipt !== false ? "checked" : ""} />
        <span>Show company logo on receipt <span class="hint">(needs a logo uploaded on the Company profile tab)</span></span>
      </label>
      <label style="display:flex;align-items:center;gap:10px;font-weight:400;padding:6px 4px">
        <input type="checkbox" id="pr-show-taxinfo" ${printerCfg.showTaxInfoOnReceipt !== false ? "checked" : ""} />
        <span>Show address / tax &amp; registration numbers on receipt</span>
      </label>
      <button class="btn btn-primary btn-block" id="pr-save" type="button">Save printer settings</button>
      <div style="border-top:1px solid var(--line); margin:18px 0"></div>
      <h2 style="margin-top:0">Appearance</h2>
      <div class="field-row" style="align-items:flex-end">
        <div class="field"><label>Header colour</label><input id="pr-header-color" type="color" value="${printerCfg.headerColor || "#14201d"}" style="height:38px;padding:2px" /></div>
        <button class="btn btn-ghost" id="pr-header-reset" type="button" style="height:38px">Reset to default</button>
      </div>
      <div style="border-top:1px solid var(--line); margin:18px 0"></div>
      <h2 style="margin-top:0">Cash drawer</h2>
      ${drawerSupported()
        ? `<p class="hint">Connect the USB receipt printer your drawer is wired to, so the drawer pops open automatically when a cash sale is confirmed. This only needs to be done once per till/browser.</p>
           <button class="btn btn-block" id="dr-connect" type="button">Connect drawer printer</button>
           <button class="btn btn-ghost btn-block" id="dr-test" type="button">Test drawer kick</button>
           <div id="dr-status" class="hint" style="margin-top:6px"></div>`
        : `<p class="hint">Automatic drawer opening needs Chrome or Edge (WebUSB) — not available in this browser. The drawer can still be opened manually on the till.</p>`}
    </div>`;
}

function rolesTabHtml() {
  const isOwner = Session.get()?.role === "owner";
  if (!isOwner) return `<div class="card"><p class="hint">Only the company admin can edit role permissions.</p></div>`;
  const effective = mergePermissions(currentRoleTab, currentRolePermDoc, null);
  return `
    <div class="card" style="max-width:620px">
      <h2>Role permissions</h2>
      <p class="hint">Sets the default pages each role sees. An owner can still fine-tune access for one specific person from Employees &amp; Access &gt; Edit access.</p>
      <div class="field"><label>Role</label><select id="rp-role">${CONFIGURABLE_ROLES.map((r) => `<option value="${r}" ${r === currentRoleTab ? "selected" : ""}>${ROLE_LABELS[r]}</option>`).join("")}</select></div>
      <div id="rp-checklist" style="display:flex;flex-direction:column;gap:2px;margin:12px 0;max-width:360px">
        ${PAGE_KEYS.filter((k) => k !== "backup").map((k) => `
          <label style="display:flex;align-items:center;gap:10px;font-weight:400;padding:6px 4px">
            <input type="checkbox" id="rp-${k}" ${effective[k] ? "checked" : ""} />
            <span>${PAGE_LABELS[k]}</span>
          </label>`).join("")}
      </div>
      <button class="btn btn-primary btn-block" id="rp-save" type="button">Save defaults for this role</button>
    </div>`;
}

function bindTab() {
  document.querySelectorAll("#settings-tabs .tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
  if (activeTab === "company") bindCompanyTab();
  else if (activeTab === "printer") bindPrinterTab();
  else bindRolesTab();
}

function bindRolesTab() {
  const roleSelect = document.getElementById("rp-role");
  if (!roleSelect) return; // non-owner read-only view, nothing to bind
  roleSelect.addEventListener("change", async (e) => {
    currentRoleTab = e.target.value;
    await loadRolePermDoc(currentRoleTab);
    renderBody();
  });
  document.getElementById("rp-save").addEventListener("click", async () => {
    const btn = document.getElementById("rp-save");
    btn.disabled = true; btn.textContent = "Saving…";
    const map = {};
    for (const k of PAGE_KEYS) {
      if (k === "backup") continue; // owner-only page, never shown/configurable in this checklist
      map[k] = document.getElementById(`rp-${k}`).checked;
    }
    try {
      await setDoc(doc(db, "companies", Session.get().companyId, "rolePermissions", currentRoleTab), map);
      currentRolePermDoc = map;
      Toast.ok(`Defaults saved for ${ROLE_LABELS[currentRoleTab]}`);
    } catch (err) {
      Toast.err("Save failed: " + err.message);
    } finally {
      btn.disabled = false; btn.textContent = "Save defaults for this role";
    }
  });
}

function bindCompanyTab() {
  const saveBtn = document.getElementById("cs-save");
  if (!saveBtn) return; // non-owner: read-only view, nothing to bind
  let pendingLogoFile = null;
  document.getElementById("cs-logo").addEventListener("change", (e) => { pendingLogoFile = e.target.files[0] || null; });
  saveBtn.addEventListener("click", async () => {
    const errEl = document.getElementById("cs-error");
    errEl.hidden = true;
    const payload = {
      name: document.getElementById("cs-name").value.trim(),
      registrationNo: document.getElementById("cs-reg").value.trim(),
      taxNo: document.getElementById("cs-taxno").value.trim(),
      address: document.getElementById("cs-addr").value.trim(),
      phone: document.getElementById("cs-phone").value.trim(),
      currency: document.getElementById("cs-currency").value,
      taxRate: Number(document.getElementById("cs-taxrate").value || 0),
      openingFloatTarget: Number(document.getElementById("cs-float-target").value || 200),
    };
    if (!payload.name) { errEl.textContent = "Company name is required."; errEl.hidden = false; return; }
    if (!(payload.openingFloatTarget > 0)) { errEl.textContent = "Opening float target must be greater than 0."; errEl.hidden = false; return; }
    const btn = document.getElementById("cs-save");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const companyId = Session.get().companyId;
      await updateDoc(doc(db, "companies", companyId), payload);
      if (pendingLogoFile) {
        const r = storageRef(storage, `companies/${companyId}/logo/logo.jpg`);
        await uploadBytes(r, pendingLogoFile, { contentType: pendingLogoFile.type });
        payload.logoUrl = await getDownloadURL(r);
        await updateDoc(doc(db, "companies", companyId), { logoUrl: payload.logoUrl });
      }
      company = { ...company, ...payload };
      const s = Session.get();
      await Session.activateCompany(s.uid, s.companyId, { branchId: s.branchId, branchName: s.branchName });
      Toast.ok("Company profile saved");
      renderBody();
    } catch (err) {
      errEl.textContent = "Save failed: " + err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = "Save changes";
    }
  });
}

function bindPrinterTab() {
  document.getElementById("pr-save").addEventListener("click", async () => {
    const payload = {
      paperWidth: document.getElementById("pr-width").value,
      printerName: document.getElementById("pr-name").value.trim(),
      footerMessage: document.getElementById("pr-footer").value.trim(),
      headerColor: document.getElementById("pr-header-color").value,
      showLogoOnReceipt: document.getElementById("pr-show-logo").checked,
      showTaxInfoOnReceipt: document.getElementById("pr-show-taxinfo").checked,
    };
    try {
      const exists = await TenantDB.getDocById("settings", "company");
      if (exists) await TenantDB.updateDocById("settings", "company", payload);
      else await TenantDB.createDoc("settings", payload, "company");
      printerCfg = { ...printerCfg, ...payload };
      Toast.ok("Printer settings saved");
    } catch (err) {
      Toast.err("Save failed: " + err.message);
    }
  });

  document.getElementById("pr-header-reset").addEventListener("click", async () => {
    document.getElementById("pr-header-color").value = "#14201d";
    try {
      await TenantDB.updateDocById("settings", "company", { headerColor: "" });
      printerCfg = { ...printerCfg, headerColor: "" };
      Toast.ok("Header colour reset — refresh other pages to see it");
    } catch (err) {
      Toast.err("Reset failed: " + err.message);
    }
  });

  const drConnect = document.getElementById("dr-connect");
  const drTest = document.getElementById("dr-test");
  const drStatus = document.getElementById("dr-status");
  if (drConnect) {
    drConnect.addEventListener("click", async () => {
      drConnect.disabled = true; drConnect.textContent = "Waiting for device picker…";
      try {
        const info = await connectDrawer();
        drStatus.textContent = `Connected: ${info.name}`;
        Toast.ok("Drawer printer connected");
      } catch (err) {
        drStatus.textContent = err.message;
        Toast.err("Connect failed: " + err.message);
      } finally {
        drConnect.disabled = false; drConnect.textContent = "Connect drawer printer";
      }
    });
  }
  if (drTest) {
    drTest.addEventListener("click", async () => {
      drTest.disabled = true; drTest.textContent = "Kicking…";
      const ok = await kickDrawer();
      drStatus.textContent = ok ? "Kick sent." : "No connected drawer printer found — connect one first.";
      if (!ok) Toast.err("Drawer kick failed — connect a printer first.");
      drTest.disabled = false; drTest.textContent = "Test drawer kick";
    });
  }
}

async function init() {
  await requireAuth({ roles: ["owner", "manager"], page: "settings" });
  mountShell("/src/pages/settings.html", { title: "Settings" });
  const companySnap = await getDoc(doc(db, "companies", Session.get().companyId));
  company = companySnap.exists() ? companySnap.data() : {};
  printerCfg = (await TenantDB.getDocById("settings", "company").catch(() => null)) || {};
  renderBody();
}

init();

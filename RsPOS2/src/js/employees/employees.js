// employees.js — HR roster (unchanged) + direct account creation & access
// management. There's no invite flow anymore: an owner creates a staff
// member's login directly (username + temp password + role), using
// admin-create-account.js's secondary-app trick so the owner's own session
// is never disturbed. Per-role default page access lives in
// companies/{id}/rolePermissions/{role} (edited from Settings); an owner
// can additionally override individual pages for one specific person here.
//
// Create user / Edit access render as full in-page panels (not modal
// popups) — the page-access checklist has 17 rows, and squeezing that into
// a narrow popup made the two-column grid wrap awkwardly, visually
// drifting checkboxes away from their own labels. A full-width panel and a
// single vertical list (nav order, top to bottom) fixes both the cramped
// layout and the ordering.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal } from "../core/ui.js";
import { ROLE_LABELS, ALL_ROLES } from "../core/shell.js";
import { PAGE_KEYS, PAGE_LABELS, mergePermissions } from "../core/permissions.js";
import {
  createAccountForOther, normalizeUsername, isUsernameAvailable, emailForAccount, isSyntheticEmail,
} from "../core/admin-create-account.js";
import { db } from "../../config/firebase-config.js";
import {
  doc, getDoc, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let activeTab = "staff";
let employees = [];
let members = [];
let branches = [];
const bodyEl = document.getElementById("emp-body");

// access tab has three views: the roster table, the create-user panel, and
// the edit-access panel for one existing member.
let accessView = "list"; // "list" | "create" | "edit"
let editingMemberId = null;

// Roles a company owner can assign to someone else. Owner itself is
// deliberately excluded here — promoting a co-owner is a bigger decision
// than a routine staff add; do it via the role dropdown on an existing
// member instead.
const ASSIGNABLE_ROLES = ALL_ROLES.filter((r) => r !== "owner");

function roleOptions(selected, list = ALL_ROLES) {
  return list.map((r) => `<option value="${r}" ${r === selected ? "selected" : ""}>${ROLE_LABELS[r]}</option>`).join("");
}

// "Auto branch from logged-in user": a member's assigned branch is stamped
// here once, on the member doc (branchId/branchName) — session.js already
// reads m.branchId when hydrating a session at login, so once this is set,
// the person's till is set automatically from then on, without them ever
// needing to visit Branches and manually "switch till" themselves. Left
// unassigned ("No branch assigned") on purpose stays valid — a company
// that hasn't adopted per-staff branch assignment yet, or a role that
// legitimately floats between branches, isn't forced to pick one.
function branchOptions(selectedId) {
  const opts = [`<option value="" ${!selectedId ? "selected" : ""}>No branch assigned</option>`]
    .concat(branches.map((b) => `<option value="${b.id}" ${b.id === selectedId ? "selected" : ""}>${b.name}</option>`));
  return opts.join("");
}

async function fetchRolePermDoc(role) {
  try {
    const snap = await getDoc(doc(db, "companies", Session.get().companyId, "rolePermissions", role));
    return snap.exists() ? snap.data() : null;
  } catch (e) {
    console.warn("rolePermissions fetch failed", e);
    return null;
  }
}

// Single vertical list, PAGE_KEYS order (which is nav order, top to
// bottom) — no multi-column grid, so there's never any ambiguity about
// which checkbox belongs to which label regardless of label length.
function checklistHtml(effectiveMap, idPrefix) {
  return `<div class="field"><label>Page access</label>
    <div style="display:flex;flex-direction:column;gap:2px;margin-top:6px;max-width:360px">
      ${PAGE_KEYS.map((k) => `
        <label style="display:flex;align-items:center;gap:10px;font-weight:400;padding:6px 4px">
          <input type="checkbox" id="${idPrefix}-${k}" ${effectiveMap[k] ? "checked" : ""} />
          <span>${PAGE_LABELS[k]}</span>
        </label>`).join("")}
    </div></div>`;
}

function readChecklist(container, idPrefix) {
  const out = {};
  for (const k of PAGE_KEYS) out[k] = container.querySelector(`#${idPrefix}-${k}`).checked;
  return out;
}

/** Only the keys where `edited` differs from `roleDefault` become overrides
 * — this is what keeps permissionOverrides small and keeps role-level
 * changes (edited later in Settings) flowing through for anyone who wasn't
 * individually overridden. */
function diffOverrides(roleDefault, edited) {
  const overrides = {};
  for (const k of PAGE_KEYS) if (!!edited[k] !== !!roleDefault[k]) overrides[k] = edited[k];
  return overrides;
}

function renderStaffTab() {
  bodyEl.innerHTML = `
    <div class="toolbar"><h2 style="margin:0">Staff roster</h2><div class="spacer"></div><button class="btn btn-primary" id="emp-add" type="button">Add staff</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Name</th><th>Job title</th><th>Phone</th><th>Branch</th><th>Status</th><th></th></tr></thead>
      <tbody>${employees.map((e) => `<tr>
        <td>${e.name}</td><td>${ROLE_LABELS[e.jobRole] || e.jobRole || ""}</td><td class="mono">${e.phone || ""}</td><td>${e.branchName || ""}</td>
        <td><span class="badge ${e.status === "active" ? "badge-ok" : "badge-muted"}">${e.status || "active"}</span></td>
        <td style="text-align:right"><button class="btn btn-sm" data-edit="${e.id}" type="button">Edit</button> <button class="btn btn-sm btn-ghost" data-del="${e.id}" type="button">Delete</button></td>
      </tr>`).join("") || `<tr><td colspan="6"><div class="empty-state"><h3>No staff records yet</h3></div></td></tr>`}</tbody>
    </table></div>`;
  document.getElementById("emp-add").addEventListener("click", () => openStaffEditor(null));
  bodyEl.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openStaffEditor(employees.find((e) => e.id === b.dataset.edit))));
  bodyEl.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const emp = employees.find((e) => e.id === b.dataset.del);
    if (!confirm(`Remove ${emp.name} from the staff roster?`)) return;
    await TenantDB.deleteDocById("employees", emp.id).then(() => Toast.ok("Removed")).catch((e) => Toast.err(e.message));
  }));
}

function openStaffEditor(emp) {
  const isNew = !emp;
  Modal.open({
    title: isNew ? "Add staff" : `Edit ${emp.name}`,
    bodyHtml: `
      <div class="field"><label>Full name</label><input id="se-name" value="${emp?.name || ""}" /></div>
      <div class="field-row">
        <div class="field"><label>Phone</label><input id="se-phone" value="${emp?.phone || ""}" /></div>
        <div class="field"><label>Job title</label><select id="se-role">${roleOptions(emp?.jobRole || "cashier")}</select></div>
      </div>
      <div class="field"><label>Status</label><select id="se-status"><option ${emp?.status !== "inactive" ? "selected" : ""}>active</option><option ${emp?.status === "inactive" ? "selected" : ""}>inactive</option></select></div>
      <div id="se-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="se-save" type="button">${isNew ? "Add" : "Save"}</button>`,
    onMount(body, close) {
      body.querySelector("#se-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#se-error");
        const payload = {
          name: body.querySelector("#se-name").value.trim(),
          phone: body.querySelector("#se-phone").value.trim(),
          jobRole: body.querySelector("#se-role").value,
          status: body.querySelector("#se-status").value,
        };
        if (!payload.name) { errEl.textContent = "Name is required."; errEl.hidden = false; return; }
        try {
          if (emp) await TenantDB.updateDocById("employees", emp.id, payload);
          else await TenantDB.createDoc("employees", payload);
          Toast.ok(`Staff record ${isNew ? "added" : "updated"}`);
          close();
        } catch (err) { errEl.textContent = "Failed: " + err.message; errEl.hidden = false; }
      });
    },
  });
}

function renderAccessTab() {
  if (accessView === "create") return renderCreateUserPanel();
  if (accessView === "edit") return renderEditAccessPanel(members.find((m) => m.id === editingMemberId));
  renderAccessList();
}

function renderAccessList() {
  // Matches firestore.rules exactly: role changes, deactivation, account
  // creation, and permission edits are owner-only there, so a manager sees
  // this tab read-only rather than controls that would 403 when clicked.
  const isOwner = Session.get()?.role === "owner";
  bodyEl.innerHTML = `
    <div class="toolbar"><h2 style="margin:0">Team access</h2><div class="spacer"></div>${isOwner ? `<button class="btn btn-primary" id="acc-new" type="button">Create user</button>` : ""}</div>
    ${!isOwner ? `<p class="hint">Only the company admin can create accounts, change roles, or edit access.</p>` : ""}
    <div class="table-wrap"><table>
      <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
      <tbody>${members.map((m) => `<tr>
        <td>${m.name}</td><td class="mono">${m.username || "—"}</td>
        <td>${isOwner ? `<select data-role="${m.id}" ${m.id === Session.get()?.uid ? "disabled title='Use another owner account to change your own role'" : ""}>${roleOptions(m.role, ALL_ROLES)}</select>` : ROLE_LABELS[m.role] || m.role}</td>
        <td><span class="badge ${m.active ? "badge-ok" : "badge-muted"}">${m.active ? "active" : "deactivated"}</span></td>
        <td style="text-align:right">
          ${isOwner ? `<button class="btn btn-sm" data-access="${m.id}" type="button">Edit access</button>` : ""}
          ${isOwner && m.id !== Session.get()?.uid ? ` <button class="btn btn-sm btn-ghost" data-toggle="${m.id}" type="button">${m.active ? "Deactivate" : "Reactivate"}</button>` : ""}
        </td>
      </tr>`).join("")}</tbody>
    </table></div>`;

  if (!isOwner) return;
  document.getElementById("acc-new").addEventListener("click", () => { accessView = "create"; renderAccessTab(); });
  bodyEl.querySelectorAll("[data-role]").forEach((sel) => sel.addEventListener("change", async (e) => {
    try { await TenantDB.updateDocById("members", e.target.dataset.role, { role: e.target.value }); Toast.ok("Role updated"); }
    catch (err) { Toast.err("Failed: " + err.message); }
  }));
  bodyEl.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", async () => {
    const m = members.find((x) => x.id === b.dataset.toggle);
    try { await TenantDB.updateDocById("members", m.id, { active: !m.active }); Toast.ok(m.active ? "Deactivated" : "Reactivated"); }
    catch (err) { Toast.err("Failed: " + err.message); }
  }));
  bodyEl.querySelectorAll("[data-access]").forEach((b) => b.addEventListener("click", () => {
    editingMemberId = b.dataset.access;
    accessView = "edit";
    renderAccessTab();
  }));
}

function renderCreateUserPanel() {
  let currentRole = "cashier";

  bodyEl.innerHTML = `
    <div class="toolbar"><button class="btn btn-sm" id="cu-back" type="button">&larr; Back to team access</button></div>
    <div class="card" style="max-width:640px">
      <h2 style="margin-top:0">Create user</h2>
      <div class="field"><label>Full name</label><input id="cu-name" /></div>
      <div class="field-row">
        <div class="field"><label>Username</label><input id="cu-username" placeholder="e.g. jsmith" autocomplete="off" /></div>
        <div class="field"><label>Role</label><select id="cu-role">${roleOptions(currentRole, ASSIGNABLE_ROLES)}</select></div>
      </div>
      <div class="field"><label>Branch <span class="hint">(auto-fills their till at login — leave unassigned if this role isn't tied to one branch)</span></label><select id="cu-branch">${branchOptions(null)}</select></div>
      <div class="field"><label>Recovery email (optional)</label><input id="cu-email" type="email" placeholder="Leave blank if none" /></div>
      <div class="field"><label>Temporary password (min. 8 characters)</label><input id="cu-password" type="password" minlength="8" /></div>
      <div id="cu-checklist-wrap"><p class="hint">Loading page access…</p></div>
      <p class="hint">Unchecked pages won't show in this person's sidebar, even if their role would otherwise allow it.</p>
      <div id="cu-error" class="error-banner" hidden></div>
      <button class="btn btn-primary" id="cu-save" type="button">Create user</button>
    </div>`;

  document.getElementById("cu-back").addEventListener("click", () => { accessView = "list"; renderAccessTab(); });

  const rebuildChecklist = async () => {
    const rolePermDoc = await fetchRolePermDoc(currentRole);
    const effective = mergePermissions(currentRole, rolePermDoc, null);
    document.getElementById("cu-checklist-wrap").innerHTML = checklistHtml(effective, "cu");
  };
  rebuildChecklist();

  document.getElementById("cu-role").addEventListener("change", (e) => {
    currentRole = e.target.value;
    rebuildChecklist();
  });

  document.getElementById("cu-save").addEventListener("click", async () => {
    const errEl = document.getElementById("cu-error");
    const saveBtn = document.getElementById("cu-save");
    const name = document.getElementById("cu-name").value.trim();
    const recoveryEmail = document.getElementById("cu-email").value.trim();
    const password = document.getElementById("cu-password").value;
    const role = document.getElementById("cu-role").value;
    const { ok, value: username, error } = normalizeUsername(document.getElementById("cu-username").value);

    if (!name || password.length < 8) { errEl.textContent = "Name is required and password must be at least 8 characters."; errEl.hidden = false; return; }
    if (!ok) { errEl.textContent = error; errEl.hidden = false; return; }

    saveBtn.disabled = true; saveBtn.textContent = "Creating…";
    try {
      if (!(await isUsernameAvailable(username))) throw new Error("That username is already taken.");

      const rolePermDoc = await fetchRolePermDoc(role);
      const roleDefault = mergePermissions(role, rolePermDoc, null);
      const edited = readChecklist(document, "cu");
      const permissionOverrides = diffOverrides(roleDefault, edited);

      const s = Session.get();
      const email = emailForAccount(username, recoveryEmail);
      const newUid = await createAccountForOther(email, password);
      const branchId = document.getElementById("cu-branch").value || null;
      const branch = branchId ? branches.find((b) => b.id === branchId) : null;

      const batch = writeBatch(db);
      batch.set(doc(db, "usernames", username), {
        email, uid: newUid, companyId: s.companyId, createdAt: serverTimestamp(), createdBy: s.uid,
      });
      batch.set(doc(db, "companies", s.companyId, "members", newUid), {
        uid: newUid, role, active: true, name, email, username, permissionOverrides,
        branchId, branchName: branch?.name || null,
        createdAt: serverTimestamp(), createdBy: s.uid,
      });
      await batch.commit();

      Toast.ok(`User created${isSyntheticEmail(email) ? " (no recovery email set — see hint on password reset)" : ""}`);
      accessView = "list";
      renderAccessTab();
    } catch (err) {
      errEl.textContent = "Failed: " + err.message;
      errEl.hidden = false;
      saveBtn.disabled = false; saveBtn.textContent = "Create user";
    }
  });
}

function renderEditAccessPanel(member) {
  if (!member) { accessView = "list"; renderAccessTab(); return; }

  bodyEl.innerHTML = `
    <div class="toolbar"><button class="btn btn-sm" id="am-back" type="button">&larr; Back to team access</button></div>
    <div class="card" style="max-width:640px">
      <h2 style="margin-top:0">Edit access — ${member.name}</h2>
      ${member.role !== "owner" ? `<div class="field"><label>Branch <span class="hint">(auto-fills their till at login)</span></label><select id="am-branch">${branchOptions(member.branchId || null)}</select></div>` : ""}
      <div id="am-checklist-wrap"><p class="hint">Loading…</p></div>
      <div id="am-error" class="error-banner" hidden></div>
      <button class="btn btn-primary" id="am-save" type="button">Save</button>
    </div>`;

  document.getElementById("am-back").addEventListener("click", () => { accessView = "list"; renderAccessTab(); });

  (async () => {
    const rolePermDoc = await fetchRolePermDoc(member.role);
    const roleDefault = mergePermissions(member.role, rolePermDoc, null);
    const effective = mergePermissions(member.role, rolePermDoc, member.permissionOverrides);
    document.getElementById("am-checklist-wrap").innerHTML = member.role === "owner"
      ? `<p class="hint">Owners always have full access — nothing to restrict here.</p>`
      : checklistHtml(effective, "am");

    if (member.role === "owner") { document.getElementById("am-save").hidden = true; return; }

    document.getElementById("am-save").addEventListener("click", async () => {
      const errEl = document.getElementById("am-error");
      try {
        const edited = readChecklist(document, "am");
        const permissionOverrides = diffOverrides(roleDefault, edited);
        const branchId = document.getElementById("am-branch").value || null;
        const branch = branchId ? branches.find((b) => b.id === branchId) : null;
        await TenantDB.updateDocById("members", member.id, { permissionOverrides, branchId, branchName: branch?.name || null });
        Toast.ok("Access updated");
        accessView = "list";
        renderAccessTab();
      } catch (err) { errEl.textContent = "Failed: " + err.message; errEl.hidden = false; }
    });
  })();
}

function switchTab(tab) {
  activeTab = tab;
  accessView = "list"; // leaving/entering the tab always resets to the list view
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  tab === "staff" ? renderStaffTab() : renderAccessTab();
}

async function init() {
  await requireAuth({ roles: ["owner", "manager"], page: "employees" });
  mountShell("/src/pages/employees.html", { title: "Employees & Access" });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  TenantDB.watchDocs("employees", [TenantDB.orderBy("name")], (list) => { employees = list; if (activeTab === "staff") renderStaffTab(); });
  TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], (list) => { branches = list; });
  TenantDB.watchDocs("members", [], (list) => {
    members = list;
    // A live update to `members` shouldn't yank someone back to the list
    // view mid-edit — only re-render the create/edit panels' own table-free
    // state stays put; the roster table re-renders live as before.
    if (activeTab === "access" && accessView === "list") renderAccessTab();
  });
  renderStaffTab();
}

init();

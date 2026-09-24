// branches.js — PRD "Branch Management": unlimited branches, branch
// dashboard context. Registration already creates one branch; this is the
// add/edit/switch-branch UI that was missing. Switching sets
// Session.setBranch(), which is what checkout.js stamps onto every sale and
// inventory movement — so this page is what makes multi-branch actually
// mean something at the data layer, not just a label.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal } from "../core/ui.js";

const grid = document.getElementById("branches-grid");
let branches = [];
let registers = []; // all registers across all branches; filtered per-branch in the UI

function registersFor(branchId) { return registers.filter((r) => r.branchId === branchId); }

function render() {
  const activeBranchId = Session.get()?.branchId;
  grid.innerHTML = branches.map((b) => {
    const regs = registersFor(b.id);
    return `
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:flex-start">
        <h3>${b.name}</h3>
        <span class="badge ${b.isActive !== false ? "badge-ok" : "badge-muted"}">${b.isActive !== false ? "Active" : "Inactive"}</span>
      </div>
      <p>${b.address || ""}</p>
      <p class="mono hint">${b.phone || ""}</p>
      <div class="hint" style="margin:8px 0 4px">Registers: ${regs.length ? regs.map((r) => r.name + (r.isActive === false ? " (inactive)" : "")).join(", ") : "none set up yet"}</div>
      ${activeBranchId === b.id
        ? `<span class="badge badge-ok">&#9679; This is your active till</span>`
        : `<button class="btn btn-sm" data-switch="${b.id}" type="button">Switch till here</button>`}
      <button class="btn btn-sm" data-edit="${b.id}" type="button" style="margin-left:6px">Edit</button>
      <button class="btn btn-sm" data-registers="${b.id}" type="button" style="margin-left:6px">Manage registers</button>
    </div>`;
  }).join("") || `<div class="empty-state"><h3>No branches yet</h3></div>`;

  grid.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openEditor(branches.find((x) => x.id === b.dataset.edit))));
  grid.querySelectorAll("[data-registers]").forEach((b) => b.addEventListener("click", () => openRegisters(branches.find((x) => x.id === b.dataset.registers))));
  grid.querySelectorAll("[data-switch]").forEach((b) => b.addEventListener("click", () => {
    const branch = branches.find((x) => x.id === b.dataset.switch);
    Session.setBranch(branch.id, branch.name);
    Toast.ok(`Active till switched to ${branch.name}`);
    render();
  }));
}

/** Add/rename/retire the named physical tills within one branch — what
 * Open Day's register dropdown (cash-register.js) is populated from. Kept
 * as a modal here rather than a separate page since a branch typically has
 * only a handful of registers and this avoids yet another nav item for a
 * small, branch-scoped list. */
function openRegisters(branch) {
  function bodyHtml() {
    const regs = registersFor(branch.id);
    return `
      <p class="hint">Registers let a cashier pick which physical till they're opening at Open Day, instead of just an auto-generated device ID.</p>
      <div id="rg-list" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
        ${regs.length ? regs.map((r) => `
          <div style="display:flex;align-items:center;gap:8px">
            <input class="rg-name-input" data-id="${r.id}" value="${r.name}" style="flex:1" />
            <label class="checkbox-row" style="margin:0"><input type="checkbox" class="rg-active-input" data-id="${r.id}" ${r.isActive !== false ? "checked" : ""} /> Active</label>
            <button class="btn btn-sm" data-save-reg="${r.id}" type="button">Save</button>
          </div>`).join("") : `<p class="hint">No registers yet — add one below.</p>`}
      </div>
      <div class="field-row">
        <div class="field" style="flex:1"><label>New register name</label><input id="rg-new-name" placeholder="e.g. Counter 1" /></div>
        <button class="btn btn-primary" id="rg-add" type="button" style="align-self:flex-end;height:38px">Add</button>
      </div>
      <div id="rg-error" class="error-banner" hidden></div>`;
  }

  Modal.open({
    title: `Registers — ${branch.name}`,
    bodyHtml: bodyHtml(),
    onMount(body, close) {
      function bind() {
        body.querySelectorAll("[data-save-reg]").forEach((btn) => btn.addEventListener("click", async () => {
          const id = btn.dataset.saveReg;
          const name = body.querySelector(`.rg-name-input[data-id="${id}"]`).value.trim();
          const isActive = body.querySelector(`.rg-active-input[data-id="${id}"]`).checked;
          if (!name) return;
          btn.disabled = true; btn.textContent = "Saving…";
          try {
            await TenantDB.updateDocById("registers", id, { name, isActive });
            Toast.ok("Register updated");
          } catch (err) { Toast.err("Save failed: " + err.message); }
          btn.disabled = false; btn.textContent = "Save";
        }));
        body.querySelector("#rg-add").addEventListener("click", async () => {
          const errEl = body.querySelector("#rg-error");
          errEl.hidden = true;
          const nameEl = body.querySelector("#rg-new-name");
          const name = nameEl.value.trim();
          if (!name) { errEl.textContent = "Enter a register name."; errEl.hidden = false; return; }
          const addBtn = body.querySelector("#rg-add");
          addBtn.disabled = true;
          try {
            await TenantDB.createDoc("registers", { name, branchId: branch.id, isActive: true });
            Toast.ok("Register added");
            close();
            // Re-open so the list reflects the just-created register — the
            // watchDocs listener in init() will have the new doc by the
            // time this microtask runs.
            setTimeout(() => openRegisters(branch), 0);
          } catch (err) { errEl.textContent = "Save failed: " + err.message; errEl.hidden = false; addBtn.disabled = false; }
        });
      }
      bind();
    },
    onClose() {},
  });
}

function openEditor(branch) {
  const isNew = !branch;
  Modal.open({
    title: isNew ? "Add branch" : `Edit ${branch.name}`,
    bodyHtml: `
      <div class="field"><label>Branch name</label><input id="be-name" value="${branch?.name || ""}" /></div>
      <div class="field"><label>Address</label><input id="be-addr" value="${branch?.address || ""}" /></div>
      <div class="field"><label>Phone</label><input id="be-phone" value="${branch?.phone || ""}" /></div>
      <div class="checkbox-row"><input type="checkbox" id="be-active" ${branch?.isActive !== false ? "checked" : ""} /><label style="margin:0" for="be-active">Active</label></div>
      <div id="be-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="be-save" type="button">${isNew ? "Create" : "Save"}</button>`,
    onMount(body, close) {
      body.querySelector("#be-save").addEventListener("click", async () => {
        const errEl = body.querySelector("#be-error");
        const payload = {
          name: body.querySelector("#be-name").value.trim(),
          address: body.querySelector("#be-addr").value.trim(),
          phone: body.querySelector("#be-phone").value.trim(),
          isActive: body.querySelector("#be-active").checked,
        };
        if (!payload.name) { errEl.textContent = "Branch name is required."; errEl.hidden = false; return; }
        try {
          if (branch) await TenantDB.updateDocById("branches", branch.id, payload);
          else await TenantDB.createDoc("branches", payload);
          Toast.ok(`Branch ${isNew ? "added" : "updated"}`);
          close();
        } catch (err) {
          errEl.textContent = "Save failed: " + err.message;
          errEl.hidden = false;
        }
      });
    },
  });
}

document.getElementById("br-add").addEventListener("click", () => openEditor(null));

async function init() {
  await requireAuth({ roles: ["owner", "manager"], page: "branches" });
  mountShell("/src/pages/branches.html", { title: "Branches" });
  TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], (list) => {
    branches = list;
    render();
  });
  TenantDB.watchDocs("registers", [TenantDB.orderBy("name")], (list) => {
    registers = list;
    render();
  });
  Session.onChange(render);
}

init();

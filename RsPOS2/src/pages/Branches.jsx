// Branches.jsx — ported from src/pages/branches.html + src/js/branches/branches.js.
// Registration already creates one branch; this is the add/edit/switch-
// branch UI that was missing. Switching sets Session.setBranch(), which is
// what checkout.js/completeCheckout stamps onto every sale and inventory
// movement — so this page is what makes multi-branch actually mean
// something at the data layer, not just a label.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";

function BranchEditor({ branch, onClose }) {
  const toast = useToast();
  const isNew = !branch;
  const [name, setName] = useState(branch?.name || "");
  const [address, setAddress] = useState(branch?.address || "");
  const [phone, setPhone] = useState(branch?.phone || "");
  const [isActive, setIsActive] = useState(branch?.isActive !== false);
  const [error, setError] = useState("");

  async function save() {
    const payload = { name: name.trim(), address: address.trim(), phone: phone.trim(), isActive };
    if (!payload.name) { setError("Branch name is required."); return; }
    try {
      if (branch) await TenantDB.updateDocById("branches", branch.id, payload);
      else await TenantDB.createDoc("branches", payload);
      toast.ok(`Branch ${isNew ? "added" : "updated"}`);
      onClose();
    } catch (err) {
      setError("Save failed: " + err.message);
    }
  }

  return (
    <Modal title={isNew ? "Add branch" : `Edit ${branch.name}`} onClose={onClose}>
      <div className="field"><label>Branch name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>Address</label><input value={address} onChange={(e) => setAddress(e.target.value)} /></div>
      <div className="field"><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="checkbox-row"><input type="checkbox" id="be-active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /><label style={{ margin: 0 }} htmlFor="be-active">Active</label></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>{isNew ? "Create" : "Save"}</button>
    </Modal>
  );
}

function RegistersModal({ branch, registers, onClose }) {
  const toast = useToast();
  const [newName, setNewName] = useState("");
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState(null);
  const [drafts, setDrafts] = useState(() => {
    const d = {};
    for (const r of registers) d[r.id] = { name: r.name, isActive: r.isActive !== false };
    return d;
  });

  async function saveOne(id) {
    const draft = drafts[id];
    if (!draft?.name?.trim()) return;
    setSavingId(id);
    try {
      await TenantDB.updateDocById("registers", id, { name: draft.name.trim(), isActive: draft.isActive });
      toast.ok("Register updated");
    } catch (err) {
      toast.err("Save failed: " + err.message);
    }
    setSavingId(null);
  }

  async function addRegister() {
    setError("");
    const name = newName.trim();
    if (!name) { setError("Enter a register name."); return; }
    try {
      await TenantDB.createDoc("registers", { name, branchId: branch.id, isActive: true });
      toast.ok("Register added");
      setNewName("");
    } catch (err) {
      setError("Save failed: " + err.message);
    }
  }

  return (
    <Modal title={`Registers — ${branch.name}`} onClose={onClose}>
      <p className="hint">Registers let a cashier pick which physical till they're opening at Open Day, instead of just an auto-generated device ID.</p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
        {registers.length ? registers.map((r) => (
          <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input style={{ flex: 1 }} value={drafts[r.id]?.name ?? r.name}
              onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...d[r.id], name: e.target.value } }))} />
            <label className="checkbox-row" style={{ margin: 0 }}>
              <input type="checkbox" checked={drafts[r.id]?.isActive ?? (r.isActive !== false)}
                onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: { ...d[r.id], isActive: e.target.checked } }))} /> Active
            </label>
            <button className="btn btn-sm" type="button" disabled={savingId === r.id} onClick={() => saveOne(r.id)}>{savingId === r.id ? "Saving…" : "Save"}</button>
          </div>
        )) : <p className="hint">No registers yet — add one below.</p>}
      </div>
      <div className="field-row">
        <div className="field" style={{ flex: 1 }}><label>New register name</label><input placeholder="e.g. Counter 1" value={newName} onChange={(e) => setNewName(e.target.value)} /></div>
        <button className="btn btn-primary" type="button" style={{ alignSelf: "flex-end", height: 38 }} onClick={addRegister}>Add</button>
      </div>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

function BranchesInner() {
  const toast = useToast();
  const { session } = useSession();
  const [branches, setBranches] = useState([]);
  const [registers, setRegisters] = useState([]);
  const [editing, setEditing] = useState(null); // branch | null | undefined (undefined = closed)
  const [showEditor, setShowEditor] = useState(false);
  const [registersFor, setRegistersFor] = useState(null); // branch

  useEffect(() => TenantDB.watchDocs("branches", [TenantDB.orderBy("name")], setBranches), []);
  useEffect(() => TenantDB.watchDocs("registers", [TenantDB.orderBy("name")], setRegisters), []);

  function regsFor(branchId) { return registers.filter((r) => r.branchId === branchId); }

  function switchTill(branch) {
    Session.setBranch(branch.id, branch.name);
    toast.ok(`Active till switched to ${branch.name}`);
  }

  return (
    <Shell title="Branches">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Branches</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => { setEditing(null); setShowEditor(true); }}>+ Add branch</button>
        </div>
        {!branches.length ? (
          <div className="empty-state"><h3>No branches yet</h3></div>
        ) : (
          <div className="grid grid-2">
            {branches.map((b) => {
              const regs = regsFor(b.id);
              const isActiveTill = session?.branchId === b.id;
              return (
                <div className="card" key={b.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <h3>{b.name}</h3>
                    <span className={`badge ${b.isActive !== false ? "badge-ok" : "badge-muted"}`}>{b.isActive !== false ? "Active" : "Inactive"}</span>
                  </div>
                  <p>{b.address || ""}</p>
                  <p className="mono hint">{b.phone || ""}</p>
                  <div className="hint" style={{ margin: "8px 0 4px" }}>Registers: {regs.length ? regs.map((r) => r.name + (r.isActive === false ? " (inactive)" : "")).join(", ") : "none set up yet"}</div>
                  {isActiveTill
                    ? <span className="badge badge-ok">&#9679; This is your active till</span>
                    : <button className="btn btn-sm" type="button" onClick={() => switchTill(b)}>Switch till here</button>}
                  <button className="btn btn-sm" type="button" style={{ marginLeft: 6 }} onClick={() => { setEditing(b); setShowEditor(true); }}>Edit</button>
                  <button className="btn btn-sm" type="button" style={{ marginLeft: 6 }} onClick={() => setRegistersFor(b)}>Manage registers</button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {showEditor && <BranchEditor branch={editing} onClose={() => setShowEditor(false)} />}
      {registersFor && <RegistersModal branch={registersFor} registers={regsFor(registersFor.id)} onClose={() => setRegistersFor(null)} />}
    </Shell>
  );
}

export default function Branches() {
  return (
    <RequireAuth roles={["owner", "manager"]} page="branches">
      <BranchesInner />
    </RequireAuth>
  );
}

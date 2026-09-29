// Employees.jsx — ported from src/pages/employees.html + src/js/employees/employees.js.
// HR roster (Staff tab, unchanged shape) + direct account creation & access
// management (Access tab). There's no invite flow: an owner creates a
// staff member's login directly (username + temp password + role), using
// adminCreateAccount.js's secondary-app trick so the owner's own session
// is never disturbed. Per-role default page access lives in
// companies/{id}/rolePermissions/{role} (edited from Settings); an owner
// can additionally override individual pages for one specific person here.
//
// Create user / Edit access render as full in-page panels (not modal
// popups) — the page-access checklist has many rows, and a modal made the
// two-column grid wrap awkwardly. A full-width panel + single vertical
// list (nav order, top to bottom) fixes both.
import React, { useEffect, useState } from "react";
import { doc, getDoc, writeBatch, serverTimestamp } from "firebase/firestore";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell, ROLE_LABELS, ALL_ROLES } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { db } from "../firebase.js";
import { PAGE_KEYS, PAGE_LABELS, mergePermissions } from "../lib/permissions.js";
import {
  createAccountForOther, normalizeUsername, isUsernameAvailable, emailForAccount, isSyntheticEmail,
} from "../lib/adminCreateAccount.js";

// Roles a company owner can assign to someone else. Owner itself is
// deliberately excluded — promoting a co-owner is a bigger decision than a
// routine staff add; do it via the role dropdown on an existing member.
const ASSIGNABLE_ROLES = ALL_ROLES.filter((r) => r !== "owner");

function diffOverrides(roleDefault, edited) {
  const overrides = {};
  for (const k of PAGE_KEYS) if (!!edited[k] !== !!roleDefault[k]) overrides[k] = edited[k];
  return overrides;
}

/** Single vertical list, PAGE_KEYS order (nav order, top to bottom). */
function PageAccessChecklist({ checks, setChecks }) {
  return (
    <div className="field">
      <label>Page access</label>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 6, maxWidth: 360 }}>
        {PAGE_KEYS.map((k) => (
          <label key={k} style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
            <input type="checkbox" checked={!!checks[k]} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.target.checked }))} />
            <span>{PAGE_LABELS[k]}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function StaffEditor({ emp, onClose }) {
  const toast = useToast();
  const isNew = !emp;
  const [name, setName] = useState(emp?.name || "");
  const [phone, setPhone] = useState(emp?.phone || "");
  const [jobRole, setJobRole] = useState(emp?.jobRole || "cashier");
  const [status, setStatus] = useState(emp?.status !== "inactive" ? "active" : "inactive");
  const [error, setError] = useState("");

  async function save() {
    const payload = { name: name.trim(), phone: phone.trim(), jobRole, status };
    if (!payload.name) { setError("Name is required."); return; }
    try {
      if (emp) await TenantDB.updateDocById("employees", emp.id, payload);
      else await TenantDB.createDoc("employees", payload);
      toast.ok(`Staff record ${isNew ? "added" : "updated"}`);
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title={isNew ? "Add staff" : `Edit ${emp.name}`} onClose={onClose}>
      <div className="field"><label>Full name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field-row">
        <div className="field"><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="field"><label>Job title</label>
          <select value={jobRole} onChange={(e) => setJobRole(e.target.value)}>
            {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </div>
      </div>
      <div className="field"><label>Status</label>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">active</option>
          <option value="inactive">inactive</option>
        </select>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>{isNew ? "Add" : "Save"}</button>
    </Modal>
  );
}

function StaffTab() {
  const toast = useToast();
  const [employees, setEmployees] = useState([]);
  const [employeeCursor, setEmployeeCursor] = useState(null);
  const [employeeHasMore, setEmployeeHasMore] = useState(false);
  const [employeeLoadingMore, setEmployeeLoadingMore] = useState(false);
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, emp = edit

  useEffect(() => {
    const unsubscribe = TenantDB.watchDocs(
      "employees",
      [TenantDB.orderBy("name"), TenantDB.limit(100)],
      (rows) => {
        setEmployees(rows);
        setEmployeeCursor(rows.length ? rows[rows.length - 1] : null);
        setEmployeeHasMore(rows.length === 100);
      },
    );
    return unsubscribe;
  }, []);

  async function loadMoreEmployees() {
    if (employeeLoadingMore || !employeeHasMore || !employeeCursor) return;
    setEmployeeLoadingMore(true);
    try {
      const page = await TenantDB.listPage("employees", [TenantDB.orderBy("name")], 100, employeeCursor);
      setEmployees((current) => [...new Map([...current, ...page.rows].map((x) => [x.id, x])).values()]);
      setEmployeeCursor(page.cursor);
      setEmployeeHasMore(page.hasMore);
    } catch (err) {
      toast.err("Couldn't load more staff: " + err.message);
    } finally {
      setEmployeeLoadingMore(false);
    }
  }

  async function del(emp) {
    if (!confirm(`Remove ${emp.name} from the staff roster?`)) return;
    try { await TenantDB.deleteDocById("employees", emp.id); toast.ok("Removed"); }
    catch (e) { toast.err(e.message); }
  }

  return (
    <>
      <div className="toolbar"><h2 style={{ margin: 0 }}>Staff roster</h2><div className="spacer"></div><button className="btn btn-primary" type="button" onClick={() => setEditing(null)}>Add staff</button></div>
      <div className="table-wrap"><table>
        <thead><tr><th>Name</th><th>Job title</th><th>Phone</th><th>Branch</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {employees.length ? employees.map((e) => (
            <tr key={e.id}>
              <td>{e.name}</td><td>{ROLE_LABELS[e.jobRole] || e.jobRole || ""}</td><td className="mono">{e.phone || ""}</td><td>{e.branchName || ""}</td>
              <td><span className={`badge ${e.status === "active" ? "badge-ok" : "badge-muted"}`}>{e.status || "active"}</span></td>
              <td style={{ textAlign: "right" }}>
                <button className="btn btn-sm" type="button" onClick={() => setEditing(e)}>Edit</button>{" "}
                <button className="btn btn-sm btn-ghost" type="button" onClick={() => del(e)}>Delete</button>
              </td>
            </tr>
          )) : <tr><td colSpan={6}><div className="empty-state"><h3>No staff records yet</h3></div></td></tr>}
        </tbody>
      </table></div>
      {employeeHasMore && (
        <div style={{ textAlign: "center", marginTop: 12 }}>
          <button className="btn" type="button" disabled={employeeLoadingMore} onClick={loadMoreEmployees}>
            {employeeLoadingMore ? "Loading…" : "Load more staff"}
          </button>
          {!employeeLoadingMore && <div className="hint" style={{ marginTop: 6 }}>{employees.length} staff records loaded</div>}
        </div>
      )}
      {editing !== undefined && <StaffEditor emp={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}

function CreateUserPanel({ branches, branchesHasMore, onLoadMoreBranches, onBack }) {
  const toast = useToast();
  const { session } = useSession();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState(ASSIGNABLE_ROLES[0]);
  const [branchId, setBranchId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [checks, setChecks] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rolePermDoc = await getDoc(doc(db, "companies", session.companyId, "rolePermissions", role)).then((s) => (s.exists() ? s.data() : null)).catch(() => null);
      if (!cancelled) setChecks(mergePermissions(role, rolePermDoc, null));
    })();
    return () => { cancelled = true; };
  }, [role, session.companyId]);

  async function save() {
    setError("");
    const { ok, value: normUsername, error: userErr } = normalizeUsername(username);
    if (!name.trim() || password.length < 8) { setError("Name is required and password must be at least 8 characters."); return; }
    if (!ok) { setError(userErr); return; }
    setSaving(true);
    try {
      if (!(await isUsernameAvailable(normUsername))) throw new Error("That username is already taken.");
      const rolePermDoc = await getDoc(doc(db, "companies", session.companyId, "rolePermissions", role)).then((s) => (s.exists() ? s.data() : null)).catch(() => null);
      const roleDefault = mergePermissions(role, rolePermDoc, null);
      const permissionOverrides = diffOverrides(roleDefault, checks);

      const accountEmail = emailForAccount(normUsername, email.trim());
      const newUid = await createAccountForOther(accountEmail, password);
      const branch = branchId ? branches.find((b) => b.id === branchId) : null;

      const batch = writeBatch(db);
      batch.set(doc(db, "usernames", normUsername), {
        email: accountEmail, uid: newUid, companyId: session.companyId, createdAt: serverTimestamp(), createdBy: session.uid,
      });
      batch.set(doc(db, "companies", session.companyId, "members", newUid), {
        uid: newUid, role, active: true, name: name.trim(), email: accountEmail, username: normUsername, permissionOverrides,
        branchId: branchId || null, branchName: branch?.name || null,
        createdAt: serverTimestamp(), createdBy: session.uid,
      });
      await batch.commit();

      toast.ok(`User created${isSyntheticEmail(accountEmail) ? " (no recovery email set — see hint on password reset)" : ""}`);
      onBack();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <>
      <div className="toolbar"><button className="btn btn-sm" type="button" onClick={onBack}>&larr; Back to team access</button></div>
      <div className="card" style={{ maxWidth: 640 }}>
        <h2 style={{ marginTop: 0 }}>Create user</h2>
        <div className="field"><label>Full name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field-row">
          <div className="field"><label>Username</label><input placeholder="e.g. jsmith" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></div>
          <div className="field"><label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
          </div>
        </div>
        <div className="field"><label>Branch <span className="hint">(auto-fills their till at login — leave unassigned if this role isn't tied to one branch)</span></label>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">No branch assigned</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {branchesHasMore && <button className="btn btn-sm" type="button" style={{ marginTop: 6 }} onClick={onLoadMoreBranches}>Load more branches</button>}
        </div>
        <div className="field"><label>Recovery email (optional)</label><input type="email" placeholder="Leave blank if none" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="field"><label>Temporary password (min. 8 characters)</label><input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <PageAccessChecklist checks={checks} setChecks={setChecks} />
        <p className="hint">Unchecked pages won't show in this person's sidebar, even if their role would otherwise allow it.</p>
        {error && <div className="error-banner">{error}</div>}
        <button className="btn btn-primary" type="button" disabled={saving} onClick={save}>{saving ? "Creating…" : "Create user"}</button>
      </div>
    </>
  );
}

function EditAccessPanel({ member, branches, branchesHasMore, onLoadMoreBranches, onBack }) {
  const toast = useToast();
  const [roleDefault, setRoleDefault] = useState(null);
  const [checks, setChecks] = useState({});
  const [branchId, setBranchId] = useState(member.branchId || "");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rolePermDoc = await getDoc(doc(db, "companies", member.companyId || Session.get().companyId, "rolePermissions", member.role)).then((s) => (s.exists() ? s.data() : null)).catch(() => null);
      if (cancelled) return;
      const rd = mergePermissions(member.role, rolePermDoc, null);
      setRoleDefault(rd);
      setChecks(mergePermissions(member.role, rolePermDoc, member.permissionOverrides));
      setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [member.id, member.role]);

  async function save() {
    setError("");
    setSaving(true);
    try {
      const permissionOverrides = diffOverrides(roleDefault, checks);
      const branch = branchId ? branches.find((b) => b.id === branchId) : null;
      await TenantDB.updateDocById("members", member.id, { permissionOverrides, branchId: branchId || null, branchName: branch?.name || null });
      toast.ok("Access updated");
      onBack();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <>
      <div className="toolbar"><button className="btn btn-sm" type="button" onClick={onBack}>&larr; Back to team access</button></div>
      <div className="card" style={{ maxWidth: 640 }}>
        <h2 style={{ marginTop: 0 }}>Edit access — {member.name}</h2>
        {member.role !== "owner" && (
          <div className="field"><label>Branch <span className="hint">(auto-fills their till at login)</span></label>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">No branch assigned</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            {branchesHasMore && <button className="btn btn-sm" type="button" style={{ marginTop: 6 }} onClick={onLoadMoreBranches}>Load more branches</button>}
          </div>
        )}
        {!loaded ? <p className="hint">Loading…</p>
          : member.role === "owner" ? <p className="hint">Owners always have full access — nothing to restrict here.</p>
          : <PageAccessChecklist checks={checks} setChecks={setChecks} />}
        {error && <div className="error-banner">{error}</div>}
        {member.role !== "owner" && <button className="btn btn-primary" type="button" disabled={saving || !loaded} onClick={save}>{saving ? "Saving…" : "Save"}</button>}
      </div>
    </>
  );
}

function AccessList({ members, membersHasMore, membersLoadingMore, onLoadMoreMembers, isOwner, onCreate, onEditAccess }) {
  const toast = useToast();
  const { session } = useSession();

  async function changeRole(memberId, role) {
    try { await TenantDB.updateDocById("members", memberId, { role }); toast.ok("Role updated"); }
    catch (err) { toast.err("Failed: " + err.message); }
  }
  async function toggleActive(m) {
    try { await TenantDB.updateDocById("members", m.id, { active: !m.active }); toast.ok(m.active ? "Deactivated" : "Reactivated"); }
    catch (err) { toast.err("Failed: " + err.message); }
  }

  return (
    <>
      <div className="toolbar"><h2 style={{ margin: 0 }}>Team access</h2><div className="spacer"></div>{isOwner && <button className="btn btn-primary" type="button" onClick={onCreate}>Create user</button>}</div>
      {!isOwner && <p className="hint">Only the company admin can create accounts, change roles, or edit access.</p>}
      <div className="table-wrap"><table>
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id}>
              <td>{m.name}</td>
              <td className="mono">{m.username || "—"}</td>
              <td>{isOwner ? (
                <select value={m.role} disabled={m.id === session?.uid} title={m.id === session?.uid ? "Use another owner account to change your own role" : undefined}
                  onChange={(e) => changeRole(m.id, e.target.value)}>
                  {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              ) : (ROLE_LABELS[m.role] || m.role)}</td>
              <td><span className={`badge ${m.active ? "badge-ok" : "badge-muted"}`}>{m.active ? "active" : "deactivated"}</span></td>
              <td style={{ textAlign: "right" }}>
                {isOwner && <button className="btn btn-sm" type="button" onClick={() => onEditAccess(m.id)}>Edit access</button>}
                {isOwner && m.id !== session?.uid && <> <button className="btn btn-sm btn-ghost" type="button" onClick={() => toggleActive(m)}>{m.active ? "Deactivate" : "Reactivate"}</button></>}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {membersHasMore && (
        <div style={{ textAlign: "center", marginTop: 12 }}>
          <button className="btn" type="button" disabled={membersLoadingMore} onClick={onLoadMoreMembers}>
            {membersLoadingMore ? "Loading…" : "Load more team members"}
          </button>
          {!membersLoadingMore && <div className="hint" style={{ marginTop: 6 }}>{members.length} members loaded</div>}
        </div>
      )}
    </>
  );
}

function EmployeesInner() {
  const { session } = useSession();
  const [tab, setTab] = useState("staff");
  const [accessView, setAccessView] = useState("list"); // "list" | "create" | "edit"
  const [editingMemberId, setEditingMemberId] = useState(null);
  const [members, setMembers] = useState([]);
  const [membersCursor, setMembersCursor] = useState(null);
  const [membersHasMore, setMembersHasMore] = useState(false);
  const [membersLoadingMore, setMembersLoadingMore] = useState(false);
  const [branches, setBranches] = useState([]);
  const [branchesCursor, setBranchesCursor] = useState(null);
  const [branchesHasMore, setBranchesHasMore] = useState(false);
  const isOwner = session?.role === "owner";

  useEffect(() => {
    const unsubscribe = TenantDB.watchDocs(
      "branches",
      [TenantDB.orderBy("name"), TenantDB.limit(100)],
      (rows) => {
        setBranches(rows);
        setBranchesCursor(rows.length ? rows[rows.length - 1] : null);
        setBranchesHasMore(rows.length === 100);
      },
    );
    return unsubscribe;
  }, []);
  useEffect(() => {
    const unsubscribe = TenantDB.watchDocs(
      "members",
      [TenantDB.limit(100)],
      (rows) => {
        setMembers(rows);
        setMembersCursor(rows.length ? rows[rows.length - 1] : null);
        setMembersHasMore(rows.length === 100);
      },
    );
    return unsubscribe;
  }, []);

  async function loadMoreMembers() {
    if (membersLoadingMore || !membersHasMore || !membersCursor) return;
    setMembersLoadingMore(true);
    try {
      const page = await TenantDB.listPage("members", [], 100, membersCursor);
      setMembers((current) => [...new Map([...current, ...page.rows].map((x) => [x.id, x])).values()]);
      setMembersCursor(page.cursor);
      setMembersHasMore(page.hasMore);
    } catch (err) {
      // Keep the first page usable if an older member document cannot be paged.
      console.warn("Couldn't load more team members", err);
    } finally {
      setMembersLoadingMore(false);
    }
  }

  async function loadMoreBranches() {
    if (!branchesHasMore || !branchesCursor) return;
    try {
      const page = await TenantDB.listPage("branches", [TenantDB.orderBy("name")], 100, branchesCursor);
      setBranches((current) => [...new Map([...current, ...page.rows].map((x) => [x.id, x])).values()]);
      setBranchesCursor(page.cursor);
      setBranchesHasMore(page.hasMore);
    } catch (err) {
      console.warn("Couldn't load more branches", err);
    }
  }

  function switchTab(t) { setTab(t); setAccessView("list"); }

  return (
    <Shell title="Employees & Access">
      <div className="content">
        <div className="tabs">
          <button className={`tab ${tab === "staff" ? "active" : ""}`} type="button" onClick={() => switchTab("staff")}>Staff roster</button>
          <button className={`tab ${tab === "access" ? "active" : ""}`} type="button" onClick={() => switchTab("access")}>Team access</button>
        </div>
        {tab === "staff" && <StaffTab />}
        {tab === "access" && accessView === "list" && (
          <AccessList members={members} membersHasMore={membersHasMore} membersLoadingMore={membersLoadingMore} onLoadMoreMembers={loadMoreMembers} isOwner={isOwner}
            onCreate={() => setAccessView("create")}
            onEditAccess={(id) => { setEditingMemberId(id); setAccessView("edit"); }} />
        )}
        {tab === "access" && accessView === "create" && (
          <CreateUserPanel branches={branches} branchesHasMore={branchesHasMore} onLoadMoreBranches={loadMoreBranches} onBack={() => setAccessView("list")} />
        )}
        {tab === "access" && accessView === "edit" && (() => {
          const member = members.find((m) => m.id === editingMemberId);
          return member ? <EditAccessPanel member={member} branches={branches} branchesHasMore={branchesHasMore} onLoadMoreBranches={loadMoreBranches} onBack={() => setAccessView("list")} /> : null;
        })()}
      </div>
    </Shell>
  );
}

export default function Employees() {
  return (
    <RequireAuth roles={["owner", "manager"]} page="employees">
      <EmployeesInner />
    </RequireAuth>
  );
}

// managerApproval.js — verifies a manager/owner's username+password to
// approve a Close Day whose cash variance exceeds the configured
// tolerance, without signing the current cashier out. Ported from
// src/js/lib/manager-approval.js.
//
// Kept in this phase (rather than deferred to cash-register.jsx's own
// Phase 4 pass) because refunds and sales both depend on till-guard.jsx,
// which in turn depends on the cashRegisterSessions doc this module's
// caller ultimately gates — see POS_TILL_GUARD_UPDATE.md. The Close Day
// UI itself (cash-register.jsx) is still a later phase; this is just the
// shared credential-check function, ready for it.
//
// Uses the same throwaway-second-Firebase-App pattern the original used
// (matching admin-create-account.js): signInWithEmailAndPassword always
// swaps whoever's signed in on the auth instance you call it on, and we
// need to check a manager's credentials while the cashier's own session
// on the primary `auth` stays untouched. Only the import source changed
// (npm "firebase/*" packages instead of the gstatic CDN, same as
// firebase.js) — logic is unchanged.
import { initializeApp, deleteApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { firebaseConfigObject, db, withAuthEmulator } from "../firebase.js";
import { Session } from "./session.jsx";

const APPROVER_ROLES = ["owner", "manager"];

/** Verifies { username, password } belong to an active owner/manager on
 * the CURRENT session's company. Returns { ok: true, name } or
 * { ok: false, error }. Never touches the calling cashier's own signed-in
 * session. */
export async function verifyManagerApproval(username, password) {
  const companyId = Session.get()?.companyId;
  if (!companyId) return { ok: false, error: "No active company session." };

  const pointer = await Session.resolveUsername((username || "").trim().toLowerCase());
  if (!pointer) return { ok: false, error: "We couldn't find that username." };
  if (pointer.companyId !== companyId) return { ok: false, error: "That account isn't a member of this company." };

  const tempApp = initializeApp(firebaseConfigObject, `approval-${Date.now()}`);
  const tempAuth = withAuthEmulator(getAuth(tempApp));
  try {
    const cred = await signInWithEmailAndPassword(tempAuth, pointer.email, password);
    const memberSnap = await getDoc(doc(db, "companies", companyId, "members", cred.user.uid));
    if (!memberSnap.exists() || memberSnap.data().active !== true) {
      return { ok: false, error: "That account isn't an active member of this company." };
    }
    const member = memberSnap.data();
    if (!APPROVER_ROLES.includes(member.role)) {
      return { ok: false, error: "Only an owner or manager can approve this." };
    }
    return { ok: true, name: member.name || username };
  } catch (e) {
    if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(e.code)) {
      return { ok: false, error: "Incorrect username or password." };
    }
    return { ok: false, error: "Verification failed: " + e.message };
  } finally {
    // Always tear down the temp app/auth, whether verification succeeded or not.
    try { await signOut(tempAuth); } catch { /* ignore */ }
    try { await deleteApp(tempApp); } catch { /* ignore */ }
  }
}

/** Verifies any active member's own username and password (staff
 * clocking in at a shared till, storeExtras.js). Returns
 * { ok: true, uid, name, role } or { ok: false, error }. Like
 * verifyManagerApproval, it never touches the till's signed-in session. */
export async function verifyStaffLogin(username, password) {
  const companyId = Session.get()?.companyId;
  if (!companyId) return { ok: false, error: "No active company session." };
  const pointer = await Session.resolveUsername((username || "").trim().toLowerCase());
  if (!pointer) return { ok: false, error: "We couldn't find that username." };
  if (pointer.companyId !== companyId) return { ok: false, error: "That account isn't a member of this company." };
  const tempApp = initializeApp(firebaseConfigObject, `clock-${Date.now()}`);
  const tempAuth = withAuthEmulator(getAuth(tempApp));
  try {
    const cred = await signInWithEmailAndPassword(tempAuth, pointer.email, password);
    const memberSnap = await getDoc(doc(db, "companies", companyId, "members", cred.user.uid));
    if (!memberSnap.exists() || memberSnap.data().active !== true) {
      return { ok: false, error: "That account isn't an active member of this company." };
    }
    const m = memberSnap.data();
    return { ok: true, uid: cred.user.uid, name: m.name || username, role: m.role };
  } catch (e) {
    if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(e.code)) {
      return { ok: false, error: "Incorrect username or password." };
    }
    return { ok: false, error: "Verification failed: " + e.message };
  } finally {
    try { await signOut(tempAuth); } catch { /* ignore */ }
    try { await deleteApp(tempApp); } catch { /* ignore */ }
  }
}

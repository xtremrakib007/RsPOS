// manager-approval.js — verifies a manager/owner's username+password to
// approve a Close Day whose cash variance exceeds the configured tolerance,
// without signing the current cashier out.
//
// Uses the same throwaway-second-Firebase-App pattern as
// core/admin-create-account.js, for the same reason: signInWithEmailAndPassword
// always swaps whoever's signed in on the auth instance you call it on, and
// we need to check a manager's credentials while the cashier's own session
// on the primary `auth` stays untouched.
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { firebaseConfig, db } from "../../config/firebase-config.js";
import { Session } from "../core/session.js";

const APPROVER_ROLES = ["owner", "manager"];

/** Verifies { username, password } belong to an active owner/manager on the
 * CURRENT session's company. Returns { ok: true, name } or { ok: false, error }.
 * Never touches the calling cashier's own signed-in session. */
export async function verifyManagerApproval(username, password) {
  const companyId = Session.get()?.companyId;
  if (!companyId) return { ok: false, error: "No active company session." };

  const pointer = await Session.resolveUsername((username || "").trim().toLowerCase());
  if (!pointer) return { ok: false, error: "We couldn't find that username." };
  if (pointer.companyId !== companyId) return { ok: false, error: "That account isn't a member of this company." };

  const tempApp = initializeApp(firebaseConfig, `approval-${Date.now()}`);
  const tempAuth = getAuth(tempApp);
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

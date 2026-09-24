// require-auth.js — every protected page's entry script calls this before
// touching the DOM or data (SRS 2.8): `await requireAuth({ roles: [...] })`.
import { auth, db } from "../../config/firebase-config.js";
import { Session } from "./session.js";
import { can } from "./permissions.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

function waitForAuthResolved() {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => { unsub(); resolve(user); });
  });
}

/**
 * @param {{ roles?: string[], page?: string }} opts - `roles`, if provided,
 *   must include the active session's role. `page` (a permissions.js
 *   PAGE_KEYS entry) additionally gates on the merged role+override
 *   permission map — an owner always passes this check regardless.
 * @returns {Promise<object>} the active session
 */
export async function requireAuth(opts = {}) {
  const user = await waitForAuthResolved();
  if (!user) {
    location.href = "/src/pages/login.html";
    throw new Error("redirecting to login");
  }
  const session = Session.get();
  if (!session || session.uid !== user.uid) {
    // Cached session missing or stale (e.g. new device) — send to company
    // resolution instead of assuming an implicit company.
    location.href = "/src/pages/login.html";
    throw new Error("redirecting to login (no active company)");
  }
  if (opts.roles && !opts.roles.includes(session.role)) {
    location.href = "/src/pages/access-denied.html";
    throw new Error("redirecting: insufficient role");
  }
  if (opts.page && !can(session, opts.page)) {
    location.href = "/src/pages/access-denied.html";
    throw new Error("redirecting: page not permitted for this role/user");
  }
  return session;
}

/** Guard for the superadmin console. Superadmins aren't company members —
 * there's no Session/company to activate for them — so this checks the
 * platform-level superAdmins/{uid} doc directly instead of going through
 * requireAuth()'s role/permission machinery. */
export async function requireSuperAdmin() {
  const user = await waitForAuthResolved();
  if (!user) {
    location.href = "/src/pages/login.html";
    throw new Error("redirecting to login");
  }
  const snap = await getDoc(doc(db, "superAdmins", user.uid));
  if (!snap.exists()) {
    location.href = "/src/pages/access-denied.html";
    throw new Error("redirecting: not a superadmin");
  }
  return user;
}

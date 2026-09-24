// session.js — resolves and caches the active user/company/role (SRS 2.4).
// A user's auth identity (Firebase Auth uid) is separate from their
// membership/role in a company; this module bridges the two per-session.
import { auth, db } from "../../config/firebase-config.js";
import {
  doc, getDoc, collectionGroup, query, where, getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { onAuthStateChanged, signOut as fbSignOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { mergePermissions } from "./permissions.js";

const CACHE_KEY = "rspos:session";
let current = null; // { uid, companyId, role, name, email, branchId, branchName }
const listeners = new Set();

function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; }
}
function writeCache(s) {
  if (s) localStorage.setItem(CACHE_KEY, JSON.stringify(s));
  else localStorage.removeItem(CACHE_KEY);
}

function notify() { listeners.forEach((fn) => fn(current)); }

/** Resolve every company this uid belongs to, by scanning the members
 * collection group for docs whose uid field matches (multi-company
 * switcher — a user can belong to more than one company).
 *
 * Under the username-login model, this is a rare edge case rather than the
 * common path: a username (and its Firebase Auth account) is created once,
 * by one company's owner, for one company. Someone working across two
 * companies would need a separate username/account per company, each
 * created by that company's own owner — there's no single account that
 * spans companies. This function (and company-switch.js) still work if
 * that ever happens, but most sign-ins resolve their single company
 * directly via the usernames/{username} doc in login.js instead.
 *
 * This deliberately does NOT filter with where(documentId(), '==', uid):
 * on a collection-group query, documentId() resolves to each doc's FULL
 * path (e.g. "companies/abc/members/uid123"), which can never equal a bare
 * uid — that comparison silently returns zero rows. The previous version of
 * this function had exactly that bug (scaffolded and never actually
 * returning data). The fix is to filter on a real data field instead, so
 * every member doc also stores its own uid as a field (see
 * admin-create-account.js's callers — superadmin.js / employees.js) purely
 * so it's queryable here — this needs the companies_members collection-group
 * index on `uid` declared in firestore.indexes.json.
 *
 * Firestore rules still gate this correctly without changes: each result's
 * companyId maps back to a doc whose ID *is* request.auth.uid, so
 * isMember(companyId) is self-satisfying for every row this query can ever
 * return. */
async function resolveMemberships(uid) {
  const cg = query(collectionGroup(db, "members"), where("uid", "==", uid));
  try {
    const snap = await getDocs(cg);
    return snap.docs.map((d) => ({ companyId: d.ref.parent.parent.id, ...d.data() }));
  } catch (e) {
    console.error("resolveMemberships failed", e);
    return [];
  }
}

/** Pre-auth: resolve a chosen username to the {email, companyId} needed to
 * actually sign in with Firebase Auth. Returns null if no such username. */
async function resolveUsername(username) {
  const snap = await getDoc(doc(db, "usernames", username));
  return snap.exists() ? snap.data() : null;
}

async function activateCompany(uid, companyId, extra = {}) {
  const memberSnap = await getDoc(doc(db, "companies", companyId, "members", uid));
  if (!memberSnap.exists() || memberSnap.data().active !== true) {
    throw new Error("Not an active member of this company");
  }
  const m = memberSnap.data();
  const companySnap = await getDoc(doc(db, "companies", companyId));
  const companyData = companySnap.exists() ? companySnap.data() : {};
  let rolePermDoc = null;
  try {
    const rpSnap = await getDoc(doc(db, "companies", companyId, "rolePermissions", m.role));
    rolePermDoc = rpSnap.exists() ? rpSnap.data() : null;
  } catch (e) {
    console.warn("rolePermissions fetch failed, falling back to role baseline", e);
  }
  current = {
    uid, companyId, role: m.role, name: m.name, email: m.email,
    branchId: extra.branchId || m.branchId || null,
    branchName: extra.branchName || null,
    companyName: companyData.name || "",
    currency: companyData.currency || "MYR",
    permissions: mergePermissions(m.role, rolePermDoc, m.permissionOverrides),
    permissionOverrides: m.permissionOverrides || {},
  };
  writeCache(current);
  notify();
  return current;
}

onAuthStateChanged(auth, async (user) => {
  if (!user) { current = null; writeCache(null); notify(); return; }
  const cached = readCache();
  if (cached && cached.uid === user.uid) { current = cached; notify(); return; }
  // No valid cache — caller (login flow) is responsible for calling
  // activateCompany() once the user picks/resolves their company.
});

/** Where a freshly-authenticated user should land. Cashiers go straight to
 * New Sale — the Dashboard (company-wide KPIs/profit/stock value) isn't
 * meant for the till, only for owners/managers/back-office roles. */
export function landingPageFor(role) {
  return role === "cashier" ? "/src/pages/pos.html" : "/src/pages/dashboard.html";
}

export const Session = {
  get: () => current || readCache(),
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  activateCompany,
  resolveMemberships,
  resolveUsername,
  async signOut() { await fbSignOut(auth); current = null; writeCache(null); notify(); },
  setBranch(branchId, branchName) {
    if (!current) return;
    current = { ...current, branchId, branchName };
    writeCache(current);
    notify();
  },
};

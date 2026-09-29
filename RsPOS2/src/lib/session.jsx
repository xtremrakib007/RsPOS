// session.jsx — resolves and caches the active user/company/role (SRS 2.4).
//
// Ported from src/js/core/session.js. The original was a hand-rolled
// pub/sub singleton (a `current` variable + a Set of listener callbacks)
// because there was no component tree to hook into. That pattern is kept
// as-is here, rather than replaced outright, for one deliberate reason:
// tenant-db.js's helpers (createDoc, updateDocById, ...) are plain async
// functions called from event handlers all over the app, not React
// components — they need synchronous access to "the current session" and
// can't call a hook. So `Session.get()` stays as an importable singleton.
//
// What *is* new: SessionProvider/useSession wire that same singleton into
// React state via a subscription (Session.onChange), so components
// re-render on sign-in/sign-out/branch-switch instead of needing a manual
// re-render call. The singleton is the source of truth; the context is a
// thin reactive view onto it.
import React, { createContext, useContext, useEffect, useState } from "react";
import {
  doc, getDoc, collectionGroup, query, where, getDocs,
} from "firebase/firestore";
import { onAuthStateChanged, signOut as fbSignOut } from "firebase/auth";
import { auth, db } from "../firebase.js";
import { mergePermissions } from "./permissions.js";
import { marketFor } from "./marketConfig.js";

const CACHE_KEY = "rspos:session";
let current = null; // { uid, companyId, role, name, email, branchId, branchName, ... }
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
 * Under the username-login model this is a rare edge case rather than the
 * common path — see company-switch.jsx. This deliberately does NOT filter
 * with where(documentId(), '==', uid): on a collection-group query,
 * documentId() resolves to each doc's FULL path (e.g.
 * "companies/abc/members/uid123"), which can never equal a bare uid. The
 * fix is to filter on a real data field instead, so every member doc also
 * stores its own uid as a field — this needs the companies_members
 * collection-group index on `uid` declared in firestore.indexes.json. */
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
    branchName: extra.branchName || m.branchName || null,
    companyName: companyData.name || "",
    country: companyData.country || "MY",
    currency: companyData.currency || marketFor(companyData.country).currency,
    locale: companyData.locale || marketFor(companyData.country).locale,
    taxMode: companyData.taxMode || marketFor(companyData.country).taxMode,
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
  return role === "cashier" ? "/pos" : role === "delivery_driver" ? "/deliveries" : "/dashboard";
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

// --- React binding -----------------------------------------------------

const SessionContext = createContext({ session: null, authResolved: false });

export function SessionProvider({ children }) {
  const [session, setSession] = useState(() => Session.get());
  const [authResolved, setAuthResolved] = useState(false);

  useEffect(() => {
    const unsub = Session.onChange(setSession);
    const unsubAuth = onAuthStateChanged(auth, () => setAuthResolved(true));
    return () => { unsub(); unsubAuth(); };
  }, []);

  return (
    <SessionContext.Provider value={{ session, authResolved }}>
      {children}
    </SessionContext.Provider>
  );
}

/** The reactive read: components that should re-render on sign-in/out,
 * branch switch, or permission changes use this instead of Session.get(). */
export function useSession() {
  return useContext(SessionContext);
}

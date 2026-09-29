// tenantDb.js — the ONLY module allowed to call collection(db, 'companies', ...)
// directly (SRS 2.8). Every feature module goes through these helpers so
// tenant scoping can never be bypassed by a typo, and every write is
// consistently stamped + logged (SRS 2.5 last paragraph).
//
// Ported verbatim from src/js/core/tenant-db.js — this module never touched
// the DOM, so the only change moving to React is where imports come from.
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import { cacheKey, cachedList, invalidatePath, shareWatch } from "./firestoreCache.js";
import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs,
  onSnapshot, query, where as fsWhere, orderBy as fsOrderBy, limit as fsLimit, startAfter as fsStartAfter, getCountFromServer, serverTimestamp,
  runTransaction, increment, or as fsOr,
} from "firebase/firestore";

// Stable keys for application-level caching. Wrapping the three query builders
// lets us retain the exact Firestore QueryConstraint while also recording a
// deterministic cache key.
const constraintKeys = new WeakMap();
function keyed(constraint, key) {
  constraintKeys.set(constraint, key);
  return constraint;
}
function where(fieldPath, opStr, value) {
  return keyed(fsWhere(fieldPath, opStr, value), `where:${fieldPath}:${opStr}:${JSON.stringify(value)}`);
}
function orderBy(fieldPath, directionStr) {
  return keyed(fsOrderBy(fieldPath, directionStr), `orderBy:${fieldPath}:${directionStr || "asc"}`);
}
function limit(n) {
  return keyed(fsLimit(n), `limit:${n}`);
}
function startAfter(cursor) {
  return keyed(fsStartAfter(cursor), `startAfter:${cursor?.id || "unknown"}`);
}
function constraintsKey(constraints = []) {
  return constraints.map((c) => constraintKeys.get(c) || String(c)).join("|");
}

function requireCompanyId() {
  const s = Session.get();
  if (!s || !s.companyId) throw new Error("No active company in session");
  return s.companyId;
}

/** Company-scoped collection reference, e.g. companyCollection('products'). */
function companyCollection(path) {
  return collection(db, "companies", requireCompanyId(), ...path.split("/"));
}

/** Company-scoped document reference, e.g. companyDoc('products', productId). */
function companyDoc(path, id) {
  return doc(db, "companies", requireCompanyId(), ...path.split("/"), id);
}

async function writeActivityLog(action, path, docId, before, after) {
  const s = Session.get();
  try {
    await addDoc(companyCollection("activityLogs"), {
      companyId: s.companyId,
      action,          // 'create' | 'update' | 'delete'
      collectionPath: path,
      docId,
      before: before ?? null,
      after: after ?? null,
      performedBy: s.uid,
      performedByName: s.name,
      createdAt: serverTimestamp(),
      createdBy: s.uid,
    });
  } catch (e) {
    // Audit logging must never block the primary write from having already
    // succeeded; surface to console/telemetry instead of throwing.
    console.error("activityLog write failed", e);
  }
}

/** Create a new doc. Auto-stamps createdAt/createdBy/companyId (2.5). */
async function createDoc(path, data, id) {
  const s = Session.get();
  const payload = {
    ...data,
    companyId: s.companyId,
    createdAt: serverTimestamp(),
    createdBy: s.uid,
    updatedAt: serverTimestamp(),
    updatedBy: s.uid,
  };
  const ref = id ? companyDoc(path, id) : doc(companyCollection(path));
  await setDoc(ref, payload);
  invalidatePath(s.companyId, path);
  writeActivityLog("create", path, ref.id, null, payload);
  return ref.id;
}

/** Update fields on an existing doc. Auto-stamps updatedAt/updatedBy. */
async function updateDocById(path, id, patch) {
  const s = Session.get();
  const ref = companyDoc(path, id);
  const before = (await getDoc(ref)).data() || null;
  const payload = { ...patch, updatedAt: serverTimestamp(), updatedBy: s.uid };
  await updateDoc(ref, payload);
  invalidatePath(s.companyId, path);
  writeActivityLog("update", path, id, before, payload);
}

async function deleteDocById(path, id) {
  const ref = companyDoc(path, id);
  const before = (await getDoc(ref)).data() || null;
  await deleteDoc(ref);
  invalidatePath(requireCompanyId(), path);
  writeActivityLog("delete", path, id, before, null);
}

async function getDocById(path, id) {
  const snap = await getDoc(companyDoc(path, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/** One-shot list, optionally with query constraints: listDocs('products', [where('category','==','Snacks')]) */
async function listDocs(path, constraints = []) {
  const companyId = requireCompanyId();
  const key = cacheKey(companyId, path, constraintsKey(constraints));
  // Short TTL avoids stale cross-device data while preventing repeated page
  // navigation/dashboard renders from re-reading the same full collection.
  return cachedList(key, async () => {
    const q = query(companyCollection(path), ...constraints);
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  });
}

async function exactLookup(path, fields, value) {
  const companyId = requireCompanyId();
  const clean = String(value ?? "").trim();
  if (!clean || !Array.isArray(fields) || !fields.length) return [];
  const clauses = fields.map((field) => fsWhere(field, "==", clean));
  const constraint = clauses.length === 1 ? clauses[0] : fsOr(...clauses);
  const snap = await getDocs(query(companyCollection(path), constraint, fsLimit(10)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function prefixLookup(path, field, value, pageSize = 10) {
  const companyId = requireCompanyId();
  const clean = String(value ?? "").trim().toLowerCase();
  if (!clean) return [];
  const q = query(
    companyCollection(path),
    fsWhere(field, ">=", clean),
    fsWhere(field, "<", clean + "\uf8ff"),
    fsOrderBy(field),
    fsLimit(Math.min(20, Math.max(1, Number(pageSize) || 10)))
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function countDocs(path, constraints = []) {
  const companyId = requireCompanyId();
  const snap = await getCountFromServer(query(companyCollection(path), ...constraints));
  return { count: snap.data().count, companyId };
}

/** Cursor-paginated one-shot list. Uses startAfter rather than offsets so Firestore does not read skipped pages. */
async function listPage(path, constraints = [], pageSize = 100, cursor = null) {
  const companyId = requireCompanyId();
  const size = Number(pageSize);
  if (!Number.isInteger(size) || size < 1 || size > 200) throw new Error("Page size must be an integer between 1 and 200.");

  // Cursor pages are deterministic for the same query/cursor during the short
  // cache window. Cache them just like listDocs so Previous/Next navigation,
  // tab remounts, and repeated renders do not re-read the same 100 documents.
  // Successful writes invalidate every cached page for this company/path.
  const pageKey = cacheKey(
    companyId,
    path,
    `page:${size}:${cursor?.id || "first"}|${constraintsKey(constraints)}`
  );
  return cachedList(pageKey, async () => {
    const base = cursor ? [...constraints, startAfter(cursor)] : constraints;
    const q = query(companyCollection(path), ...base, fsLimit(size));
    const snap = await getDocs(q);
    return {
      rows: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      cursor: snap.docs.length ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === size,
      companyId,
    };
  });
}

/** Realtime subscription — served from Firestore's IndexedDB cache instantly
 * when offline, per SRS 2.3. Returns an unsubscribe function. Pair with a
 * useEffect in components (see hooks in lib/useTenantDocs.js in a later
 * phase) rather than calling directly in render. */
function watchDocs(path, constraints = [], onData, onError) {
  const companyId = requireCompanyId();
  const key = cacheKey(companyId, path, constraintsKey(constraints));
  // Identical realtime queries share one Firestore listener. This matters
  // when dashboard/widgets or nested components mount at the same time.
  return shareWatch(
    key,
    (next, error) => {
      const q = query(companyCollection(path), ...constraints);
      return onSnapshot(q, (snap) => {
        next(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }, (err) => {
        console.error(`watchDocs(${path}) error`, err);
        error(err);
      });
    },
    onData,
    onError
  );
}

export const TenantDB = {
  companyCollection, companyDoc,
  createDoc, updateDocById, deleteDocById, getDocById, listDocs, watchDocs, exactLookup, prefixLookup,
  // re-exported so feature modules build constraints without importing the
  // Firestore SDK directly (keeps the SDK import surface to this one file)
  where, orderBy, limit, startAfter, listPage, countDocs, serverTimestamp, runTransaction, increment,
  doc, collection: companyCollection,
};

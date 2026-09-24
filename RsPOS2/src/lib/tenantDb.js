// tenantDb.js — the ONLY module allowed to call collection(db, 'companies', ...)
// directly (SRS 2.8). Every feature module goes through these helpers so
// tenant scoping can never be bypassed by a typo, and every write is
// consistently stamped + logged (SRS 2.5 last paragraph).
//
// Ported verbatim from src/js/core/tenant-db.js — this module never touched
// the DOM, so the only change moving to React is where imports come from.
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs,
  onSnapshot, query, where, orderBy, limit as fsLimit, serverTimestamp,
  runTransaction, increment,
} from "firebase/firestore";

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
  writeActivityLog("update", path, id, before, payload);
}

async function deleteDocById(path, id) {
  const ref = companyDoc(path, id);
  const before = (await getDoc(ref)).data() || null;
  await deleteDoc(ref);
  writeActivityLog("delete", path, id, before, null);
}

async function getDocById(path, id) {
  const snap = await getDoc(companyDoc(path, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/** One-shot list, optionally with query constraints: listDocs('products', [where('category','==','Snacks')]) */
async function listDocs(path, constraints = []) {
  const q = query(companyCollection(path), ...constraints);
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** Realtime subscription — served from Firestore's IndexedDB cache instantly
 * when offline, per SRS 2.3. Returns an unsubscribe function. Pair with a
 * useEffect in components (see hooks in lib/useTenantDocs.js in a later
 * phase) rather than calling directly in render. */
function watchDocs(path, constraints, onData, onError) {
  const q = query(companyCollection(path), ...constraints);
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, (err) => { console.error(`watchDocs(${path}) error`, err); if (onError) onError(err); });
}

export const TenantDB = {
  companyCollection, companyDoc,
  createDoc, updateDocById, deleteDocById, getDocById, listDocs, watchDocs,
  // re-exported so feature modules build constraints without importing the
  // Firestore SDK directly (keeps the SDK import surface to this one file)
  where, orderBy, limit: fsLimit, serverTimestamp, runTransaction, increment,
  doc, collection: companyCollection,
};

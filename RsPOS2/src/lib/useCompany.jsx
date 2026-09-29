// useCompany.jsx — the signed-in user's company document, kept live, so a
// subscription change (trial ended, paid, suspended) shows at once without
// signing out. One Firestore listener shared by every component using it.
import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase.js";

let currentId = null;
let data = null;
let unsub = null;
const listeners = new Set();

function ensure(companyId) {
  if (currentId === companyId) return;
  unsub?.();
  currentId = companyId; data = null; unsub = null;
  if (!companyId) return;
  unsub = onSnapshot(doc(db, "companies", companyId), (s) => {
    data = s.exists() ? s.data() : {};
    listeners.forEach((fn) => fn(data));
  }, () => { /* offline / no access: keep last value */ });
}

/** Live company data (null until loaded). */
export function useCompany(companyId) {
  const [value, setValue] = useState(() => (currentId === companyId ? data : null));
  useEffect(() => {
    ensure(companyId);
    setValue(data);
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, [companyId]);
  return value;
}

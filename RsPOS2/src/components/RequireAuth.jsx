// RequireAuth.jsx — ported from src/js/core/require-auth.js.
//
// The original was an imperative `await requireAuth({roles, page})` called
// at the top of each page's init(), which did `location.href = ...` and
// threw to abort the rest of the script. React Router's declarative model
// replaces that with a wrapper component: it renders its children only
// once auth has resolved and the checks pass, and issues a <Navigate>
// otherwise. Same three checks, same redirect targets, same semantics —
// just expressed as JSX instead of thrown-and-caught control flow.
import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase.js";
import { useSession } from "../lib/session.jsx";
import { can } from "../lib/permissions.js";

/**
 * @param {{ roles?: string[], page?: string, children: React.ReactNode }} props
 *   `roles`, if provided, must include the active session's role. `page`
 *   (a permissions.js PAGE_KEYS entry) additionally gates on the merged
 *   role+override permission map — an owner always passes regardless.
 */
export function RequireAuth({ roles, page, children }) {
  const { session, authResolved } = useSession();
  const location = useLocation();

  if (!authResolved) return null; // brief blank frame while Firebase Auth resolves, same as the original's waitForAuthResolved()

  if (!session) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (roles && !roles.includes(session.role)) {
    return <Navigate to="/access-denied" replace />;
  }
  if (page && !can(session, page)) {
    return <Navigate to="/access-denied" replace />;
  }
  return children;
}

/** Guard for the superadmin console. Superadmins aren't company members —
 * there's no Session/company to activate for them — so this checks the
 * platform-level superAdmins/{uid} doc directly instead of going through
 * RequireAuth's role/permission machinery, ported from requireSuperAdmin()
 * in require-auth.js. */
export function RequireSuperAdmin({ children }) {
  const [state, setState] = useState("checking"); // "checking" | "ok" | "no-user" | "not-superadmin"

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) { setState("no-user"); return; }
      try {
        const snap = await getDoc(doc(db, "superAdmins", user.uid));
        setState(snap.exists() ? "ok" : "not-superadmin");
      } catch {
        setState("not-superadmin");
      }
    });
    return unsub;
  }, []);

  if (state === "checking") return null;
  if (state === "no-user") return <Navigate to="/login" replace />;
  if (state === "not-superadmin") return <Navigate to="/access-denied" replace />;
  return children;
}

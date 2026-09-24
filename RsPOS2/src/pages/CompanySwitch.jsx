// CompanySwitch.jsx — ported from src/js/auth/company-switch.js. The
// multi-company switcher Shell.jsx links to when Session.resolveMemberships
// finds more than one company for the signed-in uid.
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase.js";
import { useSession, Session, landingPageFor } from "../lib/session.jsx";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";

function CompanySwitchInner() {
  const { session } = useSession();
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      const memberships = await Session.resolveMemberships(session.uid);
      const withNames = await Promise.all(memberships.map(async (m) => {
        const companySnap = await getDoc(doc(db, "companies", m.companyId));
        return { ...m, companyName: companySnap.exists() ? companySnap.data().name : m.companyId };
      }));
      if (!cancelled) setRows(withNames);
    })();
    return () => { cancelled = true; };
  }, [session?.uid]);

  async function handlePick(companyId) {
    const activated = await Session.activateCompany(session.uid, companyId, {});
    navigate(landingPageFor(activated.role));
  }

  return (
    <Shell title="Switch company">
      <div className="page-pad">
        {rows === null && <p className="hint">Loading\u2026</p>}
        {rows && rows.length <= 1 && <p className="hint">You're only a member of one company.</p>}
        {rows && rows.length > 1 && rows.map((r) => (
          <button key={r.companyId} className="btn btn-block" type="button"
            style={{ justifyContent: "space-between", marginBottom: 8 }}
            onClick={() => handlePick(r.companyId)}>
            <span>{r.companyName}</span><span className="badge badge-muted">{r.role}</span>
          </button>
        ))}
      </div>
    </Shell>
  );
}

export default function CompanySwitch() {
  return (
    <RequireAuth>
      <CompanySwitchInner />
    </RequireAuth>
  );
}

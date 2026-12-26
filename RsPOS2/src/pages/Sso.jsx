// Sso.jsx — /sso#t=<ticket>: opened from the STSB ERP ("Open RsPOS").
// Swaps the one-time ticket for a sign-in (functions/sso.js), so a person
// signed in to the ERP doesn't sign in again here.
import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { signInWithCustomToken } from "firebase/auth";
import { auth, functions } from "../firebase.js";
import { Session, landingPageFor } from "../lib/session.jsx";

export default function Sso() {
  const navigate = useNavigate();
  const [error, setError] = useState("");

  useEffect(() => {
    const ticket = (window.location.hash.match(/(?:^#|&)t=([a-f0-9]{64})/) || [])[1] || "";
    // Off the address bar and history at once: the ticket works one time only anyway.
    window.history.replaceState(null, "", "/sso");
    if (!ticket) { setError("This sign-in link is not complete. Open RsSmart POS from the ERP again."); return; }
    let live = true;
    (async () => {
      try {
        if (auth.currentUser) await Session.signOut();
        const { data } = await httpsCallable(functions, "redeemSsoTicket")({ ticket });
        const cred = await signInWithCustomToken(auth, data.token);
        const session = await Session.activateCompany(cred.user.uid, data.companyId);
        if (live) navigate(landingPageFor(session.role), { replace: true });
      } catch (e) {
        if (live) setError(e.message === "Not an active member of this company" ? "Your RsSmart POS account is switched off. Ask the owner." : e.message || "Sign-in failed.");
      }
    })();
    return () => { live = false; };
  }, [navigate]);

  return (
    <div className="auth-page">
      <main className="auth-form-pane">
        <div className="auth-form-card">
          {error
            ? <><h1>Couldn't sign you in</h1><p className="auth-form-sub">{error}</p><Link className="btn btn-primary" to="/login">Sign in with your username</Link></>
            : <><h1>Opening RsSmart POS…</h1><p className="auth-form-sub">Signing you in with your ERP account.</p></>}
        </div>
      </main>
    </div>
  );
}

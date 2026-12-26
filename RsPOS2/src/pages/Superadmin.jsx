// Superadmin.jsx — ported from src/pages/superadmin.html + src/js/auth/superadmin.js.
// Creates a company and its admin by hand (e.g. a shop you onboard in
// person). Shops can also sign themselves up with a free trial
// (SignUp.jsx → functions/signup.js); plans are managed on
// /superadmin/companies.
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { doc, writeBatch, serverTimestamp } from "firebase/firestore";
import { RequireSuperAdmin } from "../components/RequireAuth.jsx";
import { db, auth } from "../firebase.js";
import {
  createAccountForOther, normalizeUsername, isUsernameAvailable, emailForAccount,
} from "../lib/adminCreateAccount.js";

const CURRENCIES = ["MYR", "USD", "SGD", "IDR"];

function SuperadminInner() {
  const [companyName, setCompanyName] = useState("");
  const [currency, setCurrency] = useState("MYR");
  const [ownerName, setOwnerName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(""); setSuccess("");

    const { ok, value: normUsername, error: userErr } = normalizeUsername(username);
    if (!ok) { setError(userErr); return; }
    if (!companyName.trim() || !ownerName.trim() || password.length < 8) {
      setError("Fill in every field. Password must be at least 8 characters.");
      return;
    }
    const superAdminUid = auth.currentUser?.uid;
    if (!superAdminUid) { setError("Still verifying your access — try again in a moment."); return; }

    setSubmitting(true);
    try {
      if (!(await isUsernameAvailable(normUsername))) {
        setError("That username is already taken.");
        setSubmitting(false);
        return;
      }

      const accountEmail = emailForAccount(normUsername, email.trim());
      const newUid = await createAccountForOther(accountEmail, password);

      const companyRef = doc(db, "companies", crypto.randomUUID());
      const companyId = companyRef.id;
      const batch = writeBatch(db);
      batch.set(companyRef, {
        name: companyName.trim(), currency, salesTaxRate: 0, serviceTaxRate: 0, address: "", logoUrl: null,
        einvoice: { enabled: false },
        createdAt: serverTimestamp(), createdBy: superAdminUid,
      });
      batch.set(doc(db, "usernames", normUsername), {
        email: accountEmail, uid: newUid, companyId, createdAt: serverTimestamp(), createdBy: superAdminUid,
      });
      batch.set(doc(db, "companies", companyId, "members", newUid), {
        uid: newUid, role: "owner", active: true, name: ownerName.trim(), email: accountEmail, username: normUsername,
        createdAt: serverTimestamp(), createdBy: superAdminUid,
      });
      const branchRef = doc(db, "companies", companyId, "branches", crypto.randomUUID());
      batch.set(branchRef, {
        name: `${companyName.trim()} - Main Branch`, address: "", phone: "", isActive: true,
        companyId, createdAt: serverTimestamp(), createdBy: superAdminUid,
      });
      await batch.commit();

      setSuccess(`Company created. Give the admin their username (${normUsername}) and temporary password so they can sign in.`);
      setCompanyName(""); setCurrency("MYR"); setOwnerName(""); setUsername(""); setEmail(""); setPassword("");
    } catch (err) {
      console.error(err);
      setError(err.message || "Something went wrong. Please try again.");
    }
    setSubmitting(false);
  }

  return (
    <div className="auth-shell">
      <div className="auth-card" style={{ maxWidth: 520 }}>
        <div className="auth-brand"><div className="mark"><img src="/icons/icon-192.png" alt="RsSmart POS" /></div><div><div className="name">RsSmart POS</div><div className="tag">Superadmin console</div></div></div>
        <div style={{ textAlign: "right", marginTop: -14, marginBottom: 8 }}>
          <Link to="/superadmin/crash-logs" style={{ fontSize: 12 }}>View crash logs &rarr;</Link>
        </div>
        <h1>Create a company</h1>
        <p className="hint">This creates the company and its first admin account. The admin can then sign in with the username/password below and create the rest of their team.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="sa-company-name">Company name</label>
          <input id="sa-company-name" required value={companyName} onChange={(e) => setCompanyName(e.target.value)} />

          <label htmlFor="sa-currency">Currency</label>
          <select id="sa-currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <h3 style={{ marginTop: 20 }}>First admin (owner) account</h3>
          <label htmlFor="sa-owner-name">Admin's full name</label>
          <input id="sa-owner-name" required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />

          <label htmlFor="sa-username">Username</label>
          <input id="sa-username" placeholder="e.g. jdoe" autoComplete="off" required value={username} onChange={(e) => setUsername(e.target.value)} />

          <label htmlFor="sa-email">Recovery email (optional)</label>
          <input id="sa-email" type="email" placeholder="Leave blank if none — enables password reset" value={email} onChange={(e) => setEmail(e.target.value)} />

          <label htmlFor="sa-password">Temporary password (min. 8 characters)</label>
          <input id="sa-password" type="password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />

          <button className="btn-primary" type="submit" disabled={submitting}>{submitting ? "Creating…" : "Create company & admin"}</button>
          {error && <div className="error-banner">{error}</div>}
          {success && <div className="info-banner" style={{ marginTop: 12 }}>{success}</div>}
        </form>
      </div>
    </div>
  );
}

export default function Superadmin() {
  return (
    <RequireSuperAdmin>
      <SuperadminInner />
    </RequireSuperAdmin>
  );
}

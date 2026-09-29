// SignUp.jsx — a shop owner creates their own RsPOS company with a free
// trial. Creates the Firebase Auth login (email + password) in the browser,
// then the createMyCompany Cloud Function sets up the company, owner
// membership, username and first branch (functions/signup.js), and the
// owner lands in the setup wizard.
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createUserWithEmailAndPassword, deleteUser } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../firebase.js";
import { Session } from "../lib/session.jsx";
import { normalizeUsername, isUsernameAvailable } from "../lib/adminCreateAccount.js";
import { t, LanguageSelect } from "../lib/i18n.jsx";
import "../styles/signup.css";

const BUSINESS_TYPES = [
  ["grocery", "Grocery / kedai runcit"], ["minimarket", "Minimarket"], ["pasaraya", "Pasaraya / supermarket"],
  ["wholesale", "Wholesale / borong"], ["pharmacy", "Pharmacy"], ["hardware", "Hardware"], ["fashion", "Fashion / retail"], ["other", "Other"],
];

export default function SignUp() {
  const navigate = useNavigate();
  const [f, setF] = useState({ companyName: "", businessType: "grocery", ownerName: "", phone: "", email: "", username: "", password: "", currency: "MYR" });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError("");
    const u = normalizeUsername(f.username);
    if (!u.ok) { setError(u.error); return; }
    if (f.password.length < 8) { setError("Password must be at least 8 characters."); return; }
    if (!acceptTerms) { setError("Please accept the Terms of Service and Privacy Notice."); return; }
    setBusy(true);
    let created = null;
    try {
      if (!(await isUsernameAvailable(u.value))) { setError("That username is taken — try another."); setBusy(false); return; }
      created = (await createUserWithEmailAndPassword(auth, f.email.trim(), f.password)).user;
      const res = await httpsCallable(functions, "createMyCompany")({
        companyName: f.companyName, businessType: f.businessType, ownerName: f.ownerName, phone: f.phone,
        username: u.value, currency: f.currency, acceptTerms: true, marketingConsent: marketing,
      });
      await Session.activateCompany(created.uid, res.data.companyId);
      navigate("/setup");
    } catch (err) {
      console.error(err);
      if (created) await deleteUser(created).catch(() => {});
      const code = err.code || "";
      setError(code === "auth/email-already-in-use" ? "That email already has an RsPOS login — sign in instead, or use another email."
        : code === "auth/invalid-email" ? "Enter a valid email address."
        : code === "auth/weak-password" ? "Choose a stronger password (at least 8 characters)."
        : err.message || "Sign-up failed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <aside className="auth-visual">
        <div className="auth-visual-top">
          <div className="mark"><img src="/icons/icon-192.png" alt="RsPos" /></div>
          <div className="name">RsPos</div>
        </div>
        <div className="auth-visual-promo">
          <span className="auth-visual-promo-badge">14 DAYS FREE</span>
          <h2>Everything you need to run your shop.</h2>
          <p>Sell, manage stock and keep your daily operations organized from one place.</p>
          <div className="auth-visual-points">
            <span>✓ Fast checkout</span>
            <span>✓ Inventory & sales</span>
            <span>✓ Built for retail</span>
          </div>
        </div>
      </aside>
      <main className="auth-form-pane">
        <div className="auth-form-card auth-signup-card">
          <div className="auth-form-eyebrow">
            <span>{t("Free 14-day trial")}</span>
            <LanguageSelect className="login-lang" />
          </div>
          <div className="auth-trial-strip">
            <span className="auth-trial-icon">14</span>
            <span><strong>14 days free</strong><small>No card required · Set up in minutes</small></span>
          </div>
          <h1>{t("Start selling with RsPos")}</h1>
          <p className="auth-form-sub">{t("No card needed. Set up your shop in a few minutes.")}</p>
          <form onSubmit={submit}>
            <label htmlFor="su-company">{t("Shop / company name")}</label>
            <input id="su-company" required value={f.companyName} onChange={set("companyName")} />
            <label htmlFor="su-type">{t("Type of business")}</label>
            <select id="su-type" value={f.businessType} onChange={set("businessType")}>{BUSINESS_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <label htmlFor="su-name">{t("Your name")}</label>
            <input id="su-name" required autoComplete="name" value={f.ownerName} onChange={set("ownerName")} />
            <label htmlFor="su-phone">{t("Mobile number")}</label>
            <input id="su-phone" required inputMode="tel" autoComplete="tel" placeholder="012-345 6789" value={f.phone} onChange={set("phone")} />
            <label htmlFor="su-email">{t("Email")}</label>
            <input id="su-email" type="email" required autoComplete="email" value={f.email} onChange={set("email")} />
            <label htmlFor="su-username">{t("Username")} <span className="hint">({t("to sign in")})</span></label>
            <input id="su-username" required autoComplete="username" placeholder="e.g. kedaiali" value={f.username} onChange={set("username")} />
            <label htmlFor="su-password">{t("Password")} <span className="hint">(min. 8)</span></label>
            <input id="su-password" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={set("password")} />
            <label className="einv-check" style={{ marginTop: 12 }}>
              <input id="su-terms" type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />
              <span>I agree to the <Link to="/terms" target="_blank">Terms of Service</Link> and <Link to="/privacy" target="_blank">Privacy Notice</Link>.</span>
            </label>
            <label className="einv-check">
              <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
              <span className="hint">Send me tips and offers (optional).</span>
            </label>
            <button className="btn-primary btn-block" type="submit" disabled={busy}>{busy ? t("Creating your shop…") : t("Create my shop")}</button>
            {error && <div className="error-banner">{error}</div>}
          </form>
          <p className="auth-form-sub auth-signin-note">{t("Already have an account?")} <Link to="/login">{t("Sign in")}</Link></p>
        </div>
      </main>
    </div>
  );
}

// Login.jsx — ported from src/pages/login.html + src/js/auth/login.js.
// Username + password sign-in. A new shop signs up itself (SignUp.jsx, free
// trial) or is created by the superadmin; its owner then adds staff.
import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "../firebase.js";
import { Session, landingPageFor } from "../lib/session.jsx";
import { t, LanguageSelect } from "../lib/i18n.jsx";
import { loginBrand, rememberedBrand } from "../lib/brand.js";

export default function Login() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // A shop sold with the STSB platform signs in under its own name and logo.
  const location = useLocation();
  const [brand, setBrand] = useState(rememberedBrand);
  useEffect(() => {
    let live = true;
    loginBrand(location.search).then((b) => { if (live) setBrand(b); });
    return () => { live = false; };
  }, [location.search]);
  useEffect(() => { if (brand.own) document.title = brand.name; }, [brand]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    const uname = username.trim().toLowerCase();
    if (!uname || !password) {
      setError("Username and password are both required.");
      return;
    }
    setSubmitting(true);
    try {
      const pointer = await Session.resolveUsername(uname);
      if (!pointer) {
        setError("We couldn't find that username.");
        return;
      }
      const cred = await signInWithEmailAndPassword(auth, pointer.email, password);
      if (!pointer.companyId) {
        // Superadmin accounts are provisioned out-of-band and have no
        // company to activate — see RequireSuperAdmin.
        navigate("/superadmin");
        return;
      }
      const session = await Session.activateCompany(cred.user.uid, pointer.companyId);
      navigate(landingPageFor(session.role));
    } catch (err) {
      console.error(err);
      if (err.message === "Not an active member of this company") {
        setError("Your account has been deactivated. Contact your admin.");
      } else if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(err.code)) {
        setError("Incorrect username or password.");
      } else if (err.code === "auth/too-many-requests") {
        setError("Too many attempts. Please wait a moment and try again.");
      } else {
        setError("Sign-in failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <aside className="auth-visual">
        <div className="auth-visual-top">
          <div className="mark"><img src={brand.logoUrl} alt={brand.name} onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = "/icons/icon-192.png"; }} /></div>
          <div className="name">{brand.name}</div>
        </div>
      </aside>

      <main className="auth-form-pane">
        <div className="auth-form-card">
          <div className="auth-form-eyebrow" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>{t("Welcome back")}<LanguageSelect className="login-lang" /></div>
          <h1>{brand.own ? `${t("Sign in to")} ${brand.name}` : t("Sign in to RsSmart POS")}</h1>
          {brand.own && <p className="hint" style={{ marginTop: -6 }}>{t("Point of sale by RsSmart POS")}</p>}
          <p className="auth-form-sub">{t("Enter the username and password provided by your admin.")}</p>

          <form onSubmit={handleSubmit}>
            <div className="field-icon">
              <label htmlFor="li-username">{t("Username")}</label>
              <div className="input-wrap">
                <svg className="field-glyph" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M12 12a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z" stroke="currentColor" strokeWidth="1.5"/>
                  <path d="M4.5 20c1.2-3.6 4.3-5.6 7.5-5.6s6.3 2 7.5 5.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                </svg>
                <input id="li-username" placeholder="Provided by your admin" autoComplete="username" required
                  value={username} onChange={(e) => setUsername(e.target.value)} />
              </div>
            </div>

            <div className="field-icon">
              <label htmlFor="li-password">{t("Password")}</label>
              <div className="input-wrap">
                <svg className="field-glyph" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="5" y="10.5" width="14" height="9.5" rx="2" stroke="currentColor" strokeWidth="1.5"/>
                  <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                </svg>
                <input id="li-password" type={showPassword ? "text" : "password"} autoComplete="current-password" required
                  value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="input-toggle" aria-label="Show password" onClick={() => setShowPassword((v) => !v)}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
                    <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.5"/>
                  </svg>
                </button>
              </div>
            </div>

            <button className="btn-primary btn-block" type="submit" disabled={submitting}>
              {submitting ? t("Signing in…") : t("Sign in")}
            </button>
            {error && <div className="error-banner">{error}</div>}
          </form>

          <p className="auth-form-sub" style={{ marginTop: 16 }}>
            <a href="/password-reset">Forgot your password?</a>
          </p>
          <p className="auth-form-sub">{t("New shop?")} <a href="/signup">{t("Start a free 14-day trial")}</a></p>
          <p className="auth-form-sub" style={{ fontSize: 12 }}><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>
        </div>
      </main>
    </div>
  );
}

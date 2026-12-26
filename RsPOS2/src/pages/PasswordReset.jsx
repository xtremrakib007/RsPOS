// PasswordReset.jsx — ported from src/js/auth/password-reset.js (SRS 4.4).
import React, { useState } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "../firebase.js";

export default function PasswordReset() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [shown, setShown] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      // Deliberately do not reveal whether the email exists (avoids account
      // enumeration) — same message either way, per common auth security practice.
      console.warn(err);
    } finally {
      setShown(true);
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <aside className="auth-visual">
        <div className="auth-visual-top">
          <div className="mark"><img src="/icons/icon-192.png" alt="RsSmart POS" /></div>
          <div className="name">RsSmart POS</div>
        </div>
      </aside>
      <main className="auth-form-pane">
        <div className="auth-form-card">
          <div className="auth-form-eyebrow">Reset password</div>
          <h1>Forgot your password?</h1>
          <p className="auth-form-sub">Enter your account email and we'll send you a reset link.</p>
          <form onSubmit={handleSubmit}>
            <div className="field-icon">
              <label htmlFor="pr-email">Email</label>
              <div className="input-wrap">
                <input id="pr-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
            <button className="btn-primary btn-block" type="submit" disabled={submitting}>
              {submitting ? "Sending\u2026" : "Send reset link"}
            </button>
            {shown && <div className="hint" style={{ marginTop: 12 }}>If an account exists for that email, a reset link has been sent.</div>}
          </form>
          <p className="auth-form-sub" style={{ marginTop: 16 }}><a href="/login">Back to sign in</a></p>
        </div>
      </main>
    </div>
  );
}

// password-reset.js — SRS 4.4: real email-based reset (the demo's "forgot
// password isn't wired to real email" notice no longer applies).
import { auth } from "../../config/firebase-config.js";
import { sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const form = document.getElementById("reset-form");
const msgEl = document.getElementById("reset-message");

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("pr-email").value.trim();
  const btn = document.getElementById("reset-submit");
  btn.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    // Deliberately do not reveal whether the email exists (avoids account
    // enumeration) — same message either way, per common auth security practice.
    console.warn(err);
  } finally {
    msgEl.hidden = false;
    msgEl.textContent = "If an account exists for that email, a reset link has been sent.";
    btn.disabled = false;
  }
});

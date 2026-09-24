// login.js — username + password sign-in. There is no company registration
// or self-service account creation anymore: the superadmin creates a
// company and its first admin, and that admin creates everyone else (see
// superadmin.js / employees.js). Usernames are unique platform-wide, so no
// company code is needed here at all — the `usernames/{username}` doc
// (public get, never listable) is the pre-auth pointer to the email
// Firebase Auth actually uses plus the companyId to activate.
import { auth } from "../../config/firebase-config.js";
import {
  signInWithEmailAndPassword,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { Session, landingPageFor } from "../core/session.js";

const form = document.getElementById("login-form");
const errEl = document.getElementById("login-error");
const submitBtn = document.getElementById("login-submit");

function showError(msg) {
  errEl.textContent = msg;
  errEl.hidden = false;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.hidden = true;
  const username = document.getElementById("li-username").value.trim().toLowerCase();
  const password = document.getElementById("li-password").value;

  if (!username || !password) {
    showError("Username and password are both required.");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Signing in…";
  try {
    const pointer = await Session.resolveUsername(username);
    if (!pointer) {
      showError("We couldn't find that username.");
      return;
    }
    const cred = await signInWithEmailAndPassword(auth, pointer.email, password);
    if (!pointer.companyId) {
      // Superadmin accounts are provisioned out-of-band (Firebase Console /
      // Admin SDK) and have no company to activate — see requireSuperAdmin().
      location.href = "/src/pages/superadmin.html";
      return;
    }
    const session = await Session.activateCompany(cred.user.uid, pointer.companyId);
    location.href = landingPageFor(session.role);
  } catch (e) {
    console.error(e);
    if (e.message === "Not an active member of this company") {
      showError("Your account has been deactivated. Contact your admin.");
    } else if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(e.code)) {
      showError("Incorrect username or password.");
    } else if (e.code === "auth/too-many-requests") {
      showError("Too many attempts. Please wait a moment and try again.");
    } else {
      showError("Sign-in failed. Please try again.");
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign in";
  }
});

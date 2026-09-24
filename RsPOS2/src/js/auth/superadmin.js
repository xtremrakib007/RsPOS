// superadmin.js — the only place new companies get created (SRS: superadmin
// registers a company and its admin; the admin then creates everyone else —
// see employees.js). No public registration path exists anywhere.
import { auth, db } from "../../config/firebase-config.js";
import {
  doc, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { requireSuperAdmin } from "../core/require-auth.js";
import {
  createAccountForOther, normalizeUsername, isUsernameAvailable, emailForAccount,
} from "../core/admin-create-account.js";

const form = document.getElementById("sa-form");
const errEl = document.getElementById("sa-error");
const okEl = document.getElementById("sa-success");
const submitBtn = document.getElementById("sa-submit");

let superAdminUid = null;
requireSuperAdmin().then((user) => { superAdminUid = user.uid; }); // redirects if not a superadmin

function showError(msg) { okEl.hidden = true; errEl.textContent = msg; errEl.hidden = false; }
function showSuccess(msg) { errEl.hidden = true; okEl.textContent = msg; okEl.hidden = false; }

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.hidden = true; okEl.hidden = true;

  const companyName = document.getElementById("sa-company-name").value.trim();
  const currency = document.getElementById("sa-currency").value || "MYR";
  const ownerName = document.getElementById("sa-owner-name").value.trim();
  const recoveryEmail = document.getElementById("sa-email").value.trim();
  const password = document.getElementById("sa-password").value;

  const { ok, value: username, error } = normalizeUsername(document.getElementById("sa-username").value);
  if (!ok) { showError(error); return; }
  if (!companyName || !ownerName || password.length < 8) {
    showError("Fill in every field. Password must be at least 8 characters.");
    return;
  }

  if (!superAdminUid) { showError("Still verifying your access — try again in a moment."); return; }

  submitBtn.disabled = true;
  submitBtn.textContent = "Creating…";
  try {
    if (!(await isUsernameAvailable(username))) {
      showError("That username is already taken.");
      return;
    }

    const email = emailForAccount(username, recoveryEmail);
    const newUid = await createAccountForOther(email, password);

    const companyRef = doc(db, "companies", crypto.randomUUID());
    const companyId = companyRef.id;
    const batch = writeBatch(db);
    batch.set(companyRef, {
      name: companyName, currency, taxRate: 0, address: "", logoUrl: null,
      createdAt: serverTimestamp(), createdBy: superAdminUid,
    });
    batch.set(doc(db, "usernames", username), {
      email, uid: newUid, companyId, createdAt: serverTimestamp(), createdBy: superAdminUid,
    });
    batch.set(doc(db, "companies", companyId, "members", newUid), {
      uid: newUid, role: "owner", active: true, name: ownerName, email, username,
      createdAt: serverTimestamp(), createdBy: superAdminUid,
    });
    const branchRef = doc(db, "companies", companyId, "branches", crypto.randomUUID());
    batch.set(branchRef, {
      name: `${companyName} - Main Branch`, address: "", phone: "", isActive: true,
      companyId, createdAt: serverTimestamp(), createdBy: superAdminUid,
    });
    await batch.commit();

    showSuccess(`Company created. Give the admin their username (${username}) and temporary password so they can sign in.`);
    form.reset();
  } catch (err) {
    console.error(err);
    showError(err.message || "Something went wrong. Please try again.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Create company & admin";
  }
});

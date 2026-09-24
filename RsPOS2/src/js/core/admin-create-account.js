// admin-create-account.js — used by superadmin.js (creating a company's
// first admin) and employees.js (a company admin creating staff).
//
// The problem this solves: Firebase's client SDK has no "create an account
// for someone else" call. createUserWithEmailAndPassword() ALWAYS signs the
// browser in as the account it just created, on whatever `auth` instance
// you called it on. If we called it on our normal `auth`, the admin doing
// the creating would suddenly be signed out and logged in as the brand
// new staff account instead — obviously wrong.
//
// The standard client-only workaround: spin up a second, throwaway Firebase
// App instance (same project config, different app *name*), create the
// account there, immediately discard that app. The admin's real session
// lives on the primary `app`/`auth` from firebase-config.js and is never
// touched.
//
// NOTE — this is a well-known pattern but has a real limitation: because
// it's 100% client-side, the *new* account's credentials pass through the
// admin's browser. That's fine for a trusted internal admin flow like this
// one. If you outgrow that (e.g. need audit-proof separation, or want to
// avoid ever having the temp password touch the admin's browser at all),
// the more robust path is a Cloud Function using the Admin SDK
// (admin.auth().createUser(...)) instead — worth doing eventually, not
// required for this to work today.
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { firebaseConfig, db } from "../../config/firebase-config.js";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,28})[a-z0-9]$/;

/** Normalizes + validates a username. Returns { ok, value, error }. */
export function normalizeUsername(raw) {
  const value = (raw || "").trim().toLowerCase();
  if (!USERNAME_RE.test(value)) {
    return { ok: false, value, error: "Username must be 3-30 characters: lowercase letters, numbers, dots, dashes, or underscores, and can't start/end with a symbol." };
  }
  return { ok: true, value };
}

/** True if nobody has this username yet. Read is public per firestore.rules. */
export async function isUsernameAvailable(username) {
  const snap = await getDoc(doc(db, "usernames", username));
  return !snap.exists();
}

// Firebase Auth requires *an* email; when the admin doesn't have (or the
// company doesn't want to collect) a real one for a given account, this
// synthetic address is used instead. It's syntactically valid but
// undeliverable — password-reset-by-email won't work for these accounts;
// an owner/superadmin resetting the person's password directly is the
// fallback until a Cloud Function-based admin reset exists.
const SYNTHETIC_EMAIL_DOMAIN = "users.rspos.internal";

export function emailForAccount(username, realEmail) {
  const trimmed = (realEmail || "").trim();
  return trimmed || `${username}@${SYNTHETIC_EMAIL_DOMAIN}`;
}
export function isSyntheticEmail(email) {
  return (email || "").endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`);
}

/**
 * Creates a brand-new Firebase Auth account without disturbing the calling
 * admin's own session.
 * @param {string} email - real or synthetic email for the new account
 * @param {string} password
 * @returns {Promise<string>} the new account's uid
 */
export async function createAccountForOther(email, password) {
  const tempApp = initializeApp(firebaseConfig, `admin-create-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    const tempAuth = getAuth(tempApp);
    const cred = await createUserWithEmailAndPassword(tempAuth, email, password);
    const uid = cred.user.uid;
    await signOut(tempAuth); // belt-and-braces; deleteApp below is what actually matters
    return uid;
  } finally {
    await deleteApp(tempApp);
  }
}

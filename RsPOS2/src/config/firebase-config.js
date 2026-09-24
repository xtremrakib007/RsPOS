// Firebase SDK initialization — modular v10.12.0, loaded directly from the
// gstatic CDN as ES modules (no bundler/npm step for the frontend), per SRS 2.1.
//
// IMPORTANT (deploy step): replace the placeholder values below with the
// config object from your Firebase project settings (Project settings ->
// General -> Your apps -> Web app). Do NOT commit real API keys to a public
// repo without restricting them in the Google Cloud Console (HTTP referrer +
// API restrictions) — Firebase web config values are not secret by design,
// but should still be scoped.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyA34HOBOZF3zP6BXrYUumRQ4WkQkefNAkY",
  authDomain: "rs-pos-sls.firebaseapp.com",
  projectId: "rs-pos-sls",
  storageBucket: "rs-pos-sls.firebasestorage.app",
  messagingSenderId: "233959612743",
  appId: "1:233959612743:web:cc57c6fa357cece7c2ec62",
  measurementId: "G-8QBJYK5BZK",
};

// Exported so admin-create-account.js can spin up a throwaway *second*
// Firebase App instance with the same project config — needed because
// createUserWithEmailAndPassword() signs the caller's browser in as the
// new account on whatever app instance it's called on. Using a second,
// disposable app instance for that call keeps the ADMIN's own session on
// the primary `app`/`auth` untouched.
export { firebaseConfig };

export const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence);

// IndexedDB persistence with multi-tab sync, per SRS 2.3 — reads are served
// from the local cache instantly; writes queue locally when offline and
// replay in order on reconnect.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export const storage = getStorage(app);

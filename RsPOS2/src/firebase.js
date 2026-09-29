// firebase.js — Firebase SDK initialization.
//
// Ported from the original src/config/firebase-config.js. The only real
// change is the import source: the original app had no bundler, so it
// imported the Firebase SDK straight from the gstatic CDN as ES modules.
// Vite gives us npm packages, so these now come from the "firebase" package
// instead — same SDK version (10.12.0), same API surface, zero behavior
// change.
//
// Config now comes from Vite env vars (see .env.example) instead of being
// hardcoded here, so different environments (dev/staging/another company's
// deployment) can point at a different Firebase project without editing
// source. NOTE: none of these values are secret — Firebase web app config
// is meant to ship inside the client bundle and is visible to anyone who
// opens devtools; the actual access control lives entirely in
// firestore.rules/storage.rules. Moving it to .env is about avoiding
// copy-paste mistakes across environments, not hiding a credential — don't
// treat this as if it protects the project. If you ever add server-side
// admin SDK keys/service-account JSON, THOSE are real secrets and must
// never be imported into client code.
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaV3Provider } from "firebase/app-check";
import { getAuth, setPersistence, browserLocalPersistence, connectAuthEmulator } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
} from "firebase/firestore";
import { getStorage, connectStorageEmulator } from "firebase/storage";
import { getFunctions, connectFunctionsEmulator } from "firebase/functions";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  throw new Error(
    "Missing Firebase config — copy .env.example to .env and fill in your project's values (Project settings -> General -> Your apps -> Web app)."
  );
}

// Exported so admin-create-account.js (ported in a later phase) can spin up
// a throwaway *second* Firebase App instance with the same project config —
// needed so creating a new employee's auth account doesn't sign the admin
// out of their own session.
export const app = initializeApp(firebaseConfig);
export const firebaseConfigObject = firebaseConfig;

// Local development/testing against the Firebase Emulator Suite
// (`firebase emulators:start`): set VITE_USE_EMULATORS=true. Never set in a
// production build.
export const USE_EMULATORS = import.meta.env.VITE_USE_EMULATORS === "true";
const EMULATOR_HOST = import.meta.env.VITE_EMULATOR_HOST || "127.0.0.1";

/** Points an Auth instance at the Auth emulator when emulators are on —
 * also used by the secondary Auth instances in adminCreateAccount.js and
 * managerApproval.js. */
export function withAuthEmulator(authInstance) {
  if (USE_EMULATORS) connectAuthEmulator(authInstance, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
  return authInstance;
}

export const auth = withAuthEmulator(getAuth(app));
setPersistence(auth, browserLocalPersistence).catch((e) => console.error("setPersistence failed", e));

// Offline-first Firestore: IndexedDB cache with multi-tab sync, per SRS 2.3.
// Reads are instant from cache; writes queue automatically when offline and
// replay in order on reconnect.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (USE_EMULATORS) connectFirestoreEmulator(db, EMULATOR_HOST, 8080);

export const storage = getStorage(app);
if (USE_EMULATORS) connectStorageEmulator(storage, EMULATOR_HOST, 9199);

// Cloud Functions client — used by src/lib/einvoice.js for the two
// server-side operations a browser-only client can't safely do itself:
// holding a MyInvois client secret, and calling LHDN's API. See
// EINVOICE_SST_UPDATE.md. Region left at the default (us-central1) since
// the functions/ deployment doesn't specify one either — set both
// together if you deploy closer to Malaysia (e.g. asia-southeast1) for
// lower latency to LHDN's API.
export const functions = getFunctions(app);
if (USE_EMULATORS) connectFunctionsEmulator(functions, EMULATOR_HOST, 5001);

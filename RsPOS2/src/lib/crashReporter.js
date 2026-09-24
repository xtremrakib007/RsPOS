// crashReporter.js — captures crashes app-wide and writes them to a
// platform-level `crashLogs` Firestore collection that only a superadmin
// can read (see firebase/firestore.rules). Three sources feed it:
//   1. window.onerror            — uncaught synchronous JS errors
//   2. window.unhandledrejection — unhandled promise rejections
//   3. ErrorBoundary.jsx         — React render errors (caught via
//      componentDidCatch, which window.onerror does NOT see)
//
// Deliberately a plain module, not a hook: it has to be reachable from
// window-level event listeners that exist outside the React tree, and it
// needs to start listening the moment the app boots (see main.jsx), before
// any component has rendered.
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db, auth } from "../firebase.js";
import { Session } from "./session.jsx";

// Per-tab throttle so a crash that fires on every render (an infinite
// error loop) can't spam thousands of writes at whoever's Firestore bill
// this is. Not persisted across reloads — it's a safety valve for a single
// bad session, not a global rate limit.
const MAX_REPORTS_PER_SESSION = 20;
const seenSignatures = new Set();
let reportCount = 0;

function signatureFor(message, stack) {
  // First couple of stack lines are usually enough to tell "the same
  // crash happening repeatedly" from "a different crash" without storing
  // full stacks in the dedupe key.
  return `${message}::${(stack || "").split("\n").slice(0, 2).join("|")}`;
}

/**
 * Log a crash. Safe to call from anywhere (event handlers, error
 * boundaries, promise .catch()) — never throws, and quietly no-ops past
 * the per-session cap so a crash loop can't take down Firestore writes
 * along with everything else.
 *
 * @param {{ message: string, stack?: string, source?: string, componentStack?: string }} info
 */
export function logCrash(info) {
  try {
    const message = String(info?.message || "Unknown error").slice(0, 2000);
    const stack = info?.stack ? String(info.stack).slice(0, 4000) : "";
    const sig = signatureFor(message, stack);
    if (seenSignatures.has(sig)) return;
    if (reportCount >= MAX_REPORTS_PER_SESSION) return;
    seenSignatures.add(sig);
    reportCount += 1;

    const session = Session.get?.();
    addDoc(collection(db, "crashLogs"), {
      message,
      stack,
      componentStack: info?.componentStack ? String(info.componentStack).slice(0, 4000) : null,
      source: info?.source || "window", // "window" | "unhandledrejection" | "react-error-boundary"
      url: typeof location !== "undefined" ? location.href : null,
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      uid: auth.currentUser?.uid || null,
      userName: session?.name || session?.email || null,
      companyId: session?.companyId || null,
      resolved: false,
      createdAt: serverTimestamp(),
    }).catch((e) => {
      // A logging failure (offline, rules rejection, quota) must never
      // itself become a second crash — swallow and fall back to the
      // console so it's still visible locally during development.
      console.error("crashReporter: failed to write crash log", e);
    });
  } catch (e) {
    console.error("crashReporter: logCrash threw", e);
  }
}

let installed = false;

/** Wires the two window-level handlers. Call once at app boot (main.jsx).
 * Idempotent — safe if called more than once (e.g. React StrictMode). */
export function installCrashReporter() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event) => {
    logCrash({
      message: event.message,
      stack: event.error?.stack,
      source: "window",
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    logCrash({
      message: reason?.message || String(reason),
      stack: reason?.stack,
      source: "unhandledrejection",
    });
  });
}

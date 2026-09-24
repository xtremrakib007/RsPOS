// terminal.js — gives this browser/device a stable identity so Open Day can
// auto-detect "POS Terminal" and enforce "one Open Day per terminal per
// business day" (per the Login/Open Day business rules). Ported verbatim
// from src/js/lib/terminal.js — pure logic, no DOM/JSX involved.
//
// There's no server-side device registry yet. Until that exists, the
// terminal identity lives in this browser's localStorage: the first time
// Open Day loads on a device, a random ID is generated and persisted;
// every later Open Day on that same browser/device reuses it. Clearing
// site data or using a different browser on the same physical till would
// count as a "new" terminal — an accepted limitation of a client-only
// identity, not a bug.
const STORAGE_KEY = "rspos:terminalId";

function randomId() {
  return "T-" + Math.random().toString(36).slice(2, 8).toUpperCase();
}

/** Returns this device's persistent terminal ID, creating one on first use. */
export function getTerminalId() {
  let id = localStorage.getItem(STORAGE_KEY);
  if (!id) {
    id = randomId();
    localStorage.setItem(STORAGE_KEY, id);
  }
  return id;
}

/** Local calendar date (YYYY-MM-DD) this device is on right now — the
 * "business day" a session belongs to. Uses the device's local clock, not
 * a configurable end-of-day cutoff. */
export function todayBusinessDate(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Auto-detected shift, purely time-of-day based (no shift-schedule module
 * exists yet). Boundaries are a reasonable retail default, not configurable yet. */
export function currentShift(d = new Date()) {
  const h = d.getHours();
  if (h >= 6 && h < 14) return "Morning";
  if (h >= 14 && h < 22) return "Afternoon";
  return "Night";
}

// customerDisplay.js — the till tells the customer-facing screen what's in
// the cart. The display is a second browser window on the same computer
// (e.g. dragged to the second monitor / the pole display screen), so the
// two talk over BroadcastChannel — no server, works offline. The last
// message is kept in localStorage so a display opened mid-sale catches up.
const CHANNEL = "rspos-customer-display";
const KEY = "rspos.customerDisplay.last";
let channel = null;
function getChannel() {
  if (channel || typeof BroadcastChannel === "undefined") return channel;
  channel = new BroadcastChannel(CHANNEL);
  return channel;
}

export function publishDisplay(msg) {
  const payload = { ...msg, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(payload)); } catch { /* storage off: live updates still work */ }
  try { getChannel()?.postMessage(payload); } catch { /* no second screen: nothing to do */ }
}

export function lastDisplayMessage() {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}

/** Calls fn(message) for every update; returns an unsubscribe function. */
export function subscribeDisplay(fn) {
  const ch = getChannel();
  const onMsg = (e) => fn(e.data);
  const onStorage = (e) => { if (e.key === KEY && e.newValue) { try { fn(JSON.parse(e.newValue)); } catch { /* ignore */ } } };
  ch?.addEventListener("message", onMsg);
  window.addEventListener("storage", onStorage);
  return () => { ch?.removeEventListener("message", onMsg); window.removeEventListener("storage", onStorage); };
}

/** Opens the display window — full size on a second screen when the
 * browser can tell us where it is (Window Management API, Chrome/Edge). */
export async function openCustomerDisplay() {
  const url = `${location.origin}/customer-display`;
  let features = "popup,width=1024,height=640";
  try {
    if ("getScreenDetails" in window) {
      const details = await window.getScreenDetails();
      const other = details.screens.find((s) => s !== details.currentScreen);
      if (other) features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    }
  } catch { /* permission refused: open a normal window to drag across */ }
  return window.open(url, "rspos-customer-display", features);
}

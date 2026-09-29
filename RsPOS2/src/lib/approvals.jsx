// approvals.jsx — manager PIN approval at the till. A cashier removing an
// item, lowering a quantity, voiding the cart, changing a price, giving a
// big discount or opening the drawer without a sale needs an owner,
// manager or supervisor to key in their approval PIN. Those roles act
// without a PIN themselves. What needs approval is set per company
// (Settings → Till approvals); each approval is recorded on the sale (or
// as a void / no-sale event) with who approved it.
//
// PINs are stored as salted PBKDF2 hashes in approvalPins/{uid}, readable
// by company members so a till can check a PIN while offline. A 6-digit
// PIN is a till control, not a password: the modal locks after repeated
// wrong PINs, and approvers can change their PIN any time.
import React, { useEffect, useRef, useState } from "react";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";
import { Modal } from "./ui.jsx";
import { t } from "./i18n.jsx";

export const APPROVER_ROLES = ["owner", "manager", "supervisor"];

export const APPROVAL_ACTIONS = {
  removeItem: "Remove an item / lower a quantity",
  voidSale: "Void the whole sale",
  priceChange: "Change an item's price",
  bigDiscount: "Discount above the limit",
  noSale: "Open the drawer without a sale",
};

export const DEFAULT_POLICY = {
  enabled: false, removeItem: true, voidSale: true, priceChange: true, bigDiscount: true, noSale: true, discountLimitPct: 10,
};

export function policyFor(company = {}) {
  return { ...DEFAULT_POLICY, ...(company.approvals || {}) };
}

export function isApprover(role) {
  return APPROVER_ROLES.includes(role);
}

/** Does `role` need a PIN for `action` under `policy`? */
export function needsApproval(policy, action, role) {
  if (!policy?.enabled || isApprover(role)) return false;
  return !!policy[action];
}

const ITERATIONS = 120000;

async function pbkdf2(pin, saltHex) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sets the signed-in approver's own PIN (4–8 digits). */
export async function setMyApprovalPin(pin) {
  const s = Session.get();
  if (!isApprover(s?.role)) throw new Error("Only an owner, manager or supervisor has an approval PIN.");
  if (!/^\d{4,8}$/.test(String(pin))) throw new Error("Use 4 to 8 digits.");
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const hash = await pbkdf2(pin, salt);
  await setDoc(doc(db, "companies", s.companyId, "approvalPins", s.uid), {
    uid: s.uid, name: s.name || "", role: s.role, salt, hash, iterations: ITERATIONS,
    companyId: s.companyId, updatedAt: serverTimestamp(),
  });
}

export async function hasMyApprovalPin() {
  const s = Session.get();
  if (!s) return false;
  const snap = await getDoc(doc(db, "companies", s.companyId, "approvalPins", s.uid)).catch(() => null);
  return !!snap?.exists();
}

/** { ok, uid, name } when `pin` belongs to an active approver. */
export async function verifyApprovalPin(pin) {
  const pins = await TenantDB.listDocs("approvalPins").catch(() => []);
  for (const p of pins) {
    if (!isApprover(p.role) || !p.salt) continue;
    if ((await pbkdf2(pin, p.salt)) !== p.hash) continue;
    const member = await getDoc(doc(db, "companies", Session.get().companyId, "members", p.uid)).catch(() => null);
    const m = member?.data?.();
    if (m && (m.active === false || !isApprover(m.role))) continue;
    return { ok: true, uid: p.uid, name: m?.name || p.name };
  }
  return { ok: false };
}

let failures = 0;
let lockedUntil = 0;

function ApprovalModal({ request, onDone }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  async function submit(e) {
    e?.preventDefault();
    if (Date.now() < lockedUntil) { setError(`Too many wrong PINs — try again in ${Math.ceil((lockedUntil - Date.now()) / 1000)}s.`); return; }
    setBusy(true);
    const res = await verifyApprovalPin(pin).catch(() => ({ ok: false }));
    setBusy(false);
    if (res.ok) { failures = 0; onDone({ by: res.name, byUid: res.uid }); return; }
    failures += 1;
    if (failures >= 5) { lockedUntil = Date.now() + 60000; failures = 0; }
    setPin("");
    setError(t("Wrong PIN."));
  }

  return (
    <Modal title={t("Manager approval")} onClose={() => onDone(null)}>
      <p style={{ marginTop: 0 }}><strong>{APPROVAL_ACTIONS[request.action] || request.action}</strong>{request.detail ? ` — ${request.detail}` : ""}</p>
      <form onSubmit={submit}>
        <div className="field"><label>{t("Owner / manager / supervisor PIN")}</label>
          <input ref={inputRef} type="password" inputMode="numeric" autoComplete="off" maxLength={8} className="mono approval-pin"
            value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, "")); setError(""); }} />
        </div>
        {error && <div className="error-banner">{error}</div>}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy || pin.length < 4}>{busy ? "…" : t("Approve")}</button>
      </form>
    </Modal>
  );
}

/** Hook for pages that guard actions:
 *   const { approve, approvalModal } = useApproval(policy, role);
 *   const ok = await approve("removeItem", "Milo ×2");   // null = refused
 * Resolves { by, self } — self: true when no PIN was needed. */
export function useApproval(policy, role) {
  const [request, setRequest] = useState(null);
  function approve(action, detail = "") {
    if (!needsApproval(policy, action, role)) return Promise.resolve({ by: Session.get()?.name || "", self: true });
    return new Promise((resolve) => setRequest({ action, detail, resolve }));
  }
  const approvalModal = request
    ? <ApprovalModal request={request} onDone={(res) => { request.resolve(res); setRequest(null); }} />
    : null;
  return { approve, approvalModal };
}

/** Approver's own PIN setup, shown in Settings and on Cash Register. */
export function MyApprovalPinCard() {
  const [has, setHas] = useState(null);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [msg, setMsg] = useState(null);
  const role = Session.get()?.role;
  useEffect(() => { hasMyApprovalPin().then(setHas); }, []);
  if (!isApprover(role)) return null;

  async function save(e) {
    e.preventDefault();
    if (pin !== pin2) { setMsg({ err: true, text: "The two PINs don't match." }); return; }
    try {
      await setMyApprovalPin(pin);
      setHas(true); setPin(""); setPin2("");
      setMsg({ err: false, text: "Approval PIN saved." });
    } catch (err) {
      setMsg({ err: true, text: err.message });
    }
  }

  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2 style={{ marginTop: 0 }}>My approval PIN</h2>
      <p className="hint">Key this in at a till when a cashier needs approval (removing items, voids, price changes…). {has ? "You have a PIN set — enter a new one to change it." : has === false ? "You haven't set one yet." : ""}</p>
      <form onSubmit={save}>
        <div className="field-row">
          <div className="field"><label>New PIN (4–8 digits)</label><input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></div>
          <div className="field"><label>Repeat PIN</label><input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))} /></div>
        </div>
        {msg && <div className={msg.err ? "error-banner" : "info-banner"}>{msg.text}</div>}
        <button className="btn btn-block" type="submit" disabled={pin.length < 4}>Save PIN</button>
      </form>
    </div>
  );
}

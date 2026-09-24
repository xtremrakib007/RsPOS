// creditLimit.jsx — shared "is this credit customer close to or over their
// limit" math, plus the request-a-higher-limit flow a cashier/sales_rep/
// supervisor uses when they hit it. New module (no vanilla-JS original to
// port — this feature didn't exist there), but follows this project's
// established shape for a small, focused, multi-page-shared lib file (see
// managerApproval.js, tillGuard.jsx): pure logic here, the one JSX piece
// (RequestIncreaseModal) that every caller needs is here too rather than
// copied into Pos.jsx and Customers.jsx separately.
//
// What this deliberately does NOT do: block or auto-approve anything.
// checkout.js's own transaction (see its header comment) is still the only
// authoritative gate — it re-reads the customer's live creditBalance/
// creditLimit inside the transaction and throws if a sale would exceed it,
// which is the only place that can be trusted against a concurrent second
// sale. Everything in this file is advisory: a warning shown before that
// point, and a request an owner/manager/supervisor reviews afterward from
// Notifications — never a bypass of the transaction's own check.
import { TenantDB } from "./tenantDb.js";
import { Session } from "./session.jsx";
import { Modal, useToast, fmtMoney } from "./ui.jsx";
import React, { useState } from "react";

// A customer is "near" their limit at 90% of it — same threshold
// Customers.jsx's list view already flags via its own overLimit calc; this
// module is the one place that number now lives, and Customers.jsx keeps
// its own copy in sync with it (see that file's overLimit line).
export const WARNING_THRESHOLD_PCT = 0.9;

/** @returns {{ isCredit: boolean, limit: number, balance: number, usedPct: number, atLimit: boolean, nearLimit: boolean, available: number }} */
export function creditStatus(customer) {
  const limit = Number(customer?.creditLimit || 0);
  const balance = Number(customer?.creditBalance || 0);
  const isCredit = !!customer?.isCreditCustomer && limit > 0;
  const usedPct = isCredit ? balance / limit : 0;
  return {
    isCredit,
    limit,
    balance,
    usedPct,
    atLimit: isCredit && balance >= limit,
    nearLimit: isCredit && usedPct >= WARNING_THRESHOLD_PCT,
    available: isCredit ? Math.max(0, limit - balance) : 0,
  };
}

/** Would adding `additional` (e.g. the current cart's subtotal) push this
 * customer over their limit? Mirrors checkout.js's own `balance + total >
 * limit` check exactly, so the warning a cashier sees before checkout
 * agrees with what checkout.js will actually enforce — this is advisory
 * only, not a second gate, so it's important it never disagrees with the
 * real one. */
export function wouldExceed(customer, additional) {
  const { isCredit, limit, balance } = creditStatus(customer);
  if (!isCredit) return false;
  return balance + Number(additional || 0) > limit;
}

/** Creates a pending creditLimitRequests doc for an owner/manager/
 * supervisor to review from Notifications. */
export async function requestCreditIncrease(customer, { requestedLimit, reason }) {
  return TenantDB.createDoc("creditLimitRequests", {
    customerId: customer.id,
    customerName: customer.name || customer.companyName || "Unnamed",
    currentLimit: Number(customer.creditLimit || 0),
    currentBalance: Number(customer.creditBalance || 0),
    requestedLimit: Number(requestedLimit),
    reason: (reason || "").trim(),
    status: "pending",
    requestedByName: Session.get()?.name || "",
  });
}

/** Approves a request: applies the new limit to the customer doc, then
 * marks the request approved. Two writes rather than one transaction — a
 * request being approved a few seconds after another manager also opens it
 * is an acceptable race here (the second approver just sees it's already
 * gone from the pending list on their next read), unlike checkout.js's
 * stock/credit race, which needs a true transaction because it's money
 * moving on every single sale, not an occasional manual approval. */
export async function approveCreditRequest(request) {
  const s = Session.get();
  await TenantDB.updateDocById("customers", request.customerId, { creditLimit: Number(request.requestedLimit) });
  await TenantDB.updateDocById("creditLimitRequests", request.id, {
    status: "approved", decidedBy: s.uid, decidedByName: s.name || "", decidedAt: TenantDB.serverTimestamp(),
  });
}

export async function declineCreditRequest(request, note) {
  const s = Session.get();
  await TenantDB.updateDocById("creditLimitRequests", request.id, {
    status: "declined", decidedBy: s.uid, decidedByName: s.name || "", decidedAt: TenantDB.serverTimestamp(),
    decisionNote: (note || "").trim(),
  });
}

/** The modal a cashier/sales_rep/supervisor opens to ask for a higher
 * limit on a specific customer — from the POS over-limit banner or the
 * Customer Profile's credit tab. Just creates the request doc; approval
 * happens separately, from Notifications. */
export function RequestIncreaseModal({ customer, onClose }) {
  const toast = useToast();
  const status = creditStatus(customer);
  const [requestedLimit, setRequestedLimit] = useState(String(Math.max(status.limit * 2, status.limit + 100)));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    const amt = Number(requestedLimit || 0);
    if (!(amt > status.limit)) { setError(`Enter an amount greater than the current limit (${fmtMoney(status.limit)}).`); return; }
    setSaving(true);
    try {
      await requestCreditIncrease(customer, { requestedLimit: amt, reason });
      toast.ok("Request sent — an owner, manager, or supervisor will review it.");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Request higher credit limit — ${customer.name || customer.companyName || ""}`} onClose={onClose}>
      <p className="hint">Current limit <strong className="money">{fmtMoney(status.limit)}</strong>, outstanding <strong className="money">{fmtMoney(status.balance)}</strong>.</p>
      <div className="field"><label>Requested new limit</label><input type="number" step="0.01" min={status.limit + 0.01} value={requestedLimit} onChange={(e) => setRequestedLimit(e.target.value)} /></div>
      <div className="field"><label>Reason (optional)</label><input placeholder="e.g. Regular customer, wants to place a larger order" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Sending…" : "Send request"}</button>
    </Modal>
  );
}

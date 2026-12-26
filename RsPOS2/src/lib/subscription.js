// subscription.js — is this company allowed to keep selling?
//
// companies/{id}.subscription = { status, plan, trialEndsAt, paidUntil }
//   status "trial"     — free trial until trialEndsAt
//   status "active"    — paid; paidUntil (optional) is the end of the paid period
//   status "suspended" — stopped by the RsPOS operator (superadmin)
// Companies created before subscriptions existed have no subscription and
// are treated as active. After a trial ends or a paid period lapses there
// are GRACE_DAYS in which everything still works with a warning; after
// that the till stops taking new sales (back office, reports and data
// export keep working). firestore.rules enforces the same on sales.
export const GRACE_DAYS = 7;
const DAY = 86400000;
const ms = (v) => (v?.toMillis ? v.toMillis() : v?.seconds ? v.seconds * 1000 : v ? new Date(v).getTime() : 0);

/** { state: active|trial|grace|expired|suspended, daysLeft, endsAt, canSell, message } */
export function subscriptionState(company, now = Date.now()) {
  const s = company?.subscription;
  if (!s) return { state: "active", canSell: true, daysLeft: null, endsAt: null, message: "" };
  if (s.status === "suspended") {
    return { state: "suspended", canSell: false, daysLeft: 0, endsAt: null, message: "This account is suspended. Contact RsSmart POS support to reactivate it." };
  }
  const endsAt = s.status === "trial" ? ms(s.trialEndsAt) : ms(s.paidUntil);
  if (!endsAt) return { state: "active", canSell: true, daysLeft: null, endsAt: null, message: "" };
  const daysLeft = Math.ceil((endsAt - now) / DAY);
  if (now < endsAt) {
    const trial = s.status === "trial";
    return {
      state: trial ? "trial" : "active", canSell: true, daysLeft, endsAt,
      message: trial ? `Free trial — ${daysLeft} day${daysLeft === 1 ? "" : "s"} left.` : daysLeft <= 7 ? `Your plan renews in ${daysLeft} day${daysLeft === 1 ? "" : "s"}.` : "",
    };
  }
  const graceLeft = Math.ceil((endsAt + GRACE_DAYS * DAY - now) / DAY);
  if (graceLeft > 0) {
    return { state: "grace", canSell: true, daysLeft: graceLeft, endsAt, message: `${s.status === "trial" ? "Your free trial has ended" : "Your subscription has lapsed"} — selling stops in ${graceLeft} day${graceLeft === 1 ? "" : "s"}. Subscribe to keep using RsSmart POS.` };
  }
  return { state: "expired", canSell: false, daysLeft: 0, endsAt, message: `${s.status === "trial" ? "Your free trial has ended" : "Your subscription has expired"}. New sales are paused — reports, data export and settings still work. Subscribe to continue selling.` };
}

import PRICES from "../../functions/prices.json";

/** The plans and prices (functions/prices.json, the same file the payment
 * functions charge from). */
export const PLANS = Object.entries(PRICES.plans).map(([id, p]) => ({ id, ...p }));

/** A plan's price for a shop's currency (USD when it has none): { currency, amount } or null. */
export function planPrice(planId, currency, period) {
  const p = PRICES.plans[planId];
  if (!p) return null;
  const cur = p.prices[currency] ? currency : "USD";
  const amount = p.prices[cur]?.[period];
  return amount > 0 ? { currency: cur, amount } : null;
}

/** Billplz for MYR (FPX online banking or card), Stripe for other currencies. */
export const payProvider = (currency) => (currency === "MYR" ? "billplz" : "stripe");

/** Paying by bank transfer instead (always works, recorded by the operator
 * in Superadmin → Companies & plans). Fill in before selling. */
export const BILLING = {
  payTo: "[Bank name] [account no.] — [account holder]\nDuitNow ID: [__]",
  whatsapp: "", // e.g. "60123456789": shows a WhatsApp button
  email: "[billing email]",
};

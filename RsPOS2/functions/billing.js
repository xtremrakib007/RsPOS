// billing.js — the rules for paying for RsPOS online. Pure functions, no
// Firebase: used by payments.js and tested in tests/unit/payments.cjs.
//
// The signature checks are the same as the STSB platform's
// (sts: saas/billing/billing.js), so one Billplz and one Stripe account can
// serve both. Each side tells its own payments apart by the Stripe metadata
// `product` ("rspos" here) and by the Billplz callback address.
"use strict";

const crypto = require("crypto");

const PRODUCT = "rspos";
const DAY = 86400000;

/** MYR pays through Billplz (FPX / card); every other currency through Stripe. */
const provider = (currency) => (String(currency).toUpperCase() === "MYR" ? "billplz" : "stripe");

/** A plan's price for a shop's currency and period (USD when there is none for it). */
function quote(prices, planId, currency, period) {
  const plan = (prices.plans || {})[planId];
  if (!plan) throw new Error("Unknown plan");
  if (!["month", "year"].includes(period)) throw new Error("Monthly or yearly");
  let cur = String(currency || "").toUpperCase();
  if (!plan.prices[cur]) cur = "USD";
  if (provider(currency) === "billplz" && cur !== "MYR") throw new Error("No MYR price for this plan");
  const amount = Number((plan.prices[cur] || {})[period]);
  if (!(amount > 0)) throw new Error("No price for this plan");
  return { planId, name: plan.name, currency: cur, period, amount, minor: Math.round(amount * 100), provider: provider(cur) };
}

/** 'YYYY-MM-DD' + n days, or + n months / years (end of month kept). */
function addPeriod(ymd, period, n = 1) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const p2 = (x) => String(x).padStart(2, "0");
  let t;
  if (period === "day") t = new Date(Date.UTC(y, m - 1, d + n));
  else {
    const months = period === "year" ? 12 * n : n;
    const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    t = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)));
  }
  return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`;
}
/** Paid until: one period after today, or after the current end if that is later (paying early adds on). */
const periodEnd = (today, currentEnd, period) => addPeriod(currentEnd && currentEnd > today ? currentEnd : today, period);

const ymd = (msOrDate) => new Date(msOrDate).toISOString().slice(0, 10);
const ms = (v) => (v?.toMillis ? v.toMillis() : v?.seconds ? v.seconds * 1000 : v ? new Date(v).getTime() : 0);
/** The day the shop's current trial or paid period ends ('' if none). */
function currentEnd(sub) {
  if (!sub) return "";
  const end = sub.status === "trial" ? ms(sub.trialEndsAt) : ms(sub.paidUntil);
  return end ? ymd(end) : "";
}

// ───────── Billplz ─────────
function billplzSignature(fields, key) {
  const src = Object.keys(fields).filter((k) => !/x_signature\]?$/.test(k))
    .map((k) => `${k.replace(/[[\]]/g, "")}${fields[k] == null ? "" : fields[k]}`)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join("|");
  return crypto.createHmac("sha256", key).update(src).digest("hex");
}
function billplzVerify(fields, key) {
  const got = String((fields && (fields.x_signature || fields["billplz[x_signature]"])) || "");
  if (!got || !key) return false;
  const want = billplzSignature(fields, key);
  return want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}
const billplzPaid = (f) => String(f.paid) === "true" && (!f.state || f.state === "paid");

// ───────── Stripe ─────────
function stripeVerify(rawBody, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!rawBody || !header || !secret) return false;
  const parts = Object.fromEntries(String(header).split(",").map((p) => p.split("=")).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = String(header).split(",").filter((p) => p.trim().startsWith("v1=")).map((p) => p.trim().slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length || Math.abs(nowSec - t) > 300) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return sigs.some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}
/** The metadata we put on a Checkout session / subscription, wherever the event carries it. */
function stripeMeta(o) {
  return (o.metadata && o.metadata.company && o.metadata) ||
    (o.subscription_details && o.subscription_details.metadata) ||
    (o.lines && o.lines.data && o.lines.data[0] && o.lines.data[0].metadata) || {};
}
/** What a Stripe event means for an RsPOS shop; null for anything else (the STSB platform's own events included). */
function stripeAction(event) {
  const o = (event && event.data && event.data.object) || {};
  const meta = stripeMeta(o);
  if (meta.product !== PRODUCT || !meta.company) return null;
  const company = meta.company;
  const day = (sec) => (sec ? new Date(sec * 1000).toISOString().slice(0, 10) : "");
  switch (event.type) {
    case "checkout.session.completed":
      return { company, kind: "started", customer: o.customer || "", subscription: o.subscription || "", plan: meta.plan || "" };
    case "invoice.paid": {
      const line = (o.lines && o.lines.data && o.lines.data[0]) || {};
      return { company, kind: "paid", paidUntil: day(line.period && line.period.end), plan: meta.plan || "", amount: (o.amount_paid || 0) / 100, currency: String(o.currency || "").toUpperCase() };
    }
    case "invoice.payment_failed":
      return { company, kind: "failed", payUrl: o.hosted_invoice_url || "" };
    case "customer.subscription.deleted":
      return { company, kind: "cancelled" };
    default:
      return null;
  }
}

/** The platform's shared secret, compared in constant time. */
function secretOk(got, want) {
  got = String(got || ""); want = String(want || "");
  if (want.length < 24 || want === "not-configured" || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

module.exports = { PRODUCT, DAY, provider, quote, addPeriod, periodEnd, ymd, currentEnd, billplzSignature, billplzVerify, billplzPaid, stripeVerify, stripeMeta, stripeAction, secretOk };

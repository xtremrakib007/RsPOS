// payments.js — paying for RsPOS online, and the STSB platform's link.
// Pure handlers: paymentsFns.js wires them to Cloud Functions, and
// tests/unit/payments.cjs runs them with stand-ins for Firestore, Billplz,
// Stripe and the platform.
//
//   startPayment   the owner picks a plan (Settings → Account & plan) and
//                  gets a Billplz bill (MYR) or a Stripe Checkout page.
//   billplz        Billplz's callback: the bill is paid → paid until + 1 period.
//   stripe         Stripe's webhook: each paid invoice → paid until its period's
//                  end; a failed one → a "Pay now" link on the shop's banner.
//   renewals       daily: a new Billplz bill for each shop paying in MYR whose
//                  period ends within 7 days (shown as "Pay now").
//   platform       the STSB platform (sts: saas/) lists RsPOS shops for its
//                  owner console, changes their plans, and creates the RsPOS
//                  shop of a company that buys RsPOS with its STSB plan.
//                  Protected by the shared secret RSPOS_PLATFORM_SECRET.
//
// Firestore:
//   companies/{id}.subscription   status, plan, trialEndsAt, paidUntil,
//                                 payUrl (shows "Pay now"), billedBy ("platform")
//   billing/{id}                  server only (no rule opens it): provider,
//                                 plan, period, Billplz bill / Stripe ids
"use strict";

const B = require("./billing.js");

class UserError extends Error {}

/**
 * deps: { db: {get, merge, find, all}, http(url, {method, headers, body}) → {status, json},
 *         env, prices, today() → 'YYYY-MM-DD', now() → Date, createCompany(input) → {companyId, username} }
 * env:  STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, BILLPLZ_API_KEY, BILLPLZ_COLLECTION_ID,
 *       BILLPLZ_X_SIGNATURE, BILLPLZ_SANDBOX, RSPOS_PLATFORM_SECRET, PAY_API_URL
 */
function create({ db, http, env: rawEnv, prices, today = () => new Date().toISOString().slice(0, 10), now = () => new Date(), createCompany }) {
  // A key that is not set up is stored as "not-configured": never use that text as a key.
  const env = Object.fromEntries(Object.entries(rawEnv || {}).map(([k, v]) => [k, v === "not-configured" ? "" : v]));
  const form = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => {
    const key = pre ? `${pre}[${k}]` : k;
    return v && typeof v === "object" ? [form(v, key)] : [`${encodeURIComponent(key)}=${encodeURIComponent(v)}`];
  }).join("&");
  const billplzBase = () => (String(env.BILLPLZ_SANDBOX) === "true" ? "https://www.billplz-sandbox.com" : "https://www.billplz.com");
  const dateOf = (ymd) => new Date(`${ymd}T00:00:00Z`);
  const iso = (v) => { const t = v?.toMillis ? v.toMillis() : v?.seconds ? v.seconds * 1000 : v ? new Date(v).getTime() : 0; return t ? new Date(t).toISOString() : ""; };
  const sub = (cid, patch) => db.merge(`companies/${cid}`, { subscription: patch });

  async function billplzBill({ cid, name, email, phone }, q, dueAt, returnUrl) {
    const body = form({
      collection_id: env.BILLPLZ_COLLECTION_ID, email: email || "", mobile: phone || "", name: String(name || "RsSmart POS shop").slice(0, 255),
      amount: q.minor, due_at: dueAt, description: `RsSmart POS ${q.name} (${q.period === "year" ? "yearly" : "monthly"}) — ${name}`.slice(0, 200),
      callback_url: `${env.PAY_API_URL}/billplz`, redirect_url: returnUrl, reference_1_label: "Shop", reference_1: cid,
    });
    const r = await http(`${billplzBase()}/api/v3/bills`, { method: "POST", headers: { Authorization: "Basic " + Buffer.from(`${env.BILLPLZ_API_KEY}:`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" }, body });
    if (r.status >= 300 || !r.json || !r.json.url) throw new Error("Billplz: " + ((r.json && r.json.error && JSON.stringify(r.json.error.message)) || r.status));
    return { url: r.json.url, bill: r.json.id };
  }

  /** The shop is paid up to `until` ('YYYY-MM-DD'): active, no "Pay now". */
  async function applyPaid(cid, until, plan, extra = {}) {
    await sub(cid, { status: "active", plan, paidUntil: dateOf(until), lastPaymentAt: now(), lastPaymentMonths: null, payUrl: null, ...extra });
  }

  // ───────── The owner pays ─────────
  /** Callable: { companyId, plan, period, returnUrl } → { url } to pay at. */
  async function startPayment(uid, data) {
    const cid = String((data && data.companyId) || "");
    if (!uid || !/^[\w-]{6,64}$/.test(cid)) throw new UserError("Sign in as the shop's owner.");
    const member = await db.get(`companies/${cid}/members/${uid}`);
    if (!member || member.role !== "owner" || member.active === false) throw new UserError("Only the shop's owner can pay for the plan.");
    const company = await db.get(`companies/${cid}`);
    if (!company) throw new UserError("Shop not found.");
    const s = company.subscription || {};
    if (s.billedBy === "platform") throw new UserError("RsSmart POS is paid together with your RsSmart plan — pay there.");
    let q;
    try { q = B.quote(prices, String(data.plan || ""), company.currency || "MYR", data.period === "year" ? "year" : "month"); } catch (e) { throw new UserError(e.message); }
    const returnUrl = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(String(data.returnUrl || "")) ? `${data.returnUrl}/settings?paid=1` : "";
    if (!returnUrl) throw new UserError("Open RsSmart POS from its https address to pay online.");
    const billing = (await db.get(`billing/${cid}`)) || {};
    const who = { cid, name: company.name, email: member.email, phone: member.phone || company.phone };

    if (q.provider === "stripe") {
      if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) throw new UserError("Paying online is not open yet — please pay by bank transfer below.");
      if (billing.stripeSubscription && !billing.cancelled) throw new UserError("Your card is already charged automatically every period. To change your plan, contact us.");
      const meta = { product: B.PRODUCT, company: cid, plan: q.planId };
      const body = form({
        mode: "subscription", customer_email: member.email || "", success_url: returnUrl, cancel_url: returnUrl.replace("?paid=1", ""),
        line_items: { 0: { quantity: 1, price_data: { currency: q.currency.toLowerCase(), unit_amount: q.minor, recurring: { interval: q.period }, product_data: { name: `RsSmart POS ${q.name} — ${company.name}` } } } },
        metadata: meta, subscription_data: { metadata: meta },
      });
      const r = await http("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" }, body });
      if (r.status >= 300 || !r.json || !r.json.url) throw new Error("Stripe: " + ((r.json && r.json.error && r.json.error.message) || r.status));
      await db.merge(`billing/${cid}`, { provider: "stripe", plan: q.planId, period: q.period, currency: q.currency, amount: q.amount, email: member.email || "", stripeSession: r.json.id });
      return { url: r.json.url };
    }
    if (!env.BILLPLZ_API_KEY || !env.BILLPLZ_X_SIGNATURE || !env.BILLPLZ_COLLECTION_ID) throw new UserError("Paying online is not open yet — please pay by bank transfer below.");
    const bill = await billplzBill(who, q, today(), returnUrl);
    await db.merge(`billing/${cid}`, { provider: "billplz", plan: q.planId, period: q.period, currency: q.currency, amount: q.amount, email: member.email || "", phone: who.phone || "", billplzBillId: bill.bill, billFor: B.currentEnd(s) || today(), returnUrl });
    return { url: bill.url };
  }

  // ───────── Billplz (MYR) ─────────
  async function billplzCallback(fields) {
    if (!B.billplzVerify(fields, env.BILLPLZ_X_SIGNATURE)) return { status: 401, text: "bad signature" };
    if (!B.billplzPaid(fields)) return { status: 200, text: "OK" };
    const b = await db.find("billing", "billplzBillId", fields.id);
    if (!b) return { status: 200, text: "OK (unknown bill)" };
    if (b.lastBillPaid === fields.id) return { status: 200, text: "OK (already done)" };
    const company = await db.get(`companies/${b.id}`);
    if (!company) return { status: 200, text: "OK (unknown shop)" };
    const until = B.periodEnd(today(), B.currentEnd(company.subscription), b.period);
    await applyPaid(b.id, until, b.plan);
    await db.merge(`billing/${b.id}`, { lastBillPaid: fields.id, paidUntil: until });
    return { status: 200, text: "OK" };
  }

  /** Daily: a new bill (and "Pay now") for each MYR shop whose paid period ends within 7 days. */
  async function renewals() {
    if (!env.BILLPLZ_API_KEY) return [];
    const soon = B.addPeriod(today(), "day", 7);
    const done = [];
    for (const b of await db.all("billing")) {
      if (b.provider !== "billplz") continue;
      const company = await db.get(`companies/${b.id}`);
      const s = (company && company.subscription) || {};
      const end = B.currentEnd(s);
      if (!company || s.status !== "active" || s.billedBy === "platform" || company.closureRequestedAt || !end || end > soon || b.billFor === end) continue;
      const q = B.quote(prices, b.plan, company.currency || "MYR", b.period);
      const bill = await billplzBill({ cid: b.id, name: company.name, email: b.email, phone: b.phone }, q, end, b.returnUrl || "https://rspos.app");
      await db.merge(`billing/${b.id}`, { billplzBillId: bill.bill, billFor: end });
      await sub(b.id, { payUrl: bill.url });
      done.push(b.id);
    }
    return done;
  }

  // ───────── Stripe (other currencies) ─────────
  async function stripeWebhook(rawBody, signature) {
    if (!B.stripeVerify(rawBody, signature, env.STRIPE_WEBHOOK_SECRET)) return { status: 400, text: "bad signature" };
    const a = B.stripeAction(JSON.parse(rawBody));
    if (!a) return { status: 200, text: "ignored" };
    const company = await db.get(`companies/${a.company}`);
    if (!company) return { status: 200, text: "OK (unknown shop)" };
    const billing = (await db.get(`billing/${a.company}`)) || {};
    if (a.kind === "started") await db.merge(`billing/${a.company}`, { stripeCustomer: a.customer, stripeSubscription: a.subscription, cancelled: false });
    if (a.kind === "paid") await applyPaid(a.company, a.paidUntil || B.periodEnd(today(), B.currentEnd(company.subscription), billing.period || "month"), a.plan || billing.plan || "starter");
    if (a.kind === "failed") await sub(a.company, { payUrl: a.payUrl || null });
    if (a.kind === "cancelled") await db.merge(`billing/${a.company}`, { cancelled: true });
    return { status: 200, text: "OK" };
  }

  // ───────── The STSB platform ─────────
  const summary = (c) => {
    const s = c.subscription || {};
    return {
      id: c.id, name: c.name || "", currency: c.currency || "", businessType: c.businessType || "", phone: c.phone || "",
      createdAt: iso(c.createdAt), createdVia: c.createdVia || "", closureRequested: !!c.closureRequestedAt, platformCompany: c.platformCompany || "", ownerUsername: c.ownerUsername || "",
      subscription: c.subscription ? { status: s.status || "", plan: s.plan || "", trialEndsAt: iso(s.trialEndsAt), paidUntil: iso(s.paidUntil), billedBy: s.billedBy || "", payUrl: s.payUrl || "" } : null,
    };
  };
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const PLAN_IDS = () => Object.keys(prices.plans || {});

  /** POST /platform  { action, ... } with header x-rspos-platform-secret. */
  async function platform(body, secret) {
    if (!B.secretOk(secret, env.RSPOS_PLATFORM_SECRET)) return { status: 401, json: { error: "not allowed" } };
    const v = body || {};
    if (v.action === "list") {
      const list = (await db.all("companies")).map(summary).sort((a, b) => a.name.localeCompare(b.name));
      return { status: 200, json: { companies: list } };
    }
    if (v.action === "create") {
      const pc = String(v.platformCompany || "");
      if (!/^[a-z][a-z0-9-]{2,19}$/.test(pc)) return { status: 400, json: { error: "platformCompany: the RsSmart company id" } };
      const had = await db.find("companies", "platformCompany", pc);
      if (had) return { status: 200, json: { companyId: had.id, existed: true } };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v.email || ""))) return { status: 400, json: { error: "email" } };
      if (!DATE.test(String(v.trialEnds || ""))) return { status: 400, json: { error: "trialEnds: YYYY-MM-DD" } };
      const r = await createCompany({
        platformCompany: pc, companyName: String(v.companyName || pc).slice(0, 120), ownerName: String(v.ownerName || v.companyName || pc).slice(0, 120),
        email: String(v.email).toLowerCase(), phone: String(v.phone || "").slice(0, 30), currency: String(v.currency || "MYR").toUpperCase(),
        plan: PLAN_IDS().includes(v.plan) ? v.plan : "business", trialEndsAt: dateOf(v.trialEnds),
        logoUrl: /^https:\/\/[^\s"'<>]{4,300}$/.test(String(v.logoUrl || "")) ? v.logoUrl : null, shortName: String(v.shortName || "").slice(0, 20),
      });
      return { status: 200, json: r };
    }
    if (v.action === "set") {
      const c = v.companyId ? await db.get(`companies/${String(v.companyId).replace(/[^\w-]/g, "")}`) : v.platformCompany ? await db.find("companies", "platformCompany", String(v.platformCompany)) : null;
      if (!c) return { status: 404, json: { error: "shop not found" } };
      const s = c.subscription || {};
      const endMs = (() => { const e = B.currentEnd(s); return e ? dateOf(e).getTime() : 0; })();
      const from = Math.max(now().getTime(), endMs);
      switch (v.op) {
        case "extendTrial": {
          const days = Math.min(Math.max(Number(v.days) || 14, 1), 90);
          await sub(c.id, { status: "trial", trialEndsAt: new Date(from + days * B.DAY) });
          break;
        }
        case "recordPayment": {
          const months = Number(v.months);
          if (!(months > 0 && months <= 36 && Number.isInteger(months))) return { status: 400, json: { error: "months: 1–36" } };
          const plan = PLAN_IDS().includes(v.plan) ? v.plan : s.plan && s.plan !== "trial" ? s.plan : "starter";
          const start = s.status === "active" ? B.ymd(from) : today();
          await applyPaid(c.id, B.addPeriod(start, "month", months), plan, { lastPaymentMonths: months });
          break;
        }
        case "paidUntil": {
          if (!DATE.test(String(v.until || ""))) return { status: 400, json: { error: "until: YYYY-MM-DD" } };
          await applyPaid(c.id, v.until, PLAN_IDS().includes(v.plan) ? v.plan : s.plan || "business");
          break;
        }
        case "due":
          await sub(c.id, { payUrl: /^https:\/\//.test(String(v.payUrl || "")) ? v.payUrl : null });
          break;
        case "suspend":
          if (s.status !== "suspended") await sub(c.id, { status: "suspended", previousStatus: s.status || "active" });
          break;
        case "reactivate":
          await sub(c.id, { status: s.previousStatus && s.previousStatus !== "suspended" ? s.previousStatus : "active" });
          break;
        default:
          return { status: 400, json: { error: "unknown op" } };
      }
      return { status: 200, json: { ok: true, company: summary(await db.get(`companies/${c.id}`)) } };
    }
    return { status: 400, json: { error: "unknown action" } };
  }

  return { startPayment, billplzCallback, renewals, stripeWebhook, platform };
}

module.exports = { create, UserError };

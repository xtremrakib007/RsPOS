// Paying for RsPOS online (functions/billing.js, functions/payments.js):
// Billplz for MYR, Stripe for other currencies, the daily renewal bills, and
// the STSB platform's link. Firestore, Billplz, Stripe and company creation
// are stand-ins; no network.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const B = require("../../functions/billing.js");
const { create, UserError } = require("../../functions/payments.js");
const prices = require("../../functions/prices.json");
let fails = 0;
const t = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) fails++; };
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message) && e instanceof UserError; } };

/** A tiny Firestore: docs by path; merge is deep, like set(..., {merge: true}). */
function fakeDb(init = {}) {
  const docs = JSON.parse(JSON.stringify(init));
  const deep = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === "object" && !(v instanceof Date) && a[k] && typeof a[k] === "object" ? deep({ ...a[k] }, v) : v; return a; };
  const withId = (p) => (docs[p] ? { id: p.split("/").pop(), ...docs[p] } : null);
  return {
    docs,
    get: async (p) => withId(p),
    merge: async (p, v) => { docs[p] = deep({ ...(docs[p] || {}) }, v); },
    find: async (col, f, v) => { const p = Object.keys(docs).find((k) => k.startsWith(col + "/") && k.split("/").length === 2 && docs[k][f] === v); return p ? withId(p) : null; },
    all: async (col) => Object.keys(docs).filter((k) => k.startsWith(col + "/") && k.split("/").length === 2).map(withId),
  };
}
const ENV = { STRIPE_SECRET_KEY: "sk_test", STRIPE_WEBHOOK_SECRET: "whsec_test", BILLPLZ_API_KEY: "bp_key", BILLPLZ_X_SIGNATURE: "bp_sig", BILLPLZ_COLLECTION_ID: "col1", RSPOS_PLATFORM_SECRET: "s".repeat(32), PAY_API_URL: "https://us-central1-rspos.cloudfunctions.net/payApi" };
const sign = (raw, secret = ENV.STRIPE_WEBHOOK_SECRET, ts = Math.floor(Date.now() / 1000)) => `t=${ts},v1=${crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;
const day = (d) => new Date(d).toISOString().slice(0, 10);

(async () => {
  // ── the rules ──
  t("MYR pays through Billplz, others through Stripe", B.provider("MYR") === "billplz" && B.provider("SGD") === "stripe");
  const q = B.quote(prices, "starter", "SGD", "year");
  t("a quote in the shop's currency", q.currency === "SGD" && q.amount === prices.plans.starter.prices.SGD.year && q.minor === q.amount * 100);
  t("a currency without a price pays in USD", B.quote(prices, "starter", "THB", "month").currency === "USD");
  t("paying early adds on to the current period", B.periodEnd("2026-12-01", "2026-12-20", "month") === "2027-01-20");
  t("paying late starts from today", B.periodEnd("2026-12-01", "2026-11-01", "month") === "2027-01-01");
  t("month end is kept", B.addPeriod("2026-01-31", "month") === "2026-02-28");
  t("the shared secret must be long and equal", B.secretOk("s".repeat(32), "s".repeat(32)) && !B.secretOk("short", "short") && !B.secretOk("x".repeat(32), "s".repeat(32)) && !B.secretOk("not-configured", "not-configured"));
  const evOther = { type: "invoice.paid", data: { object: { subscription_details: { metadata: { company: "rahman" } } } } };
  t("Stripe events of the STSB platform are not RsPOS's", B.stripeAction(evOther) === null);

  // ── a shop paying in MYR (Billplz) ──
  const calls = [];
  const http = async (url, o) => { calls.push({ url, ...o }); if (url.includes("billplz")) return { status: 200, json: { id: `bill${calls.length}`, url: `https://www.billplz.com/bills/bill${calls.length}` } }; return { status: 200, json: { id: "cs_1", url: "https://checkout.stripe.com/c/cs_1" } }; };
  const trialEnd = new Date("2026-12-20T00:00:00Z");
  const db = fakeDb({
    "companies/shopMY1": { name: "Kedai Ali", currency: "MYR", phone: "0123", subscription: { status: "trial", plan: "trial", trialEndsAt: trialEnd.toISOString() } },
    "companies/shopMY1/members/owner1": { role: "owner", active: true, email: "ali@example.com", phone: "0123" },
    "companies/shopMY1/members/cash1": { role: "cashier", active: true, email: "c@example.com" },
    "companies/shopSG1": { name: "Lim Mart", currency: "SGD", subscription: { status: "trial", trialEndsAt: trialEnd.toISOString() } },
    "companies/shopSG1/members/owner2": { role: "owner", active: true, email: "lim@example.com" },
  });
  let today = "2026-12-10";
  const created = [];
  const h = create({ db, http, env: ENV, prices, today: () => today, now: () => new Date(`${today}T08:00:00Z`), createCompany: async (v) => { created.push(v); return { companyId: "newPos1", username: "ownerpos" }; } });

  t("a cashier cannot start a payment", await rejects(h.startPayment("cash1", { companyId: "shopMY1", plan: "starter", period: "month", returnUrl: "https://pos.example.com" }), /owner/));
  t("an unknown plan is refused", await rejects(h.startPayment("owner1", { companyId: "shopMY1", plan: "gold", period: "month", returnUrl: "https://pos.example.com" }), /Unknown plan/));
  t("a non-https return address is refused", await rejects(h.startPayment("owner1", { companyId: "shopMY1", plan: "starter", period: "month", returnUrl: "http://evil" }), /https/));
  const p1 = await h.startPayment("owner1", { companyId: "shopMY1", plan: "business", period: "month", returnUrl: "https://pos.example.com" });
  const billCall = calls.find((c) => c.url.endsWith("/api/v3/bills"));
  t("the owner gets a Billplz bill", /billplz\.com\/bills\//.test(p1.url) && !!billCall);
  t("the bill is for the plan's MYR price, in sen", billCall && new URLSearchParams(billCall.body).get("amount") === String(prices.plans.business.prices.MYR.month * 100));
  t("Billplz calls back the payApi function", billCall && new URLSearchParams(billCall.body).get("callback_url") === `${ENV.PAY_API_URL}/billplz`);
  const billId = db.docs["billing/shopMY1"].billplzBillId;

  const cb = { id: billId, paid: "true", state: "paid", amount: "19900" };
  t("a callback with a bad signature is refused", (await h.billplzCallback({ ...cb, x_signature: "nope" })).status === 401);
  cb.x_signature = B.billplzSignature(cb, ENV.BILLPLZ_X_SIGNATURE);
  t("a genuine callback is accepted", (await h.billplzCallback(cb)).status === 200);
  let s = db.docs["companies/shopMY1"].subscription;
  t("paid during the trial: active, a month after the trial ends", s.status === "active" && s.plan === "business" && day(s.paidUntil) === "2027-01-20", day(s.paidUntil));
  t("the same callback twice changes nothing", (await h.billplzCallback(cb)).text === "OK (already done)" && day(db.docs["companies/shopMY1"].subscription.paidUntil) === "2027-01-20");

  // renewal: 7 days before the end a new bill and "Pay now"
  today = "2027-01-10";
  t("nothing is billed more than 7 days early", (await h.renewals()).length === 0);
  today = "2027-01-14";
  const renewed = await h.renewals();
  s = db.docs["companies/shopMY1"].subscription;
  t("a renewal bill 7 days before the end, shown as Pay now", renewed.join() === "shopMY1" && /billplz\.com\/bills\//.test(s.payUrl || ""));
  t("…only once per period", (await h.renewals()).length === 0);
  const cb2 = { id: db.docs["billing/shopMY1"].billplzBillId, paid: "true", state: "paid" };
  cb2.x_signature = B.billplzSignature(cb2, ENV.BILLPLZ_X_SIGNATURE);
  await h.billplzCallback(cb2);
  s = db.docs["companies/shopMY1"].subscription;
  t("paying the renewal adds a month and clears Pay now", day(s.paidUntil) === "2027-02-20" && s.payUrl === null);

  // ── a shop paying in SGD (Stripe) ──
  today = "2026-12-10";
  const p2 = await h.startPayment("owner2", { companyId: "shopSG1", plan: "starter", period: "year", returnUrl: "https://pos.example.com" });
  const sc = calls.find((c) => c.url.includes("checkout/sessions"));
  const body = new URLSearchParams(sc.body);
  t("the owner gets a Stripe Checkout page", p2.url.startsWith("https://checkout.stripe.com/"));
  t("…yearly, in SGD, marked as an RsPOS payment", body.get("line_items[0][price_data][currency]") === "sgd" && body.get("line_items[0][price_data][recurring][interval]") === "year" && body.get("subscription_data[metadata][product]") === "rspos" && body.get("subscription_data[metadata][company]") === "shopSG1");
  const meta = { product: "rspos", company: "shopSG1", plan: "starter" };
  const started = JSON.stringify({ type: "checkout.session.completed", data: { object: { metadata: meta, customer: "cus_1", subscription: "sub_1" } } });
  t("a webhook with a bad signature is refused", (await h.stripeWebhook(started, sign(started, "wrong"))).status === 400);
  await h.stripeWebhook(started, sign(started));
  t("checkout done: the card subscription is kept", db.docs["billing/shopSG1"].stripeSubscription === "sub_1");
  t("a second card subscription is refused", await rejects(h.startPayment("owner2", { companyId: "shopSG1", plan: "business", period: "month", returnUrl: "https://pos.example.com" }), /already charged/));
  const end = Math.floor(Date.parse("2027-12-10T00:00:00Z") / 1000);
  const paid = JSON.stringify({ type: "invoice.paid", data: { object: { amount_paid: 29000, currency: "sgd", subscription_details: { metadata: meta }, lines: { data: [{ period: { end } }] } } } });
  await h.stripeWebhook(paid, sign(paid));
  s = db.docs["companies/shopSG1"].subscription;
  t("invoice paid: active until the invoice period's end", s.status === "active" && s.plan === "starter" && day(s.paidUntil) === "2027-12-10");
  const failed = JSON.stringify({ type: "invoice.payment_failed", data: { object: { hosted_invoice_url: "https://invoice.stripe.com/i/1", subscription_details: { metadata: meta } } } });
  await h.stripeWebhook(failed, sign(failed));
  t("a failed payment shows Pay now", db.docs["companies/shopSG1"].subscription.payUrl === "https://invoice.stripe.com/i/1");
  const platformEvent = JSON.stringify(evOther);
  t("the STSB platform's own Stripe events are ignored here", (await h.stripeWebhook(platformEvent, sign(platformEvent))).text === "ignored");

  // ── keys not set up ──
  const off = create({ db, http, env: { ...ENV, BILLPLZ_API_KEY: "not-configured" }, prices, today: () => today });
  t("without Billplz keys the owner is sent to bank transfer", await rejects(off.startPayment("owner1", { companyId: "shopMY1", plan: "starter", period: "month", returnUrl: "https://pos.example.com" }), /bank transfer/));

  // ── the STSB platform ──
  t("the platform needs the shared secret", (await h.platform({ action: "list" }, "wrong")).status === 401);
  const list = await h.platform({ action: "list" }, ENV.RSPOS_PLATFORM_SECRET);
  t("it lists every shop with its plan", list.status === 200 && list.json.companies.length === 2 && list.json.companies.find((c) => c.id === "shopMY1").subscription.plan === "business");
  const mk = await h.platform({ action: "create", platformCompany: "rahman", companyName: "Rahman Traders", email: "Owner@Rahman.com", currency: "MYR", plan: "business", trialEnds: "2026-12-24" }, ENV.RSPOS_PLATFORM_SECRET);
  t("it creates a bundled company's RsPOS shop", mk.status === 200 && created[0].email === "owner@rahman.com" && created[0].platformCompany === "rahman" && day(created[0].trialEndsAt) === "2026-12-24");
  db.docs["companies/newPos1"] = { name: "Rahman Traders", currency: "MYR", platformCompany: "rahman", subscription: { status: "trial", plan: "business", trialEndsAt: "2026-12-24T00:00:00Z", billedBy: "platform" } };
  const again = await h.platform({ action: "create", platformCompany: "rahman", email: "owner@rahman.com", trialEnds: "2026-12-24" }, ENV.RSPOS_PLATFORM_SECRET);
  t("creating it again returns the same shop", again.json.companyId === "newPos1" && again.json.existed && created.length === 1);
  t("a bundled shop cannot pay separately", await rejects(h.startPayment("x", { companyId: "newPos1", plan: "starter", period: "month", returnUrl: "https://a.b" }), /owner|STSB/));
  await h.platform({ action: "set", platformCompany: "rahman", op: "paidUntil", until: "2027-01-24" }, ENV.RSPOS_PLATFORM_SECRET);
  t("the platform's payment carries over (paid until)", db.docs["companies/newPos1"].subscription.status === "active" && day(db.docs["companies/newPos1"].subscription.paidUntil) === "2027-01-24");
  await h.platform({ action: "set", companyId: "shopSG1", op: "suspend" }, ENV.RSPOS_PLATFORM_SECRET);
  t("suspend", db.docs["companies/shopSG1"].subscription.status === "suspended");
  await h.platform({ action: "set", companyId: "shopSG1", op: "reactivate" }, ENV.RSPOS_PLATFORM_SECRET);
  t("reactivate goes back to the previous status", db.docs["companies/shopSG1"].subscription.status === "active");
  await h.platform({ action: "set", companyId: "shopMY1", op: "recordPayment", months: 2, plan: "starter" }, ENV.RSPOS_PLATFORM_SECRET);
  s = db.docs["companies/shopMY1"].subscription;
  t("record a bank transfer: 2 months after the current end", day(s.paidUntil) === "2027-04-20" && s.plan === "starter" && s.lastPaymentMonths === 2, day(s.paidUntil));
  t("a bad op is refused", (await h.platform({ action: "set", companyId: "shopMY1", op: "delete" }, ENV.RSPOS_PLATFORM_SECRET)).status === 400);

  // ── rules ──
  const rules = fs.readFileSync(path.join(__dirname, "../../firebase/firestore.rules"), "utf8");
  t("no rule opens billing (payment ids stay server-side)", !/match \/billing/.test(rules));
  t("owners cannot change the platform link", /'platformCompany'\]/.test(rules));

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

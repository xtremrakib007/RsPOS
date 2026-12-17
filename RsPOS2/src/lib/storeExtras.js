// storeExtras.js — the rules behind four till features, kept free of
// Firestore and the DOM so tests/unit/storeextras.cjs can check them:
//
//  - Gift cards / store credit (giftCards/{code}): a balance the customer
//    spends at the till like money. Sold or topped up for cash/card,
//    issued as store credit for a refund (or by a manager as goodwill),
//    spent with the "Gift card" payment (alone or in a split).
//  - Layby (laybys): the customer pays a deposit, the goods are set aside
//    (taken out of stock), more payments follow, and the goods are
//    collected as a normal sale once it is paid in full.
//  - Clock-in (attendance): staff clock in and out at the till; hours per
//    person for payroll.
//  - Returns without a receipt (noReceiptReturns): goods back on the shelf
//    and money (cash or store credit) out, only with a manager's approval
//    and up to the company's limit.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ---------- gift cards ----------
// No 0/O, 1/I/L: easy to read aloud and type.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A new card code, e.g. GC-7KQ2-M9XA. */
export function newGiftCode(rand = Math.random) {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length];
  return `GC-${s.slice(0, 4)}-${s.slice(4)}`;
}

/** A typed or scanned code in its stored form, or "" when it can't be one. */
export function cleanGiftCode(input) {
  const raw = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GC/, "");
  if (raw.length !== 8 || [...raw].some((c) => !ALPHABET.includes(c))) return "";
  return `GC-${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Why `amount` can't be taken from this card now ("" when it can). */
export function giftCardProblem(card, amount, now = Date.now()) {
  if (!card) return "No gift card with that code.";
  if (card.status === "void") return "This gift card was cancelled.";
  const exp = card.expiresAt && typeof card.expiresAt.toMillis === "function" ? card.expiresAt.toMillis() : Number(card.expiresAt) || 0;
  if (exp && exp < now) return "This gift card has expired.";
  if (!(Number(amount) > 0)) return "Enter the amount to take from the gift card.";
  if (r2(card.balance) + 0.001 < r2(amount)) return `Only ${r2(card.balance).toFixed(2)} left on this gift card.`;
  return "";
}

/** The gift card part(s) of a payment: [{code, amount}], one per card. */
export function giftCardUses(payment, total) {
  const uses = [];
  if (payment?.paymentMethod === "giftcard") uses.push({ code: cleanGiftCode(payment.giftCardCode), amount: r2(total) });
  for (const sp of payment?.splits || []) if (sp.method === "giftcard") uses.push({ code: cleanGiftCode(sp.code), amount: r2(sp.amount) });
  const byCode = new Map();
  for (const u of uses) byCode.set(u.code, r2((byCode.get(u.code) || 0) + u.amount));
  return [...byCode.entries()].map(([code, amount]) => ({ code, amount }));
}

// ---------- layby ----------
/** Paid so far (payments that were not refunded). */
export function laybyPaid(l) {
  return r2((l?.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0));
}
/** Still to pay. */
export function laybyBalance(l) {
  return Math.max(0, r2(Number(l?.total || 0) - laybyPaid(l)));
}
/** The smallest deposit for a total (pct of it, at least 0.01). */
export function minDeposit(total, pct = 20) {
  return Math.max(0.01, r2((Number(total) || 0) * (Number(pct) || 0) / 100));
}
/** Why this payment can't be taken on this layby ("" when it can). */
export function laybyPaymentProblem(l, amount, { first = false, depositPct = 20 } = {}) {
  const a = r2(amount);
  if (!(a > 0)) return "Enter the amount paid.";
  if (l.status && l.status !== "open") return "This layby is closed.";
  if (a > laybyBalance(l) + 0.001) return `That is more than the ${laybyBalance(l).toFixed(2)} still owed.`;
  if (first && a + 0.001 < minDeposit(l.total, depositPct)) return `The deposit must be at least ${minDeposit(l.total, depositPct).toFixed(2)} (${depositPct}%).`;
  return "";
}

// ---------- clock-in ----------
const ms = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : v instanceof Date ? v.getTime() : typeof v === "string" ? Date.parse(v) || 0 : Number(v) || 0);
/** Minutes worked in one shift (an open shift counts up to `now`). */
export function shiftMinutes(rec, now = Date.now()) {
  const a = ms(rec?.inAt), b = rec?.outAt ? ms(rec.outAt) : now;
  return a && b > a ? Math.round((b - a) / 60000) : 0;
}
/** The open shift of a person, if any. */
export function openShift(records, uid) {
  return (records || []).find((r) => r.uid === uid && !r.outAt && r.status !== "void") || null;
}
/** Hours per person: [{uid, name, shifts, minutes, hours, open}], most hours first. */
export function hoursByStaff(records, now = Date.now()) {
  const by = new Map();
  for (const r of records || []) {
    if (r.status === "void") continue;
    const x = by.get(r.uid) || { uid: r.uid, name: r.name || r.uid, shifts: 0, minutes: 0, open: false };
    x.shifts++;
    x.minutes += shiftMinutes(r, now);
    if (!r.outAt) x.open = true;
    by.set(r.uid, x);
  }
  return [...by.values()].map((x) => ({ ...x, hours: r2(x.minutes / 60) })).sort((a, b) => b.minutes - a.minutes);
}

// ---------- returns without a receipt ----------
/** The amount for returned lines [{qty, price}]. */
export function returnAmount(lines) {
  return r2((lines || []).reduce((s, l) => s + Number(l.qty || 0) * Number(l.price || 0), 0));
}
/** Why this return can't be made ("" when it can). */
export function noReceiptProblem({ lines, reason, approvedBy, limit = 100, method }) {
  const good = (lines || []).filter((l) => l.productId && Number(l.qty) > 0);
  if (!good.length) return "Add the items being returned.";
  if (good.some((l) => !(Number(l.price) >= 0))) return "Each item needs a price.";
  if (!String(reason || "").trim()) return "Enter the reason for the return.";
  if (!approvedBy) return "A manager must approve a return without a receipt.";
  if (!["cash", "store_credit"].includes(method)) return "Choose cash or store credit.";
  const amount = returnAmount(good);
  if (amount > Number(limit) + 0.001) return `Returns without a receipt are limited to ${Number(limit).toFixed(2)}. This one is ${amount.toFixed(2)}.`;
  return "";
}

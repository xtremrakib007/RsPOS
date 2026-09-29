// receivables.js — invoices for credit (wholesale / business) customers.
//
// A credit sale IS the invoice: it's already recorded, stock-deducted and
// added to the customer's balance by checkout.js. This module works out,
// per customer, which invoices are still open: payments and credit-note
// refunds are applied to the OLDEST invoice first (the usual rule when a
// customer pays "on account"), each invoice gets a due date from the
// customer's payment terms, and the open amounts are aged into
// current / 1-30 / 31-60 / 61-90 / over 90 days overdue.
import { paidByMethod, refundEvents } from "./saleMath.js";

const DAY = 86400000;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ms = (v) => (v?.toMillis ? v.toMillis() : v?.toDate ? v.toDate().getTime() : v ? new Date(v).getTime() : 0);

/** Credit days from the customer (termsDays, or "Net 30" in paymentTerms). */
export function termsDays(customer = {}) {
  if (customer.termsDays != null && customer.termsDays !== "") return Math.max(0, Number(customer.termsDays) || 0);
  const m = /(\d{1,3})/.exec(String(customer.paymentTerms || ""));
  return m ? Number(m[1]) : 0;
}

export const AGING_BUCKETS = [
  { key: "current", label: "Not yet due" },
  { key: "d30", label: "1–30 days" },
  { key: "d60", label: "31–60 days" },
  { key: "d90", label: "61–90 days" },
  { key: "d90plus", label: "Over 90 days" },
];

export function bucketFor(daysOverdue) {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "d30";
  if (daysOverdue <= 60) return "d60";
  if (daysOverdue <= 90) return "d90";
  return "d90plus";
}

/**
 * Invoices of one customer with what's still owed on each.
 * sales: that customer's sales; creditTx: their creditTransactions
 * (payments reduce, adjustments add). Returns
 * { invoices: [{ sale, no, date, dueDate, amount, paid, balance, daysOverdue, bucket, status }],
 *   unapplied } — unapplied = payments beyond every invoice (customer in credit).
 */
export function customerInvoices(customer, sales, creditTx = [], asOf = Date.now()) {
  const days = termsDays(customer);
  const invoices = sales
    .map((s) => ({ s, amount: r2(paidByMethod(s).credit || 0) }))
    .filter((x) => x.amount > 0)
    .map(({ s, amount }) => ({
      sale: s, no: s.receiptNo || s.id.slice(0, 8), date: ms(s.createdAt), amount,
      dueDate: ms(s.dueDate) || ms(s.createdAt) + days * DAY, paid: 0,
    }))
    .sort((a, b) => a.date - b.date);
  // Adjustments raise what's owed: treat each as a small invoice of its own.
  creditTx.filter((t) => t.kind !== "payment" && Number(t.amount) > 0).forEach((t) => {
    invoices.push({ sale: null, adjustment: t, no: `ADJ-${t.id.slice(0, 6)}`, date: ms(t.createdAt), amount: r2(t.amount), dueDate: ms(t.createdAt), paid: 0 });
  });
  invoices.sort((a, b) => a.date - b.date);

  // Money that reduces what's owed: payments on account + credit refunds.
  let pool = r2(creditTx.filter((t) => t.kind === "payment").reduce((sum, t) => sum + Number(t.amount || 0), 0));
  sales.forEach((s) => refundEvents(s).forEach((ev) => { pool = r2(pool + Number(ev.byMethod?.credit || 0)); }));

  for (const inv of invoices) {
    const take = Math.min(pool, inv.amount);
    inv.paid = r2(take);
    pool = r2(pool - take);
  }
  invoices.forEach((inv) => {
    inv.balance = r2(inv.amount - inv.paid);
    inv.daysOverdue = inv.balance > 0 ? Math.floor((asOf - inv.dueDate) / DAY) : 0;
    inv.bucket = inv.balance > 0 ? bucketFor(inv.daysOverdue) : null;
    inv.status = inv.balance <= 0.004 ? "paid" : inv.paid > 0 ? (inv.daysOverdue > 0 ? "overdue" : "part-paid") : (inv.daysOverdue > 0 ? "overdue" : "unpaid");
  });
  return { invoices, unapplied: pool };
}

/** { current, d30, d60, d90, d90plus, total } of the open invoices. */
export function agingOf(invoices) {
  const out = { current: 0, d30: 0, d60: 0, d90: 0, d90plus: 0, total: 0 };
  invoices.forEach((inv) => {
    if (!(inv.balance > 0)) return;
    out[inv.bucket] = r2(out[inv.bucket] + inv.balance);
    out.total = r2(out.total + inv.balance);
  });
  return out;
}

/** Statement lines for a period: opening balance, each invoice / payment /
 * refund / adjustment in the period with a running balance, closing balance. */
export function statementOf(sales, creditTx, from, to) {
  const events = [];
  sales.forEach((s) => {
    const credit = Number(paidByMethod(s).credit || 0);
    if (credit > 0) events.push({ at: ms(s.createdAt), type: "Invoice", ref: s.receiptNo || s.id.slice(0, 8), debit: credit, credit: 0 });
    refundEvents(s).forEach((ev) => {
      const back = Number(ev.byMethod?.credit || 0);
      if (back > 0) events.push({ at: ms(ev.at), type: "Credit note", ref: s.receiptNo || s.id.slice(0, 8), debit: 0, credit: back });
    });
  });
  creditTx.forEach((t) => events.push({
    at: ms(t.createdAt), type: t.kind === "payment" ? "Payment" : "Adjustment", ref: t.reason || t.id.slice(0, 8),
    debit: t.kind === "payment" ? 0 : Number(t.amount || 0), credit: t.kind === "payment" ? Number(t.amount || 0) : 0,
  }));
  events.sort((a, b) => a.at - b.at);
  let opening = 0;
  events.filter((e) => e.at < from).forEach((e) => { opening = r2(opening + e.debit - e.credit); });
  let running = opening;
  const lines = events.filter((e) => e.at >= from && e.at < to).map((e) => {
    running = r2(running + e.debit - e.credit);
    return { ...e, balance: running };
  });
  return { opening, lines, closing: running };
}

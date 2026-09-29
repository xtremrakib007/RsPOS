// accountingExport.js — sales as a double-entry journal for the shop's
// accounting software (AutoCount, SQL Account, Xero …), one journal per day:
//
//   Dr  Cash / Card / E-wallet / DuitNow / Trade debtors   (what was paid)
//   Cr  Sales                                              (before tax)
//   Cr  SST output tax (sales tax / service tax)
//   Cr/Dr Rounding adjustment                             (5-sen cash rounding)
//
// and refunds on the day they happened, reversed:
//   Dr  Sales returns, Dr SST output tax / Cr the payment method(s)
//
// Every day balances. Account codes are the shop's own (Reports →
// Accounting export → Account codes).
import { paidByMethod, refundEvents } from "./saleMath.js";

export const DEFAULT_ACCOUNTS = {
  cash: { code: "1000", name: "Cash in hand" },
  card: { code: "1010", name: "Card settlement" },
  ewallet: { code: "1020", name: "E-wallet settlement" },
  duitnow: { code: "1030", name: "DuitNow QR settlement" },
  credit: { code: "1100", name: "Trade debtors" },
  other: { code: "1090", name: "Other receipts" },
  sales: { code: "4000", name: "Sales" },
  returns: { code: "4010", name: "Sales returns" },
  salesTax: { code: "2200", name: "Sales tax payable" },
  serviceTax: { code: "2210", name: "Service tax payable" },
  rounding: { code: "4900", name: "Rounding adjustment" },
};

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ms = (v) => (v?.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);
const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Journal lines [{ date, journalNo, account, description, debit, credit }]
 * for sales created, and refunds made, within [from, to). */
export function salesJournal(sales, from, to, accounts = {}) {
  const acc = (k) => ({ ...DEFAULT_ACCOUNTS[k], ...(accounts[k] || {}) });
  const methodKey = (m) => (DEFAULT_ACCOUNTS[m] && ["cash", "card", "ewallet", "duitnow", "credit"].includes(m) ? m : "other");
  const days = new Map(); // day -> Map(accountKey -> { debit, credit })
  const post = (day, key, debit, credit) => {
    if (!days.has(day)) days.set(day, new Map());
    const m = days.get(day);
    const cur = m.get(key) || { debit: 0, credit: 0 };
    cur.debit += debit; cur.credit += credit;
    m.set(key, cur);
  };
  sales.forEach((s) => {
    const at = ms(s.createdAt);
    const salesTax = Number(s.taxBreakdown?.salesTax ?? s.tax ?? 0);
    const serviceTax = Number(s.taxBreakdown?.serviceTax ?? 0);
    const rounding = Number(s.roundingAdj || 0);
    const total = Number(s.total || 0);
    if (at >= from && at < to && total > 0) {
      const day = dayOf(at);
      Object.entries(paidByMethod(s)).forEach(([m, amt]) => { if (Number(amt)) post(day, methodKey(m), Number(amt), 0); });
      post(day, "sales", 0, total - salesTax - serviceTax - rounding);
      if (salesTax) post(day, "salesTax", 0, salesTax);
      if (serviceTax) post(day, "serviceTax", 0, serviceTax);
      if (rounding > 0) post(day, "rounding", 0, rounding);
      if (rounding < 0) post(day, "rounding", -rounding, 0);
    }
    refundEvents(s).forEach((ev) => {
      const t = ms(ev.at);
      if (!(t >= from && t < to)) return;
      const day = dayOf(t);
      const amount = Number(ev.amount || 0);
      if (!(amount > 0) || !(total > 0)) return;
      const share = amount / total;
      const st = salesTax * share, sv = serviceTax * share;
      Object.entries(ev.byMethod || {}).forEach(([m, amt]) => { if (Number(amt)) post(day, methodKey(m), 0, Number(amt)); });
      post(day, "returns", amount - st - sv, 0);
      if (st) post(day, "salesTax", st, 0);
      if (sv) post(day, "serviceTax", sv, 0);
    });
  });
  const order = ["cash", "card", "ewallet", "duitnow", "credit", "other", "sales", "returns", "salesTax", "serviceTax", "rounding"];
  const lines = [];
  [...days.keys()].sort().forEach((day) => {
    const m = days.get(day);
    const jn = `SJ-${day.replace(/-/g, "")}`;
    const dayLines = order.filter((k) => m.has(k)).map((k) => {
      const { debit, credit } = m.get(k);
      const net = r2(debit - credit);
      return { date: day, journalNo: jn, key: k, account: acc(k), description: `POS sales ${day}`, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
    }).filter((l) => l.debit || l.credit);
    // Cent differences from rounding each account: put them on Sales.
    const diff = r2(dayLines.reduce((s, l) => s + l.debit - l.credit, 0));
    if (diff) {
      const salesLine = dayLines.find((l) => l.key === "sales");
      if (salesLine) salesLine.credit = r2(salesLine.credit + diff);
    }
    lines.push(...dayLines);
  });
  return lines;
}

/** Generic journal CSV (AutoCount / SQL Account journal import). */
export function journalCsvRows(lines) {
  return {
    header: ["Date", "Journal No", "Account Code", "Account Name", "Description", "Debit", "Credit"],
    rows: lines.map((l) => [l.date, l.journalNo, l.account.code, l.account.name, l.description, l.debit ? l.debit.toFixed(2) : "", l.credit ? l.credit.toFixed(2) : ""]),
  };
}

/** Xero manual journal import (amount: debit positive, credit negative). */
export function xeroJournalRows(lines) {
  return {
    header: ["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount"],
    rows: lines.map((l) => {
      const [y, mo, d] = l.date.split("-");
      return [`POS sales ${l.date}`, `${d}/${mo}/${y}`, l.account.name, l.account.code, "Tax Exempt", (l.debit ? l.debit : -l.credit).toFixed(2)];
    }),
  };
}

// Invoices.jsx — Accounting → Invoices & Aging, for wholesale / business
// customers who buy on credit.
//
//   Invoices tab — every credit sale is an invoice: due date (customer's
//     credit days), paid so far (payments applied oldest-first), balance,
//     status. Print it as an A4 tax invoice or delivery order; record a
//     payment against the customer.
//   Aging tab — what each customer owes, split into not-yet-due / 1-30 /
//     31-60 / 61-90 / over 90 days overdue; print a statement of account,
//     send a WhatsApp reminder, record a payment.
//
// New invoices are made at the till: pick the customer, add items, pay by
// "Credit" (so stock, credit limit and e-Invoice all work as for any sale).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, fmtMoney, fmtDateOnly, downloadCsv, useToast } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { customerInvoices, agingOf, statementOf, termsDays, AGING_BUCKETS } from "../lib/receivables.js";
import { recordCreditTransaction } from "../lib/credit.js";
import { printInvoiceA4, printDeliveryOrder, printStatement, sendWhatsAppPaymentReminder } from "../lib/print.js";
import "../styles/einvoice.css";

const displayName = (c) => c?.name || c?.companyName || "Unnamed";
const STATUS_LABEL = { unpaid: "Unpaid", "part-paid": "Part paid", overdue: "Overdue", paid: "Paid" };
const STATUS_CLASS = { unpaid: "badge badge-muted", "part-paid": "badge badge-warn", overdue: "badge badge-bad", paid: "badge badge-ok" };
const PAY_METHODS = ["Bank transfer", "Cash", "Cheque", "DuitNow", "Card", "Other"];

function termsLabel(c) {
  const d = termsDays(c);
  return c?.paymentTerms || (d ? `${d} days` : "Cash / COD");
}

function monthRange(ym) {
  const [y, m] = ym.split("-").map(Number);
  return { from: new Date(y, m - 1, 1).getTime(), to: new Date(y, m, 1).getTime() };
}

function PaymentModal({ customer, balance, invoiceNo, onClose, onSaved }) {
  const toast = useToast();
  const [amount, setAmount] = useState(balance > 0 ? balance.toFixed(2) : "");
  const [method, setMethod] = useState("Bank transfer");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    const amt = Math.round(Number(amount || 0) * 100) / 100;
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    if (amt > Number(customer.creditBalance || 0) + 0.004) { setError(`That's more than the ${fmtMoney(customer.creditBalance || 0)} this customer owes.`); return; }
    setSaving(true);
    try {
      await recordCreditTransaction(customer, {
        kind: "payment", amount: amt, method, reference: reference.trim(),
        reason: [invoiceNo ? `For ${invoiceNo}` : "", method, reference.trim()].filter(Boolean).join(" · "),
      });
      toast.ok("Payment recorded");
      onSaved();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Record payment — ${displayName(customer)}`} onClose={onClose}>
      <p className="hint">Owes <strong className="money">{fmtMoney(customer.creditBalance || 0)}</strong>. Payments are applied to the oldest unpaid invoice first.</p>
      <div className="field"><label>Amount received</label><input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Paid by</label><select value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</select></div>
      <div className="field"><label>Reference <span className="hint">(bank ref, cheque no.)</span></label><input value={reference} onChange={(e) => setReference(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Record payment"}</button>
    </Modal>
  );
}

function StatementModal({ customer, sales, creditTx, invoices, onClose }) {
  const toast = useToast();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  const { from, to } = monthRange(month);
  const st = useMemo(() => statementOf(sales, creditTx, from, to), [sales, creditTx, from, to]);
  const aging = agingOf(invoices);
  const label = new Date(from).toLocaleDateString("en-MY", { month: "long", year: "numeric" });

  return (
    <Modal wide title={`Statement — ${displayName(customer)}`} onClose={onClose}>
      <div className="toolbar">
        <label className="hint" htmlFor="st-month">Month</label>
        <input id="st-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" onClick={() => printStatement(customer, st, aging, { periodLabel: label, terms: termsLabel(customer) }).catch((e) => toast.err("Print failed: " + e.message))}>Print statement</button>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
        <tbody>
          <tr><td colSpan={5}><i>Balance brought forward</i></td><td className="num money">{fmtMoney(st.opening)}</td></tr>
          {st.lines.map((l, i) => (
            <tr key={i}><td>{fmtDateOnly(l.at)}</td><td>{l.type}</td><td className="mono">{l.ref}</td>
              <td className="num money">{l.debit ? fmtMoney(l.debit) : ""}</td><td className="num money">{l.credit ? fmtMoney(l.credit) : ""}</td><td className="num money">{fmtMoney(l.balance)}</td></tr>
          ))}
          <tr className="bold"><td colSpan={5}>Amount due at end of {label}</td><td className="num money">{fmtMoney(st.closing)}</td></tr>
        </tbody>
      </table></div>
    </Modal>
  );
}

function InvoicesInner() {
  const toast = useToast();
  const { session } = useSession();
  const canPay = ["owner", "manager"].includes(session?.role);
  const [tab, setTab] = useState("invoices");
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [paying, setPaying] = useState(null); // { customer, balance, invoiceNo }
  const [stmt, setStmt] = useState(null); // customerId

  const load = useCallback(async () => {
    const [customers, sales, creditTx] = await Promise.all([
      TenantDB.listDocs("customers"),
      TenantDB.listDocs("sales", [TenantDB.where("paymentMethod", "in", ["credit", "split"])]),
      TenantDB.listDocs("creditTransactions"),
    ]);
    const byCust = new Map();
    const bucket = (id) => { if (!byCust.has(id)) byCust.set(id, { sales: [], creditTx: [] }); return byCust.get(id); };
    sales.filter((s) => s.customerId).forEach((s) => bucket(s.customerId).sales.push(s));
    creditTx.filter((t) => t.customerId).forEach((t) => bucket(t.customerId).creditTx.push(t));
    const accounts = customers
      .filter((c) => byCust.has(c.id) || c.isCreditCustomer || Number(c.creditBalance) > 0)
      .map((c) => {
        const { sales: cs = [], creditTx: ct = [] } = byCust.get(c.id) || {};
        const { invoices, unapplied } = customerInvoices(c, cs, ct);
        return { customer: c, sales: cs, creditTx: ct, invoices, unapplied, aging: agingOf(invoices) };
      });
    setData({ accounts });
  }, []);

  useEffect(() => { load().catch((e) => toast.err("Couldn't load invoices: " + e.message)); }, [load, toast]);

  const term = search.trim().toLowerCase();
  const matches = (c) => !term || displayName(c).toLowerCase().includes(term) || (c.phone || "").includes(term);

  const invoiceRows = useMemo(() => {
    if (!data) return [];
    return data.accounts.flatMap((a) => a.invoices.filter((inv) => inv.sale).map((inv) => ({ ...inv, customer: a.customer })))
      .filter((r) => matches(r.customer) || r.no.toLowerCase().includes(term))
      .filter((r) => filter === "all" ? true : filter === "open" ? r.balance > 0 : filter === "overdue" ? r.status === "overdue" : r.status === "paid")
      .sort((a, b) => b.date - a.date);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, filter, term]);

  const agingRows = useMemo(() => (data?.accounts || []).filter((a) => matches(a.customer) && (a.aging.total > 0 || Number(a.customer.creditBalance) > 0))
    .sort((a, b) => b.aging.total - a.aging.total),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [data, term]);

  const totals = useMemo(() => {
    const t = { current: 0, d30: 0, d60: 0, d90: 0, d90plus: 0, total: 0 };
    (data?.accounts || []).forEach((a) => Object.keys(t).forEach((k) => { t[k] = Math.round((t[k] + a.aging[k]) * 100) / 100; }));
    return t;
  }, [data]);

  const run = (p) => p.catch((e) => toast.err("Print failed: " + e.message));
  const invOpts = (r) => ({ customer: r.customer, terms: termsLabel(r.customer), dueDate: r.dueDate, paid: r.paid, balance: r.balance });

  function exportInvoices() {
    downloadCsv("invoices.csv", ["Invoice", "Date", "Customer", "Due", "Amount", "Paid", "Balance", "Status", "Days overdue"],
      invoiceRows.map((r) => [r.no, fmtDateOnly(r.date), displayName(r.customer), fmtDateOnly(r.dueDate), r.amount, r.paid, r.balance, STATUS_LABEL[r.status], Math.max(0, r.daysOverdue)]), toast);
  }
  function exportAging() {
    downloadCsv("aging.csv", ["Customer", "Terms", ...AGING_BUCKETS.map((b) => b.label), "Total"],
      agingRows.map((a) => [displayName(a.customer), termsLabel(a.customer), ...AGING_BUCKETS.map((b) => a.aging[b.key]), a.aging.total]), toast);
  }

  const stmtAccount = stmt && data?.accounts.find((a) => a.customer.id === stmt);

  return (
    <Shell title="Invoices & Aging">
      <div className="content">
        <h1>Invoices &amp; Aging</h1>
        <p className="hint">A sale paid by <b>Credit</b> is an invoice. To make one: <Link to="/pos">New Sale</Link> → choose the customer → add items → pay by Credit. Due dates come from the customer's credit days (Customers → Edit → Credit).</p>

        <div className="einv-stats">
          <div><div className="label">Total owed</div><div className="value">{fmtMoney(totals.total)}</div></div>
          <div><div className="label">Not yet due</div><div className="value">{fmtMoney(totals.current)}</div></div>
          <div><div className="label">Overdue</div><div className="value text-danger">{fmtMoney(totals.total - totals.current)}</div></div>
          <div><div className="label">Over 90 days</div><div className="value">{fmtMoney(totals.d90plus)}</div></div>
        </div>

        <div className="tabs">
          <button className={`tab ${tab === "invoices" ? "active" : ""}`} type="button" onClick={() => setTab("invoices")}>Invoices</button>
          <button className={`tab ${tab === "aging" ? "active" : ""}`} type="button" onClick={() => setTab("aging")}>Aging by customer</button>
        </div>

        <div className="toolbar">
          <input placeholder="Search customer or invoice no…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {tab === "invoices" && (
            <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
              <option value="open">Unpaid</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="all">All</option>
            </select>
          )}
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={tab === "invoices" ? exportInvoices : exportAging}>Export CSV</button>
        </div>

        {!data ? <p className="hint">Loading…</p> : tab === "invoices" ? (
          invoiceRows.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Due</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Balance</th><th>Status</th><th></th></tr></thead>
              <tbody>{invoiceRows.map((r) => (
                <tr key={r.sale.id}>
                  <td className="mono">{r.no}</td><td>{fmtDateOnly(r.date)}</td><td>{displayName(r.customer)}</td>
                  <td>{fmtDateOnly(r.dueDate)}{r.status === "overdue" ? <div className="hint text-danger">{r.daysOverdue} days overdue</div> : null}</td>
                  <td className="num money">{fmtMoney(r.amount)}</td><td className="num money">{r.paid ? fmtMoney(r.paid) : ""}</td>
                  <td className="num money">{fmtMoney(r.balance)}</td>
                  <td><span className={STATUS_CLASS[r.status]}>{STATUS_LABEL[r.status]}</span></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-sm" type="button" onClick={() => run(printInvoiceA4(r.sale, invOpts(r)))}>Invoice</button>{" "}
                    <button className="btn btn-sm" type="button" onClick={() => run(printDeliveryOrder(r.sale, { customer: r.customer }))}>DO</button>{" "}
                    {canPay && r.balance > 0 && <button className="btn btn-sm btn-primary" type="button" onClick={() => setPaying({ customer: r.customer, balance: r.balance, invoiceNo: r.no })}>Payment</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <div className="empty-state"><h3>No {filter === "all" ? "" : { open: "unpaid", overdue: "overdue", paid: "paid" }[filter]} invoices</h3></div>
        ) : (
          agingRows.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Customer</th><th>Terms</th>{AGING_BUCKETS.map((b) => <th key={b.key} className="num">{b.label}</th>)}<th className="num">Total</th><th></th></tr></thead>
              <tbody>{agingRows.map((a) => (
                <tr key={a.customer.id}>
                  <td>{displayName(a.customer)}{a.customer.creditLimit ? <div className="hint">Limit {fmtMoney(a.customer.creditLimit)}</div> : null}</td>
                  <td>{termsLabel(a.customer)}</td>
                  {AGING_BUCKETS.map((b) => <td key={b.key} className={`num money ${b.key !== "current" && a.aging[b.key] > 0 ? "text-danger" : ""}`}>{a.aging[b.key] ? fmtMoney(a.aging[b.key]) : "—"}</td>)}
                  <td className="num money bold">{fmtMoney(a.aging.total)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-sm" type="button" onClick={() => setStmt(a.customer.id)}>Statement</button>{" "}
                    <button className="btn btn-sm" type="button" onClick={() => { if (!sendWhatsAppPaymentReminder({ ...a.customer, creditBalance: a.aging.total }, { companyName: session?.companyName })) toast.err("No phone number on file for this customer."); }}>Remind</button>{" "}
                    {canPay && <button className="btn btn-sm btn-primary" type="button" onClick={() => setPaying({ customer: a.customer, balance: a.aging.total })}>Payment</button>}
                  </td>
                </tr>
              ))}
              <tr className="bold"><td colSpan={2}>Total</td>{AGING_BUCKETS.map((b) => <td key={b.key} className="num money">{fmtMoney(totals[b.key])}</td>)}<td className="num money">{fmtMoney(totals.total)}</td><td></td></tr>
              </tbody>
            </table></div>
          ) : <div className="empty-state"><h3>No customer owes anything</h3></div>
        )}
      </div>
      {paying && <PaymentModal {...paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); load(); }} />}
      {stmtAccount && <StatementModal customer={stmtAccount.customer} sales={stmtAccount.sales} creditTx={stmtAccount.creditTx} invoices={stmtAccount.invoices} onClose={() => setStmt(null)} />}
    </Shell>
  );
}

export default function Invoices() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant", "auditor"]} page="invoices">
      <InvoicesInner />
    </RequireAuth>
  );
}

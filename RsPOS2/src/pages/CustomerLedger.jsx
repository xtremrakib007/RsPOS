// CustomerLedger.jsx — ported from src/pages/customer-ledger.html +
// src/js/accounting/customer-ledger.js. A full per-customer statement:
// every sale (any payment method, for context) plus every creditTransactions
// row, merged chronologically. Only rows that actually moved creditBalance
// carry a Debit/Credit and feed the running balance — a cash/card/e-wallet
// sale shows in the history for context but is "Paid in full."
import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney, fmtDate, downloadCsv, debounce, useToast } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { sendWhatsAppPaymentReminder } from "../lib/print.js";
import { paidByMethod, refundEvents } from "../lib/saleMath.js";

function displayName(c) { return c.name || c.companyName || "Unnamed"; }
function tsOf(v) { return v?.toMillis ? v.toMillis() : +new Date(v || 0); }

function buildRows(sales, creditTx) {
  const rows = [];
  sales.forEach((s) => {
    const onCredit = paidByMethod(s).credit || 0;
    const isCredit = onCredit > 0;
    rows.push({
      date: s.createdAt, type: "Sale", ref: s.receiptNo || s.id.slice(0, 8),
      note: isCredit ? "Credit sale" : `Paid — ${s.paymentMethod || ""}`,
      debit: onCredit, credit: 0, affectsBalance: isCredit,
    });
    // A refund of a credit sale takes that amount back off the balance.
    refundEvents(s).forEach((ev) => {
      const back = Number(ev.byMethod?.credit || 0);
      if (back > 0) rows.push({ date: ev.at, type: "Refund", ref: s.receiptNo || s.id.slice(0, 8), note: "Credit sale refunded", debit: 0, credit: back, affectsBalance: true });
    });
  });
  creditTx.forEach((t) => {
    rows.push({
      date: t.createdAt, type: t.kind === "payment" ? "Payment" : "Adjustment", ref: t.id.slice(0, 8),
      note: t.reason || "",
      debit: t.kind === "adjustment" ? Number(t.amount || 0) : 0,
      credit: t.kind === "payment" ? Number(t.amount || 0) : 0,
      affectsBalance: true,
    });
  });
  rows.sort((a, b) => tsOf(a.date) - tsOf(b.date));
  let running = 0;
  rows.forEach((r) => { if (r.affectsBalance) running += r.debit - r.credit; r.balance = r.affectsBalance ? running : null; });
  return rows;
}

function CustomerLedgerInner() {
  const toast = useToast();
  const { session } = useSession();
  const [params] = useSearchParams();
  const [customers, setCustomers] = useState([]);
  const [customersCursor, setCustomersCursor] = useState(null);
  const [customersHasMore, setCustomersHasMore] = useState(false);
  const [loadingMoreCustomers, setLoadingMoreCustomers] = useState(false);
  const [search, setSearch] = useState("");
  const [customerId, setCustomerId] = useState(params.get("customer") || "");
  const [rows, setRows] = useState([]);
  const [customer, setCustomer] = useState(null);

  useEffect(() => {
    TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100).then((page) => {
      setCustomers(page.rows); setCustomersCursor(page.cursor); setCustomersHasMore(page.hasMore);
    });
  }, []);

  async function loadMoreCustomers() {
    if (loadingMoreCustomers || !customersHasMore || !customersCursor) return;
    setLoadingMoreCustomers(true);
    try {
      const page = await TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100, customersCursor);
      setCustomers((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setCustomersCursor(page.cursor); setCustomersHasMore(page.hasMore);
    } finally { setLoadingMoreCustomers(false); }
  }

  useEffect(() => {
    if (!customerId) { setRows([]); setCustomer(null); return; }
    const cust = customers.find((c) => c.id === customerId);
    setCustomer(cust || null);
    if (!cust) return;
    Promise.all([
      TenantDB.listDocs("sales", [TenantDB.where("customerId", "==", customerId)]),
      TenantDB.listDocs("creditTransactions", [TenantDB.where("customerId", "==", customerId)]),
    ]).then(([sales, creditTx]) => setRows(buildRows(sales, creditTx)));
  }, [customerId, customers]);

  const term = search.toLowerCase();
  const filtered = !term ? customers : customers.filter((c) => displayName(c).toLowerCase().includes(term) || (c.phone || "").includes(term));

  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);

  function exportCsv() {
    if (!rows.length) return;
    downloadCsv(`customer-ledger-${displayName(customer)}.csv`, ["Date", "Type", "Ref", "Note", "Debit", "Credit", "Balance"],
      rows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.debit || "", r.credit || "", r.balance != null ? r.balance : ""]));
  }

  return (
    <Shell title="Customer Ledger">
      <div className="content">
        <h1>Customer Ledger</h1>
        <div className="toolbar">
          <input placeholder="Search customers…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">— Choose a customer —</option>
            {filtered.map((c) => <option key={c.id} value={c.id}>{displayName(c)}</option>)}
          </select>
          <div className="spacer"></div>
          {customersHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreCustomers} onClick={loadMoreCustomers}>{loadingMoreCustomers ? "Loading customers…" : "Load more customers"}</button>}
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>

        {customer && (
          <>
            <div className="grid grid-3" style={{ marginBottom: 10 }}>
              <div className="stat"><div className="stat-label">Current balance owed</div><div className={`stat-value money ${Number(customer.creditBalance) > 0 ? "text-danger" : ""}`}>{fmtMoney(customer.creditBalance || 0)}</div></div>
              <div className="stat"><div className="stat-label">Credit limit</div><div className="stat-value money">{fmtMoney(customer.creditLimit || 0)}</div></div>
              <div className="stat"><div className="stat-label">Lifetime debit / credit</div><div className="stat-value mono">{fmtMoney(totalDebit).replace(/^\D+/, "")} / {fmtMoney(totalCredit).replace(/^\D+/, "")}</div></div>
            </div>
            {Number(customer.creditBalance || 0) > 0 && (
              <div style={{ marginBottom: 14 }}>
                <button className="btn btn-sm" type="button" onClick={() => {
                  const ok = sendWhatsAppPaymentReminder(customer, { companyName: session?.companyName });
                  if (!ok) toast.err("No phone number on file for this customer.");
                }}>Send payment reminder (WhatsApp)</button>
              </div>
            )}
          </>
        )}

        {customer && (
          rows.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtDate(r.date)}</td><td>{r.type}</td><td className="mono">{r.ref}</td><td>{r.note}</td>
                    <td className="num money">{r.debit ? fmtMoney(r.debit) : ""}</td>
                    <td className="num money">{r.credit ? fmtMoney(r.credit) : ""}</td>
                    <td className="num money">{r.balance != null ? fmtMoney(r.balance) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : <div className="empty-state"><h3>No transactions for this customer yet</h3></div>
        )}
      </div>
    </Shell>
  );
}

export default function CustomerLedger() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant", "auditor"]} page="customer-ledger">
      <CustomerLedgerInner />
    </RequireAuth>
  );
}

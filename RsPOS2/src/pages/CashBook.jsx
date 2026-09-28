// CashBook.jsx — ported from src/pages/cash-book.html +
// src/js/accounting/cash-book.js. A derived view merging cash-only
// movements already recorded elsewhere, so there's exactly one place each
// number lives: cash sales (in), expenses paid cash/unset (out), supplier
// payments (out — treated as cash until a method field exists there), and
// petty-cash top-ups (out — cash leaving the main float into the tin). The
// running balance is scoped to the selected date range only.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney, fmtDate, downloadCsv } from "../lib/ui.jsx";
import { paidByMethod, refundEvents } from "../lib/saleMath.js";

function tsOf(v) { return v?.toMillis ? v.toMillis() : +new Date(v || 0); }

function CashBookInner() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState([]);

  useEffect(() => {
    const toDt = new Date();
    const fromDt = new Date(Date.now() - 30 * 86400000);
    setFrom(fromDt.toISOString().slice(0, 10));
    setTo(toDt.toISOString().slice(0, 10));
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    const fromDate = new Date(from + "T00:00:00");
    const toDate = new Date(to + "T23:59:59");
    Promise.all([
      TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
      TenantDB.listDocs("expenses", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
      TenantDB.listDocs("supplierPayments", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
      TenantDB.listDocs("pettyCashTransactions", [TenantDB.where("createdAt", ">=", fromDate), TenantDB.where("createdAt", "<=", toDate)]),
    ]).then(([sales, expenses, payments, pettyTx]) => {
      const r = [];
      sales.filter((s) => s.status !== "voided").forEach((s) => {
        const cash = paidByMethod(s).cash || 0;
        if (cash > 0) r.push({ date: s.createdAt, type: "Cash sale", ref: s.receiptNo || s.id.slice(0, 8), note: s.cashierName || "", in: cash, out: 0 });
        // Cash handed back on refunds of this sale.
        refundEvents(s).forEach((ev) => {
          const back = Number(ev.byMethod?.cash || 0);
          if (back > 0) r.push({ date: ev.at, type: "Cash refund", ref: s.receiptNo || s.id.slice(0, 8), note: ev.byName || "", in: 0, out: back });
        });
      });
      expenses.filter((e) => !e.paymentMethod || e.paymentMethod === "cash").forEach((e) => r.push({
        date: e.createdAt, type: "Expense", ref: e.id.slice(0, 8), note: e.category || "", in: 0, out: Number(e.amount || 0),
      }));
      payments.forEach((p) => r.push({
        date: p.createdAt, type: "Supplier payment", ref: p.id.slice(0, 8), note: p.supplierName || "", in: 0, out: Number(p.amount || 0),
      }));
      pettyTx.filter((t) => t.type === "topup").forEach((t) => r.push({
        date: t.createdAt, type: "Petty cash top-up", ref: t.id.slice(0, 8), note: t.note || "", in: 0, out: Number(t.amount || 0),
      }));
      r.sort((a, b) => tsOf(a.date) - tsOf(b.date));
      let running = 0;
      r.forEach((row) => { running += row.in - row.out; row.balance = running; });
      setRows(r);
    });
  }, [from, to]);

  const totalIn = rows.reduce((s, r) => s + r.in, 0);
  const totalOut = rows.reduce((s, r) => s + r.out, 0);

  function exportCsv() {
    if (!rows.length) return;
    downloadCsv("cash-book.csv", ["Date", "Type", "Ref", "Note", "Cash in", "Cash out", "Balance"],
      rows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.in || "", r.out || "", r.balance]));
  }

  return (
    <Shell title="Cash Book">
      <div className="content">
        <h1>Cash Book</h1>
        <div className="toolbar">
          <div className="field"><label>From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field"><label>To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>

        <div className="grid grid-3" style={{ marginBottom: 14 }}>
          <div className="stat"><div className="stat-label">Cash in</div><div className="stat-value money">{fmtMoney(totalIn)}</div></div>
          <div className="stat"><div className="stat-label">Cash out</div><div className="stat-value money">{fmtMoney(totalOut)}</div></div>
          <div className="stat"><div className="stat-label">Net for period</div><div className={`stat-value money ${totalIn - totalOut < 0 ? "text-danger" : ""}`}>{fmtMoney(totalIn - totalOut)}</div></div>
        </div>

        {rows.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th className="num">Cash in</th><th className="num">Cash out</th><th className="num">Balance</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{fmtDate(r.date)}</td><td>{r.type}</td><td className="mono">{r.ref}</td><td>{r.note}</td>
                  <td className="num money">{r.in ? fmtMoney(r.in) : ""}</td>
                  <td className="num money">{r.out ? fmtMoney(r.out) : ""}</td>
                  <td className="num money">{fmtMoney(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <div className="empty-state"><h3>No cash movements in this range</h3></div>}
      </div>
    </Shell>
  );
}

export default function CashBook() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant", "auditor"]} page="cash-book">
      <CashBookInner />
    </RequireAuth>
  );
}

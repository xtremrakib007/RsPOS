// Expenses.jsx — ported from src/pages/expenses.html +
// src/js/accounting/expenses.js. The full-featured counterpart to the
// quick "Add expense" tab tucked inside Cash Register (same `expenses`
// collection). Adds a payment method (cash/bank/petty cash), date-range
// filtering, a category breakdown, and edit/delete (owner/manager only).
// Picking "Petty cash" as the method also drops a matching entry into
// pettyCashTransactions so the tin's own ledger stays in sync.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { useSession, Session } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDateOnly, downloadCsv } from "../lib/ui.jsx";

function methodLabel(m) {
  return { cash: "Cash", bank: "Bank", pettyCash: "Petty cash" }[m || "cash"] || m;
}

function NewExpenseModal({ pettyBalance, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!category.trim()) { setError("Enter a category."); return; }
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    if (method === "pettyCash" && amt > pettyBalance) { setError(`Amount exceeds the petty cash tin balance (${fmtMoney(pettyBalance)}).`); return; }
    try {
      const expenseId = await TenantDB.createDoc("expenses", { category: category.trim(), amount: amt, paymentMethod: method, note: note.trim(), branchId: session?.branchId || null });
      if (method === "pettyCash") {
        await TenantDB.createDoc("pettyCashTransactions", { type: "expense", amount: amt, category: category.trim(), note: note.trim() || `Expense ${expenseId.slice(0, 8)}`, expenseId });
      }
      toast.ok("Expense recorded");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="Add expense" onClose={onClose}>
      <div className="field"><label>Category</label><input placeholder="e.g. Utilities, Rent, Transport" value={category} onChange={(e) => setCategory(e.target.value)} /></div>
      <div className="field"><label>Amount</label><input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Payment method</label>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Cash</option><option value="bank">Bank</option><option value="pettyCash">Petty cash</option>
        </select>
      </div>
      <div className="field"><label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Save expense</button>
    </Modal>
  );
}

/** Owner/manager-only edit of an existing expense — same field set and
 * validation as NewExpenseModal, but patches the doc in place via
 * updateDocById instead of creating one. If the payment method changes
 * to/from pettyCash, or the amount changes while it stays pettyCash, the
 * matching pettyCashTransactions entry (created alongside the original
 * expense) is kept in sync rather than left stale, since that ledger's
 * derived tin balance would otherwise silently drift from what Expenses
 * shows. */
function EditExpenseModal({ expense, pettyBalance, onClose }) {
  const toast = useToast();
  const [category, setCategory] = useState(expense.category || "");
  const [amount, setAmount] = useState(String(expense.amount ?? ""));
  const [method, setMethod] = useState(expense.paymentMethod || "cash");
  const [note, setNote] = useState(expense.note || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Petty cash balance is currently reduced by this expense's own amount
  // (if it already draws from the tin) — add that back so editing an
  // existing pettyCash expense isn't validated against a balance that
  // already excludes it.
  const availablePettyBalance = expense.paymentMethod === "pettyCash"
    ? pettyBalance + Number(expense.amount || 0)
    : pettyBalance;

  async function save() {
    setError("");
    const amt = Number(amount || 0);
    if (!category.trim()) { setError("Enter a category."); return; }
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    if (method === "pettyCash" && amt > availablePettyBalance) { setError(`Amount exceeds the petty cash tin balance (${fmtMoney(availablePettyBalance)}).`); return; }
    setSaving(true);
    try {
      await TenantDB.updateDocById("expenses", expense.id, {
        category: category.trim(), amount: amt, paymentMethod: method, note: note.trim(),
      });

      const wasPettyCash = expense.paymentMethod === "pettyCash";
      const isPettyCash = method === "pettyCash";
      if (wasPettyCash && !isPettyCash) {
        // Moved off petty cash — remove the tin entry this expense created.
        const existing = await TenantDB.listDocs("pettyCashTransactions", [TenantDB.where("expenseId", "==", expense.id)]);
        await Promise.all(existing.map((t) => TenantDB.deleteDocById("pettyCashTransactions", t.id)));
      } else if (!wasPettyCash && isPettyCash) {
        // Moved onto petty cash — create the tin entry it should have had.
        await TenantDB.createDoc("pettyCashTransactions", { type: "expense", amount: amt, category: category.trim(), note: note.trim() || `Expense ${expense.id.slice(0, 8)}`, expenseId: expense.id });
      } else if (wasPettyCash && isPettyCash) {
        // Stayed on petty cash — keep the tin entry's amount/category/note
        // matching the (possibly just-edited) expense.
        const existing = await TenantDB.listDocs("pettyCashTransactions", [TenantDB.where("expenseId", "==", expense.id)]);
        await Promise.all(existing.map((t) => TenantDB.updateDocById("pettyCashTransactions", t.id, { amount: amt, category: category.trim(), note: note.trim() || `Expense ${expense.id.slice(0, 8)}` })));
      }

      toast.ok("Expense updated");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Edit expense" onClose={onClose}>
      <div className="field"><label>Category</label><input placeholder="e.g. Utilities, Rent, Transport" value={category} onChange={(e) => setCategory(e.target.value)} /></div>
      <div className="field"><label>Amount</label><input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Payment method</label>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Cash</option><option value="bank">Bank</option><option value="pettyCash">Petty cash</option>
        </select>
      </div>
      <div className="field"><label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>
    </Modal>
  );
}

function ExpensesInner() {
  const toast = useToast();
  const { session } = useSession();
  const [expenses, setExpenses] = useState([]);
  const [pettyBalance, setPettyBalance] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    const toDt = new Date(); const fromDt = new Date(Date.now() - 30 * 86400000);
    setFrom(fromDt.toISOString().slice(0, 10));
    setTo(toDt.toISOString().slice(0, 10));
  }, []);
  useEffect(() => {
    TenantDB.listDocs("pettyCashTransactions").then((txns) => {
      setPettyBalance(txns.reduce((s, t) => s + (t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0)), 0));
    });
  }, []);
  useEffect(() => TenantDB.watchDocs("expenses", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], setExpenses), []);

  const fromDate = from ? new Date(from + "T00:00:00") : null;
  const toDate = to ? new Date(to + "T23:59:59") : null;
  const rows = expenses.filter((e) => {
    const ts = e.createdAt?.toDate ? e.createdAt.toDate() : new Date(e.createdAt || 0);
    if (fromDate && ts < fromDate) return false;
    if (toDate && ts > toDate) return false;
    return true;
  });
  const total = rows.reduce((s, e) => s + Number(e.amount || 0), 0);
  const byCategory = {};
  rows.forEach((e) => { byCategory[e.category || "Uncategorized"] = (byCategory[e.category || "Uncategorized"] || 0) + Number(e.amount || 0); });
  const topCategories = Object.entries(byCategory).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const canEdit = session?.role === "owner" || session?.role === "manager";

  async function del(e) {
    if (!confirm(`Delete expense "${e.category || ""}" of ${fmtMoney(e.amount)}?`)) return;
    try { await TenantDB.deleteDocById("expenses", e.id); toast.ok("Expense deleted"); }
    catch (err) { toast.err("Delete failed: " + err.message); }
  }

  function exportCsv() {
    downloadCsv("expenses.csv", ["Date", "Category", "Note", "Method", "Amount"],
      rows.map((e) => [fmtDateOnly(e.createdAt), e.category || "", e.note || "", e.paymentMethod || "cash", e.amount || 0]));
  }

  return (
    <Shell title="Expenses">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Expenses</h1>
          <div className="spacer"></div>
          <button className="btn btn-primary" type="button" onClick={() => setAdding(true)}>+ Add expense</button>
        </div>
        <div className="toolbar">
          <div className="field"><label>From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field"><label>To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>

        <div className="grid grid-3" style={{ marginBottom: 14 }}>
          <div className="stat"><div className="stat-label">Total (selected range)</div><div className="stat-value money">{fmtMoney(total)}</div></div>
          <div className="stat"><div className="stat-label">Entries</div><div className="stat-value mono">{rows.length}</div></div>
          <div className="stat"><div className="stat-label">Top categories</div><div className="stat-value" style={{ fontSize: 13 }}>
            {topCategories.length ? topCategories.map(([c, a]) => <div key={c}>{c}: {fmtMoney(a)}</div>) : "—"}
          </div></div>
        </div>

        {rows.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Category</th><th>Note</th><th>Method</th><th className="num">Amount</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{fmtDateOnly(e.createdAt)}</td><td>{e.category || "—"}</td><td>{e.note || ""}</td>
                  <td><span className="badge badge-muted">{methodLabel(e.paymentMethod)}</span></td>
                  <td className="num money">{fmtMoney(e.amount)}</td>
                  {canEdit && <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {e.paymentMethod === "pettyCash"
                      ? <span className="hint" title="Petty-cash entries are part of the tin's ledger and can't be changed. Record a correcting entry instead.">🔒 Locked</span>
                      : <>
                        <button className="btn btn-sm" type="button" onClick={() => setEditing(e)}>Edit</button>{" "}
                        <button className="btn btn-sm btn-ghost" type="button" onClick={() => del(e)}>Delete</button>
                      </>}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <div className="empty-state"><h3>No expenses in this range</h3></div>}
      </div>
      {adding && <NewExpenseModal pettyBalance={pettyBalance} onClose={() => setAdding(false)} />}
      {editing && <EditExpenseModal expense={editing} pettyBalance={pettyBalance} onClose={() => setEditing(null)} />}
    </Shell>
  );
}

export default function Expenses() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant"]} page="expenses">
      <ExpensesInner />
    </RequireAuth>
  );
}

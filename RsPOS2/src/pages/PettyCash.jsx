// PettyCash.jsx — ported from src/pages/petty-cash.html +
// src/js/accounting/petty-cash.js. The tin's balance is never stored as
// its own mutable field — it's always derived by summing this append-only
// pettyCashTransactions ledger. A top-up is cash moving OUT of the main
// register/bank into the tin (shows as a cash-out line in Cash Book); an
// expense paid from the tin does not touch Cash Book again.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";

function balanceOf(txns) {
  return txns.reduce((s, t) => s + (t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);
}

function TopupModal({ onClose }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    try {
      await TenantDB.createDoc("pettyCashTransactions", { type: "topup", amount: amt, note: note.trim() });
      toast.ok("Petty cash topped up");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="Top up petty cash" onClose={onClose}>
      <div className="field"><label>Amount</label><input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Note</label><input placeholder="e.g. Monthly float top-up" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Top up</button>
    </Modal>
  );
}

function ExpenseModal({ balance, onClose }) {
  const toast = useToast();
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  async function save() {
    const amt = Number(amount || 0);
    if (!category.trim()) { setError("Enter a category."); return; }
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    if (amt > balance) { setError("Amount exceeds what's currently in the tin."); return; }
    try {
      await TenantDB.createDoc("pettyCashTransactions", { type: "expense", amount: amt, category: category.trim(), note: note.trim() });
      toast.ok("Petty cash expense recorded");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="Record petty cash expense" onClose={onClose}>
      <p className="hint">Available in tin: <strong className="money">{fmtMoney(balance)}</strong></p>
      <div className="field"><label>Category</label><input placeholder="e.g. Stationery, Delivery, Refreshments" value={category} onChange={(e) => setCategory(e.target.value)} /></div>
      <div className="field"><label>Amount</label><input type="number" step="0.01" min="0.01" max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="field"><label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Record expense</button>
    </Modal>
  );
}

function PettyCashInner() {
  const [txns, setTxns] = useState([]);
  const [modal, setModal] = useState(null); // "topup" | "expense" | null

  useEffect(() => TenantDB.watchDocs("pettyCashTransactions", [TenantDB.orderBy("createdAt", "asc")], setTxns), []);

  const balance = balanceOf(txns);
  const totalTopup = txns.filter((t) => t.type === "topup").reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalSpent = txns.filter((t) => t.type === "expense").reduce((s, t) => s + Number(t.amount || 0), 0);

  let running = 0;
  const withBalance = txns.map((t) => {
    running += t.type === "topup" ? Number(t.amount || 0) : -Number(t.amount || 0);
    return { ...t, balance: running };
  });
  const displayRows = [...withBalance].reverse();

  return (
    <Shell title="Petty Cash">
      <div className="content">
        <div className="toolbar">
          <h1 style={{ margin: 0 }}>Petty Cash</h1>
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={() => setModal("topup")}>Top up</button>
          <button className="btn btn-primary" type="button" onClick={() => setModal("expense")}>Record expense</button>
        </div>

        <div className="grid grid-3" style={{ marginBottom: 14 }}>
          <div className="stat"><div className="stat-label">Tin balance</div><div className="stat-value money">{fmtMoney(balance)}</div></div>
          <div className="stat"><div className="stat-label">Total topped up</div><div className="stat-value money">{fmtMoney(totalTopup)}</div></div>
          <div className="stat"><div className="stat-label">Total spent</div><div className="stat-value money">{fmtMoney(totalSpent)}</div></div>
        </div>

        {displayRows.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Note</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead>
            <tbody>
              {displayRows.map((t) => (
                <tr key={t.id}>
                  <td>{fmtDate(t.createdAt)}</td>
                  <td>{t.type === "topup" ? <span className="badge badge-ok">Top-up</span> : <span className="badge badge-warn">Expense</span>}</td>
                  <td>{t.category || "—"}</td><td>{t.note || ""}</td>
                  <td className="num money">{t.type === "topup" ? "+" : "-"}{fmtMoney(t.amount)}</td>
                  <td className="num money">{fmtMoney(t.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <div className="empty-state"><h3>No petty cash activity yet</h3></div>}
      </div>
      {modal === "topup" && <TopupModal onClose={() => setModal(null)} />}
      {modal === "expense" && <ExpenseModal balance={balance} onClose={() => setModal(null)} />}
    </Shell>
  );
}

export default function PettyCash() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant"]} page="petty-cash">
      <PettyCashInner />
    </RequireAuth>
  );
}

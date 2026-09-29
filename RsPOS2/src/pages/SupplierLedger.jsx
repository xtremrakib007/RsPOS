// SupplierLedger.jsx — ported from src/pages/supplier-ledger.html +
// src/js/accounting/supplier-ledger.js. The full AP statement for one
// supplier: every supplierInvoice (debit), every supplierPayment (credit),
// and every purchaseReturn (credit — a debit note), merged chronologically
// with a running balance that should track suppliers.outstanding exactly.
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney, fmtDate, downloadCsv } from "../lib/ui.jsx";

function tsOf(v) { return v?.toMillis ? v.toMillis() : +new Date(v || 0); }

function buildRows(invoices, payments, returns) {
  const rows = [];
  invoices.forEach((inv) => rows.push({
    date: inv.createdAt, type: "Invoice", ref: inv.invoiceNo || inv.id.slice(0, 8),
    note: inv.grnId ? `Matched to GRN ${inv.grnId.slice(0, 8)}` : "", debit: Number(inv.amount || 0), credit: 0,
  }));
  payments.forEach((p) => rows.push({
    date: p.createdAt, type: "Payment", ref: p.id.slice(0, 8), note: "", debit: 0, credit: Number(p.amount || 0),
  }));
  returns.forEach((r) => rows.push({
    date: r.createdAt, type: "Return", ref: r.id.slice(0, 8), note: r.reason || "", debit: 0, credit: Number(r.total || 0),
  }));
  rows.sort((a, b) => tsOf(a.date) - tsOf(b.date));
  let running = 0;
  rows.forEach((r) => { running += r.debit - r.credit; r.balance = running; });
  return rows;
}

function SupplierLedgerInner() {
  const [params] = useSearchParams();
  const [suppliers, setSuppliers] = useState([]);
  const [suppliersCursor, setSuppliersCursor] = useState(null);
  const [suppliersHasMore, setSuppliersHasMore] = useState(false);
  const [loadingMoreSuppliers, setLoadingMoreSuppliers] = useState(false);
  const [supplierId, setSupplierId] = useState(params.get("supplier") || "");
  const [rows, setRows] = useState([]);
  const [supplier, setSupplier] = useState(null);

  useEffect(() => {
    TenantDB.listPage("suppliers", [TenantDB.orderBy("name")], 100).then((page) => {
      setSuppliers(page.rows); setSuppliersCursor(page.cursor); setSuppliersHasMore(page.hasMore);
    });
  }, []);

  async function loadMoreSuppliers() {
    if (loadingMoreSuppliers || !suppliersHasMore || !suppliersCursor) return;
    setLoadingMoreSuppliers(true);
    try {
      const page = await TenantDB.listPage("suppliers", [TenantDB.orderBy("name")], 100, suppliersCursor);
      setSuppliers((rows) => [...new Map([...rows, ...page.rows].map((x) => [x.id, x])).values()]);
      setSuppliersCursor(page.cursor); setSuppliersHasMore(page.hasMore);
    } finally { setLoadingMoreSuppliers(false); }
  }

  useEffect(() => {
    if (!supplierId) { setRows([]); setSupplier(null); return; }
    const s = suppliers.find((x) => x.id === supplierId);
    setSupplier(s || null);
    if (!s) return;
    Promise.all([
      TenantDB.listDocs("supplierInvoices", [TenantDB.where("supplierId", "==", supplierId)]),
      TenantDB.listDocs("supplierPayments", [TenantDB.where("supplierId", "==", supplierId)]),
      TenantDB.listDocs("purchaseReturns", [TenantDB.where("supplierId", "==", supplierId)]),
    ]).then(([invoices, payments, returns]) => setRows(buildRows(invoices, payments, returns)));
  }, [supplierId, suppliers]);

  const totalInvoiced = rows.filter((r) => r.type === "Invoice").reduce((s, r) => s + r.debit, 0);
  const totalPaid = rows.filter((r) => r.type === "Payment").reduce((s, r) => s + r.credit, 0);
  const totalReturned = rows.filter((r) => r.type === "Return").reduce((s, r) => s + r.credit, 0);

  function exportCsv() {
    if (!rows.length) return;
    downloadCsv(`supplier-ledger-${supplier?.name || ""}.csv`, ["Date", "Type", "Ref", "Note", "Debit", "Credit", "Balance"],
      rows.map((r) => [fmtDate(r.date), r.type, r.ref, r.note, r.debit || "", r.credit || "", r.balance]));
  }

  return (
    <Shell title="Supplier Ledger">
      <div className="content">
        <h1>Supplier Ledger</h1>
        <div className="toolbar">
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">— Choose a supplier —</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="spacer"></div>
          {suppliersHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreSuppliers} onClick={loadMoreSuppliers}>{loadingMoreSuppliers ? "Loading suppliers…" : "Load more suppliers"}</button>}
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>

        {supplier && (
          <div className="grid grid-3" style={{ marginBottom: 14 }}>
            <div className="stat"><div className="stat-label">Outstanding balance</div><div className={`stat-value money ${Number(supplier.outstanding) > 0 ? "text-danger" : ""}`}>{fmtMoney(supplier.outstanding || 0)}</div></div>
            <div className="stat"><div className="stat-label">Total invoiced</div><div className="stat-value money">{fmtMoney(totalInvoiced)}</div></div>
            <div className="stat"><div className="stat-label">Total paid / returned</div><div className="stat-value mono">{fmtMoney(totalPaid).replace(/^\D+/, "")} / {fmtMoney(totalReturned).replace(/^\D+/, "")}</div></div>
          </div>
        )}

        {supplier && (
          rows.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Note</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtDate(r.date)}</td><td>{r.type}</td><td className="mono">{r.ref}</td><td>{r.note}</td>
                    <td className="num money">{r.debit ? fmtMoney(r.debit) : ""}</td>
                    <td className="num money">{r.credit ? fmtMoney(r.credit) : ""}</td>
                    <td className="num money">{fmtMoney(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : <div className="empty-state"><h3>No transactions for this supplier yet</h3></div>
        )}
      </div>
    </Shell>
  );
}

export default function SupplierLedger() {
  return (
    <RequireAuth roles={["owner", "manager", "accountant", "auditor"]} page="supplier-ledger">
      <SupplierLedgerInner />
    </RequireAuth>
  );
}

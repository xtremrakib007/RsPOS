// Notifications.jsx — ported from src/pages/notifications.html +
// src/js/notifications/notifications.js. Low-stock alerts computed live
// from the real products list (same rule as the Dashboard KPI) rather than
// a separately persisted/stale notifications record, so it can never show
// a warning for an item that's since been restocked. No generic "system
// updates" feed — the topbar sync-strip already covers sync status, and a
// content-less feed would have nothing real to show.
//
// Credit limit requests section added alongside low-stock alerts (same
// page, same "live queue an owner/manager/supervisor works through"
// shape) — this is where a cashier/sales_rep's "Request higher limit"
// action (see lib/creditLimit.jsx, raised from Pos.jsx's over-limit
// banner or a Customer Profile) surfaces for approval. Only rendered for
// the roles who can act on it — everyone else still gets the low-stock
// section unchanged.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { approveCreditRequest, declineCreditRequest } from "../lib/creditLimit.jsx";
import { loadStockContext } from "../lib/stockOps.js";
import { estimateBatches, expiryAlerts } from "../lib/expiry.js";

const APPROVER_ROLES = ["owner", "manager", "supervisor"];

function CreditRequestsSection() {
  const toast = useToast();
  const [requests, setRequests] = useState([]);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => TenantDB.watchDocs("creditLimitRequests",
    [TenantDB.where("status", "==", "pending"), TenantDB.orderBy("createdAt", "desc")], setRequests), []);

  async function approve(r) {
    setBusyId(r.id);
    try {
      await approveCreditRequest(r);
      toast.ok(`Limit raised to ${fmtMoney(r.requestedLimit)} for ${r.customerName}`);
    } catch (e) {
      toast.err("Approval failed: " + e.message);
    } finally {
      setBusyId(null);
    }
  }

  async function decline(r) {
    const note = prompt(`Decline the request to raise ${r.customerName}'s limit to ${fmtMoney(r.requestedLimit)}?\n\nOptional note for the requester:`);
    if (note === null) return; // cancelled
    setBusyId(r.id);
    try {
      await declineCreditRequest(r, note);
      toast.ok("Request declined");
    } catch (e) {
      toast.err("Failed: " + e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>Credit limit requests</h2>
      <p className="hint">Raised by a cashier or sales rep when a customer is at or near their credit limit.</p>
      {!requests.length ? (
        <div className="empty-state"><h3>No pending requests</h3><p>Nothing waiting on your approval right now.</p></div>
      ) : (
        <div className="table-wrap"><table>
          <thead><tr><th>Customer</th><th className="num">Current limit</th><th className="num">Outstanding</th><th className="num">Requested</th><th>Reason</th><th>Requested by</th><th>When</th><th></th></tr></thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id}>
                <td>{r.customerName}</td>
                <td className="num money">{fmtMoney(r.currentLimit)}</td>
                <td className="num money">{fmtMoney(r.currentBalance)}</td>
                <td className="num money text-warn">{fmtMoney(r.requestedLimit)}</td>
                <td>{r.reason || "—"}</td>
                <td>{r.requestedByName || "—"}</td>
                <td>{fmtDate(r.createdAt)}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm btn-primary" type="button" disabled={busyId === r.id} onClick={() => approve(r)}>Approve</button>{" "}
                  <button className="btn btn-sm btn-ghost" type="button" disabled={busyId === r.id} onClick={() => decline(r)}>Decline</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

function NotificationsInner() {
  const { session } = useSession();
  const [ctx, setCtx] = useState({ branches: [], homeId: null });
  const [low, setLow] = useState([]);
  const [inventoryReady, setInventoryReady] = useState(false);
  useEffect(() => { loadStockContext().then(setCtx).catch(() => {}); }, []);

  // Low-stock notifications use the maintained inventory read model instead
  // of downloading the entire product catalog. The source product records
  // remain canonical; Cloud Functions maintain these small lowStock rows.
  useEffect(() => {
    let cancelled = false;
    async function loadLowStock() {
      try {
        const meta = await TenantDB.getDocById("inventorySummaryMeta", "state");
        if (!meta?.initialized) {
          if (!cancelled) { setInventoryReady(false); setLow([]); }
          return;
        }
        const branchIds = ctx.branches.length ? ctx.branches.map((b) => b.id) : ["main"];
        const branchNames = new Map(ctx.branches.map((b) => [b.id, b.name]));
        const rows = (await Promise.all(branchIds.map(async (branchId) => {
          const summary = await TenantDB.getDocById("inventorySummaries", branchId).catch(() => null);
          if (!summary) return [];
          return TenantDB.listDocs(`inventorySummaries/${branchId}/lowStock`).catch(() => []);
        }))).flat().map((row) => ({
          product: { id: row.productId, name: row.productName },
          branchId: row.branchId === "main" ? null : row.branchId,
          branchName: row.branchId === "main" ? null : branchNames.get(row.branchId) || row.branchId,
          qty: Number(row.qty || 0),
          reorderLevel: Number(row.reorderLevel || 0),
        }));
        rows.sort((a, b) =>
          (b.branchId === session?.branchId ? 1 : 0) - (a.branchId === session?.branchId ? 1 : 0) ||
          String(a.product.name).localeCompare(String(b.product.name))
        );
        if (!cancelled) { setLow(rows); setInventoryReady(true); }
      } catch {
        if (!cancelled) { setInventoryReady(false); setLow([]); }
      }
    }
    loadLowStock();
    return () => { cancelled = true; };
  }, [ctx.branches, session?.branchId]);
  const multi = ctx.branches.length > 1;
  const [batches, setBatches] = useState([]);
  const [batchProducts, setBatchProducts] = useState([]);
  useEffect(() => TenantDB.watchDocs("stockBatches", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], setBatches), []);
  useEffect(() => {
    let cancelled = false;
    const ids = [...new Set(batches.map((b) => b.productId).filter(Boolean))];
    Promise.all(ids.map((id) => TenantDB.getDocById("products", id).catch(() => null))).then((rows) => {
      if (!cancelled) setBatchProducts(rows.filter(Boolean));
    });
    return () => { cancelled = true; };
  }, [batches]);
  const expiring = ctx.homeId ? expiryAlerts(estimateBatches(batches, batchProducts, ctx.homeId, 30)) : [];

  return (
    <Shell title="Notifications">
      <div className="content">
        {APPROVER_ROLES.includes(session?.role) && <CreditRequestsSection />}
        {expiring.length > 0 && (
          <div className="card" style={{ marginBottom: 14 }}>
            <h2>Expiry alerts</h2>
            <p className="hint">Stock probably still on the shelf from batches that have expired or expire within 30 days.</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th className="num">Est. left</th><th></th></tr></thead>
              <tbody>{expiring.slice(0, 50).map((b) => (
                <tr key={b.id}>
                  <td>{b.productName}</td><td className="mono">{b.batchNo || "—"}</td>
                  <td className={b.status === "expired" ? "text-danger" : "text-warn"}>{b.expiryDate}{b.status === "expired" ? " (expired)" : ` (${b.daysLeft} days)`}</td>
                  <td className="num">{b.estLeft}</td>
                  <td style={{ textAlign: "right" }}><Link className="btn btn-sm" to="/inventory?tab=batches">Open</Link></td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
        )}
        <div className="card">
          <h2>Low-stock alerts</h2>
          <p className="hint">Live — reads the maintained inventory alert index instead of scanning the full product catalog.</p>
          {!inventoryReady ? (
            <div className="empty-state"><h3>Inventory alerts are initializing</h3><p>The inventory summary has not been initialized yet. Run the owner-only inventory summary rebuild from the management tools.</p></div>
          ) : !low.length ? (
            <div className="empty-state"><h3>All stocked up</h3><p>Nothing is below its minimum stock level right now.</p></div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th>{multi && <th>Branch</th>}<th className="num">Stock</th><th className="num">Minimum</th><th></th></tr></thead>
              <tbody>
                {low.map(({ product: p, branchId, branchName, qty }) => (
                  <tr key={`${p.id}-${branchId}`}>
                    <td>{p.name}</td>
                    {multi && <td>{branchName}</td>}
                    <td className="num text-danger">{qty}</td>
                    <td className="num">{p.reorderLevel ?? 0}</td>
                    <td style={{ textAlign: "right" }}><Link className="btn btn-sm" to="/purchase-orders?suggest=1">Reorder</Link></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function Notifications() {
  return (
    <RequireAuth>
      <NotificationsInner />
    </RequireAuth>
  );
}

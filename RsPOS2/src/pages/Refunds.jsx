// Refunds.jsx — PRD "Refunds & Exchanges". Full-sale refund is a real,
// transactional operation (see lib/checkout.js's refundSale — restocks
// every line variant-aware, reverses loyalty points and credit balance).
// An "exchange" here is refund-then-start-a-new-sale for the same
// customer, which covers uneven exchanges correctly without a separate
// swap-item code path; line-level partial refunds are a reasonable next
// step, noted rather than half-built (see MERGE_AND_UPGRADE_STATUS.md).
// Ported from src/pages/refunds.html + src/js/pos/refunds.js.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useToast, fmtMoney, fmtDate, debounce } from "../lib/ui.jsx";
import { Cart } from "../lib/cart.jsx";
import { refundSale } from "../lib/checkout.js";
import { useOpenTill, TillGuardBlock } from "../lib/tillGuard.jsx";
import { attachWedge, CameraScannerModal } from "../lib/barcode.jsx";

function RefundsInner() {
  const toast = useToast();
  const navigate = useNavigate();
  const { checking, openTill } = useOpenTill();
  const [sales, setSales] = useState([]);
  const [term, setTerm] = useState("");
  const [termInput, setTermInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const searchInputRef = useRef(null);

  useEffect(() => {
    if (!openTill) return;
    return TenantDB.watchDocs("sales", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], setSales);
  }, [openTill]);

  // The receipt printed at checkout carries a barcode of the sale's full
  // document ID (see lib/print.js's printReceipt) — a USB/Bluetooth
  // scanner wedge or the camera scanner below both just need to land that
  // exact ID into the same search box the cashier can also type into.
  useEffect(() => attachWedge(searchInputRef.current, (code) => { setTermInput(code); setTerm(code); }), []);

  const debouncedSetTerm = useMemo(() => debounce(setTerm, 150), []);
  function onSearchChange(e) { setTermInput(e.target.value); debouncedSetTerm(e.target.value); }

  const filtered = term
    ? sales.filter((s) =>
        s.id.toLowerCase().includes(term.toLowerCase()) ||
        (s.receiptNo || "").toLowerCase().includes(term.toLowerCase()) ||
        (s.cashierName || "").toLowerCase().includes(term.toLowerCase()))
    : sales;

  async function doRefund(saleId) {
    if (!confirm("Refund this sale in full? Stock will be restored and any loyalty points or credit reversed.")) return;
    try {
      await refundSale(saleId);
      toast.ok("Sale refunded");
    } catch (err) {
      toast.err("Refund failed: " + err.message);
    }
  }

  async function doExchange(sale) {
    if (!confirm("Refund this sale and start a new sale for the exchange?")) return;
    try {
      await refundSale(sale.id);
      Cart.clear();
      if (sale.customerId) Cart.setCustomer(sale.customerId);
      toast.ok("Refunded — starting the exchange sale");
      navigate("/pos");
    } catch (err) {
      toast.err("Refund failed: " + err.message);
    }
  }

  if (checking) return <div className="content"></div>;
  if (!openTill) {
    return (
      <div className="content">
        <TillGuardBlock action="refund" />
      </div>
    );
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Refunds &amp; exchanges</h2>
        <div className="toolbar">
          <input ref={searchInputRef} className="search-input mono" placeholder="Search by receipt ID or customer, or scan the receipt barcode…"
            value={termInput} onChange={onSearchChange} />
          <button className="btn" type="button" title="Scan the receipt's barcode with the camera" onClick={() => setScanning(true)}>&#128247; Scan receipt</button>
        </div>
        {!filtered.length ? (
          <div className="empty-state"><h3>No matching sales</h3></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {filtered.slice(0, 100).map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.receiptNo || s.id.slice(0, 8)}</td>
                  <td>{fmtDate(s.createdAt)}</td>
                  <td>{(s.lines || []).length}</td>
                  <td className="num money">{fmtMoney(s.total)}</td>
                  <td><span className={`badge ${s.status === "completed" ? "badge-ok" : "badge-bad"}`}>{s.status}</span></td>
                  <td style={{ textAlign: "right" }}>
                    {s.status === "completed" && (
                      <>
                        <button className="btn btn-sm btn-danger" type="button" onClick={() => doRefund(s.id)}>Refund</button>{" "}
                        <button className="btn btn-sm" type="button" onClick={() => doExchange(s)}>Exchange</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {scanning && (
        <CameraScannerModal
          onScan={(code) => { setTermInput(code); setTerm(code); toast.ok("Scanned — showing matching sale(s)"); setScanning(false); }}
          onClose={() => setScanning(false)}
        />
      )}
    </div>
  );
}

export default function Refunds() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor"]} page="refunds">
      <Shell title="Refunds">
        <RefundsInner />
      </Shell>
    </RequireAuth>
  );
}

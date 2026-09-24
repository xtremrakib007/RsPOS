// HeldSales.jsx — PRD "Hold / Resume Bill". Held sales are persisted via
// TenantDB (heldSales collection) so they survive a reload or a different
// cashier picking the till back up. Ported from src/pages/held-sales.html
// + src/js/pos/held-sales.js.
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { Cart } from "../lib/cart.jsx";

function lineTotal(l) {
  const gross = l.price * l.qty;
  return +(gross - gross * ((l.discountPct || 0) / 100)).toFixed(2);
}

function HeldSalesInner() {
  const toast = useToast();
  const navigate = useNavigate();
  const [held, setHeld] = useState([]);

  useEffect(() => TenantDB.watchDocs("heldSales", [TenantDB.orderBy("createdAt", "desc")], setHeld), []);

  async function resume(h) {
    if (Cart.getState().lines.length && !confirm("This will replace the current cart. Continue?")) return;
    Cart.loadLines(h.lines, h.customerId || null);
    await TenantDB.deleteDocById("heldSales", h.id);
    navigate("/pos");
  }

  async function drop(id) {
    if (!confirm("Discard this held sale? This cannot be undone.")) return;
    await TenantDB.deleteDocById("heldSales", id);
    toast.info("Held sale discarded");
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Held sales</h2>
        {!held.length ? (
          <div className="empty-state"><h3>No held sales</h3><p>Hold a cart from the New Sale screen to pause it here.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Held at</th><th>Items</th><th className="num">Total</th><th></th></tr></thead>
            <tbody>
              {held.map((h) => {
                const total = (h.lines || []).reduce((s, l) => s + lineTotal(l), 0);
                return (
                  <tr key={h.id}>
                    <td>{fmtDate(h.createdAt)}</td>
                    <td>{(h.lines || []).length} item{(h.lines || []).length === 1 ? "" : "s"}</td>
                    <td className="num money">{fmtMoney(total)}</td>
                    <td style={{ textAlign: "right" }}>
                      <button className="btn btn-sm" type="button" onClick={() => resume(h)}>Resume</button>{" "}
                      <button className="btn btn-sm btn-ghost" type="button" onClick={() => drop(h.id)}>Discard</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

export default function HeldSales() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="held-sales">
      <Shell title="Held Sales">
        <HeldSalesInner />
      </Shell>
    </RequireAuth>
  );
}

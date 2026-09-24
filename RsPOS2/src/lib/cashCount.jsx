// cashCount.jsx — a denomination breakdown table (RM100 down to 5 sen) used
// anywhere cash actually gets counted by hand: opening float and closing
// reconciliation in CashRegister.jsx. Counting note-by-note and letting the
// total sum itself is both faster and less error-prone than typing a
// single total and hoping it's right, and the breakdown is worth keeping
// on the session record for the day-closing report.
//
// Ported from src/js/lib/cash-count.js. The original's renderCashCount(container, opts)
// did manual DOM building + querySelectorAll wiring; that becomes a real
// <CashCountTable> component here, controlled via React state instead of
// reading input values back out of the DOM on every keystroke.
import React, { useMemo, useState } from "react";

export const DENOMINATIONS = [100, 50, 20, 10, 5, 1, 0.5, 0.2, 0.1, 0.05];

export function fmtDenomLabel(d) {
  return d >= 1 ? `RM${d}` : `${Math.round(d * 100)} sen`;
}

/** Turns a stored breakdown back into a printable list of lines, largest
 * denomination first — used on the day-closing/shift-reading reports. */
export function breakdownLines(breakdown) {
  if (!breakdown) return [];
  return DENOMINATIONS.filter((d) => breakdown[d] > 0).map((d) => ({
    label: fmtDenomLabel(d), qty: breakdown[d], subtotal: +(d * breakdown[d]).toFixed(2),
  }));
}

function computeTotals(qtysObj) {
  let t = 0;
  const b = {};
  for (const d of DENOMINATIONS) {
    const qty = Math.max(0, parseInt(qtysObj[d], 10) || 0);
    if (qty > 0) b[d] = qty;
    t += d * qty;
  }
  return { total: +t.toFixed(2), breakdown: b };
}

/** Controlled denomination-count table. `initial` optionally prefills qty
 * per denomination (e.g. re-opening a draft). Calls onChange(total,
 * breakdown) whenever a quantity changes, where breakdown is the same
 * { [denomination]: qty } shape TenantDB stores, quantities as entered
 * (zero/blank omitted).
 *
 * Deliberate behavior difference from the ported original: the vanilla
 * src/js/lib/cash-count.js's renderCashCount() called its own recompute()
 * once immediately after wiring up the row listeners, which fired
 * onChange(0, {}) before the person had touched a single field. In
 * cash-register.js's Close Day tab that onChange is what flips a local
 * `counted` flag to true — so that immediate call made the "count the
 * drawer first" guard on Close Day pass unconditionally, even with
 * nothing counted (see CONVERSION_STATUS.md). This component intentionally
 * only calls onChange from setQty (a real edit), never on mount, so that
 * guard actually requires the drawer to be counted, matching the
 * business rule the original code was clearly trying to enforce. `initial`
 * (re-opening a draft with prefilled quantities) still does NOT count as
 * "counted" until the person edits something — there's no current call
 * site that passes `initial` on this counted-gated path, but worth knowing
 * if one is added later. */
export function CashCountTable({ initial = {}, onChange }) {
  const [qtys, setQtys] = useState(() => {
    const q = {};
    for (const d of DENOMINATIONS) q[d] = initial[d] || "";
    return q;
  });

  const { total, breakdown } = useMemo(() => computeTotals(qtys), [qtys]);

  function setQty(d, val) {
    const next = { ...qtys, [d]: val };
    setQtys(next);
    const { total: t, breakdown: b } = computeTotals(next);
    onChange?.(t, b);
  }

  return (
    <table className="cash-count-table">
      <thead><tr><th>Denomination</th><th className="num">Qty</th><th className="num">Subtotal</th></tr></thead>
      <tbody>
        {DENOMINATIONS.map((d) => (
          <tr key={d}>
            <td>{fmtDenomLabel(d)}</td>
            <td className="num">
              <input type="number" min="0" step="1" placeholder="0" value={qtys[d]} onChange={(e) => setQty(d, e.target.value)} />
            </td>
            <td className="num mono">{(d * (Math.max(0, parseInt(qtys[d], 10) || 0))).toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={2}>Total counted</td><td className="num money">RM{total.toFixed(2)}</td></tr></tfoot>
    </table>
  );
}

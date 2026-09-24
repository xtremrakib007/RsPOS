// cash-count.js — a denomination breakdown table (RM100 down to 5 sen) used
// anywhere cash actually gets counted by hand: opening float and closing
// reconciliation in cash-register.js. Counting note-by-note and letting the
// total sum itself is both faster and less error-prone than typing a single
// total and hoping it's right, and the breakdown is worth keeping on the
// session record for the day-closing report.
export const DENOMINATIONS = [100, 50, 20, 10, 5, 1, 0.5, 0.2, 0.1, 0.05];

function fmtLabel(d) { return d >= 1 ? `RM${d}` : `${Math.round(d * 100)} sen`; }

/** Renders the count table into `container`. `initial` is an optional
 * { [denomination]: qty } map to prefill (e.g. re-opening a draft). Calls
 * onChange(total, breakdown) on every edit, where breakdown is the same
 * { [denomination]: qty } shape, quantities as entered (0 omitted). */
export function renderCashCount(container, { initial = {}, onChange } = {}) {
  container.innerHTML = `
    <table class="cash-count-table">
      <thead><tr><th>Denomination</th><th class="num">Qty</th><th class="num">Subtotal</th></tr></thead>
      <tbody>
        ${DENOMINATIONS.map((d) => `
          <tr data-denom="${d}">
            <td>${fmtLabel(d)}</td>
            <td class="num"><input type="number" min="0" step="1" class="cc-qty" value="${initial[d] || ""}" placeholder="0" /></td>
            <td class="num mono cc-subtotal">0.00</td>
          </tr>`).join("")}
      </tbody>
      <tfoot><tr><td colspan="2">Total counted</td><td class="num money" id="cc-total">RM0.00</td></tr></tfoot>
    </table>`;

  function recompute() {
    let total = 0;
    const breakdown = {};
    container.querySelectorAll("tr[data-denom]").forEach((row) => {
      const denom = Number(row.dataset.denom);
      const qty = Math.max(0, parseInt(row.querySelector(".cc-qty").value, 10) || 0);
      const subtotal = denom * qty;
      row.querySelector(".cc-subtotal").textContent = subtotal.toFixed(2);
      if (qty > 0) breakdown[denom] = qty;
      total += subtotal;
    });
    total = +total.toFixed(2);
    container.querySelector("#cc-total").textContent = `RM${total.toFixed(2)}`;
    onChange?.(total, breakdown);
  }

  container.querySelectorAll(".cc-qty").forEach((input) => input.addEventListener("input", recompute));
  recompute();
  return { recompute };
}

/** Turns a stored breakdown back into a printable list of lines, largest
 * denomination first — used on the day-closing report. */
export function breakdownLines(breakdown) {
  if (!breakdown) return [];
  return DENOMINATIONS.filter((d) => breakdown[d] > 0).map((d) => ({
    label: fmtLabel(d), qty: breakdown[d], subtotal: +(d * breakdown[d]).toFixed(2),
  }));
}

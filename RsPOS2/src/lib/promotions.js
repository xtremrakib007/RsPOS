// promotions.js — coupon/promotion evaluation, mirroring taxEngine.js's
// shape: pure functions, no Firestore/DOM, shared by Pos.jsx's live cart
// total, CheckoutModal.jsx, and checkout.js's transaction, so a promotion
// discount is identical wherever it's shown or charged.
//
// Two kinds of promotion, both stored in the `promotions` collection
// (managed from the new Promotions.jsx admin page):
//   - Automatic (code: null) — applies itself to every qualifying cart,
//     no cashier action needed. ALL qualifying automatic promotions
//     stack (their discounts sum) — there's no "best deal only" logic,
//     so an owner setting up two overlapping automatic promotions is
//     trusted to have intended that; Promotions.jsx doesn't warn about it.
//   - Code-based (code: "SAVE10") — a cashier types the code at
//     checkout. Only ONE code applies per sale (the common single-coupon
//     rule), validated against active/time-window/min-subtotal the same
//     way an automatic one is.
//
// A promotion discount reduces the TAXABLE amount, the same way a
// cashier's manual per-line discountPct already does (cart.jsx's
// lineTotal() / taxEngine.js's computeTax() both tax lineTotalFn(l),
// already net of any discount) — not just the amount charged at the end.
// linesWithPromotions() below achieves that without touching the real
// cart lines or their cashier-set discountPct: it expresses each line's
// promotion discount as an ADDITIONAL synthetic discountPct, combined
// multiplicatively with whatever discountPct the line already has,
// producing a new array taxEngine.computeTax() can be pointed at
// directly for tax purposes only.

function inWindow(promo, now) {
  if (promo.startAt && now < new Date(promo.startAt).getTime()) return false;
  if (promo.endAt && now > new Date(promo.endAt).getTime()) return false;
  return true;
}

export function activePromotions(all, now = Date.now()) {
  return (all || []).filter((p) => p.active !== false && inWindow(p, now));
}

/** One promotion's effect on the current cart.
 * @returns {{ discount: number, lineImpacts: {lineIndex:number, amount:number}[] }} */
function evaluateOne(promo, lines, lineTotalFn) {
  const matchIndexes = (promo.appliesTo === "products")
    ? lines.map((l, i) => ((promo.productIds || []).includes(l.productId) ? i : -1)).filter((i) => i >= 0)
    : lines.map((_, i) => i);
  if (!matchIndexes.length) return { discount: 0, lineImpacts: [] };

  const subtotal = lines.reduce((s, l) => s + lineTotalFn(l), 0);
  if (promo.minSubtotal && subtotal < Number(promo.minSubtotal)) return { discount: 0, lineImpacts: [] };

  const matchTotal = matchIndexes.reduce((s, i) => s + lineTotalFn(lines[i]), 0);

  if (promo.type === "percent_off") {
    const pct = Math.max(0, Math.min(100, Number(promo.value || 0)));
    const lineImpacts = matchIndexes.map((i) => ({ lineIndex: i, amount: +(lineTotalFn(lines[i]) * (pct / 100)).toFixed(2) }));
    return { discount: +lineImpacts.reduce((s, x) => s + x.amount, 0).toFixed(2), lineImpacts };
  }

  if (promo.type === "amount_off") {
    const capped = Math.min(Number(promo.value || 0), matchTotal);
    if (capped <= 0 || matchTotal <= 0) return { discount: 0, lineImpacts: [] };
    // Prorate the flat amount across matching lines by each line's share
    // of the matched total, so a multi-line voucher reduces each line's
    // own taxable amount proportionally rather than arbitrarily zeroing
    // out just the first matching line found.
    const lineImpacts = matchIndexes.map((i) => ({
      lineIndex: i, amount: +(capped * (lineTotalFn(lines[i]) / matchTotal)).toFixed(2),
    }));
    return { discount: +lineImpacts.reduce((s, x) => s + x.amount, 0).toFixed(2), lineImpacts };
  }

  if (promo.type === "bogo") {
    const buyQty = Math.max(1, Number(promo.bogoBuyQty || 1));
    const getQty = Math.max(1, Number(promo.bogoGetQty || 1));
    const groupSize = buyQty + getQty;
    const totalQty = matchIndexes.reduce((s, i) => s + lines[i].qty, 0);
    const freeUnits = Math.floor(totalQty / groupSize) * getQty;
    if (freeUnits <= 0) return { discount: 0, lineImpacts: [] };
    // Free units come off the lowest-priced matching line(s) first — the
    // customer-favorable convention most "buy X get Y free" POS rules
    // use, rather than an arbitrary line/insertion order.
    const sorted = [...matchIndexes].sort((a, b) => lines[a].price - lines[b].price);
    let remaining = freeUnits;
    const lineImpacts = [];
    for (const i of sorted) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lines[i].qty);
      lineImpacts.push({ lineIndex: i, amount: +(take * lines[i].price).toFixed(2) });
      remaining -= take;
    }
    return { discount: +lineImpacts.reduce((s, x) => s + x.amount, 0).toFixed(2), lineImpacts };
  }

  return { discount: 0, lineImpacts: [] };
}

/** @param {object[]} lines - Cart.getState().lines shape
 * @param {object[]} allPromotions - the company's `promotions` docs (with .id)
 * @param {string|null} enteredCode - what the cashier typed, or null
 * @param {(line:object)=>number} lineTotalFn - Cart.lineTotal
 * @returns {{ applied: {id:string,name:string,discount:number}[], totalDiscount: number,
 *   byLine: number[], codeError: string|null }} byLine[i] = total promo discount for line i */
export function computeApplicablePromotions(lines, allPromotions, enteredCode, lineTotalFn) {
  const active = activePromotions(allPromotions);
  const automatic = active.filter((p) => !p.code);
  const applied = [];
  const byLine = lines.map(() => 0);
  let codeError = null;

  for (const promo of automatic) {
    const { discount, lineImpacts } = evaluateOne(promo, lines, lineTotalFn);
    if (discount > 0) {
      applied.push({ id: promo.id, name: promo.name, discount });
      lineImpacts.forEach((li) => { byLine[li.lineIndex] += li.amount; });
    }
  }

  if (enteredCode) {
    const promo = active.find((p) => p.code && p.code.toUpperCase() === enteredCode.trim().toUpperCase());
    if (!promo) {
      codeError = "That code isn't valid or has expired.";
    } else {
      const { discount, lineImpacts } = evaluateOne(promo, lines, lineTotalFn);
      if (discount <= 0) {
        codeError = promo.minSubtotal ? `Cart must reach ${promo.minSubtotal} to use this code.` : "This code doesn't apply to anything in the cart.";
      } else {
        applied.push({ id: promo.id, name: promo.name, discount });
        lineImpacts.forEach((li) => { byLine[li.lineIndex] += li.amount; });
      }
    }
  }

  const totalDiscount = +applied.reduce((s, a) => s + a.discount, 0).toFixed(2);
  return { applied, totalDiscount, byLine, codeError };
}

/** Folds computeApplicablePromotions()'s byLine discounts into a NEW
 * lines array (via an additional synthetic discountPct layered on top of
 * each line's own), suitable to pass straight into taxEngine.computeTax
 * so tax is computed on the promotion-discounted amount — without
 * mutating the real cart lines or their cashier-set discountPct. */
export function linesWithPromotions(lines, byLine, lineTotalFn) {
  return lines.map((l, i) => {
    const promoAmount = byLine[i] || 0;
    if (promoAmount <= 0) return l;
    const grossAfterLineDiscount = lineTotalFn(l);
    if (grossAfterLineDiscount <= 0) return l;
    const extraPct = Math.min(100, (promoAmount / grossAfterLineDiscount) * 100);
    const combinedFraction = 1 - (1 - (l.discountPct || 0) / 100) * (1 - extraPct / 100);
    return { ...l, discountPct: +(combinedFraction * 100).toFixed(4) };
  });
}

export const PROMO_TYPES = [
  { value: "percent_off", label: "Percent off" },
  { value: "amount_off", label: "Amount off" },
  { value: "bogo", label: "Buy X, get Y free" },
];

// till-guard.js — the one place that answers "is there an open till for this
// branch right now?" Every page that touches cash (a new sale, a refund) asks
// here instead of re-implementing its own cashRegisterSessions lookup, so the
// rule can't quietly drift between pages (see PROS_SALES_TILL_GUARD_UPDATE.md
// for why this got pulled out — the original check only lived in
// pos-screen.js, so refunds.html could move cash out of a drawer nobody had
// opened, and any branch's open till satisfied every other branch's check).
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";

/** Returns the open cashRegisterSessions doc for the current branch, or null.
 * Branch-scoped, but only enforced when BOTH sides actually have a branch
 * set. `Session.get().branchId` is only ever populated when someone
 * explicitly visits Branches and clicks "switch branch" (see
 * branches.js) — it is never stamped at login or onto the member doc, and
 * a cashier's normal path (`landingPageFor` sends cashiers straight to
 * New Sale) never passes through that page. So most cashiers carry
 * `branchId: null` even when a manager opened the till after picking a
 * branch — requiring an exact match there would reject a genuinely open
 * till and block checkout entirely, which is the bug this fixes. A
 * missing branchId on either side (the till, or the person checking) is
 * therefore treated as "no scoping conflict, don't block" rather than a
 * mismatch; the filter only kicks in once both the till and the checking
 * user have an actual, different branch selected. */
export async function getOpenTill() {
  const branchId = Session.get()?.branchId || null;
  const openSessions = await TenantDB.listDocs("cashRegisterSessions", [
    TenantDB.where("status", "==", "open"),
  ]).catch(() => []);
  return openSessions.find((s) => !branchId || !s.branchId || s.branchId === branchId) || null;
}

/** Renders a blocking "open the till first" card into `rootEl` and returns
 * true if it did (caller should stop initializing the rest of the page).
 * Returns false if a till is open and the caller should proceed normally. */
export async function guardOpenTill(rootEl, { action = "sell" } = {}) {
  const openTill = await getOpenTill();
  if (openTill) return false;
  const verb = action === "refund" ? "process a refund" : "start a sale";
  rootEl.innerHTML = `
    <div class="card" style="max-width:440px;margin:60px auto;text-align:center">
      <h2>Open the till first</h2>
      <p class="hint">Every ${action === "refund" ? "refund" : "sale"} needs an open cash register session for this branch before you can ${verb}.</p>
      <a class="btn btn-primary" href="/src/pages/cash-register.html">Open the till</a>
    </div>`;
  return true;
}

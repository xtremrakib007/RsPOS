// tillGuard.jsx — the one place that answers "is there an open till for
// this branch right now?" Ported from src/js/lib/till-guard.js. Every page
// that touches cash (a new sale, a refund) asks here instead of
// re-implementing its own cashRegisterSessions lookup, so the rule can't
// quietly drift between pages (see POS_TILL_GUARD_UPDATE.md for why this
// got pulled out of pos-screen.js in the first place — refunds.html used
// to have no till check at all, and any branch's open till used to satisfy
// every other branch's check).
import React, { useEffect, useState } from "react";
import { TenantDB } from "./tenantDb.js";
import { Session } from "./session.jsx";
import { getTerminalId } from "./terminal.js";

/** Returns the open cashRegisterSessions doc for the current branch, or
 * null. Branch-scoped, but only enforced when BOTH sides actually have a
 * branch set — see the original module's header comment for the full
 * story: `Session.get().branchId` is only populated once someone
 * explicitly visits Branches and clicks "switch branch"; it's never
 * stamped at login, and a cashier's normal landing page (New Sale) never
 * passes through Branches. So most cashiers carry branchId: null even
 * when a manager opened the till after picking a branch — an exact-match
 * check there would reject a genuinely open till. A missing branchId on
 * either side is therefore treated as "no scoping conflict, don't
 * block," not a mismatch; the filter only actually excludes a till when
 * both sides have a real, different branch selected. */
export async function getOpenTill() {
  const openSessions = await TenantDB.listDocs("cashRegisterSessions", [
    TenantDB.where("status", "==", "open"),
  ]).catch(() => []);
  return pickOpenTill(openSessions);
}

/** Of the company's open till sessions, the one this device should use:
 * the session opened on THIS terminal, else this device's remembered
 * register, else any open session in the user's branch (a missing branch
 * on either side isn't treated as a conflict — see above). Never another
 * branch's till. Shared by the POS (getOpenTill) and Cash Register. */
export function pickOpenTill(sessions) {
  const branchId = Session.get()?.branchId || null;
  const open = (sessions || []).filter((s) => s.status === "open");
  const inBranch = open.filter((s) => !branchId || !s.branchId || s.branchId === branchId);
  const terminalId = getTerminalId();
  let registerId = null;
  try { registerId = localStorage.getItem("rspos:registerId"); } catch { /* storage unavailable */ }
  return inBranch.find((s) => s.terminalId === terminalId)
    || (registerId && inBranch.find((s) => s.registerId === registerId))
    || inBranch[0] || null;
}

/** Hook form for components: resolves once on mount (and whenever the
 * active branch changes) to { checking, openTill }. `checking` is true
 * only during the initial lookup, so callers can avoid flashing the
 * blocking card before the check has actually run. */
export function useOpenTill() {
  const [state, setState] = useState({ checking: true, openTill: null });
  const branchId = Session.get()?.branchId || null;
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, checking: true }));
    getOpenTill().then((openTill) => { if (!cancelled) setState({ checking: false, openTill }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);
  return state;
}

/** The blocking "open the till first" card — same copy/shape as the
 * original's guardOpenTill() innerHTML, as a component instead of a DOM
 * write. Render this in place of a page's normal body when useOpenTill()
 * resolves openTill to null. */
export function TillGuardBlock({ action = "sell" }) {
  const verb = action === "refund" ? "process a refund" : "start a sale";
  return (
    <div className="card" style={{ maxWidth: 440, margin: "60px auto", textAlign: "center" }}>
      <h2>Open the till first</h2>
      <p className="hint">Every {action === "refund" ? "refund" : "sale"} needs an open cash register session for this branch before you can {verb}.</p>
      <a className="btn btn-primary" href="/cash-register">Open the till</a>
    </div>
  );
}

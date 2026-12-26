// Shell.jsx — the sidebar+topbar chrome shared by every protected page.
// Ported from src/js/core/shell.js's mountShell(). Purely presentational:
// reads the active session for display/role-filtering and re-renders on
// session change (branch switch, company switch) via useSession() instead
// of the original's manual Session.onChange subscription. Access control
// itself still lives in each route's own <RequireAuth roles=... page=...>
// — this component never gates data, only what's shown in the nav.
import React, { useEffect, useState } from "react";
import { useCompany } from "../lib/useCompany.jsx";
import { subscriptionState } from "../lib/subscription.js";
import { companyBrand, rememberBrand } from "../lib/brand.js";
import "../styles/onboarding.css";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useSession, Session } from "../lib/session.jsx";
import { can } from "../lib/permissions.js";
import { TenantDB } from "../lib/tenantDb.js";
import { t, LanguageSelect } from "../lib/i18n.jsx";

export const ROLE_LABELS = {
  owner: "Company Admin",
  manager: "Manager",
  supervisor: "Supervisor",
  cashier: "Cashier",
  storekeeper: "Store Keeper",
  sales_rep: "Sales Representative",
  delivery_driver: "Delivery Driver",
  accountant: "Accountant",
  auditor: "Auditor",
  viewer: "Viewer",
};
export const ALL_ROLES = Object.keys(ROLE_LABELS);

const HEADER_COLOR_CACHE_KEY = "rspos.headerColor";
// The old default header colour (dark green) — treated as "not chosen",
// so every screen starts light unless an owner picks a colour on purpose.
const OLD_DEFAULT_HEADER = "#14201d";
const pickHeader = (c) => (c && c.toLowerCase() !== OLD_DEFAULT_HEADER && c.toLowerCase() !== "#ffffff" ? c : "");

/** Picks black or white text so the topbar title/text stays readable
 * against whatever colour the owner picks in Settings. */
function readableTextColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#14201d" : "#ffffff";
}

const NAV_SECTIONS = [
  { label: "Sell", items: [
    { path: "/dashboard", label: "Dashboard", ico: "\u25C9", roles: ["owner","manager","supervisor","storekeeper","sales_rep","delivery_driver","accountant","auditor","viewer"], key: null },
    { path: "/pos", label: "New Sale", ico: "\u{1F6D2}", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "pos" },
    { path: "/held-sales", label: "Held Sales", ico: "\u23F8", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "held-sales" },
    { path: "/order-history", label: "Order History", ico: "\u{1F4DC}", roles: ["owner","manager","supervisor","cashier","sales_rep","accountant","auditor","viewer"], key: "order-history" },
    { path: "/refunds", label: "Refunds", ico: "\u21A9", roles: ["owner","manager","supervisor"], key: "refunds" },
    { path: "/gift-cards", label: "Gift Cards & Credit", ico: "\u{1F381}", roles: ["owner","manager","supervisor","cashier","accountant","auditor"], key: "gift-cards" },
    { path: "/laybys", label: "Layby", ico: "\u{1F4E5}", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "laybys" },
    { path: "/deliveries", label: "Deliveries", ico: "\u{1F69A}", roles: ["owner","manager","supervisor","cashier","delivery_driver"], key: "deliveries" },
    { path: "/quotations", label: "Quotations", ico: "\u{1F4CB}", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "quotations" },
  ]},
  { label: "Operations", items: [
    { path: "/products", label: "Products", ico: "\u{1F6CD}", roles: ["owner","manager","storekeeper","supervisor"], key: "products" },
    { path: "/inventory", label: "Inventory", ico: "\u{1F4E6}", roles: ["owner","manager","storekeeper","supervisor","auditor","viewer"], key: "inventory" },
    { path: "/purchase-orders", label: "Purchase Orders", ico: "\u{1F4E5}", roles: ["owner","manager","storekeeper"], key: "purchase-orders" },
    { path: "/grn", label: "Goods Received (GRN)", ico: "\u{1F4E6}", roles: ["owner","manager","storekeeper","accountant","auditor"], key: "grn" },
    { path: "/supplier-invoices", label: "Supplier Invoices", ico: "\u{1F4E9}", roles: ["owner","manager","accountant"], key: "supplier-invoices" },
    { path: "/purchase-returns", label: "Purchase Returns", ico: "\u21A9", roles: ["owner","manager","storekeeper","accountant"], key: "purchase-returns" },
    { path: "/suppliers", label: "Suppliers", ico: "\u{1F3E2}", roles: ["owner","manager","storekeeper","accountant"], key: "suppliers" },
    { path: "/branches", label: "Branches", ico: "\u{1F4CD}", roles: ["owner","manager"], key: "branches" },
    { path: "/cash-register", label: "Cash Register", ico: "\u{1F4B0}", roles: ["owner","manager","supervisor","cashier","accountant"], key: "cash-register" },
    { path: "/barcode-labels", label: "Barcode Labels", ico: "\u{1F3F7}", roles: ["owner","manager","storekeeper"], key: "barcode-labels" },
  ]},
  { label: "People", items: [
    { path: "/customers", label: "Customers", ico: "\u{1F464}", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "customers" },
    { path: "/attendance", label: "Clock In / Out", ico: "\u23F1", roles: ["owner","manager","supervisor","cashier","sales_rep","storekeeper","delivery_driver","accountant","auditor"], key: "attendance" },
    { path: "/employees", label: "Employees & Access", ico: "\u{1F465}", roles: ["owner","manager"], key: "employees" },
    { path: "/loyalty", label: "Loyalty", ico: "\u2B50", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "loyalty" },
    { path: "/promotions", label: "Promotions", ico: "\u{1F3F7}\uFE0F", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "promotions" },
  ]},
  { label: "Accounting", items: [
    { path: "/invoices", label: "Invoices & Aging", ico: "\u{1F4C4}", roles: ["owner","manager","accountant","auditor"], key: "invoices" },
    { path: "/customer-ledger", label: "Customer Ledger", ico: "\u{1F464}", roles: ["owner","manager","accountant","auditor"], key: "customer-ledger" },
    { path: "/supplier-ledger", label: "Supplier Ledger", ico: "\u{1F3E2}", roles: ["owner","manager","accountant","auditor"], key: "supplier-ledger" },
    { path: "/cash-book", label: "Cash Book", ico: "\u{1F4D8}", roles: ["owner","manager","accountant","auditor"], key: "cash-book" },
    { path: "/petty-cash", label: "Petty Cash", ico: "\u{1F4B0}", roles: ["owner","manager","accountant"], key: "petty-cash" },
    { path: "/expenses", label: "Expenses", ico: "\u{1F4B3}", roles: ["owner","manager","accountant"], key: "expenses" },
    { path: "/einvoice", label: "E-Invoice (LHDN)", ico: "\u{1F9FE}", roles: ["owner","manager","accountant","auditor"], key: "einvoice" },
  ]},
  { label: "Insights", items: [
    { path: "/reports", label: "Reports", ico: "\u{1F4C8}", roles: ["owner","manager","accountant","auditor","viewer"], key: "reports" },
    { path: "/notifications", label: "Notifications", ico: "\u{1F514}", roles: null, key: null },
    { path: "/audit-log", label: "Audit Log", ico: "\u{1F512}", roles: ["owner","manager","auditor"], key: "audit-log" },
  ]},
  { label: "Setup", items: [
    { path: "/settings", label: "Settings", ico: "\u2699", roles: ["owner","manager"], key: "settings" },
    { path: "/hardware", label: "Hardware & Devices", ico: "\u{1F5A8}", roles: ["owner","manager"], key: "hardware" },
    { path: "/backup-restore", label: "Backup & Restore", ico: "\u{1F4BE}", roles: ["owner"], key: "backup" },
  ]},
];

/** Trial / expiry / suspension notice under the top bar. Owners and
 * managers see trial reminders; everyone sees it once selling is affected. */
function SubscriptionBanner({ session }) {
  const company = useCompany(session?.companyId);
  if (!company) return null;
  const st = subscriptionState(company);
  const manager = ["owner", "manager"].includes(session?.role);
  // A renewal bill or a failed card payment: owners get "Pay now".
  const payUrl = /^https:\/\//.test(company.subscription?.payUrl || "") ? company.subscription.payUrl : "";
  if (payUrl && session?.role === "owner" && st.state !== "suspended") {
    return (
      <div className={`sub-banner ${st.canSell ? "" : "bad"}`} role="status">
        <span>{st.message || "Your next payment is due."}</span>
        <a href={payUrl} target="_blank" rel="noopener noreferrer">Pay now</a>
      </div>
    );
  }
  if (!st.message) return null;
  if ((st.state === "trial" || st.state === "active") && !manager) return null;
  const cls = st.state === "expired" || st.state === "suspended" ? "bad" : st.state === "trial" ? "trial" : "";
  return (
    <div className={`sub-banner ${cls}`} role="status">
      <span>{st.message}</span>
      {manager && st.state !== "active" && <Link to="/settings?tab=account">Subscribe / account</Link>}
    </div>
  );
}

function visibleSections(session) {
  const role = session?.role;
  return NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.roles || i.roles.includes(role)) && (!i.key || can(session, i.key))) }))
    .filter((s) => s.items.length);
}

function SyncStrip() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return (
    <div className={`sync-strip ${online ? "" : "offline"}`}>
      <span className="dot"></span>{online ? t("Online") : t("Offline — queued locally")}
    </div>
  );
}

function BranchSwitcher({ session }) {
  const [showSwitch, setShowSwitch] = useState(false);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    Session.resolveMemberships(session.uid)
      .then((memberships) => { if (!cancelled) setShowSwitch(memberships.length > 1); })
      .catch((e) => console.warn("branch switcher: resolveMemberships failed", e));
    return () => { cancelled = true; };
  }, [session?.uid]);
  if (!showSwitch) return null;
  return <Link className="nav-link" to="/company-switch"><span className="ico">&#8646;</span>{t("Switch company")}</Link>;
}

/** Wraps `children` (a route's page content) with the sidebar+topbar
 * chrome. Used by every protected route via <Shell title="...">...</Shell>
 * instead of the original's per-page mountShell(activePath, opts) call. */
export function Shell({ title, children }) {
  const { session } = useSession();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [headerColor, setHeaderColor] = useState(() => pickHeader(localStorage.getItem(HEADER_COLOR_CACHE_KEY)));

  useEffect(() => {
    TenantDB.getDocById("settings", "company").then((cfg) => {
      const color = pickHeader(cfg?.headerColor);
      setHeaderColor(color);
      try { localStorage.setItem(HEADER_COLOR_CACHE_KEY, color); } catch (e) { /* ignore */ }
    }).catch(() => {});
  }, [session?.companyId]);

  // A shop sold with the STSB platform shows its own name and logo (lib/brand.js).
  const company = useCompany(session?.companyId);
  const brand = companyBrand(company);
  useEffect(() => {
    if (!brand.own) return;
    rememberBrand(brand);
    document.title = brand.name;
  }, [brand.own, brand.name, brand.logoUrl, brand.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const role = session?.role;
  const sections = visibleSections(session);
  const topbarStyle = headerColor
    ? { background: headerColor, color: readableTextColor(headerColor) || undefined }
    : undefined;

  async function handleLogout(e) {
    e.preventDefault();
    await Session.signOut();
    navigate("/login");
  }

  return (
    <div className={`shell ${sidebarOpen ? "sidebar-open" : ""}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="mark"><img src={brand.logoUrl} alt={brand.name} onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = "/icons/icon-192.png"; }} /></div>
          <div><div className="name">{brand.name}</div><div className="tag">{brand.own ? "by RsSmart POS" : "RS SMART SOLUTIONS"}</div></div>
        </div>
        {sections.map((s) => (
          <React.Fragment key={s.label}>
            <div className="nav-group">{t(s.label)}</div>
            {s.items.map((i) => (
              <NavLink key={i.path} className="nav-link" to={i.path} onClick={() => setSidebarOpen(false)}>
                <span className="ico" dangerouslySetInnerHTML={{ __html: i.ico }} />{t(i.label)}
              </NavLink>
            ))}
          </React.Fragment>
        ))}
        <div style={{ flex: 1 }}></div>
        <div className="nav-lang"><span className="ico">&#127760;</span><LanguageSelect /></div>
        <BranchSwitcher session={session} />
        <a className="nav-link" href="#" onClick={handleLogout}><span className="ico">&#8617;</span>{t("Log out")}</a>
      </aside>
      <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)}></div>
      <div className="main">
        <div className="topbar" style={topbarStyle}>
          <button className="menu-toggle" type="button" aria-label="Menu" onClick={() => setSidebarOpen((v) => !v)}>&#9776;</button>
          <div className="topbar-title">{t(title || "")}</div>
          <div className="topbar-right">
            <SyncStrip />
            <div className="topbar-user" title={`${session ? (session.name || session.email) : ""} · ${ROLE_LABELS[role] || role || ""} · ${session?.branchName || "No branch"}`}>
              <span className="topbar-user-name">{session ? (session.name || session.email) : ""}</span>
              <span className="topbar-sep"> &middot; </span>
              <span className="badge badge-muted">{ROLE_LABELS[role] || role || ""}</span>
              <span className="topbar-sep topbar-sep-branch"> &middot; </span>
              <span className="topbar-branch">{session?.branchName || t("No branch")}</span>
            </div>
          </div>
        </div>
        <SubscriptionBanner session={session} />
        <div id="shell-content">{children}</div>
      </div>
    </div>
  );
}

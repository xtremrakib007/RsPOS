// shell.js — the sidebar+topbar chrome shared by every protected page.
// Purely presentational: reads Session.get() for display/role-filtering and
// re-renders on Session.onChange (branch switch, company switch). Access
// control itself still lives in each page's own requireAuth({roles:[...]})
// call — this module never gates data, only what's shown in the nav.
import { Session } from "./session.js";
import { Cart } from "../pos/cart.js";
import { can } from "./permissions.js";
import { TenantDB } from "./tenant-db.js";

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

function applyHeaderColor(topbarEl, color) {
  if (!topbarEl) return;
  if (!color) { topbarEl.style.background = ""; topbarEl.style.color = ""; return; }
  topbarEl.style.background = color;
  const textColor = readableTextColor(color);
  if (textColor) topbarEl.style.color = textColor;
}

const NAV_SECTIONS = [
  { label: "Sell", items: [
    { path: "/src/pages/dashboard.html", label: "Dashboard", ico: "&#9673;", roles: ["owner","manager","supervisor","storekeeper","sales_rep","delivery_driver","accountant","auditor","viewer"], key: null },
    { path: "/src/pages/pos.html", label: "New Sale", ico: "&#128722;", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "pos" },
    { path: "/src/pages/held-sales.html", label: "Held Sales", ico: "&#9208;", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "held-sales" },
    { path: "/src/pages/order-history.html", label: "Order History", ico: "&#128220;", roles: ["owner","manager","supervisor","cashier","sales_rep","accountant","auditor","viewer"], key: "order-history" },
    { path: "/src/pages/refunds.html", label: "Refunds", ico: "&#8617;", roles: ["owner","manager","supervisor"], key: "refunds" },
    { path: "/src/pages/quotations.html", label: "Quotations", ico: "&#128203;", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "quotations" },
  ]},
  { label: "Operations", items: [
    { path: "/src/pages/products.html", label: "Products", ico: "&#128717;", roles: ["owner","manager","storekeeper","supervisor"], key: "products" },
    { path: "/src/pages/inventory.html", label: "Inventory", ico: "&#128230;", roles: ["owner","manager","storekeeper","supervisor","auditor","viewer"], key: "inventory" },
    { path: "/src/pages/purchase-orders.html", label: "Purchase Orders", ico: "&#128421;", roles: ["owner","manager","storekeeper"], key: "purchase-orders" },
    { path: "/src/pages/grn.html", label: "Goods Received (GRN)", ico: "&#128230;", roles: ["owner","manager","storekeeper","accountant","auditor"], key: "grn" },
    { path: "/src/pages/supplier-invoices.html", label: "Supplier Invoices", ico: "&#128441;", roles: ["owner","manager","accountant"], key: "supplier-invoices" },
    { path: "/src/pages/purchase-returns.html", label: "Purchase Returns", ico: "&#8617;", roles: ["owner","manager","storekeeper","accountant"], key: "purchase-returns" },
    { path: "/src/pages/suppliers.html", label: "Suppliers", ico: "&#127970;", roles: ["owner","manager","storekeeper","accountant"], key: "suppliers" },
    { path: "/src/pages/branches.html", label: "Branches", ico: "&#128205;", roles: ["owner","manager"], key: "branches" },
    { path: "/src/pages/cash-register.html", label: "Cash Register", ico: "&#128176;", roles: ["owner","manager","supervisor","cashier","accountant"], key: "cash-register" },
    { path: "/src/pages/barcode-labels.html", label: "Barcode Labels", ico: "&#127991;", roles: ["owner","manager","storekeeper"], key: "barcode-labels" },
  ]},
  { label: "People", items: [
    { path: "/src/pages/customers.html", label: "Customers", ico: "&#128100;", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "customers" },
    { path: "/src/pages/employees.html", label: "Employees & Access", ico: "&#128101;", roles: ["owner","manager"], key: "employees" },
    { path: "/src/pages/loyalty.html", label: "Loyalty", ico: "&#11088;", roles: ["owner","manager","supervisor","cashier","sales_rep"], key: "loyalty" },
  ]},
  { label: "Accounting", items: [
    { path: "/src/pages/customer-ledger.html", label: "Customer Ledger", ico: "&#128100;", roles: ["owner","manager","accountant","auditor"], key: "customer-ledger" },
    { path: "/src/pages/supplier-ledger.html", label: "Supplier Ledger", ico: "&#127970;", roles: ["owner","manager","accountant","auditor"], key: "supplier-ledger" },
    { path: "/src/pages/cash-book.html", label: "Cash Book", ico: "&#128218;", roles: ["owner","manager","accountant","auditor"], key: "cash-book" },
    { path: "/src/pages/petty-cash.html", label: "Petty Cash", ico: "&#128176;", roles: ["owner","manager","accountant"], key: "petty-cash" },
    { path: "/src/pages/expenses.html", label: "Expenses", ico: "&#128179;", roles: ["owner","manager","accountant"], key: "expenses" },
  ]},
  { label: "Insights", items: [
    { path: "/src/pages/reports.html", label: "Reports", ico: "&#128200;", roles: ["owner","manager","accountant","auditor","viewer"], key: "reports" },
    { path: "/src/pages/notifications.html", label: "Notifications", ico: "&#128276;", roles: null, key: null },
    { path: "/src/pages/audit-log.html", label: "Audit Log", ico: "&#128274;", roles: ["owner","manager","auditor"], key: "audit-log" },
  ]},
  { label: "Setup", items: [
    { path: "/src/pages/settings.html", label: "Settings", ico: "&#9881;", roles: ["owner","manager"], key: "settings" },
    { path: "/src/pages/backup-restore.html", label: "Backup & Restore", ico: "&#128190;", roles: ["owner"], key: "backup" },
  ]},
];

function visibleSections(session) {
  const role = session?.role;
  return NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.roles || i.roles.includes(role)) && (!i.key || can(session, i.key))) }))
    .filter((s) => s.items.length);
}

function renderSyncStrip(root) {
  const strip = root.querySelector("#sync-strip");
  if (!strip) return;
  const online = navigator.onLine;
  strip.className = `sync-strip ${online ? "" : "offline"}`;
  strip.innerHTML = `<span class="dot"></span>${online ? "Online" : "Offline — queued locally"}`;
}

/** Wraps whatever is currently inside #shell-root (the page's own static
 * markup) with the sidebar+topbar chrome, in place. Call once, near the top
 * of each protected page's init(), after (or alongside) requireAuth(). */
export function mountShell(activePath, opts = {}) {
  const mount = document.getElementById("shell-root");
  if (!mount) return; // page opted out of the shell (e.g. a print view)
  const session = Session.get();
  const role = session?.role;

  // MOVE the page's existing DOM nodes into a holder rather than reading
  // them out as an HTML string and reassigning mount.innerHTML — that used
  // to destroy every element in the page's static markup and reparse brand
  // new ones in their place. Every page module grabs its buttons/tables via
  // document.getElementById(...) and binds click handlers to them BEFORE
  // calling mountShell() (inside its own init(), earlier in the same
  // function). Rebuilding via innerHTML left those handlers attached to the
  // now-detached old elements while the visible ones were silent
  // impostors — e.g. Add product / Add branch / Add supplier / the various
  // Export buttons across the app all stopped responding to clicks because
  // of exactly this. Moving nodes (not re-serializing + reparsing) keeps
  // every already-bound listener attached to the elements actually on
  // screen. This also avoids re-parsing potentially large chunks of markup
  // on every navigation, which was itself unnecessary work on every page
  // load.
  const contentHolder = document.createElement("div");
  contentHolder.id = "shell-content";
  while (mount.firstChild) contentHolder.appendChild(mount.firstChild);

  const sections = visibleSections(session).map((s) => `
    <div class="nav-group">${s.label}</div>
    ${s.items.map((i) => `<a class="nav-link ${activePath === i.path ? "active" : ""}" href="${i.path}"><span class="ico">${i.ico}</span>${i.label}</a>`).join("")}
  `).join("");

  const frame = document.createElement("div");
  frame.className = "shell";
  frame.innerHTML = `
    <aside class="sidebar">
      <div class="sidebar-brand"><div class="mark"><img src="/public/icons/icon-192.png" alt="RsSmart POS" /></div><div><div class="name">RsSmart POS</div><div class="tag">Smart POS</div></div></div>
      ${sections}
      <div style="flex:1"></div>
      <div id="branch-switcher"></div>
      <a class="nav-link" href="#" id="logout-link"><span class="ico">&#8617;</span>Log out</a>
    </aside>
    <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
    <div class="main">
      <div class="topbar">
        <button class="menu-toggle" id="menu-toggle" type="button" aria-label="Menu">&#9776;</button>
        <div class="topbar-title">${opts.title || ""}</div>
        <div style="display:flex;align-items:center;gap:14px">
          <div class="sync-strip" id="sync-strip"></div>
          <div style="font-size:12px;color:var(--ink-soft)">${session ? (session.name || session.email) : ""} &middot; <span class="badge badge-muted">${ROLE_LABELS[role] || role || ""}</span> &middot; ${session?.branchName || "No branch"}</div>
        </div>
      </div>
    </div>`;
  frame.querySelector(".main").appendChild(contentHolder);
  mount.innerHTML = "";
  mount.appendChild(frame);

  // Off-canvas sidebar on narrow screens: opens via the hamburger, and
  // closes itself on any nav click or backdrop tap rather than staying open
  // and covering the page after the user has already made their choice.
  const menuToggle = frame.querySelector("#menu-toggle");
  const backdrop = frame.querySelector("#sidebar-backdrop");
  const closeSidebar = () => frame.classList.remove("sidebar-open");
  menuToggle.addEventListener("click", () => frame.classList.toggle("sidebar-open"));
  backdrop.addEventListener("click", closeSidebar);
  frame.querySelectorAll(".sidebar .nav-link").forEach((link) => link.addEventListener("click", closeSidebar));

  // Header colour: paint the last-known value instantly (no flash of the
  // default colour while Firestore replies), then refresh from the tenant's
  // saved setting and re-cache it for next load.
  const topbarEl = frame.querySelector(".topbar");
  applyHeaderColor(topbarEl, localStorage.getItem(HEADER_COLOR_CACHE_KEY));
  TenantDB.getDocById("settings", "company").then((cfg) => {
    const color = cfg?.headerColor || "";
    applyHeaderColor(topbarEl, color);
    try { localStorage.setItem(HEADER_COLOR_CACHE_KEY, color); } catch (e) { /* ignore */ }
  }).catch(() => {});

  renderSyncStrip(mount);
  window.addEventListener("online", () => renderSyncStrip(mount));
  window.addEventListener("offline", () => renderSyncStrip(mount));

  mount.querySelector("#logout-link").addEventListener("click", async (e) => {
    e.preventDefault();
    await Session.signOut();
    Cart.clear();
    location.href = "/src/pages/login.html";
  });

  renderBranchSwitcher(mount, session);
}

async function renderBranchSwitcher(mount, session) {
  const el = mount.querySelector("#branch-switcher");
  if (!el || !session) return;
  try {
    const memberships = await Session.resolveMemberships(session.uid);
    if (memberships.length > 1) {
      el.innerHTML = `<a class="nav-link" href="/src/pages/company-switch.html"><span class="ico">&#8646;</span>Switch company</a>`;
    }
  } catch (e) {
    // Non-fatal — the switcher is a convenience, not a blocking dependency.
    console.warn("branch switcher: resolveMemberships failed", e);
  }
}

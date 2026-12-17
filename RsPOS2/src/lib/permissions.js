// permissions.js — the "which pages/features can this person see" layer.
//
// Ported verbatim from src/js/core/permissions.js — this module is pure
// logic (no DOM access), so the conversion to JSX changes nothing here.
//
// This is deliberately layered ON TOP of, not instead of, the role-based
// Firestore security rules. A role's entry in ROLE_BASELINE below is the
// ceiling — the most that role could ever be granted, matching exactly what
// firestore.rules already allows that role to do. A company admin can use
// the Role Permissions settings tab (or per-user overrides on a specific
// person) to switch individual pages OFF below that ceiling, but never ON
// beyond it — so this system can only narrow access, never grant anything
// Firestore itself wouldn't already allow. That's what makes it safe to
// enforce purely client-side (nav hiding + route redirect) without a
// matching rules rewrite: the worst a bug here can do is show/hide a page,
// never let someone write data their role's Firestore rules disallow.
//
// Three layers, merged in order (each layer can only turn OFF a key the
// previous layer had ON — see mergePermissions):
//   1. ROLE_BASELINE[role]      — hardcoded ceiling, ships with the app
//   2. companies/{id}/rolePermissions/{role} doc — admin's per-role default
//   3. members/{uid}.permissionOverrides       — admin's per-user override

export const PAGE_KEYS = [
  "pos", "held-sales", "order-history", "refunds", "gift-cards", "laybys", "quotations", "deliveries",
  "products", "inventory", "purchase-orders", "grn", "suppliers", "supplier-invoices", "purchase-returns", "branches", "cash-register", "barcode-labels",
  "customers", "attendance", "employees", "loyalty", "promotions",
  "reports", "audit-log",
  "invoices", "customer-ledger", "supplier-ledger", "cash-book", "petty-cash", "expenses", "einvoice",
  "settings", "hardware", "backup",
];

export const PAGE_LABELS = {
  "pos": "New Sale",
  "held-sales": "Held Sales",
  "order-history": "Order History",
  "refunds": "Refunds",
  "gift-cards": "Gift Cards & Credit",
  "laybys": "Layby",
  "attendance": "Clock In / Out",
  "quotations": "Quotations",
  "deliveries": "Deliveries",
  "products": "Products",
  "inventory": "Inventory",
  "purchase-orders": "Purchase Orders",
  "grn": "Goods Received (GRN)",
  "suppliers": "Suppliers",
  "supplier-invoices": "Supplier Invoices",
  "purchase-returns": "Purchase Returns",
  "branches": "Branches",
  "cash-register": "Cash Register",
  "barcode-labels": "Barcode Labels",
  "customers": "Customers",
  "employees": "Employees & Access",
  "loyalty": "Loyalty",
  "promotions": "Promotions",
  "reports": "Reports",
  "audit-log": "Audit Log",
  "invoices": "Invoices & Aging",
  "customer-ledger": "Customer Ledger",
  "supplier-ledger": "Supplier Ledger",
  "cash-book": "Cash Book",
  "petty-cash": "Petty Cash",
  "expenses": "Expenses",
  "einvoice": "E-Invoice (LHDN)",
  "settings": "Settings",
  "hardware": "Hardware & Devices",
  "backup": "Backup & Restore",
};

// Mirrors the roles arrays in Shell.jsx / RequireAuth calls — i.e. exactly
// what each role can already reach today, before any admin customization.
// Owner isn't listed here — an owner always has every page, full stop, so
// they can never accidentally lock themselves out.
const ROLE_BASELINE = {
  manager: ["pos", "held-sales", "order-history", "refunds", "quotations", "deliveries", "products", "inventory", "purchase-orders", "grn", "suppliers", "supplier-invoices", "purchase-returns", "branches", "cash-register", "barcode-labels", "customers", "employees", "loyalty", "promotions", "reports", "audit-log", "invoices", "customer-ledger", "supplier-ledger", "cash-book", "petty-cash", "expenses", "einvoice", "settings", "hardware", "gift-cards", "laybys", "attendance"],
  supervisor: ["pos", "held-sales", "order-history", "refunds", "quotations", "deliveries", "products", "inventory", "cash-register", "customers", "loyalty", "promotions", "gift-cards", "laybys", "attendance"],
  cashier: ["pos", "held-sales", "order-history", "quotations", "deliveries", "cash-register", "customers", "loyalty", "promotions", "gift-cards", "laybys", "attendance"],
  sales_rep: ["pos", "held-sales", "order-history", "quotations", "customers", "loyalty", "promotions", "laybys", "attendance"],
  storekeeper: ["products", "inventory", "purchase-orders", "grn", "suppliers", "purchase-returns", "barcode-labels", "attendance"],
  accountant: ["order-history", "suppliers", "supplier-invoices", "grn", "cash-register", "reports", "invoices", "customer-ledger", "supplier-ledger", "cash-book", "petty-cash", "expenses", "einvoice", "gift-cards", "attendance"],
  auditor: ["order-history", "inventory", "reports", "audit-log", "grn", "supplier-invoices", "purchase-returns", "invoices", "customer-ledger", "supplier-ledger", "cash-book", "petty-cash", "expenses", "einvoice", "gift-cards", "attendance"],
  viewer: ["order-history", "inventory", "reports"],
  delivery_driver: ["deliveries", "attendance"],
};

function baselineFor(role) {
  if (role === "owner") return [...PAGE_KEYS];
  return ROLE_BASELINE[role] || [];
}

/** True/false map for every PAGE_KEYS entry, given a role, the company's
 * rolePermissions doc for that role (may be undefined), and a member's own
 * permissionOverrides (may be undefined). */
export function mergePermissions(role, rolePermDoc, overrides) {
  const baseline = new Set(baselineFor(role));
  const result = {};
  for (const key of PAGE_KEYS) {
    let allowed = role === "owner" ? true : baseline.has(key);
    if (role !== "owner" && rolePermDoc && Object.prototype.hasOwnProperty.call(rolePermDoc, key)) {
      allowed = allowed && !!rolePermDoc[key];
    }
    if (role !== "owner" && overrides && Object.prototype.hasOwnProperty.call(overrides, key)) {
      allowed = allowed && !!overrides[key];
    }
    result[key] = allowed;
  }
  return result;
}

/** Convenience check against a Session object (expects session.permissions
 * to already be the merged map — computed once in session.jsx). */
export function can(session, pageKey) {
  if (!session) return false;
  if (session.role === "owner") return true;
  return !!session.permissions?.[pageKey];
}

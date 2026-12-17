// App.jsx — the full route table for RsPos, mirroring the original's
// src/pages/*.html one-page-per-file structure as one route per page.
// Every page is now a fully ported real JSX component (see
// CONVERSION_STATUS.md for the phase history) — each wraps itself in
// RequireAuth/RequireSuperAdmin with the same roles/page permission gates
// the original enforced via requireAuth({roles, page}) in each page's
// entry script, so this file just wires up the route table.
//
// Pages are lazy-loaded (React.lazy + Suspense) instead of imported
// eagerly. With ~35 pages all statically imported, Vite was bundling
// everything (POS, reports, purchasing, hardware config, etc.) into one
// >1MB JS chunk that every visitor downloads before they can even see the
// login screen. Splitting per-route means a cashier who only ever opens
// /pos never pays for the Reports or Purchase Orders code.
import React, { Suspense, lazy } from "react";
import { Routes, Route, Navigate } from "react-router-dom";

import { SessionProvider } from "./lib/session.jsx";
import { ToastProvider } from "./lib/ui.jsx";

const Login = lazy(() => import("./pages/Login.jsx"));
const Sso = lazy(() => import("./pages/Sso.jsx"));
const EInvoiceRequest = lazy(() => import("./pages/EInvoiceRequest.jsx"));
const CustomerDisplay = lazy(() => import("./pages/CustomerDisplay.jsx"));
const SignUp = lazy(() => import("./pages/SignUp.jsx"));
const Setup = lazy(() => import("./pages/Setup.jsx"));
const Terms = lazy(() => import("./pages/Legal.jsx").then((m) => ({ default: m.Terms })));
const Privacy = lazy(() => import("./pages/Legal.jsx").then((m) => ({ default: m.Privacy })));
const EInvoice = lazy(() => import("./pages/EInvoice.jsx"));
const PasswordReset = lazy(() => import("./pages/PasswordReset.jsx"));
const AccessDenied = lazy(() => import("./pages/AccessDenied.jsx"));
const CompanySwitch = lazy(() => import("./pages/CompanySwitch.jsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const Pos = lazy(() => import("./pages/Pos.jsx"));
const HeldSales = lazy(() => import("./pages/HeldSales.jsx"));
const GiftCards = lazy(() => import("./pages/GiftCards.jsx"));
const Laybys = lazy(() => import("./pages/Laybys.jsx"));
const Attendance = lazy(() => import("./pages/Attendance.jsx"));
const OrderHistory = lazy(() => import("./pages/OrderHistory.jsx"));
const Refunds = lazy(() => import("./pages/Refunds.jsx"));
const Suppliers = lazy(() => import("./pages/Suppliers.jsx"));
const Inventory = lazy(() => import("./pages/Inventory.jsx"));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders.jsx"));
const Grn = lazy(() => import("./pages/Grn.jsx"));
const SupplierInvoices = lazy(() => import("./pages/SupplierInvoices.jsx"));
const PurchaseReturns = lazy(() => import("./pages/PurchaseReturns.jsx"));
const CustomerLedger = lazy(() => import("./pages/CustomerLedger.jsx"));
const Invoices = lazy(() => import("./pages/Invoices.jsx"));
const Deliveries = lazy(() => import("./pages/Deliveries.jsx"));
const SupplierLedger = lazy(() => import("./pages/SupplierLedger.jsx"));
const CashBook = lazy(() => import("./pages/CashBook.jsx"));
const PettyCash = lazy(() => import("./pages/PettyCash.jsx"));
const Expenses = lazy(() => import("./pages/Expenses.jsx"));
const Quotations = lazy(() => import("./pages/Quotations.jsx"));
const Branches = lazy(() => import("./pages/Branches.jsx"));
const CashRegister = lazy(() => import("./pages/CashRegister.jsx"));
const BarcodeLabels = lazy(() => import("./pages/BarcodeLabels.jsx"));
const Customers = lazy(() => import("./pages/Customers.jsx"));
const Employees = lazy(() => import("./pages/Employees.jsx"));
const Loyalty = lazy(() => import("./pages/Loyalty.jsx"));
const Promotions = lazy(() => import("./pages/Promotions.jsx"));
const Reports = lazy(() => import("./pages/Reports.jsx"));
const Notifications = lazy(() => import("./pages/Notifications.jsx"));
const AuditLog = lazy(() => import("./pages/AuditLog.jsx"));
const Settings = lazy(() => import("./pages/Settings.jsx"));
const Hardware = lazy(() => import("./pages/Hardware.jsx"));
const BackupRestore = lazy(() => import("./pages/BackupRestore.jsx"));
const Products = lazy(() => import("./pages/Products.jsx"));
const Superadmin = lazy(() => import("./pages/Superadmin.jsx"));
const CrashLogs = lazy(() => import("./pages/CrashLogs.jsx"));
const SuperadminCompanies = lazy(() => import("./pages/SuperadminCompanies.jsx"));

function RouteFallback() {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "40vh", color: "#888" }}>
      Loading…
    </div>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/login" element={<Login />} />
            <Route path="/sso" element={<Sso />} />
            <Route path="/e-invoice" element={<EInvoiceRequest />} />
            <Route path="/customer-display" element={<CustomerDisplay />} />
            <Route path="/signup" element={<SignUp />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/password-reset" element={<PasswordReset />} />
            <Route path="/access-denied" element={<AccessDenied />} />
            <Route path="/company-switch" element={<CompanySwitch />} />
            <Route path="/dashboard" element={<Dashboard />} />

            {/* Sell */}
            <Route path="/pos" element={<Pos />} />
            {/* Checkout is now inline on /pos (CheckoutModal.jsx) — redirect
                anyone with the old route bookmarked instead of 404ing. */}
            <Route path="/checkout" element={<Navigate to="/pos" replace />} />
            <Route path="/held-sales" element={<HeldSales />} />
            <Route path="/gift-cards" element={<GiftCards />} />
            <Route path="/laybys" element={<Laybys />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/order-history" element={<OrderHistory />} />
            <Route path="/refunds" element={<Refunds />} />
            <Route path="/quotations" element={<Quotations />} />
            <Route path="/deliveries" element={<Deliveries />} />

            {/* Operations */}
            <Route path="/products" element={<Products />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/purchase-orders" element={<PurchaseOrders />} />
            <Route path="/grn" element={<Grn />} />
            <Route path="/supplier-invoices" element={<SupplierInvoices />} />
            <Route path="/purchase-returns" element={<PurchaseReturns />} />
            <Route path="/suppliers" element={<Suppliers />} />
            <Route path="/branches" element={<Branches />} />
            <Route path="/cash-register" element={<CashRegister />} />
            <Route path="/barcode-labels" element={<BarcodeLabels />} />

            {/* People */}
            <Route path="/customers" element={<Customers />} />
            <Route path="/employees" element={<Employees />} />
            <Route path="/loyalty" element={<Loyalty />} />
            <Route path="/promotions" element={<Promotions />} />

            {/* Accounting */}
            <Route path="/customer-ledger" element={<CustomerLedger />} />
            <Route path="/invoices" element={<Invoices />} />
            <Route path="/supplier-ledger" element={<SupplierLedger />} />
            <Route path="/cash-book" element={<CashBook />} />
            <Route path="/petty-cash" element={<PettyCash />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/einvoice" element={<EInvoice />} />

            {/* Insights */}
            <Route path="/reports" element={<Reports />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/audit-log" element={<AuditLog />} />

            {/* Setup */}
            <Route path="/settings" element={<Settings />} />
            <Route path="/hardware" element={<Hardware />} />
            <Route path="/backup-restore" element={<BackupRestore />} />

            {/* Superadmin console — separate guard, not a company member */}
            <Route path="/superadmin" element={<Superadmin />} />
            <Route path="/superadmin/crash-logs" element={<CrashLogs />} />
            <Route path="/superadmin/companies" element={<SuperadminCompanies />} />

            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </SessionProvider>
  );
}

// SuperadminShell.jsx — lightweight chrome shared by the superadmin
// console's pages. Deliberately NOT the company Shell (Shell.jsx) —
// that component reads useSession() for a company/branch/role, and a
// superadmin has none of those (see RequireSuperAdmin's comment on why it
// checks superAdmins/{uid} directly instead of going through the normal
// session machinery). This is just a title bar + two-tab nav + sign out.
import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { auth } from "../firebase.js";

const TABS = [
  { path: "/superadmin", label: "Create company" },
  { path: "/superadmin/companies", label: "Companies & plans" },
  { path: "/superadmin/crash-logs", label: "Crash Logs" },
];

export function SuperadminShell({ title, children }) {
  const location = useLocation();
  const navigate = useNavigate();

  async function handleLogout() {
    await signOut(auth);
    navigate("/login", { replace: true });
  }

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <div className="topbar" style={{ position: "static" }}>
        <div className="topbar-title">RsSmart POS &middot; Superadmin console{title ? ` — ${title}` : ""}</div>
        <nav style={{ display: "flex", gap: 4 }}>
          {TABS.map((t) => (
            <Link
              key={t.path}
              to={t.path}
              className="btn-sm"
              style={{
                textDecoration: "none",
                background: location.pathname === t.path ? "var(--teal)" : "transparent",
                color: location.pathname === t.path ? "#fff" : "inherit",
                border: "1px solid var(--line)",
                borderRadius: "var(--radius)",
                padding: "5px 10px",
              }}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div style={{ flex: 1 }} />
        <a href="#" style={{ fontSize: 13, color: "var(--ink-soft)" }} onClick={(e) => { e.preventDefault(); handleLogout(); }}>Log out</a>
      </div>
      <div className="content">{children}</div>
    </div>
  );
}

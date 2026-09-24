// AccessDenied.jsx — ported from src/pages/access-denied.html.
import React from "react";
import { Link } from "react-router-dom";

export default function AccessDenied() {
  return (
    <div className="auth-shell">
      <div className="auth-card">
        <h1>Access denied</h1>
        <p>Your role doesn't have permission to view this page.</p>
        <Link to="/dashboard">&larr; Back to dashboard</Link>
      </div>
    </div>
  );
}

// ComingSoon.jsx — placeholder for feature modules not yet ported to JSX.
// Rendered through the same RequireAuth + Shell chrome real pages use, so
// nav, role gating, and layout are already correct; only the page body
// itself is a stand-in. See CONVERSION_STATUS.md for the phase plan — swap
// each route's element in App.jsx for the real component as it lands.
import React from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";

export default function ComingSoon({ title, roles, page }) {
  return (
    <RequireAuth roles={roles} page={page}>
      <Shell title={title}>
        <div className="content">
          <div className="card">
            <h1>{title}</h1>
            <p className="hint">This module hasn't been ported to the React/JSX rebuild yet — it's on the conversion roadmap in CONVERSION_STATUS.md.</p>
          </div>
        </div>
      </Shell>
    </RequireAuth>
  );
}

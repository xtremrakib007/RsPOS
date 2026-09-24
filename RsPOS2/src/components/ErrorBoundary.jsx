// ErrorBoundary.jsx — catches errors thrown during render/lifecycle in the
// component tree below it. window.onerror does NOT see these (React
// intercepts them before they become uncaught exceptions), so without
// this, a render crash would just show a blank white screen with nothing
// in crashLogs to explain why. Class component because componentDidCatch
// has no Hook equivalent.
import React from "react";
import { logCrash } from "../lib/crashReporter.js";

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    logCrash({
      message: error?.message || String(error),
      stack: error?.stack,
      componentStack: info?.componentStack,
      source: "react-error-boundary",
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "60vh", padding: 24, textAlign: "center", gap: 12 }}>
          <h2 style={{ margin: 0 }}>Something went wrong</h2>
          <p className="hint" style={{ maxWidth: 420 }}>
            The app hit an unexpected error and this screen couldn&apos;t continue. It&apos;s been reported. Reloading usually fixes it.
          </p>
          <button className="btn-primary" type="button" onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

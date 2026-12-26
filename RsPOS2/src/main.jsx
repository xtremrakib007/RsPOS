// Fonts ship with the app (no CDN): they load offline and look the same on every till.
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./styles/tokens.css";
import "./styles/base.css";

const rootEl = document.getElementById("root");

/** Shown instead of a blank page when the app can't even start — most
 * often a build made without a .env (missing Firebase config). Plain DOM,
 * since React itself may be what failed to load. */
function showStartupError(err) {
  console.error("RsSmart POS failed to start", err);
  const message = String(err?.message || err || "Unknown error");
  const missingConfig = /Missing Firebase config/i.test(message);
  rootEl.innerHTML = `
    <div style="max-width:520px;margin:48px auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.5;color:#1b2420">
      <h1 style="font-size:22px;margin:0 0 12px">RsSmart POS couldn't start</h1>
      ${missingConfig
        ? `<p>This copy of the app was built without its Firebase settings.</p>
           <p>In the <code>RsPOS2</code> folder, copy <code>.env.example</code> to <code>.env</code>, fill in the values from
           Firebase console → Project settings → General → Your apps → Web app, then run <code>npm run build</code> and deploy again.</p>`
        : `<p>Something went wrong while loading the app. Try reloading the page; if it keeps happening, send this message to your administrator:</p>`}
      <pre style="white-space:pre-wrap;background:#f1f3f2;border:1px solid #d5dbd8;border-radius:8px;padding:12px;font-size:12px"></pre>
      <button type="button" style="margin-top:12px;padding:10px 16px;border-radius:8px;border:1px solid #0f6e5c;background:#0f6e5c;color:#fff;font-size:15px" onclick="location.reload()">Reload</button>
    </div>`;
  rootEl.querySelector("pre").textContent = message;
}

// Load the app dynamically so an error while its modules initialise (for
// example firebase.js refusing to start without config) shows a readable
// message on screen instead of leaving the page blank.
Promise.all([
  import("react"),
  import("react-dom/client"),
  import("react-router-dom"),
  import("./App.jsx"),
  import("./components/ErrorBoundary.jsx"),
  import("./lib/crashReporter.js"),
  import("./lib/i18n.jsx"),
  import("./lib/domTranslate.js"),
]).then(([React, ReactDOM, { BrowserRouter }, { default: App }, { ErrorBoundary }, { installCrashReporter }, { currentDictionary }, { startDomTranslation }]) => {
  installCrashReporter();
  // Bahasa Melayu / 中文: translate the back-office screens' labels too.
  const dict = currentDictionary();
  if (dict) startDomTranslation(dict, rootEl);
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ErrorBoundary>
    </React.StrictMode>
  );
}).catch(showStartupError);

// Offline app shell (public/service-worker.js). Production builds only —
// in dev it would cache modules Vite serves fresh on every edit.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch((e) => console.warn("Service worker registration failed", e));
  });
}

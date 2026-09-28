import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Writes /precache-manifest.json — every file in the build — so the service
// worker (public/service-worker.js) can cache the whole app on install and
// run it with no connection, including pages never opened before.
function precacheManifest() {
  return {
    name: "rspos-precache-manifest",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => !f.endsWith(".map") && f !== "index.html")
        .map((f) => "/" + f);
      this.emitFile({ type: "asset", fileName: "precache-manifest.json", source: JSON.stringify(files) });
    },
  };
}

// RsPos was originally a no-bundler, ES-module app served straight off
// static hosting (see _redirects — SPA fallback for a router). Vite keeps
// that same "no backend, deploy the dist folder anywhere" deployment model
// while giving us JSX + npm packages.
export default defineConfig({
  plugins: [react(), precacheManifest()],
  server: { port: 5173 },
  build: {
    // vendor-firebase (auth + firestore w/ offline persistence + storage,
    // already using firebase's tree-shaken modular imports) is ~590kB raw
    // / ~140kB gzipped on its own — that's the real floor for those three
    // SDKs, not something further code-splitting reduces. It's isolated
    // into its own chunk (see manualChunks below) so it's fetched once and
    // cached across deploys rather than re-downloaded with every app-code
    // change. Raised past Vite's default 500kB so this expected chunk
    // doesn't produce a permanent build warning that would drown out a
    // real regression (e.g. an app chunk unexpectedly ballooning).
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        // Every route already code-splits on its own (see App.jsx's
        // React.lazy()), but they all shared one big vendor bundle
        // (react + react-router-dom + the full firebase SDK) that every
        // visitor downloaded regardless of which page they landed on.
        // Splitting those out into their own chunks means they're each
        // cached independently and only re-downloaded when that specific
        // dependency changes, not on every app deploy.
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-firebase": ["firebase/app", "firebase/auth", "firebase/firestore", "firebase/storage"],
        },
      },
    },
  },
});

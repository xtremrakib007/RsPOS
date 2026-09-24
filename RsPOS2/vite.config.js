import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// RsPos was originally a no-bundler, ES-module app served straight off
// static hosting (see _redirects — SPA fallback for a router). Vite keeps
// that same "no backend, deploy the dist folder anywhere" deployment model
// while giving us JSX + npm packages.
export default defineConfig({
  plugins: [react()],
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

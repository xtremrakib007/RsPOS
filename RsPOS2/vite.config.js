import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import JavaScriptObfuscator from "javascript-obfuscator";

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

// Production builds are obfuscated so the app's own code isn't readable in
// the browser's developer tools (no source maps are published either).
// Only RsPos's own chunks are processed — the React / Firebase library
// chunks are public open-source code, and obfuscating them would only make
// the app slower. Settings favour a working, fast till over maximum
// scrambling: identifiers renamed, strings moved into an encoded table,
// no control-flow flattening or self-defending code (both slow down and
// can break a POS on low-end Android tablets).
function obfuscateAppCode() {
  return {
    name: "rspos-obfuscate",
    apply: "build",
    enforce: "post",
    // Runs on the files as they are written, after Rollup has filled in the
    // hashed file names and Vite has replaced its __VITE_PRELOAD__ markers
    // with each lazy page's CSS/JS list. Obfuscating any earlier (e.g. in
    // generateBundle, which can run before Vite's) hides those markers in
    // the encoded string table: pages then load without their stylesheets
    // (the POS screen lost its whole layout in production).
    writeBundle(options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || chunk.fileName.includes("vendor-")) continue;
        const code = JavaScriptObfuscator.obfuscate(chunk.code, {
        compact: true,
        target: "browser",
        sourceMap: false,
        identifierNamesGenerator: "hexadecimal",
        renameGlobals: false,
        stringArray: true,
        stringArrayThreshold: 1,
        stringArrayEncoding: ["base64"],
        stringArrayRotate: true,
        stringArrayShuffle: true,
        splitStrings: false,
        controlFlowFlattening: false,
        deadCodeInjection: false,
        selfDefending: false,
        debugProtection: false,
        transformObjectKeys: false,
        unicodeEscapeSequence: false,
        numbersToExpressions: false,
      }).getObfuscatedCode();
        fs.writeFileSync(path.join(options.dir, chunk.fileName), code);
      }
    },
  };
}

// RsPos was originally a no-bundler, ES-module app served straight off
// static hosting (see _redirects — SPA fallback for a router). Vite keeps
// that same "no backend, deploy the dist folder anywhere" deployment model
// while giving us JSX + npm packages.
export default defineConfig(({ command }) => ({
  plugins: [react(), precacheManifest(), obfuscateAppCode()],
  server: { port: 5173 },
  // Production: no debugger statements, no console.log/info/debug noise,
  // no licence/comments left in the output. console.warn/error stay (the
  // crash reporter and support rely on them).
  esbuild: command === "build"
    ? { drop: ["debugger"], pure: ["console.log", "console.info", "console.debug"], legalComments: "none" }
    : {},
  build: {
    sourcemap: false,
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
}));

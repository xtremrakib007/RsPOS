import { chromium } from "playwright-core";
// The app under test: `npm run test:e2e` starts Vite on this port against
// the Firebase emulators (see tests/run.sh).
export const BASE = process.env.RSPOS_TEST_BASE || "http://127.0.0.1:5199";
// Playwright's own Chromium (PLAYWRIGHT_BROWSERS_PATH / `npx playwright install
// chromium`), or a specific one via CHROMIUM_PATH.
export const launchOpts = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
export async function launch(opts = {}) {
  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1366, height: 900 }, ...(opts.context || {}) });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/fonts\.googleapis|ERR_CERT|WebSocket|Failed to load resource/.test(m.text())) errors.push("console: " + m.text().slice(0, 300)); });
  return { browser, context, page, errors };
}
export async function login(page, username, password) {
  await page.goto(BASE + "/login");
  await page.fill("#li-username", username);
  await page.fill("#li-password", password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

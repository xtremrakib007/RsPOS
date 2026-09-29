import { launch, login, BASE } from "./lib.mjs";
import fs from "fs";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 200) : ""}`);
const { browser, page, errors } = await launch({ context: { acceptDownloads: true } });
await login(page, "owner1", "Passw0rd!");
// Product create
await page.goto(BASE + "/products"); await page.waitForTimeout(1500);
await page.getByRole("button", { name: "+ Add product" }).click(); await page.waitForTimeout(600);
const m = page.locator(".modal");
await m.locator(".field", { hasText: "Name" }).first().locator("input").fill("Teh Tarik Sachet");
await m.locator(".field", { hasText: "Selling price" }).locator("input").fill("1.20");
await m.getByRole("button", { name: /Create product/ }).click(); await page.waitForTimeout(2000);
out("owner adds a product", /Teh Tarik Sachet/.test(await page.locator("body").innerText()) && !(await page.locator(".modal").count()));
// Settings save (opening float target)
await page.goto(BASE + "/settings"); await page.waitForTimeout(1500);
await page.locator(".field", { hasText: "Opening float target" }).locator("input").fill("300");
await page.getByRole("button", { name: "Save changes" }).click(); await page.waitForTimeout(1500);
out("settings save", /saved|updated/i.test(await page.locator("body").innerText()));
// Backup export
await page.goto(BASE + "/backup-restore"); await page.waitForTimeout(1500);
const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }).catch(() => null), page.locator("button.btn-primary.btn-block").first().click()]);
let ok = false, info = "";
if (dl) { const p = await dl.path(); const j = JSON.parse(fs.readFileSync(p, "utf8")); const cols = Object.keys(j.collections || j); info = `${cols.length} collections`; ok = cols.length > 5; }
out("backup export downloads a JSON of the company's data", ok, info);
console.log("errors:", errors.slice(0, 3));
await browser.close();

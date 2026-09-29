import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, results } from "./p1lib.mjs";
const { browser, page: P, errors } = await launch();
await login(P, "cashier1", "Passw0rd!");
await openDayIfNeeded(P);
await gotoPos(P);
// B7 customer display in a second window of the same browser
const D = await P.context().newPage();
const dErrors = []; D.on("pageerror", (e) => dErrors.push(String(e)));
await D.goto(BASE + "/customer-display"); await D.waitForTimeout(1500);
ok("display idle: welcome", /Selamat datang/.test(await D.locator("body").innerText()));
await scan(P, "9556001234567"); await scan(P, "9556001234567"); await D.waitForTimeout(600);
let body = await D.locator("body").innerText();
ok("display shows items and total live", /2×/.test(body) && /Milo 1kg/.test(body) && /TOTAL/.test(body) && /51\.00|54\.06|5[0-9]\.\d\d/.test(body), body.replace(/\s+/g, " ").slice(0, 200));
const r = await pay(P, "Cash", { tendered: 100, exact: false });
await D.waitForTimeout(800);
body = await D.locator("body").innerText();
ok("after payment: thank you + change", r.ok && /Thank you/.test(body) && /Change \/ Baki/.test(body), body.replace(/\s+/g, " ").slice(0, 200));
ok("POS has a Customer display button", await P.getByRole("button", { name: /Customer display/ }).count() === 1);

// B9 accounting export
const O = await launch();
await login(O.page, "owner1", "Passw0rd!");
await O.page.goto(BASE + "/reports"); await O.page.waitForTimeout(1500);
await O.page.getByRole("button", { name: "Accounting export" }).click(); await O.page.waitForTimeout(3000);
const rows = await O.page.locator(".card table tbody tr").allInnerTexts();
const nums = (re) => rows.filter((x) => re.test(x)).map((x) => x.split("\t"));
const cash = nums(/Cash in hand/)[0], sales = nums(/\tSales\t/)[0];
const text = await O.page.locator(".card").innerText();
const m = /Total debit\s*RM ([\d.]+)\s*·\s*credit\s*RM ([\d.]+)/.exec(text);
ok("journal: cash debit, sales credit, balanced", cash && sales && m && m[1] === m[2] && Number(m[1]) > 0, JSON.stringify({ cash, sales, m: m && m.slice(1) }));
await O.page.getByText("Account codes (match your chart of accounts)").click();
await O.page.getByLabel("Cash code").fill("300-000");
await O.page.getByRole("button", { name: "Save account codes" }).click(); await O.page.waitForTimeout(2500);
ok("account codes saved and used", /300-000/.test((await O.page.locator(".card table tbody").last().innerText())) && q('(async () => (await get("settings/company")).accounting.cash.code)()') === "300-000");
const [dl] = await Promise.all([O.page.waitForEvent("download"), O.page.getByRole("button", { name: "Xero journal CSV" }).click()]);
const fs = await import("fs"); const xp = await dl.path(); const xero = fs.readFileSync(xp, "utf8");
ok("Xero CSV has journal columns and amounts sum to 0", /\*Narration/.test(xero) && Math.abs(xero.trim().split("\n").slice(1).reduce((s, l) => s + Number(l.split(",").at(-1).replace(/"/g, "")), 0)) < 0.001, xero.slice(0, 200));

// B10 back office in Bahasa Melayu / Chinese
await O.page.evaluate(() => localStorage.setItem("rspos.lang", "ms"));
await O.page.goto(BASE + "/inventory"); await O.page.waitForTimeout(3000);
body = await O.page.locator(".content").innerText();
ok("Inventory in BM: tabs and buttons", /Paras stok/.test(body) && /Kiraan stok/.test(body) && /Eksport CSV/.test(body), body.slice(0, 300));
await O.page.goto(BASE + "/reports"); await O.page.waitForTimeout(2500);
body = await O.page.locator(".content").innerText();
ok("Reports in BM", /Untung ikut produk/.test(body) && /Eksport perakaunan/.test(body));
ok("product names not translated", /Milo 1kg/.test(await (async () => { await O.page.getByRole("button", { name: "Untung ikut produk" }).click(); await O.page.waitForTimeout(2500); return O.page.locator(".content").innerText(); })()));
await O.page.evaluate(() => localStorage.setItem("rspos.lang", "zh"));
await O.page.goto(BASE + "/customers"); await O.page.waitForTimeout(2500);
body = await O.page.locator("body").innerText();
ok("Customers in 中文", /顾客/.test(body) && /Ali Customer/.test(body), body.slice(0, 300));
await O.page.evaluate(() => localStorage.setItem("rspos.lang", "en"));
ok("no page errors", errors.length === 0 && dErrors.length === 0 && O.errors.length === 0, [...errors, ...dErrors, ...O.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close(); await O.browser.close();

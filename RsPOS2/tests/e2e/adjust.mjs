// Stock can be changed in Products → Edit: saved as an adjustment at the
// chosen branch (difference worked out at save time), logged with a reason.
import { launch, login, BASE } from "./lib.mjs";
import { ok, q, results } from "./p1lib.mjs";
const { browser, page: P, errors } = await launch();
await login(P, "owner1", "Passw0rd!");
const product = (id) => q(`(async () => (await db.doc(\`companies/\${cid}/products/${id}\`).get()).data())()`);
const moves = (id) => q(`(async () => (await col("inventoryMovements")).filter((x) => x.productId === "${id}" && x.type === "adjustment"))()`);
const openEdit = async (name) => {
  await P.goto(BASE + "/products"); await P.waitForTimeout(2500);
  await P.locator("tr", { hasText: name }).getByRole("button", { name: "Edit" }).click(); await P.waitForTimeout(1500);
  return P.locator(".modal");
};

// 1. plain product: KL 50 → 45 (damaged)
let m = await openEdit("Milo 1kg");
ok("stock box is editable and shows this branch's count", (await m.locator("#pe-stock").isEditable()) && (await m.locator("#pe-stock").inputValue()) === "50");
// a sale happens while the form is open: KL 50 → 48
q('(async () => { await db.doc(`companies/${cid}/products/milo`).update({ "branchStock.kl": 48 }); return 1; })()');
await m.locator("#pe-stock").fill("45");
ok("asks for a reason once the count changes", await m.locator("#pe-stock-reason").count() === 1);
await m.locator("#pe-stock-reason").selectOption("Damaged");
await m.getByRole("button", { name: /Save/ }).last().click(); await P.waitForTimeout(3000);
let pr = product("milo"), mv = moves("milo");
ok("KL set to 45; PJ untouched", pr.branchStock.kl === 45 && pr.branchStock.pj === 50, JSON.stringify(pr.branchStock));
ok("logged as an adjustment of -3 (worked out after the sale), with the reason", mv.length === 1 && mv[0].qtyChange === -3 && /Damaged \(edited in product form\)/.test(mv[0].reason), JSON.stringify(mv));

// 2. other branch via the branch picker: PJ 50 → 60
m = await openEdit("Milo 1kg");
await m.locator("#pe-stock-branch").selectOption({ label: "Petaling Jaya" }); await P.waitForTimeout(300);
ok("branch picker shows that branch's count", (await m.locator("#pe-stock").inputValue()) === "50");
await m.locator("#pe-stock").fill("60");
await m.locator("#pe-stock-reason").selectOption("Delivery received");
await m.getByRole("button", { name: /Save/ }).last().click(); await P.waitForTimeout(3000);
pr = product("milo");
ok("PJ set to 60", pr.branchStock.pj === 60 && pr.branchStock.kl === 45, JSON.stringify(pr.branchStock));

// 3. variant product: T-shirt S at KL 5 → 8
m = await openEdit("T-Shirt");
await m.getByLabel("Stock of S").fill("8");
await m.getByRole("button", { name: /Save/ }).last().click(); await P.waitForTimeout(3000);
pr = product("tee");
const s = pr.variants.find((v) => v.id === "v-s"), mm = pr.variants.find((v) => v.id === "v-m");
ok("variant S at KL set to 8, M unchanged", s.branchStock.kl === 8 && mm.branchStock.kl === 1, JSON.stringify(pr.variants.map((v) => v.branchStock)));

// 4. saving without touching stock changes nothing
const before = moves("milo").length;
m = await openEdit("Milo 1kg");
await m.getByRole("button", { name: /Save/ }).last().click(); await P.waitForTimeout(2500);
ok("no stock change → no adjustment", moves("milo").length === before);

// 5. "More stock options" opens Inventory's adjust window for the product
m = await openEdit("Milo 1kg");
await m.getByRole("link", { name: "More stock options" }).click(); await P.waitForTimeout(3000);
ok("link opens the adjust window on Inventory", /\/inventory/.test(P.url()) && /Adjust stock — Milo 1kg/.test(await P.locator(".modal").innerText().catch(() => "")) && !/adjust=/.test(P.url()), P.url());
ok("no page errors", errors.length === 0, errors.join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close();

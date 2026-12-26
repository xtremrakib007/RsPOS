// One login with the STSB ERP (functions/sso.js) and a company's own brand
// (src/lib/brand.js).
const fs = require("fs");
const path = require("path");
const S = require("../../functions/sso.js");
let fails = 0;
const t = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) fails++; };

(async () => {
  const now = 1_800_000_000_000;
  const ok = { companyId: "c0ffee-company", email: "Boss@Kedai.my", stsbRole: "super_admin", expiresAtMs: now + 60000 };
  t("a fresh ticket is usable", S.ticketProblem(ok, now) === "");
  t("a used / unknown ticket is refused", /already used/.test(S.ticketProblem(null, now)));
  t("an expired ticket is refused", /expired/.test(S.ticketProblem({ ...ok, expiresAtMs: now - 1 }, now)));
  t("a ticket without a shop is refused", /not for an RsSmart POS shop/.test(S.ticketProblem({ ...ok, companyId: "../x" }, now)));
  t("tickets are 64 hex characters", S.TICKET.test("a".repeat(64)) && !S.TICKET.test("a".repeat(63)) && !S.TICKET.test("G".repeat(64)));

  const members = [
    { uid: "owner1", role: "owner", email: "owner@kedai.my", active: true },
    { uid: "cash1", role: "cashier", email: "siti@kedai.my", active: true },
    { uid: "old1", role: "manager", email: "ali@kedai.my", active: false },
  ];
  t("same email (any case) signs in as that member", S.pickMember(members, { email: "SITI@kedai.my", stsbRole: "sales_rep" })?.uid === "cash1");
  t("the ERP's owner signs in as the shop's owner", S.pickMember(members, ok)?.uid === "owner1");
  t("a switched-off member is never used", S.pickMember(members, { email: "ali@kedai.my", stsbRole: "admin" }) === null);
  t("an ERP admin without an RsPOS account is not signed in", S.pickMember(members, { email: "x@kedai.my", stsbRole: "admin" }) === null);
  t("no owner and no match: nobody", S.pickMember([{ uid: "c", role: "cashier", email: "c@x.my" }], ok) === null);

  const rules = fs.readFileSync(path.join(__dirname, "../../firebase/firestore.rules"), "utf8");
  t("no rule opens ssoTickets (tickets stay server-side)", !/ssoTickets/.test(rules));
  t("brands: one record readable by anyone, never listed or written", /match \/brands\/\{brandId\}\s*\{\s*allow get: if true;\s*allow list, write: if false;/.test(rules));

  // brand.js imports firebase.js only for getDoc; brandOf / companyBrand are pure.
  const src = fs.readFileSync(path.join(__dirname, "../../src/lib/brand.js"), "utf8")
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  const B = new Function(`const localStorage = { getItem: () => null, setItem() {} }; ${src}; return { brandOf, companyBrand, DEFAULT_BRAND };`)();
  t("a shop sold with the platform shows its name and logo", JSON.stringify(B.companyBrand({ platformCompany: "kedai", name: "Kedai Maju", logoUrl: "https://kedai-app.web.app/icon-512.png" })) === JSON.stringify({ key: "kedai", name: "Kedai Maju", logoUrl: "https://kedai-app.web.app/icon-512.png", own: true }));
  t("any other shop keeps RsPOS's look", B.companyBrand({ name: "Kedai Ali", logoUrl: "https://x/y.png" }).own === false);
  t("a non-https logo falls back to RsPOS's icon", B.brandOf({ name: "X", logoUrl: "javascript:alert(1)" }).logoUrl === B.DEFAULT_BRAND.logoUrl);
  t("no name: RsPOS's look", B.brandOf({ logoUrl: "https://a/b.png" }).own === false);

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

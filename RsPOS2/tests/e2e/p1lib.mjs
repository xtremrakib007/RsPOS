import { execSync } from "child_process";
export const results = [];
export const ok = (n, c, x = "") => { const line = `${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 300) : ""}`; results.push(line); console.log(line); };
export const q = (expr) => JSON.parse(execSync(`node q.cjs '${expr.replace(/'/g, "'\\''")}'`, { cwd: new URL("../support/", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
export function addProduct(id, fields) {
  return q(`(async () => { await db.doc(\`companies/\${cid}/products/${id}\`).set(Object.assign({ companyId: cid, category: "General", brand: "", taxCategory: "sales", taxRateOverride: null, reorderLevel: 5, variants: [], unitConversions: [], plu: "", createdAt: new Date() }, ${JSON.stringify(fields)})); return true; })()`);
}
export const saleByNo = (no) => q(`(async () => (await col("sales")).find((s) => s.receiptNo === "${no}"))()`);
export const receiptNo = (r) => /Sale (R-[\w-]+) complete/.exec(r.toasts || "")?.[1];

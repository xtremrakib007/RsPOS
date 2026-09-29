// BarcodeLabels.jsx — ported from src/pages/barcode-labels.html +
// src/js/labels/barcode-labels.js. Wired to real product data and
// lib/print.js's real (not simulated) browser-print pipeline.
//
// Products without a barcode/SKU used to block printing entirely (the
// button was disabled). Now "Print labels" always works: if the product
// has no code, one is auto-generated (lib/barcodeGen.js) and saved back to
// the product before printing, so every future label/scan uses the same
// code.
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { fmtMoney, useToast } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { printBarcodeLabels, printLabelBatch } from "../lib/print.js";
import { generateBarcode } from "../lib/barcodeGen.js";
import { useHardware } from "../lib/hardwareManager.js";

function BarcodeLabelsInner() {
  const { session } = useSession();
  const toast = useToast();
  const { config: hwConfig } = useHardware();
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState({});
  const [printing, setPrinting] = useState(null); // product id currently being generated/printed

  const [queue, setQueue] = useState([]);
  useEffect(() => TenantDB.watchDocs("products", [TenantDB.orderBy("name")], setProducts), []);
  useEffect(() => TenantDB.watchDocs("labelQueue", [], setQueue), []);

  // Price changed since the shelf label was printed: one row per product
  // (however many times it changed), showing today's price.
  const changed = React.useMemo(() => {
    const byProduct = new Map();
    queue.forEach((q) => {
      const row = byProduct.get(q.productId) || { productId: q.productId, ids: [], oldPrice: q.oldPrice, at: 0 };
      row.ids.push(q.id);
      const at = q.createdAt?.toMillis?.() || 0;
      if (!row.at || at < row.at) { row.oldPrice = q.oldPrice; row.at = at || row.at; }
      byProduct.set(q.productId, row);
    });
    return [...byProduct.values()].map((r) => ({ ...r, product: products.find((p) => p.id === r.productId) })).filter((r) => r.product);
  }, [queue, products]);

  async function clearQueued(rows) {
    await Promise.all(rows.flatMap((r) => r.ids.map((id) => TenantDB.deleteDocById("labelQueue", id).catch(() => {}))));
  }

  async function printChanged(rows) {
    setPrinting("queue");
    try {
      const items = [];
      for (const r of rows) {
        let code = r.product.barcode || r.product.sku;
        if (!code) { code = generateBarcode(r.product); await TenantDB.updateDocById("products", r.product.id, { barcode: code }); }
        items.push({ product: { ...r.product, barcode: code }, count: Number(counts[`q:${r.productId}`]) || 1 });
      }
      await printLabelBatch(items, session?.companyName, { sizeMm: hwConfig.labelPrinter.labelSize, template: hwConfig.labelPrinter.template });
      await clearQueued(rows);
      toast.ok(`Printed ${items.length} new shelf label(s)`);
    } catch (e) {
      toast.err("Couldn't print labels: " + e.message);
    } finally {
      setPrinting(null);
    }
  }

  const term = search.toLowerCase().trim();
  const list = term ? products.filter((p) => p.name.toLowerCase().includes(term)) : products;

  async function print(p) {
    const count = Number(counts[p.id]) || 6;
    let code = p.barcode || p.sku;
    setPrinting(p.id);
    try {
      if (!code) {
        code = generateBarcode(p);
        await TenantDB.updateDocById("products", p.id, { barcode: code });
        toast.ok(`Generated barcode ${code} for ${p.name}`);
      }
      await printBarcodeLabels({ ...p, barcode: code }, count, session?.companyName, { sizeMm: hwConfig.labelPrinter.labelSize, template: hwConfig.labelPrinter.template });
    } catch (e) {
      toast.err("Couldn't prepare labels: " + e.message);
    } finally {
      setPrinting(null);
    }
  }

  return (
    <Shell title="Barcode Labels">
      <div className="content">
        {changed.length > 0 && (
          <div className="card" style={{ marginBottom: 14 }}>
            <h2>Price changed — reprint shelf labels ({changed.length})</h2>
            <p className="hint" style={{ marginTop: -6 }}>These products' selling price changed since their label was last printed here.</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th className="num">Was</th><th className="num">Now</th><th className="num">Copies</th><th></th></tr></thead>
              <tbody>{changed.map((r) => (
                <tr key={r.productId}>
                  <td>{r.product.name}</td>
                  <td className="num money">{fmtMoney(r.oldPrice)}</td>
                  <td className="num money bold">{fmtMoney(r.product.price)}</td>
                  <td className="num"><input type="number" min="1" max="200" style={{ width: 64 }} aria-label="Copies" value={counts[`q:${r.productId}`] ?? 1} onChange={(e) => setCounts((c) => ({ ...c, [`q:${r.productId}`]: e.target.value }))} /></td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button className="btn btn-sm" type="button" disabled={!!printing} onClick={() => printChanged([r])}>Print</button>{" "}
                    <button className="btn btn-sm btn-ghost" type="button" onClick={() => clearQueued([r])}>Done</button>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
            <div style={{ marginTop: 10 }}><button className="btn btn-primary" type="button" disabled={!!printing} onClick={() => printChanged(changed)}>{printing === "queue" ? "Preparing…" : `Print all ${changed.length}`}</button></div>
          </div>
        )}
        <div className="card">
          <h2>Barcode &amp; price labels</h2>
          <p className="hint" style={{ marginTop: -6, marginBottom: 14 }}>
            Products without a barcode get one auto-generated and saved the first time you print their labels.
            Label size ({hwConfig.labelPrinter.labelSize}mm) and template can be changed in{" "}
            <Link to="/hardware">Settings → Hardware &amp; Devices</Link>.
          </p>
          <input className="search-input" placeholder="Search products…" style={{ marginBottom: 14 }} value={search} onChange={(e) => setSearch(e.target.value)} />
          {!list.length ? (
            <div className="empty-state"><h3>No products</h3></div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th>Barcode</th><th className="num">Price</th><th className="num">Copies</th><th></th></tr></thead>
              <tbody>
                {list.map((p) => {
                  const hasCode = !!(p.barcode || p.sku);
                  return (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="mono">
                        {hasCode ? (p.barcode || p.sku) : <span className="hint">Auto-generated on print</span>}
                      </td>
                      <td className="num money">{fmtMoney(p.price)}</td>
                      <td className="num">
                        <input type="number" min="1" max="200" style={{ width: 64 }}
                          value={counts[p.id] ?? 6}
                          onChange={(e) => setCounts((c) => ({ ...c, [p.id]: e.target.value }))} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button className="btn btn-sm" type="button" disabled={printing === p.id}
                          onClick={() => print(p)}>{printing === p.id ? "Preparing…" : "Print labels"}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function BarcodeLabels() {
  return (
    <RequireAuth roles={["owner", "manager", "storekeeper"]} page="barcode-labels">
      <BarcodeLabelsInner />
    </RequireAuth>
  );
}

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
import { printBarcodeLabels } from "../lib/print.js";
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

  useEffect(() => TenantDB.watchDocs("products", [TenantDB.orderBy("name")], setProducts), []);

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

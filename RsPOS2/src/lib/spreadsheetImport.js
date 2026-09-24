// spreadsheetImport.js — reads a .csv, .xlsx, or .xls file the user picked
// and returns plain row objects keyed by header name. Reuses the same
// SheetJS bundle xlsxExport.js already loads for the Excel *export* path
// (Reports page) — SheetJS's read() auto-detects CSV vs. Excel from the
// file content, so one library covers both import formats without adding
// a second CDN dependency (e.g. PapaParse) just for CSV. Ported from
// src/js/lib/spreadsheet-import.js unchanged.
import { loadSheetJs } from "./xlsxExport.js";

/** @returns {Promise<{header: string[], rows: object[]}>} rows are plain
 * objects keyed by the (trimmed, as-written) header cell text; blank cells
 * come through as "" via defval so every row has every key. */
export async function readSpreadsheetRows(file) {
  const XLSX = await loadSheetJs();
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return { header: [], rows: [] };
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
  const header = (XLSX.utils.sheet_to_json(sheet, { header: 1 })[0] || []).map((h) => String(h).trim());
  return { header, rows };
}

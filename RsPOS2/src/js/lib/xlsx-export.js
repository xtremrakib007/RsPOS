// xlsx-export.js — real .xlsx export via SheetJS, loaded from the CDN only
// when a user actually clicks "Export Excel" (keeps the no-bundler pages
// light by default). Matches the PRD's "Export to PDF, Excel and CSV"
// requirement for the Excel path; see lib/print.js for the PDF path
// (browser print-to-PDF) and core/ui.js downloadCsv() for CSV.
let sheetJsPromise = null;
export function loadSheetJs() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!sheetJsPromise) {
    sheetJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.20.1/xlsx.full.min.js";
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => reject(new Error("Could not load the Excel export library — check your connection."));
      document.head.appendChild(s);
    });
  }
  return sheetJsPromise;
}

/** downloadXlsx('sales.xlsx', 'Sales', [['Date','Total'], ...rows]) — first
 * row is the header. */
export async function downloadXlsx(filename, sheetName, rows) {
  const XLSX = await loadSheetJs();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName || "Sheet1");
  XLSX.writeFile(wb, filename);
}

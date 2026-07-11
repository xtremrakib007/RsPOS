package com.rspos.export

import com.rspos.reports.ReportResult
import org.apache.poi.ss.usermodel.*
import org.apache.poi.xssf.usermodel.XSSFWorkbook
import java.io.File
import java.io.FileOutputStream

/**
 * Requires (app-level build.gradle):
 *   implementation("org.apache.poi:poi-ooxml:5.2.5")
 * Apache POI is heavy for mobile (~10MB) — if APK size matters, consider
 * writing XLSX manually with a lightweight lib instead.
 */
object ExcelExporter {

    fun <T> export(report: ReportResult<T>, outputDir: File, fileName: String? = null): File {
        val safeName = (fileName ?: report.title.replace(" ", "_")) + ".xlsx"
        val file = File(outputDir, safeName)

        XSSFWorkbook().use { workbook ->
            val sheet = workbook.createSheet(report.title.take(31)) // Excel sheet name limit

            val headerStyle = workbook.createCellStyle().apply {
                val font = workbook.createFont().apply { bold = true }
                setFont(font)
                fillForegroundColor = IndexedColors.GREY_25_PERCENT.index
                fillPattern = FillPatternType.SOLID_FOREGROUND
            }

            val headerRow = sheet.createRow(0)
            report.columns.forEachIndexed { idx, col ->
                val cell = headerRow.createCell(idx)
                cell.setCellValue(col)
                cell.cellStyle = headerStyle
            }

            report.rows.forEachIndexed { rowIdx, rowData ->
                val row = sheet.createRow(rowIdx + 1)
                val values = report.toRowValues(rowData)
                values.forEachIndexed { colIdx, value ->
                    val cell = row.createCell(colIdx)
                    val asNumber = value.toDoubleOrNull()
                    if (asNumber != null) cell.setCellValue(asNumber) else cell.setCellValue(value)
                }
            }

            for (i in report.columns.indices) sheet.autoSizeColumn(i)

            FileOutputStream(file).use { fos -> workbook.write(fos) }
        }
        return file
    }
}

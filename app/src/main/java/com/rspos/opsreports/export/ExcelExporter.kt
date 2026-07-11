package com.rspos.opsreports.export

import com.rspos.opsreports.model.ReportTable
import org.apache.poi.ss.usermodel.CellStyle
import org.apache.poi.ss.usermodel.FillPatternType
import org.apache.poi.ss.usermodel.IndexedColors
import org.apache.poi.xssf.usermodel.XSSFWorkbook
import java.io.File
import java.io.FileOutputStream

/**
 * Export PDF/Excel/CSV — Excel (.xlsx) writer using Apache POI.
 *
 * Requires adding to app/build.gradle:
 *   implementation("org.apache.poi:poi-ooxml:5.2.5") {
 *       exclude group: "org.apache.xmlbeans", module: "xmlbeans" // pulled in transitively; use xmlbeans below instead
 *   }
 *   implementation("org.apache.xmlbeans:xmlbeans:5.2.0")
 *
 * POI is a full-fat JVM library (not written for Android), so it noticeably
 * increases APK size and method count; if that's a concern, prefer
 * CsvExporter (opens fine in Excel/Sheets) and reserve this for when a
 * "real" .xlsx with formatting is specifically required.
 */
object ExcelExporter {

    fun exportToFile(table: ReportTable, outputDir: File, fileName: String): File {
        if (!outputDir.exists()) outputDir.mkdirs()
        val file = File(outputDir, "$fileName.xlsx")

        XSSFWorkbook().use { workbook ->
            val sheet = workbook.createSheet(table.title.take(31)) // Excel sheet name limit

            val headerStyle: CellStyle = workbook.createCellStyle().apply {
                fillForegroundColor = IndexedColors.GREY_25_PERCENT.index
                fillPattern = FillPatternType.SOLID_FOREGROUND
            }
            val totalsStyle: CellStyle = workbook.createCellStyle().apply {
                fillForegroundColor = IndexedColors.LIGHT_YELLOW.index
                fillPattern = FillPatternType.SOLID_FOREGROUND
            }

            var rowIndex = 0
            val titleRow = sheet.createRow(rowIndex++)
            titleRow.createCell(0).setCellValue(table.title)
            if (table.subtitle.isNotBlank()) {
                val subtitleRow = sheet.createRow(rowIndex++)
                subtitleRow.createCell(0).setCellValue(table.subtitle)
            }
            rowIndex++ // blank spacer row

            val headerRow = sheet.createRow(rowIndex++)
            table.columns.forEachIndexed { i, col ->
                val cell = headerRow.createCell(i)
                cell.setCellValue(col.label)
                cell.cellStyle = headerStyle
            }

            for (row in table.rows) {
                val dataRow = sheet.createRow(rowIndex++)
                table.columns.forEachIndexed { i, col ->
                    val cell = dataRow.createCell(i)
                    val value = row[col.key] ?: ""
                    if (col.isNumeric) {
                        value.toDoubleOrNull()?.let { cell.setCellValue(it) } ?: cell.setCellValue(value)
                    } else {
                        cell.setCellValue(value)
                    }
                }
            }

            table.totalsRow?.let { totals ->
                val totalsRow = sheet.createRow(rowIndex++)
                table.columns.forEachIndexed { i, col ->
                    val cell = totalsRow.createCell(i)
                    val value = totals[col.key] ?: ""
                    if (col.isNumeric) value.toDoubleOrNull()?.let { cell.setCellValue(it) } ?: cell.setCellValue(value)
                    else cell.setCellValue(value)
                    cell.cellStyle = totalsStyle
                }
            }

            for (i in table.columns.indices) sheet.autoSizeColumn(i)

            FileOutputStream(file).use { workbook.write(it) }
        }
        return file
    }
}

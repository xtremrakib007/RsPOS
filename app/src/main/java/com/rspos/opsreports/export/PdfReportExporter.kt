package com.rspos.opsreports.export

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import com.rspos.opsreports.model.ReportTable
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Locale

/**
 * Export PDF/Excel/CSV — PDF writer, using android.graphics.pdf.PdfDocument
 * (built into the Android SDK, no external dependency). Paginates a
 * ReportTable across as many A4 pages as needed with a simple ruled-table
 * layout; good enough for operational reports, not a general layout engine.
 */
object PdfReportExporter {

    private const val PAGE_WIDTH = 595 // A4 @ 72dpi
    private const val PAGE_HEIGHT = 842
    private const val MARGIN = 32f
    private const val ROW_HEIGHT = 20f
    private const val HEADER_HEIGHT = 60f

    fun exportToFile(table: ReportTable, outputDir: File, fileName: String): File {
        if (!outputDir.exists()) outputDir.mkdirs()
        val file = File(outputDir, "$fileName.pdf")
        val document = PdfDocument()

        val titlePaint = Paint().apply { textSize = 16f; isFakeBoldText = true }
        val subtitlePaint = Paint().apply { textSize = 10f; color = 0xFF555555.toInt() }
        val headerPaint = Paint().apply { textSize = 10f; isFakeBoldText = true }
        val cellPaint = Paint().apply { textSize = 9f }
        val linePaint = Paint().apply { strokeWidth = 0.5f; color = 0xFFCCCCCC.toInt() }

        val colWidth = (PAGE_WIDTH - 2 * MARGIN) / table.columns.size.coerceAtLeast(1)
        val rowsPerPage = ((PAGE_HEIGHT - MARGIN * 2 - HEADER_HEIGHT) / ROW_HEIGHT).toInt()
        val allRows = table.rows + listOfNotNull(table.totalsRow)
        val pageCount = if (allRows.isEmpty()) 1 else Math.ceil(allRows.size / rowsPerPage.toDouble()).toInt()

        val timestampFormat = SimpleDateFormat("dd MMM yyyy HH:mm", Locale.getDefault())

        for (pageIndex in 0 until pageCount) {
            val pageInfo = PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageIndex + 1).create()
            val page = document.startPage(pageInfo)
            val canvas: Canvas = page.canvas

            var y = MARGIN + 16f
            canvas.drawText(table.title, MARGIN, y, titlePaint)
            y += 16f
            if (table.subtitle.isNotBlank()) {
                canvas.drawText(table.subtitle, MARGIN, y, subtitlePaint)
                y += 12f
            }
            canvas.drawText("Generated: ${timestampFormat.format(table.generatedAt)} — Page ${pageIndex + 1} of $pageCount", MARGIN, y, subtitlePaint)
            y = MARGIN + HEADER_HEIGHT

            // Column headers
            var x = MARGIN
            for (col in table.columns) {
                canvas.drawText(truncate(col.label, colWidth, headerPaint), x, y, headerPaint)
                x += colWidth
            }
            y += 4f
            canvas.drawLine(MARGIN, y, PAGE_WIDTH - MARGIN, y, linePaint)
            y += ROW_HEIGHT - 4f

            val startRow = pageIndex * rowsPerPage
            val endRow = minOf(startRow + rowsPerPage, allRows.size)
            for (rowIndex in startRow until endRow) {
                val row = allRows[rowIndex]
                x = MARGIN
                val isTotalsRow = table.totalsRow != null && rowIndex == allRows.size - 1
                val paint = if (isTotalsRow) headerPaint else cellPaint
                for (col in table.columns) {
                    canvas.drawText(truncate(row[col.key] ?: "", colWidth, paint), x, y, paint)
                    x += colWidth
                }
                y += ROW_HEIGHT
            }

            document.finishPage(page)
        }

        FileOutputStream(file).use { document.writeTo(it) }
        document.close()
        return file
    }

    private fun truncate(text: String, maxWidth: Float, paint: Paint): String {
        if (paint.measureText(text) <= maxWidth - 4f) return text
        var end = text.length
        while (end > 0 && paint.measureText(text.substring(0, end) + "…") > maxWidth - 4f) end--
        return text.substring(0, end) + "…"
    }
}

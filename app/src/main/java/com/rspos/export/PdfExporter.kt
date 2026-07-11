package com.rspos.export

import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import com.rspos.reports.ReportResult
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.*

/**
 * Renders a ReportResult as a simple paginated table using Android's built-in
 * PdfDocument — no third-party PDF library / license required.
 */
object PdfExporter {

    private const val PAGE_WIDTH = 595   // A4 @ 72dpi
    private const val PAGE_HEIGHT = 842
    private const val MARGIN = 32f
    private const val ROW_HEIGHT = 20f
    private const val TITLE_SIZE = 16f
    private const val HEADER_SIZE = 10f
    private const val CELL_SIZE = 9f

    fun <T> export(report: ReportResult<T>, outputDir: File, fileName: String? = null): File {
        val safeName = (fileName ?: report.title.replace(" ", "_")) + ".pdf"
        val file = File(outputDir, safeName)
        val document = PdfDocument()

        val colCount = report.columns.size
        val usableWidth = PAGE_WIDTH - 2 * MARGIN
        val colWidth = usableWidth / colCount

        val titlePaint = Paint().apply { textSize = TITLE_SIZE; isFakeBoldText = true }
        val headerPaint = Paint().apply { textSize = HEADER_SIZE; isFakeBoldText = true }
        val cellPaint = Paint().apply { textSize = CELL_SIZE }
        val linePaint = Paint().apply { strokeWidth = 0.5f; color = android.graphics.Color.LTGRAY }

        var rowsRemaining = report.rows.toMutableList()
        var pageNum = 1

        while (true) {
            val pageInfo = PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNum).create()
            val page = document.startPage(pageInfo)
            val canvas = page.canvas
            var y = MARGIN

            if (pageNum == 1) {
                canvas.drawText(report.title, MARGIN, y, titlePaint)
                y += 18f
                val dateStr = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(report.generatedAt.toDate())
                canvas.drawText("Generated: $dateStr", MARGIN, y, cellPaint)
                y += 20f
            }

            // header row
            var x = MARGIN
            report.columns.forEach { col ->
                canvas.drawText(col, x, y, headerPaint)
                x += colWidth
            }
            y += 4f
            canvas.drawLine(MARGIN, y, PAGE_WIDTH - MARGIN, y, linePaint)
            y += ROW_HEIGHT - 4f

            val bottomLimit = PAGE_HEIGHT - MARGIN
            while (rowsRemaining.isNotEmpty() && y + ROW_HEIGHT <= bottomLimit) {
                val row = rowsRemaining.removeAt(0)
                val values = report.toRowValues(row)
                x = MARGIN
                values.forEach { v ->
                    val truncated = truncateToWidth(v, colWidth, cellPaint)
                    canvas.drawText(truncated, x, y, cellPaint)
                    x += colWidth
                }
                y += ROW_HEIGHT
            }

            document.finishPage(page)
            pageNum += 1
            if (rowsRemaining.isEmpty()) break
        }

        FileOutputStream(file).use { fos -> document.writeTo(fos) }
        document.close()
        return file
    }

    private fun truncateToWidth(text: String, maxWidth: Float, paint: Paint): String {
        if (paint.measureText(text) <= maxWidth) return text
        var end = text.length
        while (end > 0 && paint.measureText(text.substring(0, end) + "…") > maxWidth) end--
        return text.substring(0, end) + "…"
    }
}

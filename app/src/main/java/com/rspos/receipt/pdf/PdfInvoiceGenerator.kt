package com.rspos.receipt.pdf

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.rspos.receipt.model.CompanyReceiptSettings
import com.rspos.receipt.model.ReceiptData
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Renders a ReceiptData into an A4-ish (595x842pt) PDF invoice using
 * Android's built-in android.graphics.pdf.PdfDocument -- no extra PDF
 * library dependency required. QR codes are generated with ZXing
 * (com.google.zxing:core), the same library that ML Kit's barcode
 * detector is built around.
 */
object PdfInvoiceGenerator {

    private const val PAGE_WIDTH = 595
    private const val PAGE_HEIGHT = 842
    private const val MARGIN = 40f

    fun generate(
        context: Context,
        receipt: ReceiptData,
        settings: CompanyReceiptSettings,
        outputDir: File
    ): File {
        val document = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, 1).create()
        val page = document.startPage(pageInfo)
        val canvas = page.canvas

        val titlePaint = Paint().apply { textSize = 20f; isFakeBoldText = true; color = Color.BLACK }
        val headerPaint = Paint().apply { textSize = 11f; color = Color.DKGRAY }
        val bodyPaint = Paint().apply { textSize = 11f; color = Color.BLACK }
        val boldPaint = Paint().apply { textSize = 12f; isFakeBoldText = true; color = Color.BLACK }
        val linePaint = Paint().apply { color = Color.LTGRAY; strokeWidth = 1f }

        var y = MARGIN

        canvas.drawText(settings.companyName, MARGIN, y, titlePaint)
        y += 22f
        settings.addressLines.forEach {
            canvas.drawText(it, MARGIN, y, headerPaint); y += 14f
        }
        settings.phone?.let { canvas.drawText("Tel: $it", MARGIN, y, headerPaint); y += 14f }

        val df = SimpleDateFormat("dd MMM yyyy, HH:mm", Locale.getDefault())
        canvas.drawText(
            "Invoice ${receipt.invoiceNo ?: receipt.saleId.take(8)}",
            PAGE_WIDTH - MARGIN - 160f, MARGIN, boldPaint
        )
        canvas.drawText(df.format(Date(receipt.createdAtMillis)), PAGE_WIDTH - MARGIN - 160f, MARGIN + 16f, headerPaint)
        canvas.drawText("Outlet: ${receipt.outletName}", PAGE_WIDTH - MARGIN - 160f, MARGIN + 32f, headerPaint)
        receipt.customerName?.let {
            canvas.drawText("Bill to: $it", PAGE_WIDTH - MARGIN - 160f, MARGIN + 48f, headerPaint)
        }

        y += 16f
        canvas.drawLine(MARGIN, y, PAGE_WIDTH - MARGIN, y, linePaint)
        y += 20f

        // Table header
        canvas.drawText("Item", MARGIN, y, boldPaint)
        canvas.drawText("Qty", 320f, y, boldPaint)
        canvas.drawText("Unit Price", 390f, y, boldPaint)
        canvas.drawText("Total", PAGE_WIDTH - MARGIN - 60f, y, boldPaint)
        y += 8f
        canvas.drawLine(MARGIN, y, PAGE_WIDTH - MARGIN, y, linePaint)
        y += 16f

        receipt.lines.forEach { item ->
            canvas.drawText(item.name.take(38), MARGIN, y, bodyPaint)
            canvas.drawText(formatQty(item.quantity), 320f, y, bodyPaint)
            canvas.drawText("${settings.currencySymbol}%.2f".format(item.unitPrice), 390f, y, bodyPaint)
            canvas.drawText("${settings.currencySymbol}%.2f".format(item.lineTotal), PAGE_WIDTH - MARGIN - 60f, y, bodyPaint)
            y += 18f
        }

        y += 8f
        canvas.drawLine(MARGIN, y, PAGE_WIDTH - MARGIN, y, linePaint)
        y += 20f

        y = drawTotalRow(canvas, "Subtotal", receipt.subtotal, settings.currencySymbol, y, bodyPaint)
        if (receipt.discountTotal > 0) {
            y = drawTotalRow(canvas, "Discount", -receipt.discountTotal, settings.currencySymbol, y, bodyPaint)
        }
        receipt.taxLines.forEach { (name, amount) ->
            y = drawTotalRow(canvas, name, amount, settings.currencySymbol, y, bodyPaint)
        }
        y = drawTotalRow(canvas, "TOTAL", receipt.grandTotal, settings.currencySymbol, y, boldPaint)

        receipt.payments.forEach { p ->
            y = drawTotalRow(canvas, "Paid (${p.methodLabel})", p.amount, settings.currencySymbol, y, headerPaint)
        }
        if (receipt.balanceDue > 0.005) {
            y = drawTotalRow(canvas, "Balance due", receipt.balanceDue, settings.currencySymbol, y, boldPaint)
        }

        // QR code for e-receipt verification / reorder link
        if (settings.showQrOnReceipt && settings.receiptVerificationBaseUrl != null) {
            val qrBitmap = generateQrBitmap("${settings.receiptVerificationBaseUrl}${receipt.saleId}", 120)
            if (qrBitmap != null) {
                canvas.drawBitmap(qrBitmap, PAGE_WIDTH - MARGIN - 120f, PAGE_HEIGHT - MARGIN - 140f, null)
            }
        }

        canvas.drawText(settings.footerNote, MARGIN, PAGE_HEIGHT - MARGIN, headerPaint)

        document.finishPage(page)

        if (!outputDir.exists()) outputDir.mkdirs()
        val file = File(outputDir, "invoice_${receipt.invoiceNo ?: receipt.saleId.take(8)}.pdf")
        FileOutputStream(file).use { document.writeTo(it) }
        document.close()
        return file
    }

    private fun drawTotalRow(
        canvas: android.graphics.Canvas,
        label: String,
        amount: Double,
        currency: String,
        y: Float,
        paint: Paint
    ): Float {
        canvas.drawText(label, 390f, y, paint)
        canvas.drawText("$currency%.2f".format(amount), PAGE_WIDTH - MARGIN - 60f, y, paint)
        return y + 18f
    }

    private fun formatQty(q: Double): String =
        if (q == q.toLong().toDouble()) q.toLong().toString() else "%.2f".format(q)

    private fun generateQrBitmap(content: String, sizePx: Int): Bitmap? = try {
        val bitMatrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx)
        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
        for (x in 0 until sizePx) {
            for (yy in 0 until sizePx) {
                bmp.setPixel(x, yy, if (bitMatrix[x, yy]) Color.BLACK else Color.WHITE)
            }
        }
        bmp
    } catch (e: Exception) {
        null
    }
}

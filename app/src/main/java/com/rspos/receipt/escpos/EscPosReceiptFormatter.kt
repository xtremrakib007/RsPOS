package com.rspos.receipt.escpos

import com.rspos.receipt.model.CompanyReceiptSettings
import com.rspos.receipt.model.ReceiptData
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object EscPosReceiptFormatter {

    /** 58mm paper -> 32 chars/line, 80mm paper -> 48 chars/line, at standard font. */
    fun charsPerLineFor(paperWidthMm: Int): Int = if (paperWidthMm >= 80) 48 else 32

    fun format(
        receipt: ReceiptData,
        settings: CompanyReceiptSettings,
        paperWidthMm: Int = 58
    ): ByteArray {
        val cols = charsPerLineFor(paperWidthMm)
        val df = SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault())
        val b = EscPosCommandBuilder().init()

        b.alignCenter().bold(true).doubleHeight(true).line(settings.companyName)
        b.doubleHeight(false).bold(false)
        settings.addressLines.forEach { b.line(it) }
        settings.phone?.let { b.line("Tel: $it") }
        b.divider(cols)

        b.alignLeft()
        b.line("Invoice: ${receipt.invoiceNo ?: receipt.saleId.take(8)}")
        b.line("Date: ${df.format(Date(receipt.createdAtMillis))}")
        b.line("Outlet: ${receipt.outletName}")
        b.line("Cashier: ${receipt.cashierName}")
        receipt.customerName?.let { b.line("Customer: $it") }
        b.divider(cols)

        receipt.lines.forEach { item ->
            b.line(item.name)
            b.twoColumn(
                "  ${formatQty(item.quantity)} x ${settings.currencySymbol}${"%.2f".format(item.unitPrice)}",
                "${settings.currencySymbol}${"%.2f".format(item.lineTotal)}",
                cols
            )
        }
        b.divider(cols)

        b.twoColumn("Subtotal", "${settings.currencySymbol}${"%.2f".format(receipt.subtotal)}", cols)
        if (receipt.discountTotal > 0) {
            b.twoColumn("Discount", "-${settings.currencySymbol}${"%.2f".format(receipt.discountTotal)}", cols)
        }
        receipt.taxLines.forEach { (name, amount) ->
            b.twoColumn(name, "${settings.currencySymbol}${"%.2f".format(amount)}", cols)
        }
        b.bold(true)
        b.twoColumn("TOTAL", "${settings.currencySymbol}${"%.2f".format(receipt.grandTotal)}", cols)
        b.bold(false)
        b.divider(cols)

        receipt.payments.forEach { p ->
            b.twoColumn(p.methodLabel + (p.reference?.let { " ($it)" } ?: ""), "${settings.currencySymbol}${"%.2f".format(p.amount)}", cols)
        }
        if (receipt.balanceDue > 0.005) {
            b.bold(true)
            b.twoColumn("BALANCE DUE (Credit)", "${settings.currencySymbol}${"%.2f".format(receipt.balanceDue)}", cols)
            b.bold(false)
        }

        if (settings.showQrOnReceipt && settings.receiptVerificationBaseUrl != null) {
            b.feed(1)
            b.alignCenter()
            b.qrCode("${settings.receiptVerificationBaseUrl}${receipt.saleId}")
            b.line("Scan to view e-receipt")
        }

        b.feed(1)
        b.alignCenter().line(settings.footerNote)
        b.feed(3)
        b.cut(partial = true)

        return b.build()
    }

    private fun formatQty(q: Double): String =
        if (q == q.toLong().toDouble()) q.toLong().toString() else "%.2f".format(q)
}

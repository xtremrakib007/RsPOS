package com.rspos.receipt.sharing

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File

/**
 * Shares a receipt/invoice PDF via Android's standard share sheet, so the
 * cashier can send it through WhatsApp, email, SMS, etc. Requires a
 * FileProvider entry in the manifest (see STEP12_RECEIPT_README.md).
 */
object ReceiptSharer {

    fun shareIntent(context: Context, pdfFile: File, authority: String, textBody: String? = null): Intent {
        val uri = FileProvider.getUriForFile(context, authority, pdfFile)
        return Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            textBody?.let { putExtra(Intent.EXTRA_TEXT, it) }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    fun launchShareChooser(context: Context, pdfFile: File, authority: String, textBody: String? = null) {
        val chooser = Intent.createChooser(shareIntent(context, pdfFile, authority, textBody), "Share receipt")
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK.takeIf { context !is android.app.Activity } ?: 0)
        context.startActivity(chooser)
    }
}

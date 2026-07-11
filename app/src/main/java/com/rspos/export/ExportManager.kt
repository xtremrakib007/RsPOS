package com.rspos.export

import android.content.Context
import androidx.core.content.FileProvider
import com.rspos.reports.ReportResult
import java.io.File

enum class ExportFormat { PDF, EXCEL, CSV }

object ExportManager {

    /**
     * Exports [report] in [format] to the app's cache/exports folder and
     * returns a content:// Uri ready to share via Intent.ACTION_SEND.
     *
     * Requires a FileProvider entry in AndroidManifest.xml, e.g.:
     * <provider
     *     android:name="androidx.core.content.FileProvider"
     *     android:authorities="${applicationId}.fileprovider"
     *     android:exported="false"
     *     android:grantUriPermissions="true">
     *     <meta-data android:name="android.support.FILE_PROVIDER_PATHS"
     *         android:resource="@xml/file_paths" />
     * </provider>
     */
    fun <T> exportAndGetUri(
        context: Context,
        report: ReportResult<T>,
        format: ExportFormat,
        fileName: String? = null
    ): android.net.Uri {
        val outDir = File(context.cacheDir, "exports").apply { mkdirs() }
        val file: File = when (format) {
            ExportFormat.PDF -> PdfExporter.export(report, outDir, fileName)
            ExportFormat.EXCEL -> ExcelExporter.export(report, outDir, fileName)
            ExportFormat.CSV -> CsvExporter.export(report, outDir, fileName)
        }
        return FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    }
}

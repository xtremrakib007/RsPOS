package com.rspos.opsreports.export

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.storage.FirebaseStorage
import com.rspos.opsreports.model.ReportExportLog
import com.rspos.opsreports.model.ReportFormat
import com.rspos.opsreports.model.ReportTable
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.io.File
import java.util.Date

/**
 * Export PDF/Excel/CSV — top-level entry point. Renders a ReportTable to
 * the requested format on local disk, uploads it to Firebase Storage under
 * companies/{companyId}/branches/{branchId}/reportExports/, and writes a
 * ReportExportLog row so Reports screens can show export history.
 */
class ReportExportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val storage: FirebaseStorage = FirebaseStorage.getInstance()
) {
    private fun exportLogRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("reportExportLogs")

    suspend fun export(
        companyId: String,
        branchId: String,
        reportType: String,
        table: ReportTable,
        format: ReportFormat,
        outputDir: File,
        exportedByUserId: String,
        periodStart: Date? = null,
        periodEnd: Date? = null
    ): AppResult<ReportExportLog> = try {
        val fileName = "${reportType}_${format.name.lowercase()}_${System.currentTimeMillis()}"
        val file = when (format) {
            ReportFormat.CSV -> CsvExporter.exportToFile(table, outputDir, fileName)
            ReportFormat.PDF -> PdfReportExporter.exportToFile(table, outputDir, fileName)
            ReportFormat.EXCEL -> ExcelExporter.exportToFile(table, outputDir, fileName)
        }

        val storageRef = storage.reference
            .child("companies/$companyId/branches/$branchId/reportExports/${file.name}")
        storageRef.putFile(android.net.Uri.fromFile(file)).await()
        val downloadUrl = storageRef.downloadUrl.await().toString()

        val ref = exportLogRef(companyId, branchId).document()
        val log = ReportExportLog(
            id = ref.id, companyId = companyId, branchId = branchId, reportType = reportType,
            format = format, periodStart = periodStart, periodEnd = periodEnd,
            fileUrl = downloadUrl, exportedByUserId = exportedByUserId
        )
        ref.set(log).await()
        AppResult.Success(log)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listExportHistory(companyId: String, branchId: String, reportType: String? = null): AppResult<List<ReportExportLog>> = try {
        val query = if (reportType != null) {
            exportLogRef(companyId, branchId).whereEqualTo("reportType", reportType)
        } else {
            exportLogRef(companyId, branchId)
        }
        val snap = query.get().await()
        AppResult.Success(snap.toObjects(ReportExportLog::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

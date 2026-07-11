package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.PerformanceReport
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Performance Reports. Inputs (sales totals, void/return counts) are
 * supplied by the caller from Phase 3's Sale/SaleReturn records rather than
 * queried directly here, so this package doesn't take a hard dependency on
 * com.rspos.sales — attendance and commission figures are pulled in directly
 * since those already live in this package.
 */
class PerformanceReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val attendanceRepository: AttendanceRepository = AttendanceRepository(firestore),
    private val commissionRepository: CommissionRepository = CommissionRepository(firestore)
) {
    private fun reportsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("performanceReports")

    suspend fun generateReport(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        periodStart: Date,
        periodEnd: Date,
        totalSalesAmount: Double,
        totalSalesCount: Int,
        voidedSalesCount: Int,
        returnsHandledCount: Int
    ): AppResult<PerformanceReport> = try {
        val attendanceResult = attendanceRepository.listForEmployee(companyId, branchId, employeeUserId, periodStart, periodEnd)
        val commissionResult = commissionRepository.listForEmployee(companyId, branchId, employeeUserId, periodStart, periodEnd)

        if (attendanceResult is AppResult.Error) return attendanceResult
        if (commissionResult is AppResult.Error) return commissionResult

        val attendance = (attendanceResult as AppResult.Success).data
        val commissions = (commissionResult as AppResult.Success).data

        val totalWorkedMinutes = attendance.mapNotNull { it.workedMinutes }.sum()
        val lateCount = attendance.count { it.isLate }
        val scheduledDays = attendance.size
        val attendanceRate = if (scheduledDays == 0) 0.0 else attendance.count { it.checkOutAt != null }.toDouble() / scheduledDays
        val totalCommission = commissions.sumOf { it.commissionAmount }
        val avgBasket = if (totalSalesCount == 0) 0.0 else totalSalesAmount / totalSalesCount

        val ref = reportsRef(companyId, branchId).document()
        val report = PerformanceReport(
            id = ref.id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId,
            periodStart = periodStart, periodEnd = periodEnd, totalSalesAmount = totalSalesAmount,
            totalSalesCount = totalSalesCount, averageBasketSize = avgBasket, totalCommissionEarned = totalCommission,
            totalHoursWorked = totalWorkedMinutes / 60.0, attendanceRate = attendanceRate, lateCount = lateCount,
            voidedSalesCount = voidedSalesCount, returnsHandledCount = returnsHandledCount, generatedAt = Date()
        )
        ref.set(report).await()
        AppResult.Success(report)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForEmployee(companyId: String, branchId: String, employeeUserId: String): AppResult<List<PerformanceReport>> = try {
        val snap = reportsRef(companyId, branchId).whereEqualTo("employeeUserId", employeeUserId).get().await()
        AppResult.Success(snap.toObjects(PerformanceReport::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

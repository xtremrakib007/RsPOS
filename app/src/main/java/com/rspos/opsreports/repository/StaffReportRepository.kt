package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.EmployeeProfile
import com.rspos.employee.model.EmploymentStatus
import com.rspos.employee.repository.AttendanceRepository
import com.rspos.employee.repository.CommissionRepository
import com.rspos.opsreports.model.StaffPerformanceLine
import com.rspos.opsreports.model.StaffReportSummary
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Staff Reports. Combines Phase 5's EmployeeProfile/Attendance/Commission
 * data with per-employee sales totals supplied by the caller (from Phase 6's
 * SalesLedgerRepository.listForCashier, keyed by employeeUserId), since
 * that keeps this repository from needing a hard dependency on which sales
 * source the caller is using.
 */
class StaffReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val attendanceRepository: AttendanceRepository = AttendanceRepository(firestore),
    private val commissionRepository: CommissionRepository = CommissionRepository(firestore)
) {
    private fun employeesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("employees")

    suspend fun generateSummary(
        companyId: String,
        branchId: String,
        periodStart: Date,
        periodEnd: Date,
        salesTotalsByEmployee: Map<String, Double> = emptyMap()
    ): AppResult<StaffReportSummary> = try {
        val employees = employeesRef(companyId, branchId)
            .whereEqualTo("status", EmploymentStatus.ACTIVE.name)
            .get().await().toObjects(EmployeeProfile::class.java)

        val lines = mutableListOf<StaffPerformanceLine>()
        var totalCommission = 0.0
        var totalAttendanceRate = 0.0

        for (employee in employees) {
            val attendanceResult = attendanceRepository.listForEmployee(companyId, branchId, employee.id, periodStart, periodEnd)
            val commissionResult = commissionRepository.listForEmployee(companyId, branchId, employee.id, periodStart, periodEnd)
            if (attendanceResult is AppResult.Error) return attendanceResult
            if (commissionResult is AppResult.Error) return commissionResult

            val attendance = (attendanceResult as AppResult.Success).data
            val commissions = (commissionResult as AppResult.Success).data
            val commissionEarned = commissions.sumOf { it.commissionAmount }
            val attendanceRate = if (attendance.isEmpty()) 0.0 else attendance.count { it.checkOutAt != null }.toDouble() / attendance.size

            totalCommission += commissionEarned
            totalAttendanceRate += attendanceRate

            lines.add(
                StaffPerformanceLine(
                    employeeUserId = employee.id, employeeName = employee.fullName,
                    totalSales = salesTotalsByEmployee[employee.id] ?: 0.0,
                    commissionEarned = commissionEarned, attendanceRate = attendanceRate
                )
            )
        }

        AppResult.Success(
            StaffReportSummary(
                employeeCount = employees.size, totalCommissionPaid = totalCommission,
                averageAttendanceRate = if (employees.isEmpty()) 0.0 else totalAttendanceRate / employees.size,
                topPerformers = lines.sortedByDescending { it.totalSales }.take(20)
            )
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

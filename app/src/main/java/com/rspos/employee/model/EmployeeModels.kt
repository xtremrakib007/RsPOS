package com.rspos.employee.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * Storage path: companies/{companyId}/branches/{branchId}/<collection>/{docId}
 * unless noted otherwise. Permission role names intentionally mirror the
 * `role` values already used by STFM/ERP (owner/admin/sub_admin/sales_rep/
 * delivery_man) plus POS-specific ones (cashier/manager).
 */

enum class EmploymentStatus { ACTIVE, ON_LEAVE, SUSPENDED, TERMINATED }

data class EmployeeProfile(
    @DocumentId val id: String = "", // same as the Firebase Auth uid
    val companyId: String = "",
    val branchId: String = "",
    val employeeCode: String = "", // human-readable staff ID, e.g. "EMP-0042"
    val fullName: String = "",
    val phone: String = "",
    val email: String = "",
    val role: String = "cashier", // owner | admin | manager | cashier | sales_rep | delivery_man ...
    val jobTitle: String = "",
    val photoUrl: String? = null,
    val icOrPassportNumber: String? = null,
    val hireDate: Date? = null,
    val baseSalary: Double = 0.0,
    val hourlyRate: Double? = null,
    val bankAccountNumber: String? = null,
    val bankName: String? = null,
    val emergencyContactName: String? = null,
    val emergencyContactPhone: String? = null,
    val status: EmploymentStatus = EmploymentStatus.ACTIVE,
    @ServerTimestamp val createdAt: Date? = null,
    val updatedAt: Date? = null
)

enum class AttendanceMethod { QR_SCAN, SELFIE, MANUAL, GPS_GEOFENCE }

data class AttendanceRecord(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val checkInAt: Date? = null,
    val checkOutAt: Date? = null,
    val checkInMethod: AttendanceMethod = AttendanceMethod.MANUAL,
    val checkOutMethod: AttendanceMethod? = null,
    val checkInPhotoUrl: String? = null,
    val checkOutPhotoUrl: String? = null,
    val checkInLat: Double? = null,
    val checkInLng: Double? = null,
    val checkOutLat: Double? = null,
    val checkOutLng: Double? = null,
    val workedMinutes: Int? = null, // computed on checkout
    val isLate: Boolean = false,
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class LeaveType { ANNUAL, MEDICAL, UNPAID, EMERGENCY, MATERNITY, PATERNITY, OTHER }
enum class LeaveStatus { PENDING, APPROVED, REJECTED, CANCELLED }

data class LeaveRequest(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val type: LeaveType = LeaveType.ANNUAL,
    val startDate: Date? = null,
    val endDate: Date? = null,
    val totalDays: Double = 0.0,
    val reason: String = "",
    val status: LeaveStatus = LeaveStatus.PENDING,
    val reviewedByUserId: String? = null,
    val reviewNote: String? = null,
    val attachmentUrl: String? = null, // e.g. medical certificate
    @ServerTimestamp val createdAt: Date? = null,
    val reviewedAt: Date? = null
)

/** Running leave-day balance per employee per calendar year, per leave type. */
data class LeaveBalance(
    @DocumentId val id: String = "", // "{employeeUserId}_{year}_{type}"
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val year: Int = 0,
    val type: LeaveType = LeaveType.ANNUAL,
    val entitledDays: Double = 0.0,
    val usedDays: Double = 0.0,
    val remainingDays: Double = 0.0
)

data class ShiftSchedule(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val scheduledStart: Date? = null,
    val scheduledEnd: Date? = null,
    val roleForShift: String = "", // e.g. "cashier", "floor", "stock"
    val note: String = "",
    val publishedByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class CommissionBasis { PERCENT_OF_SALE, FLAT_PER_SALE, PERCENT_OF_PRODUCT_MARGIN }
enum class CommissionStatus { ACCRUED, APPROVED, PAID, VOIDED }

/** Defines how commission is earned; one active rule per (branch, optional role/product category). */
data class CommissionRule(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val name: String = "",
    val basis: CommissionBasis = CommissionBasis.PERCENT_OF_SALE,
    val rate: Double = 0.0, // percentage (0-100) or flat amount, depending on `basis`
    val appliesToRole: String? = null, // null = applies to all roles
    val appliesToCategoryId: String? = null, // null = applies to all categories
    val isActive: Boolean = true,
    @ServerTimestamp val createdAt: Date? = null
)

/** One earned commission entry, generated per completed sale line/sale. */
data class CommissionEntry(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val saleId: String = "",
    val ruleId: String = "",
    val baseAmount: Double = 0.0, // the sale/margin amount commission was computed from
    val commissionAmount: Double = 0.0,
    val status: CommissionStatus = CommissionStatus.ACCRUED,
    val payoutBatchId: String? = null,
    @ServerTimestamp val createdAt: Date? = null,
    val paidAt: Date? = null
)

/** Snapshot metrics for one employee over a period; feeds Phase 8 Staff/Profit reports. */
data class PerformanceReport(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val employeeUserId: String = "",
    val periodStart: Date? = null,
    val periodEnd: Date? = null,
    val totalSalesAmount: Double = 0.0,
    val totalSalesCount: Int = 0,
    val averageBasketSize: Double = 0.0,
    val totalCommissionEarned: Double = 0.0,
    val totalHoursWorked: Double = 0.0,
    val attendanceRate: Double = 0.0, // 0.0 - 1.0
    val lateCount: Int = 0,
    val voidedSalesCount: Int = 0,
    val returnsHandledCount: Int = 0,
    val generatedAt: Date? = null
)

/** Fine-grained POS capability flags, distinct from the coarse `role` string on EmployeeProfile. */
enum class Permission {
    CASH_OPEN_CLOSE, CASH_IN_OUT, CASH_VOID_SALE, CASH_APPLY_DISCOUNT, CASH_PRICE_OVERRIDE,
    INVENTORY_ADJUST, INVENTORY_TRANSFER, INVENTORY_RECEIVE,
    EMPLOYEE_MANAGE, EMPLOYEE_APPROVE_LEAVE, EMPLOYEE_VIEW_PAYROLL,
    ACCOUNTING_VIEW, ACCOUNTING_MANAGE, REPORTS_VIEW, REPORTS_EXPORT,
    LOYALTY_MANAGE, SETTINGS_MANAGE
}

data class RolePermissionSet(
    @DocumentId val id: String = "", // role name, e.g. "cashier"
    val companyId: String = "",
    val role: String = "",
    val permissions: List<String> = emptyList(), // Permission.name values
    val updatedByUserId: String = "",
    val updatedAt: Date? = null
)

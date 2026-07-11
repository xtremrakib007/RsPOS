package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.ShiftSchedule
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Roster/shift scheduling — distinct from Phase 4's `Shift` (which tracks a
 * cashier's actual till session). This is the plan; Phase 4 shifts get
 * created against a register when the employee actually clocks into a till.
 */
class ShiftSchedulingRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun schedulesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("shiftSchedules")

    suspend fun publishShift(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        scheduledStart: Date,
        scheduledEnd: Date,
        roleForShift: String,
        publishedByUserId: String,
        note: String = ""
    ): AppResult<ShiftSchedule> = try {
        val ref = schedulesRef(companyId, branchId).document()
        val schedule = ShiftSchedule(
            id = ref.id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId,
            scheduledStart = scheduledStart, scheduledEnd = scheduledEnd, roleForShift = roleForShift,
            note = note, publishedByUserId = publishedByUserId
        )
        ref.set(schedule).await()
        AppResult.Success(schedule)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun updateShift(companyId: String, branchId: String, scheduleId: String, updates: Map<String, Any?>): AppResult<Unit> = try {
        schedulesRef(companyId, branchId).document(scheduleId).update(updates).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun deleteShift(companyId: String, branchId: String, scheduleId: String): AppResult<Unit> = try {
        schedulesRef(companyId, branchId).document(scheduleId).delete().await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForEmployee(companyId: String, branchId: String, employeeUserId: String, fromDate: Date, toDate: Date): AppResult<List<ShiftSchedule>> = try {
        val snap = schedulesRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .whereGreaterThanOrEqualTo("scheduledStart", fromDate)
            .whereLessThanOrEqualTo("scheduledStart", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(ShiftSchedule::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForBranch(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<ShiftSchedule>> = try {
        val snap = schedulesRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("scheduledStart", fromDate)
            .whereLessThanOrEqualTo("scheduledStart", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(ShiftSchedule::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

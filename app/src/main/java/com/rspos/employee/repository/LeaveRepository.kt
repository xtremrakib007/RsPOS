package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.LeaveBalance
import com.rspos.employee.model.LeaveRequest
import com.rspos.employee.model.LeaveStatus
import com.rspos.employee.model.LeaveType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Leave requests + running per-type/per-year balances. */
class LeaveRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun requestsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("leaveRequests")

    private fun balancesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("leaveBalances")

    suspend fun submitRequest(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        type: LeaveType,
        startDate: Date,
        endDate: Date,
        totalDays: Double,
        reason: String,
        attachmentUrl: String? = null
    ): AppResult<LeaveRequest> = try {
        val ref = requestsRef(companyId, branchId).document()
        val request = LeaveRequest(
            id = ref.id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId,
            type = type, startDate = startDate, endDate = endDate, totalDays = totalDays,
            reason = reason, status = LeaveStatus.PENDING, attachmentUrl = attachmentUrl
        )
        ref.set(request).await()
        AppResult.Success(request)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun reviewRequest(
        companyId: String,
        branchId: String,
        requestId: String,
        approve: Boolean,
        reviewedByUserId: String,
        reviewNote: String? = null
    ): AppResult<LeaveRequest> = try {
        val ref = requestsRef(companyId, branchId).document(requestId)
        val snap = ref.get().await()
        val request = snap.toObject(LeaveRequest::class.java)
            ?: return AppResult.Error(AppError.NotFound("Leave request $requestId not found"))
        if (request.status != LeaveStatus.PENDING) {
            return AppResult.Error(AppError.ValidationError("Leave request is not pending"))
        }
        val newStatus = if (approve) LeaveStatus.APPROVED else LeaveStatus.REJECTED
        ref.update(mapOf("status" to newStatus.name, "reviewedByUserId" to reviewedByUserId, "reviewNote" to reviewNote, "reviewedAt" to Date())).await()

        if (approve) {
            val year = java.util.Calendar.getInstance().apply { time = request.startDate ?: Date() }.get(java.util.Calendar.YEAR)
            adjustBalance(companyId, branchId, request.employeeUserId, year, request.type, request.totalDays)
        }
        AppResult.Success(request.copy(status = newStatus, reviewedByUserId = reviewedByUserId, reviewNote = reviewNote))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun cancelRequest(companyId: String, branchId: String, requestId: String): AppResult<Unit> = try {
        requestsRef(companyId, branchId).document(requestId).update("status", LeaveStatus.CANCELLED.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForEmployee(companyId: String, branchId: String, employeeUserId: String): AppResult<List<LeaveRequest>> = try {
        val snap = requestsRef(companyId, branchId).whereEqualTo("employeeUserId", employeeUserId).get().await()
        AppResult.Success(snap.toObjects(LeaveRequest::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listPending(companyId: String, branchId: String): AppResult<List<LeaveRequest>> = try {
        val snap = requestsRef(companyId, branchId).whereEqualTo("status", LeaveStatus.PENDING.name).get().await()
        AppResult.Success(snap.toObjects(LeaveRequest::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setEntitlement(companyId: String, branchId: String, employeeUserId: String, year: Int, type: LeaveType, entitledDays: Double): AppResult<Unit> = try {
        val id = "${employeeUserId}_${year}_${type.name}"
        val ref = balancesRef(companyId, branchId).document(id)
        val snap = ref.get().await()
        val used = snap.toObject(LeaveBalance::class.java)?.usedDays ?: 0.0
        ref.set(LeaveBalance(id = id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId, year = year, type = type, entitledDays = entitledDays, usedDays = used, remainingDays = entitledDays - used)).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    private suspend fun adjustBalance(companyId: String, branchId: String, employeeUserId: String, year: Int, type: LeaveType, daysUsed: Double) {
        val id = "${employeeUserId}_${year}_${type.name}"
        val ref = balancesRef(companyId, branchId).document(id)
        firestore.runTransaction { txn ->
            val snap = txn.get(ref)
            val balance = snap.toObject(LeaveBalance::class.java)
                ?: LeaveBalance(id = id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId, year = year, type = type)
            val newUsed = balance.usedDays + daysUsed
            val updated = balance.copy(usedDays = newUsed, remainingDays = balance.entitledDays - newUsed)
            txn.set(ref, updated)
        }.await()
    }

    suspend fun getBalance(companyId: String, branchId: String, employeeUserId: String, year: Int, type: LeaveType): AppResult<LeaveBalance?> = try {
        val id = "${employeeUserId}_${year}_${type.name}"
        val snap = balancesRef(companyId, branchId).document(id).get().await()
        AppResult.Success(snap.toObject(LeaveBalance::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

package com.rspos.cash.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.cash.model.CashSession
import com.rspos.cash.model.CashSessionStatus
import com.rspos.cash.model.Shift
import com.rspos.cash.model.ShiftStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Opening Cash / Closing Cash / Shift Management. A CashSession is the
 * source of truth for "is this till currently open" — CashMovementRepository
 * and CashDrawerReportRepository both key off sessionId.
 */
class CashSessionRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun sessionsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashSessions")

    private fun shiftsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("shifts")

    suspend fun openSession(
        companyId: String,
        branchId: String,
        registerId: String,
        openedByUserId: String,
        openingFloat: Double,
        openingNote: String = "",
        shiftId: String? = null
    ): AppResult<CashSession> = try {
        // Guard against double-opening the same register.
        val existing = sessionsRef(companyId, branchId)
            .whereEqualTo("registerId", registerId)
            .whereEqualTo("status", CashSessionStatus.OPEN.name)
            .get().await()
        if (!existing.isEmpty) {
            AppResult.Error(AppError.ValidationError("Register $registerId already has an open cash session"))
        } else {
            val ref = sessionsRef(companyId, branchId).document()
            val session = CashSession(
                id = ref.id,
                companyId = companyId,
                branchId = branchId,
                registerId = registerId,
                shiftId = shiftId,
                openedByUserId = openedByUserId,
                openingFloat = openingFloat,
                openingNote = openingNote,
                status = CashSessionStatus.OPEN,
                openedAt = Date()
            )
            ref.set(session).await()
            if (shiftId != null) {
                shiftsRef(companyId, branchId).document(shiftId)
                    .update(mapOf("cashSessionId" to ref.id, "status" to ShiftStatus.ACTIVE.name, "actualStart" to Date()))
                    .await()
            }
            AppResult.Success(session)
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /**
     * Closes a session. `expectedClosingCash` should be computed by the
     * caller from CashDrawerReportRepository.computeExpectedCash() just
     * before this call, so the variance is calculated against a fresh number.
     */
    suspend fun closeSession(
        companyId: String,
        branchId: String,
        sessionId: String,
        closedByUserId: String,
        expectedClosingCash: Double,
        countedClosingCash: Double,
        closingNote: String = ""
    ): AppResult<CashSession> = try {
        val ref = sessionsRef(companyId, branchId).document(sessionId)
        val variance = countedClosingCash - expectedClosingCash
        val updates = mapOf(
            "status" to CashSessionStatus.CLOSED.name,
            "closedByUserId" to closedByUserId,
            "expectedClosingCash" to expectedClosingCash,
            "countedClosingCash" to countedClosingCash,
            "variance" to variance,
            "closingNote" to closingNote,
            "closedAt" to Date()
        )
        ref.update(updates).await()
        val snap = ref.get().await()
        val session = snap.toObject(CashSession::class.java)
            ?: return AppResult.Error(AppError.NotFound("Cash session $sessionId not found after close"))

        if (session.shiftId != null) {
            shiftsRef(companyId, branchId).document(session.shiftId)
                .update(mapOf("status" to ShiftStatus.ENDED.name, "actualEnd" to Date()))
                .await()
        }
        AppResult.Success(session)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getOpenSessionForRegister(companyId: String, branchId: String, registerId: String): AppResult<CashSession?> = try {
        val snap = sessionsRef(companyId, branchId)
            .whereEqualTo("registerId", registerId)
            .whereEqualTo("status", CashSessionStatus.OPEN.name)
            .limit(1)
            .get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(CashSession::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getSession(companyId: String, branchId: String, sessionId: String): AppResult<CashSession> = try {
        val snap = sessionsRef(companyId, branchId).document(sessionId).get().await()
        snap.toObject(CashSession::class.java)?.let { AppResult.Success(it) }
            ?: AppResult.Error(AppError.NotFound("Cash session $sessionId not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listSessions(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<CashSession>> = try {
        val snap = sessionsRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("openedAt", fromDate)
            .whereLessThanOrEqualTo("openedAt", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(CashSession::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    // --- Shift Management ---

    suspend fun scheduleShift(
        companyId: String,
        branchId: String,
        registerId: String,
        employeeUserId: String,
        scheduledStart: Date,
        scheduledEnd: Date
    ): AppResult<Shift> = try {
        val ref = shiftsRef(companyId, branchId).document()
        val shift = Shift(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            registerId = registerId,
            employeeUserId = employeeUserId,
            status = ShiftStatus.SCHEDULED,
            scheduledStart = scheduledStart,
            scheduledEnd = scheduledEnd
        )
        ref.set(shift).await()
        AppResult.Success(shift)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listShiftsForEmployee(companyId: String, branchId: String, employeeUserId: String): AppResult<List<Shift>> = try {
        val snap = shiftsRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .get().await()
        AppResult.Success(snap.toObjects(Shift::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

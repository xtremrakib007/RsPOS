package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.AttendanceMethod
import com.rspos.employee.model.AttendanceRecord
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date
import java.util.concurrent.TimeUnit

/**
 * Attendance check-in/check-out. Reuses the same GPS/selfie patterns already
 * proven out in STFM's attendance check-in flow.
 */
class AttendanceRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun attendanceRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("attendance")

    private val lateGraceMinutes = 10L

    suspend fun checkIn(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        method: AttendanceMethod,
        scheduledStart: Date? = null,
        photoUrl: String? = null,
        lat: Double? = null,
        lng: Double? = null
    ): AppResult<AttendanceRecord> = try {
        val open = attendanceRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .whereEqualTo("checkOutAt", null)
            .limit(1)
            .get().await()
        if (!open.isEmpty) {
            AppResult.Error(AppError.ValidationError("Employee already has an open attendance session"))
        } else {
            val now = Date()
            val isLate = scheduledStart != null &&
                TimeUnit.MILLISECONDS.toMinutes(now.time - scheduledStart.time) > lateGraceMinutes
            val ref = attendanceRef(companyId, branchId).document()
            val record = AttendanceRecord(
                id = ref.id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId,
                checkInAt = now, checkInMethod = method, checkInPhotoUrl = photoUrl,
                checkInLat = lat, checkInLng = lng, isLate = isLate
            )
            ref.set(record).await()
            AppResult.Success(record)
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun checkOut(
        companyId: String,
        branchId: String,
        attendanceRecordId: String,
        method: AttendanceMethod,
        photoUrl: String? = null,
        lat: Double? = null,
        lng: Double? = null
    ): AppResult<AttendanceRecord> = try {
        val ref = attendanceRef(companyId, branchId).document(attendanceRecordId)
        val snap = ref.get().await()
        val existing = snap.toObject(AttendanceRecord::class.java)
            ?: return AppResult.Error(AppError.NotFound("Attendance record $attendanceRecordId not found"))
        if (existing.checkOutAt != null) {
            return AppResult.Error(AppError.ValidationError("Attendance record already checked out"))
        }
        val now = Date()
        val workedMinutes = if (existing.checkInAt != null)
            TimeUnit.MILLISECONDS.toMinutes(now.time - existing.checkInAt.time).toInt() else null

        val updates = mapOf(
            "checkOutAt" to now, "checkOutMethod" to method.name,
            "checkOutPhotoUrl" to photoUrl, "checkOutLat" to lat, "checkOutLng" to lng,
            "workedMinutes" to workedMinutes
        )
        ref.update(updates).await()
        AppResult.Success(existing.copy(checkOutAt = now, checkOutMethod = method, checkOutPhotoUrl = photoUrl, checkOutLat = lat, checkOutLng = lng, workedMinutes = workedMinutes))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getOpenSession(companyId: String, branchId: String, employeeUserId: String): AppResult<AttendanceRecord?> = try {
        val snap = attendanceRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .whereEqualTo("checkOutAt", null)
            .limit(1)
            .get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(AttendanceRecord::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForEmployee(companyId: String, branchId: String, employeeUserId: String, fromDate: Date, toDate: Date): AppResult<List<AttendanceRecord>> = try {
        val snap = attendanceRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .whereGreaterThanOrEqualTo("checkInAt", fromDate)
            .whereLessThanOrEqualTo("checkInAt", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(AttendanceRecord::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

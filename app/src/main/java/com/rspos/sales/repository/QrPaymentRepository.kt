package com.rspos.sales.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.sales.model.QrPaymentRequest
import com.rspos.sales.model.QrPaymentStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Calendar
import java.util.Date

/**
 * Provider-agnostic QR payment flow:
 *  1. createRequest() generates a QR payload for the till to display/print
 *  2. The actual scan-and-pay happens on the customer's banking/wallet app —
 *     outside this codebase.
 *  3. Confirmation arrives one of two ways, both landing on confirmPayment():
 *       a) A Cloud Function webhook from the payment provider (recommended;
 *          wire the provider's callback to a Cloud Function that calls this
 *          repository with server credentials), or
 *       b) Manual "I've received payment" confirmation by the cashier, for
 *          providers without a webhook (confirmedManually = true) — use
 *          sparingly since it's not verifiable server-side.
 *
 * `qrPayload` format depends on `provider` — for EMVCo-style merchant-presented
 * QR (common in Bangladesh/India: bKash, Nagad, UPI, etc.) this is typically a
 * formatted string per that provider's spec; generate it in a provider-specific
 * helper and pass the finished string in here.
 */
class QrPaymentRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun requestsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("qrPaymentRequests")

    suspend fun createRequest(
        companyId: String,
        branchId: String,
        saleId: String,
        amount: Double,
        provider: String,
        qrPayload: String,
        expiryMinutes: Int = 10
    ): AppResult<QrPaymentRequest> = try {
        val ref = requestsRef(companyId, branchId).document()
        val expiresAt = Calendar.getInstance().apply { add(Calendar.MINUTE, expiryMinutes) }.time
        val request = QrPaymentRequest(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            saleId = saleId,
            amount = amount,
            provider = provider,
            qrPayload = qrPayload,
            status = QrPaymentStatus.PENDING,
            expiresAt = expiresAt
        )
        ref.set(request).await()
        AppResult.Success(request)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun confirmPayment(
        companyId: String,
        branchId: String,
        requestId: String,
        providerReference: String?
    ): AppResult<Unit> = try {
        val ref = requestsRef(companyId, branchId).document(requestId)
        val snap = ref.get().await()
        val request = snap.toObject(QrPaymentRequest::class.java)
            ?: return AppResult.Error(AppError.NotFound("QR payment request not found"))

        if (request.status != QrPaymentStatus.PENDING) {
            return AppResult.Error(AppError.ValidationError("Request already ${request.status}"))
        }
        if (request.expiresAt != null && request.expiresAt.before(Date())) {
            ref.update("status", QrPaymentStatus.EXPIRED.name).await()
            return AppResult.Error(AppError.ValidationError("QR payment request expired"))
        }

        ref.update(
            mapOf(
                "status" to QrPaymentStatus.PAID.name,
                "providerReference" to providerReference,
                "paidAt" to Date()
            )
        ).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun cancelRequest(companyId: String, branchId: String, requestId: String): AppResult<Unit> = try {
        requestsRef(companyId, branchId).document(requestId).update("status", QrPaymentStatus.CANCELLED.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getStatus(companyId: String, branchId: String, requestId: String): AppResult<QrPaymentStatus> = try {
        val snap = requestsRef(companyId, branchId).document(requestId).get().await()
        val request = snap.toObject(QrPaymentRequest::class.java)
            ?: return AppResult.Error(AppError.NotFound("Request not found"))
        AppResult.Success(request.status)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

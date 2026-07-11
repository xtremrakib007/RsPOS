package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.PayableStatus
import com.rspos.accounting.model.SupplierPayable
import com.rspos.accounting.model.SupplierPayment
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Supplier Payables. Normally created from Phase 2's GoodsReceivingRepository once goods are received on credit. */
class PayablesRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun payablesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("supplierPayables")

    private fun paymentsRef(companyId: String, branchId: String, payableId: String) =
        payablesRef(companyId, branchId).document(payableId).collection("payments")

    suspend fun createPayable(
        companyId: String,
        branchId: String,
        supplierId: String,
        purchaseOrderId: String?,
        originalAmount: Double,
        dueDate: Date?
    ): AppResult<SupplierPayable> = try {
        val ref = payablesRef(companyId, branchId).document()
        val payable = SupplierPayable(
            id = ref.id, companyId = companyId, branchId = branchId, supplierId = supplierId,
            purchaseOrderId = purchaseOrderId, originalAmount = originalAmount, amountPaid = 0.0,
            balance = originalAmount, dueDate = dueDate, status = PayableStatus.OPEN
        )
        ref.set(payable).await()
        AppResult.Success(payable)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun recordPayment(
        companyId: String,
        branchId: String,
        payableId: String,
        amount: Double,
        method: String,
        paidByUserId: String,
        reference: String? = null
    ): AppResult<SupplierPayable> {
        val ref = payablesRef(companyId, branchId).document(payableId)
        return try {
            val updated = firestore.runTransaction { txn ->
                val snap = txn.get(ref)
                val payable = snap.toObject(SupplierPayable::class.java)
                    ?: throw IllegalStateException("Payable not found")
                if (amount > payable.balance + 0.01) throw IllegalStateException("OVERPAYMENT:${payable.balance}")

                val newPaid = payable.amountPaid + amount
                val newBalance = payable.originalAmount - newPaid
                val newStatus = if (newBalance <= 0.01) PayableStatus.PAID else PayableStatus.PARTIALLY_PAID
                txn.update(ref, mapOf("amountPaid" to newPaid, "balance" to newBalance, "status" to newStatus.name))
                payable.copy(amountPaid = newPaid, balance = newBalance, status = newStatus)
            }.await()

            paymentsRef(companyId, branchId, payableId).add(
                SupplierPayment(payableId = payableId, amount = amount, method = method, paidByUserId = paidByUserId, reference = reference)
            ).await()

            AppResult.Success(updated)
        } catch (e: Exception) {
            val msg = e.message ?: ""
            if (msg.startsWith("OVERPAYMENT:")) {
                AppResult.Error(AppError.ValidationError("Payment exceeds remaining balance of ${msg.substringAfter(":")}"))
            } else {
                AppResult.Error(AppError.Unknown(e))
            }
        }
    }

    suspend fun listOpenForSupplier(companyId: String, branchId: String, supplierId: String): AppResult<List<SupplierPayable>> = try {
        val snap = payablesRef(companyId, branchId)
            .whereEqualTo("supplierId", supplierId)
            .whereIn("status", listOf(PayableStatus.OPEN.name, PayableStatus.PARTIALLY_PAID.name, PayableStatus.OVERDUE.name))
            .get().await()
        AppResult.Success(snap.toObjects(SupplierPayable::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun markOverdue(companyId: String, branchId: String): AppResult<Int> = try {
        val now = Date()
        val snap = payablesRef(companyId, branchId)
            .whereIn("status", listOf(PayableStatus.OPEN.name, PayableStatus.PARTIALLY_PAID.name))
            .get().await()
        var flagged = 0
        for (doc in snap.documents) {
            val payable = doc.toObject(SupplierPayable::class.java) ?: continue
            if (payable.dueDate != null && payable.dueDate.before(now)) {
                doc.reference.update("status", PayableStatus.OVERDUE.name).await()
                flagged++
            }
        }
        AppResult.Success(flagged)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

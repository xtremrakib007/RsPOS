package com.rspos.sales.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.sales.model.CreditPayment
import com.rspos.sales.model.CreditSale
import com.rspos.sales.model.CreditSaleStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Companion to SaleRepository.completeSale(isCreditSale = true). Call
 * createFromSale() right after a credit sale completes so the outstanding
 * balance shows up in receivables (feeds Phase 6 Accounting's
 * Customer Receivables report).
 */
class CreditSaleRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun creditSalesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("creditSales")

    private fun paymentsRef(companyId: String, branchId: String, creditSaleId: String) =
        creditSalesRef(companyId, branchId).document(creditSaleId).collection("payments")

    suspend fun createFromSale(
        companyId: String,
        branchId: String,
        saleId: String,
        customerId: String,
        principal: Double,
        amountAlreadyPaid: Double,
        dueDate: Date?
    ): AppResult<CreditSale> = try {
        val balance = principal - amountAlreadyPaid
        val ref = creditSalesRef(companyId, branchId).document()
        val creditSale = CreditSale(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            saleId = saleId,
            customerId = customerId,
            principal = principal,
            amountPaid = amountAlreadyPaid,
            balance = balance,
            dueDate = dueDate,
            status = if (balance <= 0.01) CreditSaleStatus.PAID
                      else if (amountAlreadyPaid > 0) CreditSaleStatus.PARTIALLY_PAID
                      else CreditSaleStatus.OPEN
        )
        ref.set(creditSale).await()
        AppResult.Success(creditSale)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun recordPayment(
        companyId: String,
        branchId: String,
        creditSaleId: String,
        amount: Double,
        method: com.rspos.sales.model.PaymentMethod,
        receivedByUserId: String
    ): AppResult<CreditSale> {
        val ref = creditSalesRef(companyId, branchId).document(creditSaleId)
        return try {
            val updated = firestore.runTransaction { txn ->
                val snap = txn.get(ref)
                val creditSale = snap.toObject(CreditSale::class.java)
                    ?: throw IllegalStateException("Credit sale not found")

                if (amount > creditSale.balance + 0.01) {
                    throw IllegalStateException("OVERPAYMENT:${creditSale.balance}")
                }

                val newPaid = creditSale.amountPaid + amount
                val newBalance = creditSale.principal - newPaid
                val newStatus = if (newBalance <= 0.01) CreditSaleStatus.PAID else CreditSaleStatus.PARTIALLY_PAID

                txn.update(ref, mapOf("amountPaid" to newPaid, "balance" to newBalance, "status" to newStatus.name))
                creditSale.copy(amountPaid = newPaid, balance = newBalance, status = newStatus)
            }.await()

            paymentsRef(companyId, branchId, creditSaleId).add(
                CreditPayment(
                    creditSaleId = creditSaleId,
                    amount = amount,
                    method = method,
                    receivedByUserId = receivedByUserId
                )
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

    suspend fun getOpenCreditSalesForCustomer(companyId: String, branchId: String, customerId: String): AppResult<List<CreditSale>> = try {
        val snap = creditSalesRef(companyId, branchId)
            .whereEqualTo("customerId", customerId)
            .whereIn("status", listOf(CreditSaleStatus.OPEN.name, CreditSaleStatus.PARTIALLY_PAID.name, CreditSaleStatus.OVERDUE.name))
            .get().await()
        AppResult.Success(snap.toObjects(CreditSale::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Run periodically (e.g. daily WorkManager job) to flag past-due credit sales for the Overdue report. */
    suspend fun markOverdue(companyId: String, branchId: String): AppResult<Int> = try {
        val now = Date()
        val snap = creditSalesRef(companyId, branchId)
            .whereIn("status", listOf(CreditSaleStatus.OPEN.name, CreditSaleStatus.PARTIALLY_PAID.name))
            .get().await()
        var flagged = 0
        for (doc in snap.documents) {
            val creditSale = doc.toObject(CreditSale::class.java) ?: continue
            if (creditSale.dueDate != null && creditSale.dueDate.before(now)) {
                doc.reference.update("status", CreditSaleStatus.OVERDUE.name).await()
                flagged++
            }
        }
        AppResult.Success(flagged)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

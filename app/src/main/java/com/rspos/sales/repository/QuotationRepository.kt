package com.rspos.sales.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.sales.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

class QuotationRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val saleRepository: SaleRepository
) {
    private fun quotesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("quotations")

    private suspend fun nextQuoteNumber(companyId: String, branchId: String): String {
        val counterRef = firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("counters").document("quotation")
        val next = firestore.runTransaction { txn ->
            val snap = txn.get(counterRef)
            val current = snap.getLong("value") ?: 0L
            val updated = current + 1
            txn.set(counterRef, mapOf("value" to updated))
            updated
        }.await()
        return "QT-%06d".format(next)
    }

    suspend fun createQuotation(
        companyId: String,
        branchId: String,
        customerId: String?,
        customerNameFreeText: String?,
        items: List<SaleLineItem>,
        validUntil: Date?,
        createdByUserId: String,
        note: String = ""
    ): AppResult<Quotation> = try {
        val subtotal = items.sumOf { it.lineTotal }
        val ref = quotesRef(companyId, branchId).document()
        val quotation = Quotation(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            quoteNumber = nextQuoteNumber(companyId, branchId),
            customerId = customerId,
            customerNameFreeText = customerNameFreeText,
            items = items,
            subtotal = subtotal,
            total = subtotal,
            validUntil = validUntil,
            status = QuotationStatus.DRAFT,
            createdByUserId = createdByUserId,
            note = note
        )
        ref.set(quotation).await()
        AppResult.Success(quotation)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun markSent(companyId: String, branchId: String, quoteId: String): AppResult<Unit> =
        updateStatus(companyId, branchId, quoteId, QuotationStatus.SENT)

    suspend fun markAccepted(companyId: String, branchId: String, quoteId: String): AppResult<Unit> =
        updateStatus(companyId, branchId, quoteId, QuotationStatus.ACCEPTED)

    suspend fun markRejected(companyId: String, branchId: String, quoteId: String): AppResult<Unit> =
        updateStatus(companyId, branchId, quoteId, QuotationStatus.REJECTED)

    /**
     * Converts an accepted quotation into a HELD sale, ready for the cashier
     * to take payment against (reusing Hold/Resume + Split Payment flow).
     * Does not touch stock — that happens when the resulting sale is completed.
     */
    suspend fun convertToSale(
        companyId: String,
        branchId: String,
        quoteId: String,
        cashierUserId: String
    ): AppResult<com.rspos.sales.model.Sale> {
        val snap = quotesRef(companyId, branchId).document(quoteId).get().await()
        val quotation = snap.toObject(Quotation::class.java)
            ?: return AppResult.Error(AppError.NotFound("Quotation not found"))

        if (quotation.status != QuotationStatus.ACCEPTED) {
            return AppResult.Error(AppError.ValidationError("Quotation must be ACCEPTED before converting (was ${quotation.status})"))
        }

        val saleResult = saleRepository.holdSale(
            companyId, branchId, cashierUserId, quotation.items,
            heldLabel = "From quote ${quotation.quoteNumber}",
            customerId = quotation.customerId
        )

        return when (saleResult) {
            is AppResult.Error -> AppResult.Error(saleResult.error)
            is AppResult.Success -> {
                quotesRef(companyId, branchId).document(quoteId).update(
                    mapOf("status" to QuotationStatus.CONVERTED.name, "convertedSaleId" to saleResult.data.id)
                ).await()
                AppResult.Success(saleResult.data)
            }
        }
    }

    private suspend fun updateStatus(companyId: String, branchId: String, quoteId: String, status: QuotationStatus): AppResult<Unit> = try {
        quotesRef(companyId, branchId).document(quoteId).update("status", status.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getExpiredQuotations(companyId: String, branchId: String): AppResult<List<Quotation>> = try {
        val now = Date()
        val snap = quotesRef(companyId, branchId)
            .whereIn("status", listOf(QuotationStatus.DRAFT.name, QuotationStatus.SENT.name))
            .get().await()
        AppResult.Success(
            snap.toObjects(Quotation::class.java).filter { it.validUntil != null && it.validUntil.before(now) }
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

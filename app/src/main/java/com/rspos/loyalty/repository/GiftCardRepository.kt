package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.GiftCard
import com.rspos.loyalty.model.GiftCardStatus
import com.rspos.loyalty.model.GiftCardTransaction
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Gift Cards. Document ID is the card code, scanned/typed at checkout. */
class GiftCardRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun cardsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("giftCards")

    private fun transactionsRef(companyId: String, branchId: String, cardId: String) =
        cardsRef(companyId, branchId).document(cardId).collection("transactions")

    suspend fun issueCard(
        companyId: String,
        branchId: String,
        code: String,
        initialValue: Double,
        purchasedBySaleId: String?,
        issuedToCustomerId: String? = null,
        expiresAt: Date? = null,
        performedByUserId: String
    ): AppResult<GiftCard> = try {
        val existing = cardsRef(companyId, branchId).document(code).get().await()
        if (existing.exists()) {
            AppResult.Error(AppError.ValidationError("Gift card code $code already issued"))
        } else {
            val card = GiftCard(
                id = code, companyId = companyId, branchId = branchId, initialValue = initialValue,
                currentBalance = initialValue, issuedToCustomerId = issuedToCustomerId,
                purchasedBySaleId = purchasedBySaleId, status = GiftCardStatus.ACTIVE,
                issuedAt = Date(), expiresAt = expiresAt
            )
            cardsRef(companyId, branchId).document(code).set(card).await()
            transactionsRef(companyId, branchId, code).add(
                GiftCardTransaction(giftCardId = code, amount = initialValue, saleId = purchasedBySaleId, performedByUserId = performedByUserId)
            ).await()
            AppResult.Success(card)
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun redeem(companyId: String, branchId: String, code: String, amount: Double, saleId: String, performedByUserId: String): AppResult<GiftCard> {
        val ref = cardsRef(companyId, branchId).document(code)
        return try {
            val updated = firestore.runTransaction { txn ->
                val snap = txn.get(ref)
                val card = snap.toObject(GiftCard::class.java) ?: throw IllegalStateException("Gift card not found")
                if (card.status != GiftCardStatus.ACTIVE) throw IllegalStateException("Gift card is ${card.status}")
                if (amount > card.currentBalance) throw IllegalStateException("INSUFFICIENT_BALANCE:${card.currentBalance}")

                val newBalance = card.currentBalance - amount
                val newStatus = if (newBalance <= 0.01) GiftCardStatus.REDEEMED else GiftCardStatus.ACTIVE
                txn.update(ref, mapOf("currentBalance" to newBalance, "status" to newStatus.name))
                card.copy(currentBalance = newBalance, status = newStatus)
            }.await()

            transactionsRef(companyId, branchId, code).add(
                GiftCardTransaction(giftCardId = code, amount = -amount, saleId = saleId, performedByUserId = performedByUserId)
            ).await()

            AppResult.Success(updated)
        } catch (e: Exception) {
            val msg = e.message ?: ""
            if (msg.startsWith("INSUFFICIENT_BALANCE:")) {
                AppResult.Error(AppError.ValidationError("Insufficient gift card balance: ${msg.substringAfter(":")} available"))
            } else {
                AppResult.Error(AppError.Unknown(e))
            }
        }
    }

    suspend fun getCard(companyId: String, branchId: String, code: String): AppResult<GiftCard> = try {
        val snap = cardsRef(companyId, branchId).document(code).get().await()
        snap.toObject(GiftCard::class.java)?.let { AppResult.Success(it) }
            ?: AppResult.Error(AppError.NotFound("Gift card $code not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun disableCard(companyId: String, branchId: String, code: String): AppResult<Unit> = try {
        cardsRef(companyId, branchId).document(code).update("status", GiftCardStatus.DISABLED.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

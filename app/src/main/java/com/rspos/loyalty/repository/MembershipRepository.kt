package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.MembershipCard
import com.rspos.loyalty.model.MembershipTier
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Membership Cards. */
class MembershipRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun cardsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("membershipCards")

    suspend fun issueCard(
        companyId: String,
        branchId: String,
        customerId: String,
        cardNumber: String,
        tier: MembershipTier = MembershipTier.BRONZE,
        expiresAt: Date? = null
    ): AppResult<MembershipCard> = try {
        val existing = cardsRef(companyId, branchId).document(cardNumber).get().await()
        if (existing.exists()) {
            AppResult.Error(AppError.ValidationError("Card number $cardNumber already issued"))
        } else {
            val card = MembershipCard(
                id = cardNumber, companyId = companyId, branchId = branchId, customerId = customerId,
                cardNumber = cardNumber, tier = tier, isActive = true, issuedAt = Date(), expiresAt = expiresAt
            )
            cardsRef(companyId, branchId).document(cardNumber).set(card).await()
            AppResult.Success(card)
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun upgradeTier(companyId: String, branchId: String, cardNumber: String, newTier: MembershipTier): AppResult<Unit> = try {
        cardsRef(companyId, branchId).document(cardNumber).update("tier", newTier.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setActive(companyId: String, branchId: String, cardNumber: String, isActive: Boolean): AppResult<Unit> = try {
        cardsRef(companyId, branchId).document(cardNumber).update("isActive", isActive).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getByCardNumber(companyId: String, branchId: String, cardNumber: String): AppResult<MembershipCard?> = try {
        val snap = cardsRef(companyId, branchId).document(cardNumber).get().await()
        AppResult.Success(snap.toObject(MembershipCard::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getForCustomer(companyId: String, branchId: String, customerId: String): AppResult<MembershipCard?> = try {
        val snap = cardsRef(companyId, branchId).whereEqualTo("customerId", customerId).limit(1).get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(MembershipCard::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

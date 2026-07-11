package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.PromotionType
import com.rspos.loyalty.model.PromotionalPricing
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Promotional Pricing — time-boxed price overrides evaluated at checkout, applied automatically (no code needed, unlike Coupons). */
class PromotionalPricingRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun promotionsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("promotionalPricing")

    suspend fun createPromotion(promotion: PromotionalPricing): AppResult<PromotionalPricing> = try {
        val ref = promotionsRef(promotion.companyId, promotion.branchId).document()
        val withId = promotion.copy(id = ref.id)
        ref.set(withId).await()
        AppResult.Success(withId)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setActive(companyId: String, branchId: String, promotionId: String, isActive: Boolean): AppResult<Unit> = try {
        promotionsRef(companyId, branchId).document(promotionId).update("isActive", isActive).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listCurrentlyActive(companyId: String, branchId: String): AppResult<List<PromotionalPricing>> = try {
        val now = Date()
        val snap = promotionsRef(companyId, branchId).whereEqualTo("isActive", true).get().await()
        val active = snap.toObjects(PromotionalPricing::class.java).filter {
            (it.startsAt == null || !it.startsAt.after(now)) && (it.endsAt == null || !it.endsAt.before(now))
        }.sortedByDescending { it.priority }
        AppResult.Success(active)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Highest-priority applicable promotion for a given product/category, if any — used at checkout for price resolution. */
    suspend fun resolvePriceForProduct(companyId: String, branchId: String, productId: String, categoryId: String?, basePrice: Double): AppResult<Double> {
        val activeResult = listCurrentlyActive(companyId, branchId)
        if (activeResult is AppResult.Error) return activeResult
        val active = (activeResult as AppResult.Success).data

        val match = active.firstOrNull {
            it.applicableProductIds.contains(productId) || (categoryId != null && it.applicableCategoryIds.contains(categoryId))
        } ?: return AppResult.Success(basePrice)

        val price = when (match.type) {
            PromotionType.PERCENT_OFF -> basePrice * (1 - match.value / 100.0)
            PromotionType.AMOUNT_OFF -> (basePrice - match.value).coerceAtLeast(0.0)
            PromotionType.FIXED_PRICE -> match.value
            PromotionType.BUNDLE -> basePrice // bundle math is handled by the caller across multiple line items
        }
        return AppResult.Success(price)
    }
}

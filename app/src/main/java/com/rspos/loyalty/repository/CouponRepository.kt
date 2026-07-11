package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.Coupon
import com.rspos.loyalty.model.CouponRedemption
import com.rspos.loyalty.model.CouponStatus
import com.rspos.loyalty.model.CouponType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Coupons. */
class CouponRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun couponsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("coupons")

    private fun redemptionsRef(companyId: String, branchId: String, couponId: String) =
        couponsRef(companyId, branchId).document(couponId).collection("redemptions")

    suspend fun createCoupon(coupon: Coupon): AppResult<Coupon> = try {
        val ref = couponsRef(coupon.companyId, coupon.branchId).document()
        val withId = coupon.copy(id = ref.id)
        ref.set(withId).await()
        AppResult.Success(withId)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getByCode(companyId: String, branchId: String, code: String): AppResult<Coupon?> = try {
        val snap = couponsRef(companyId, branchId).whereEqualTo("code", code).limit(1).get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(Coupon::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Validates eligibility and computes the discount without redeeming — call this at cart-preview time. */
    suspend fun validateForCart(companyId: String, branchId: String, code: String, cartSubtotal: Double, customerId: String?): AppResult<Double> {
        val couponResult = getByCode(companyId, branchId, code)
        if (couponResult is AppResult.Error) return couponResult
        val coupon = (couponResult as AppResult.Success).data
            ?: return AppResult.Error(AppError.NotFound("Coupon code $code not found"))

        val now = Date()
        if (coupon.status != CouponStatus.ACTIVE) return AppResult.Error(AppError.ValidationError("Coupon is not active"))
        if (coupon.startsAt != null && coupon.startsAt.after(now)) return AppResult.Error(AppError.ValidationError("Coupon is not yet valid"))
        if (coupon.expiresAt != null && coupon.expiresAt.before(now)) return AppResult.Error(AppError.ValidationError("Coupon has expired"))
        if (cartSubtotal < coupon.minSpend) return AppResult.Error(AppError.ValidationError("Minimum spend of ${coupon.minSpend} required"))
        if (coupon.maxRedemptions != null && coupon.redemptionCount >= coupon.maxRedemptions) {
            return AppResult.Error(AppError.ValidationError("Coupon has reached its redemption limit"))
        }
        if (coupon.perCustomerLimit != null && customerId != null) {
            val used = redemptionsRef(companyId, branchId, coupon.id).whereEqualTo("customerId", customerId).get().await().size()
            if (used >= coupon.perCustomerLimit) return AppResult.Error(AppError.ValidationError("Coupon already used by this customer"))
        }

        val discount = when (coupon.type) {
            CouponType.PERCENT_OFF -> {
                val raw = cartSubtotal * (coupon.value / 100.0)
                coupon.maxDiscountAmount?.let { minOf(raw, it) } ?: raw
            }
            CouponType.AMOUNT_OFF -> minOf(coupon.value, cartSubtotal)
            CouponType.FREE_ITEM, CouponType.BUY_X_GET_Y -> 0.0 // handled at line-item level by the caller
        }
        return AppResult.Success(discount)
    }

    suspend fun redeem(companyId: String, branchId: String, couponId: String, saleId: String, discountAmount: Double, customerId: String? = null): AppResult<Unit> = try {
        couponsRef(companyId, branchId).document(couponId).update("redemptionCount", com.google.firebase.firestore.FieldValue.increment(1)).await()
        redemptionsRef(companyId, branchId, couponId).add(
            CouponRedemption(couponId = couponId, customerId = customerId, saleId = saleId, discountAmount = discountAmount)
        ).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setStatus(companyId: String, branchId: String, couponId: String, status: CouponStatus): AppResult<Unit> = try {
        couponsRef(companyId, branchId).document(couponId).update("status", status.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listActive(companyId: String, branchId: String): AppResult<List<Coupon>> = try {
        val snap = couponsRef(companyId, branchId).whereEqualTo("status", CouponStatus.ACTIVE.name).get().await()
        AppResult.Success(snap.toObjects(Coupon::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

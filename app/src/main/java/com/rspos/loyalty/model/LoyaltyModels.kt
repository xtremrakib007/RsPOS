package com.rspos.loyalty.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/** Storage path: companies/{companyId}/branches/{branchId}/<collection>/{docId} unless noted otherwise. */

enum class MembershipTier { BRONZE, SILVER, GOLD, PLATINUM }

data class MembershipCard(
    @DocumentId val id: String = "", // card number / QR payload
    val companyId: String = "",
    val branchId: String = "",
    val customerId: String = "",
    val cardNumber: String = "",
    val tier: MembershipTier = MembershipTier.BRONZE,
    val isActive: Boolean = true,
    val issuedAt: Date? = null,
    val expiresAt: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

enum class LoyaltyTransactionType { EARN, REDEEM, EXPIRE, ADJUSTMENT, BONUS }

data class LoyaltyPointsLedgerEntry(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val customerId: String = "",
    val type: LoyaltyTransactionType = LoyaltyTransactionType.EARN,
    val points: Int = 0, // always positive; direction implied by `type`
    val saleId: String? = null,
    val note: String = "",
    val performedByUserId: String? = null,
    val expiresAt: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

data class LoyaltyPointsBalance(
    @DocumentId val id: String = "", // customerId
    val companyId: String = "",
    val branchId: String = "",
    val customerId: String = "",
    val totalPoints: Int = 0,
    val lifetimeEarned: Int = 0,
    val lifetimeRedeemed: Int = 0,
    val updatedAt: Date? = null
)

/** How many currency units 1 loyalty point is worth when redeemed, and the earn rate. Company-wide config. */
data class LoyaltyProgramConfig(
    @DocumentId val id: String = "default",
    val companyId: String = "",
    val pointsPerCurrencyUnit: Double = 1.0, // points earned per RM1 spent
    val redemptionValuePerPoint: Double = 0.01, // RM value of 1 point when redeemed
    val minPointsToRedeem: Int = 100,
    val pointsExpiryDays: Int? = 365,
    val updatedAt: Date? = null
)

enum class CouponType { PERCENT_OFF, AMOUNT_OFF, FREE_ITEM, BUY_X_GET_Y }
enum class CouponStatus { ACTIVE, EXPIRED, DISABLED, EXHAUSTED }

data class Coupon(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val code: String = "", // customer-facing code, e.g. "WELCOME10"
    val type: CouponType = CouponType.PERCENT_OFF,
    val value: Double = 0.0, // percent (0-100) or flat amount, depending on `type`
    val minSpend: Double = 0.0,
    val maxDiscountAmount: Double? = null, // caps PERCENT_OFF discounts
    val applicableCategoryIds: List<String> = emptyList(), // empty = all categories
    val maxRedemptions: Int? = null, // null = unlimited
    val redemptionCount: Int = 0,
    val perCustomerLimit: Int? = 1,
    val status: CouponStatus = CouponStatus.ACTIVE,
    val startsAt: Date? = null,
    val expiresAt: Date? = null,
    val createdByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

data class CouponRedemption(
    @DocumentId val id: String = "",
    val couponId: String = "",
    val customerId: String? = null,
    val saleId: String = "",
    val discountAmount: Double = 0.0,
    @ServerTimestamp val redeemedAt: Date? = null
)

enum class GiftCardStatus { ACTIVE, REDEEMED, EXPIRED, DISABLED }

data class GiftCard(
    @DocumentId val id: String = "", // gift card code/number
    val companyId: String = "",
    val branchId: String = "",
    val initialValue: Double = 0.0,
    val currentBalance: Double = 0.0,
    val issuedToCustomerId: String? = null,
    val purchasedBySaleId: String? = null,
    val status: GiftCardStatus = GiftCardStatus.ACTIVE,
    val issuedAt: Date? = null,
    val expiresAt: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

data class GiftCardTransaction(
    @DocumentId val id: String = "",
    val giftCardId: String = "",
    val amount: Double = 0.0, // positive = topup/issue, negative = redemption
    val saleId: String? = null,
    val performedByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class PromotionType { PERCENT_OFF, AMOUNT_OFF, FIXED_PRICE, BUNDLE }

data class PromotionalPricing(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val name: String = "",
    val type: PromotionType = PromotionType.PERCENT_OFF,
    val value: Double = 0.0,
    val applicableProductIds: List<String> = emptyList(),
    val applicableCategoryIds: List<String> = emptyList(),
    val startsAt: Date? = null,
    val endsAt: Date? = null,
    val isActive: Boolean = true,
    val priority: Int = 0, // higher priority wins when multiple promotions overlap on the same product
    val createdByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class RewardType { FREE_PRODUCT, DISCOUNT_COUPON, BONUS_POINTS, CASHBACK }
enum class RewardStatus { AVAILABLE, CLAIMED, EXPIRED }

/** A concrete reward instance granted to a specific customer (e.g. for hitting a tier or a birthday campaign). */
data class CustomerReward(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val customerId: String = "",
    val type: RewardType = RewardType.DISCOUNT_COUPON,
    val description: String = "",
    val value: Double = 0.0,
    val linkedCouponId: String? = null,
    val status: RewardStatus = RewardStatus.AVAILABLE,
    val grantedReason: String = "", // e.g. "Reached Gold tier", "Birthday reward"
    val expiresAt: Date? = null,
    @ServerTimestamp val createdAt: Date? = null,
    val claimedAt: Date? = null
)

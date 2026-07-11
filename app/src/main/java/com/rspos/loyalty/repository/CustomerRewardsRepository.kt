package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.CustomerReward
import com.rspos.loyalty.model.RewardStatus
import com.rspos.loyalty.model.RewardType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Customer Rewards — discrete granted rewards (tier-ups, birthday campaigns), separate from the continuous points ledger. */
class CustomerRewardsRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun rewardsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("customerRewards")

    suspend fun grantReward(
        companyId: String,
        branchId: String,
        customerId: String,
        type: RewardType,
        description: String,
        value: Double,
        grantedReason: String,
        linkedCouponId: String? = null,
        expiresAt: Date? = null
    ): AppResult<CustomerReward> = try {
        val ref = rewardsRef(companyId, branchId).document()
        val reward = CustomerReward(
            id = ref.id, companyId = companyId, branchId = branchId, customerId = customerId, type = type,
            description = description, value = value, linkedCouponId = linkedCouponId,
            status = RewardStatus.AVAILABLE, grantedReason = grantedReason, expiresAt = expiresAt
        )
        ref.set(reward).await()
        AppResult.Success(reward)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun claimReward(companyId: String, branchId: String, rewardId: String): AppResult<Unit> = try {
        val ref = rewardsRef(companyId, branchId).document(rewardId)
        val snap = ref.get().await()
        val reward = snap.toObject(CustomerReward::class.java)
            ?: return AppResult.Error(AppError.NotFound("Reward $rewardId not found"))
        if (reward.status != RewardStatus.AVAILABLE) {
            AppResult.Error(AppError.ValidationError("Reward is not available (status=${reward.status})"))
        } else if (reward.expiresAt != null && reward.expiresAt.before(Date())) {
            ref.update("status", RewardStatus.EXPIRED.name).await()
            AppResult.Error(AppError.ValidationError("Reward has expired"))
        } else {
            ref.update(mapOf("status" to RewardStatus.CLAIMED.name, "claimedAt" to Date())).await()
            AppResult.Success(Unit)
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listAvailableForCustomer(companyId: String, branchId: String, customerId: String): AppResult<List<CustomerReward>> = try {
        val snap = rewardsRef(companyId, branchId)
            .whereEqualTo("customerId", customerId)
            .whereEqualTo("status", RewardStatus.AVAILABLE.name)
            .get().await()
        AppResult.Success(snap.toObjects(CustomerReward::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

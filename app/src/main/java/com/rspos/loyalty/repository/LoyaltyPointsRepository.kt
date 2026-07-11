package com.rspos.loyalty.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.loyalty.model.LoyaltyPointsBalance
import com.rspos.loyalty.model.LoyaltyPointsLedgerEntry
import com.rspos.loyalty.model.LoyaltyProgramConfig
import com.rspos.loyalty.model.LoyaltyTransactionType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Calendar
import java.util.Date

/** Loyalty Points. Call `earnFromSale` right after a completed sale (Phase 3) to accrue points automatically. */
class LoyaltyPointsRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun ledgerRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("loyaltyPointsLedger")

    private fun balanceRef(companyId: String, branchId: String, customerId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("loyaltyPointsBalances").document(customerId)

    private fun configRef(companyId: String) =
        firestore.collection("companies").document(companyId).collection("loyaltyConfig").document("default")

    suspend fun getConfig(companyId: String): AppResult<LoyaltyProgramConfig> = try {
        val snap = configRef(companyId).get().await()
        AppResult.Success(snap.toObject(LoyaltyProgramConfig::class.java) ?: LoyaltyProgramConfig(companyId = companyId))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setConfig(config: LoyaltyProgramConfig): AppResult<Unit> = try {
        configRef(config.companyId).set(config.copy(updatedAt = Date())).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun earnFromSale(companyId: String, branchId: String, customerId: String, saleId: String, saleTotal: Double): AppResult<LoyaltyPointsLedgerEntry> {
        val configResult = getConfig(companyId)
        if (configResult is AppResult.Error) return configResult
        val config = (configResult as AppResult.Success).data
        val points = (saleTotal * config.pointsPerCurrencyUnit).toInt()
        if (points <= 0) return AppResult.Error(AppError.ValidationError("No points earned for this sale amount"))

        val expiresAt = config.pointsExpiryDays?.let {
            Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, it) }.time
        }
        return adjust(companyId, branchId, customerId, LoyaltyTransactionType.EARN, points, saleId, "Earned from sale", null, expiresAt)
    }

    suspend fun redeemPoints(companyId: String, branchId: String, customerId: String, points: Int, saleId: String?, performedByUserId: String): AppResult<LoyaltyPointsLedgerEntry> {
        val configResult = getConfig(companyId)
        if (configResult is AppResult.Error) return configResult
        val config = (configResult as AppResult.Success).data
        if (points < config.minPointsToRedeem) {
            return AppResult.Error(AppError.ValidationError("Minimum ${config.minPointsToRedeem} points required to redeem"))
        }
        return adjust(companyId, branchId, customerId, LoyaltyTransactionType.REDEEM, points, saleId, "Redeemed", performedByUserId, null)
    }

    suspend fun adjustManually(companyId: String, branchId: String, customerId: String, points: Int, note: String, performedByUserId: String): AppResult<LoyaltyPointsLedgerEntry> =
        adjust(companyId, branchId, customerId, LoyaltyTransactionType.ADJUSTMENT, points, null, note, performedByUserId, null)

    private suspend fun adjust(
        companyId: String, branchId: String, customerId: String, type: LoyaltyTransactionType,
        points: Int, saleId: String?, note: String, performedByUserId: String?, expiresAt: Date?
    ): AppResult<LoyaltyPointsLedgerEntry> {
        val bRef = balanceRef(companyId, branchId, customerId)
        return try {
            val entry = firestore.runTransaction { txn ->
                val snap = txn.get(bRef)
                val balance = snap.toObject(LoyaltyPointsBalance::class.java)
                    ?: LoyaltyPointsBalance(id = customerId, companyId = companyId, branchId = branchId, customerId = customerId)

                val isCredit = type == LoyaltyTransactionType.EARN || type == LoyaltyTransactionType.BONUS ||
                    (type == LoyaltyTransactionType.ADJUSTMENT && points > 0)
                val delta = if (isCredit) kotlin.math.abs(points) else -kotlin.math.abs(points)

                if (!isCredit && balance.totalPoints + delta < 0) {
                    throw IllegalStateException("INSUFFICIENT_POINTS:${balance.totalPoints}")
                }

                val updatedBalance = balance.copy(
                    totalPoints = balance.totalPoints + delta,
                    lifetimeEarned = balance.lifetimeEarned + (if (delta > 0) delta else 0),
                    lifetimeRedeemed = balance.lifetimeRedeemed + (if (delta < 0) -delta else 0),
                    updatedAt = Date()
                )
                txn.set(bRef, updatedBalance)

                val ledgerDocRef = ledgerRef(companyId, branchId).document()
                val entry = LoyaltyPointsLedgerEntry(
                    id = ledgerDocRef.id, companyId = companyId, branchId = branchId, customerId = customerId,
                    type = type, points = kotlin.math.abs(points), saleId = saleId, note = note,
                    performedByUserId = performedByUserId, expiresAt = expiresAt
                )
                txn.set(ledgerDocRef, entry)
                entry
            }.await()
            AppResult.Success(entry)
        } catch (e: Exception) {
            val msg = e.message ?: ""
            if (msg.startsWith("INSUFFICIENT_POINTS:")) {
                AppResult.Error(AppError.ValidationError("Insufficient points balance: ${msg.substringAfter(":")} available"))
            } else {
                AppResult.Error(AppError.Unknown(e))
            }
        }
    }

    suspend fun getBalance(companyId: String, branchId: String, customerId: String): AppResult<LoyaltyPointsBalance> = try {
        val snap = balanceRef(companyId, branchId, customerId).get().await()
        AppResult.Success(snap.toObject(LoyaltyPointsBalance::class.java) ?: LoyaltyPointsBalance(id = customerId, companyId = companyId, branchId = branchId, customerId = customerId))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listLedgerForCustomer(companyId: String, branchId: String, customerId: String): AppResult<List<LoyaltyPointsLedgerEntry>> = try {
        val snap = ledgerRef(companyId, branchId).whereEqualTo("customerId", customerId).get().await()
        AppResult.Success(snap.toObjects(LoyaltyPointsLedgerEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

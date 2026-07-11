package com.rspos.sales.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.sales.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await

class ReturnsRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val inventoryStockPort: InventoryStockPort
) {
    private fun returnsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("saleReturns")

    private fun salesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("sales")

    /**
     * Processes a full or partial return against a completed sale.
     * - Validates the returned items/quantities don't exceed what was sold.
     * - Restocks inventory unless `restockItems` is false (e.g. defective goods
     *   that get scrapped rather than put back on the shelf).
     * - Refund amount defaults to the line total of the returned items but can
     *   be overridden by the caller (e.g. restocking fee deducted in the UI).
     */
    suspend fun processReturn(
        companyId: String,
        branchId: String,
        originalSaleId: String,
        returnedItems: List<SaleLineItem>,
        reason: ReturnReason,
        refundMethod: PaymentMethod,
        restockItems: Boolean,
        processedByUserId: String,
        note: String = "",
        refundAmountOverride: Double? = null
    ): AppResult<SaleReturn> {
        val originalSnap = salesRef(companyId, branchId).document(originalSaleId).get().await()
        val originalSale = originalSnap.toObject(Sale::class.java)
            ?: return AppResult.Error(AppError.NotFound("Original sale $originalSaleId not found"))

        if (originalSale.status != SaleStatus.COMPLETED) {
            return AppResult.Error(AppError.ValidationError("Can only return items from a COMPLETED sale"))
        }

        // Validate quantities against what was actually sold (accounting for prior returns is left
        // to the caller passing already-adjusted quantities, or extend this to sum past SaleReturns).
        for (returned in returnedItems) {
            val originalLine = originalSale.items.find { it.productId == returned.productId }
                ?: return AppResult.Error(AppError.ValidationError("Product ${returned.productId} was not part of sale $originalSaleId"))
            if (returned.quantity > originalLine.quantity) {
                return AppResult.Error(
                    AppError.ValidationError("Cannot return ${returned.quantity} of ${returned.productId}; only ${originalLine.quantity} were sold")
                )
            }
        }

        val refundAmount = refundAmountOverride ?: returnedItems.sumOf { it.lineTotal }
        val ref = returnsRef(companyId, branchId).document()

        return try {
            if (restockItems) {
                for (item in returnedItems) {
                    val result = inventoryStockPort.restockForReturn(companyId, branchId, item.productId, item.quantity, ref.id, processedByUserId)
                    if (result is AppResult.Error) return AppResult.Error(result.error)
                }
            }

            val saleReturn = SaleReturn(
                id = ref.id,
                companyId = companyId,
                branchId = branchId,
                originalSaleId = originalSaleId,
                items = returnedItems,
                reason = reason,
                refundAmount = refundAmount,
                refundMethod = refundMethod,
                restockItems = restockItems,
                processedByUserId = processedByUserId,
                note = note
            )
            ref.set(saleReturn).await()
            AppResult.Success(saleReturn)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun getReturnsForSale(companyId: String, branchId: String, saleId: String): AppResult<List<SaleReturn>> = try {
        val snap = returnsRef(companyId, branchId).whereEqualTo("originalSaleId", saleId).get().await()
        AppResult.Success(snap.toObjects(SaleReturn::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

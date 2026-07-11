package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.PurchaseOrder
import com.rspos.inventory.model.PurchaseOrderItem
import com.rspos.inventory.model.PurchaseOrderStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

class PurchaseOrderRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun posRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("purchaseOrders")

    /** PO numbers are generated per-branch via a counter doc to stay sequential and human-readable. */
    private suspend fun nextPoNumber(companyId: String, branchId: String): String {
        val counterRef = firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("counters").document("purchaseOrder")

        val next = firestore.runTransaction { txn ->
            val snap = txn.get(counterRef)
            val current = snap.getLong("value") ?: 0L
            val updated = current + 1
            txn.set(counterRef, mapOf("value" to updated))
            updated
        }.await()

        return "PO-%06d".format(next)
    }

    suspend fun createDraft(
        companyId: String,
        branchId: String,
        supplierId: String,
        items: List<PurchaseOrderItem>,
        createdByUserId: String,
        expectedDeliveryDate: Date? = null,
        note: String = ""
    ): AppResult<PurchaseOrder> = try {
        val subtotal = items.sumOf { it.orderedQuantity * it.unitCost }
        val poNumber = nextPoNumber(companyId, branchId)
        val ref = posRef(companyId, branchId).document()
        val po = PurchaseOrder(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            poNumber = poNumber,
            supplierId = supplierId,
            items = items,
            status = PurchaseOrderStatus.DRAFT,
            subtotal = subtotal,
            tax = 0.0,
            total = subtotal,
            expectedDeliveryDate = expectedDeliveryDate,
            createdByUserId = createdByUserId,
            note = note
        )
        ref.set(po).await()
        AppResult.Success(po)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun submit(companyId: String, branchId: String, poId: String): AppResult<Unit> =
        transitionStatus(companyId, branchId, poId, from = PurchaseOrderStatus.DRAFT, to = PurchaseOrderStatus.SUBMITTED)

    suspend fun approve(companyId: String, branchId: String, poId: String, approvedByUserId: String): AppResult<Unit> = try {
        posRef(companyId, branchId).document(poId).update(
            mapOf(
                "status" to PurchaseOrderStatus.APPROVED.name,
                "approvedByUserId" to approvedByUserId
            )
        ).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun cancel(companyId: String, branchId: String, poId: String): AppResult<Unit> = try {
        posRef(companyId, branchId).document(poId).update("status", PurchaseOrderStatus.CANCELLED.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Called by GoodsReceivingRepository after each receipt to keep receivedQuantity and status in sync. */
    internal suspend fun applyReceivedQuantities(
        companyId: String,
        branchId: String,
        poId: String,
        receivedByProduct: Map<String, Double>
    ): AppResult<Unit> = try {
        firestore.runTransaction { txn ->
            val ref = posRef(companyId, branchId).document(poId)
            val snap = txn.get(ref)
            val po = snap.toObject(PurchaseOrder::class.java) ?: throw IllegalStateException("PO not found")

            val updatedItems = po.items.map { item ->
                val received = receivedByProduct[item.productId] ?: 0.0
                item.copy(receivedQuantity = item.receivedQuantity + received)
            }
            val fullyReceived = updatedItems.all { it.receivedQuantity >= it.orderedQuantity }
            val partiallyReceived = updatedItems.any { it.receivedQuantity > 0 }

            val newStatus = when {
                fullyReceived -> PurchaseOrderStatus.RECEIVED
                partiallyReceived -> PurchaseOrderStatus.PARTIALLY_RECEIVED
                else -> po.status
            }

            txn.update(ref, mapOf("items" to updatedItems, "status" to newStatus.name))
        }.await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    private suspend fun transitionStatus(
        companyId: String,
        branchId: String,
        poId: String,
        from: PurchaseOrderStatus,
        to: PurchaseOrderStatus
    ): AppResult<Unit> = try {
        val ref = posRef(companyId, branchId).document(poId)
        val snap = ref.get().await()
        val po = snap.toObject(PurchaseOrder::class.java)
            ?: return AppResult.Error(AppError.NotFound("PO not found"))
        if (po.status != from) {
            return AppResult.Error(AppError.ValidationError("PO must be $from to transition to $to (was ${po.status})"))
        }
        ref.update("status", to.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getById(companyId: String, branchId: String, poId: String): AppResult<PurchaseOrder> = try {
        val snap = posRef(companyId, branchId).document(poId).get().await()
        val po = snap.toObject(PurchaseOrder::class.java)
        if (po != null) AppResult.Success(po) else AppResult.Error(AppError.NotFound("PO not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getOpenOrders(companyId: String, branchId: String): AppResult<List<PurchaseOrder>> = try {
        val snap = posRef(companyId, branchId)
            .whereIn(
                "status",
                listOf(
                    PurchaseOrderStatus.SUBMITTED.name,
                    PurchaseOrderStatus.APPROVED.name,
                    PurchaseOrderStatus.PARTIALLY_RECEIVED.name
                )
            )
            .get().await()
        AppResult.Success(snap.toObjects(PurchaseOrder::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

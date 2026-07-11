package com.rspos.inventory.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.PropertyName
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * All inventory documents live under:
 *   companies/{companyId}/branches/{branchId}/<collection>/{docId}
 *
 * This follows the company-scoped subcollection migration adopted in Step 17.
 * Product master data is assumed to live at companies/{companyId}/products/{productId}
 * (shared across branches); per-branch stock levels are tracked in
 * companies/{companyId}/branches/{branchId}/stockLevels/{productId}.
 */

enum class StockMovementType { STOCK_IN, STOCK_OUT, ADJUSTMENT, TRANSFER_OUT, TRANSFER_IN, SALE, RETURN, GOODS_RECEIPT }

enum class StockMovementReason {
    PURCHASE, RETURN_TO_SUPPLIER, DAMAGE, THEFT, EXPIRY, RECOUNT,
    SALE, CUSTOMER_RETURN, TRANSFER, GOODS_RECEIVING, MANUAL_ADJUSTMENT, OTHER
}

data class StockMovement(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val productId: String = "",
    val batchId: String? = null,
    val type: StockMovementType = StockMovementType.STOCK_IN,
    val reason: StockMovementReason = StockMovementReason.OTHER,
    val quantity: Double = 0.0, // always positive; sign implied by type
    val unitCost: Double? = null,
    val quantityBefore: Double = 0.0,
    val quantityAfter: Double = 0.0,
    val referenceType: String? = null, // e.g. "PURCHASE_ORDER", "TRANSFER", "ADJUSTMENT"
    val referenceId: String? = null,
    val note: String = "",
    val performedByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

data class StockAdjustment(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val productId: String = "",
    val batchId: String? = null,
    val systemQuantity: Double = 0.0,
    val countedQuantity: Double = 0.0,
    val difference: Double = 0.0, // countedQuantity - systemQuantity
    val reason: StockMovementReason = StockMovementReason.RECOUNT,
    val note: String = "",
    val approvedByUserId: String? = null,
    val status: String = "pending", // pending -> approved -> applied
    val performedByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class TransferStatus { PENDING, IN_TRANSIT, COMPLETED, CANCELLED }

data class StockTransfer(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val fromBranchId: String = "",
    val toBranchId: String = "",
    val items: List<StockTransferItem> = emptyList(),
    val status: TransferStatus = TransferStatus.PENDING,
    val requestedByUserId: String = "",
    val dispatchedByUserId: String? = null,
    val receivedByUserId: String? = null,
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null,
    val dispatchedAt: Date? = null,
    val completedAt: Date? = null
)

data class StockTransferItem(
    val productId: String = "",
    val batchId: String? = null,
    val quantity: Double = 0.0
)

enum class PurchaseOrderStatus { DRAFT, SUBMITTED, APPROVED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED }

data class PurchaseOrder(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val poNumber: String = "",
    val supplierId: String = "",
    val items: List<PurchaseOrderItem> = emptyList(),
    val status: PurchaseOrderStatus = PurchaseOrderStatus.DRAFT,
    val subtotal: Double = 0.0,
    val tax: Double = 0.0,
    val total: Double = 0.0,
    val expectedDeliveryDate: Date? = null,
    val createdByUserId: String = "",
    val approvedByUserId: String? = null,
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

data class PurchaseOrderItem(
    val productId: String = "",
    val orderedQuantity: Double = 0.0,
    val receivedQuantity: Double = 0.0,
    val unitCost: Double = 0.0
)

data class GoodsReceipt(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val purchaseOrderId: String? = null, // null for receipts without a PO
    val supplierId: String = "",
    val items: List<GoodsReceiptItem> = emptyList(),
    val receivedByUserId: String = "",
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

data class GoodsReceiptItem(
    val productId: String = "",
    val quantity: Double = 0.0,
    val unitCost: Double = 0.0,
    val batchNumber: String? = null,
    val expiryDate: Date? = null
)

data class ProductBatch(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val productId: String = "",
    val batchNumber: String = "",
    val quantityReceived: Double = 0.0,
    val quantityRemaining: Double = 0.0,
    val unitCost: Double = 0.0,
    val expiryDate: Date? = null,
    val supplierId: String = "",
    val receivedGoodsReceiptId: String? = null,
    @ServerTimestamp val createdAt: Date? = null
)

data class LowStockAlert(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val productId: String = "",
    val currentQuantity: Double = 0.0,
    val reorderThreshold: Double = 0.0,
    val reorderQuantitySuggested: Double = 0.0,
    val isResolved: Boolean = false,
    @get:PropertyName("isResolved") @set:PropertyName("isResolved") var resolvedFlag: Boolean = false,
    @ServerTimestamp val createdAt: Date? = null,
    val resolvedAt: Date? = null
)

data class StockLevel(
    @DocumentId val productId: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val quantityOnHand: Double = 0.0,
    val reorderThreshold: Double = 0.0,
    val reorderQuantity: Double = 0.0,
    val averageCost: Double = 0.0,
    val lastMovementAt: Date? = null
)

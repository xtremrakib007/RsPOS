package com.rspos.offline.model

import androidx.room.Entity
import androidx.room.PrimaryKey
import java.util.UUID

@Entity(tableName = "products")
data class OfflineProductEntity(
    @PrimaryKey val id: String = UUID.randomUUID().toString(),
    val sku: String,
    val barcode: String?,
    val name: String,
    val description: String? = null,
    val price: Double,
    val cost: Double,
    val taxRate: Double = 0.0,        // percentage, e.g. 5.0 for 5%
    val taxInclusive: Boolean = false,
    val stockQty: Double,
    val unit: String = "pcs",
    val categoryId: String? = null,
    val imageUrl: String? = null,
    val branchId: String,
    val isActive: Boolean = true
)

enum class DiscountType { PERCENTAGE, FIXED }

data class OfflineCartItem(
    val lineId: String = UUID.randomUUID().toString(),
    val product: OfflineProductEntity,
    var quantity: Double,
    var unitPrice: Double,            // editable at line level (price override)
    var discountType: DiscountType = DiscountType.PERCENTAGE,
    var discountValue: Double = 0.0,
    var taxRate: Double = product.taxRate,
    var isReturn: Boolean = false     // true when this line is a return/exchange-in
) {
    val grossAmount: Double get() = quantity * unitPrice

    val discountAmount: Double get() = when (discountType) {
        DiscountType.PERCENTAGE -> grossAmount * (discountValue / 100.0)
        DiscountType.FIXED -> discountValue.coerceAtMost(grossAmount)
    }

    val netBeforeTax: Double get() = grossAmount - discountAmount

    val taxAmount: Double get() = if (product.taxInclusive) {
        netBeforeTax - (netBeforeTax / (1 + taxRate / 100.0))
    } else {
        netBeforeTax * (taxRate / 100.0)
    }

    val lineTotal: Double get() = if (product.taxInclusive) netBeforeTax else netBeforeTax + taxAmount
}

enum class PaymentMethod { CASH, CARD, QR, CREDIT, VOUCHER, WALLET }

data class OfflinePaymentSplit(
    val method: PaymentMethod,
    val amount: Double,
    val reference: String? = null     // txn id / card last4 / voucher code
)

enum class SaleStatus { HELD, COMPLETED, VOIDED, RETURNED, PARTIALLY_RETURNED }
enum class SyncStatus { PENDING, SYNCED, FAILED }

@Entity(tableName = "sales")
data class OfflineSaleEntity(
    @PrimaryKey val id: String = UUID.randomUUID().toString(),
    val invoiceNumber: String,
    val branchId: String,
    val cashierId: String,
    val customerId: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val subTotal: Double,
    val totalDiscount: Double,
    val totalTax: Double,
    val grandTotal: Double,
    val amountPaid: Double,
    val changeDue: Double,
    val status: SaleStatus = SaleStatus.COMPLETED,
    val heldNote: String? = null,
    val originalSaleId: String? = null, // set for returns/exchanges referencing original invoice
    val syncStatus: SyncStatus = SyncStatus.PENDING
)

@Entity(tableName = "sale_items")
data class SaleItemEntity(
    @PrimaryKey val id: String = UUID.randomUUID().toString(),
    val saleId: String,
    val productId: String,
    val productName: String,
    val quantity: Double,
    val unitPrice: Double,
    val discountAmount: Double,
    val taxRate: Double,
    val taxAmount: Double,
    val lineTotal: Double,
    val isReturn: Boolean = false
)

@Entity(tableName = "sale_payments")
data class SalePaymentEntity(
    @PrimaryKey val id: String = UUID.randomUUID().toString(),
    val saleId: String,
    val method: PaymentMethod,
    val amount: Double,
    val reference: String? = null
)

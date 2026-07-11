package com.rspos.pos.model

import java.util.UUID

/** A sellable product as loaded from the catalogue module. */
data class Product(
    val id: String,
    val sku: String,
    val barcode: String?,
    val name: String,
    val unitPrice: Double,
    val taxRateId: String?,      // references TaxRule.id, null = tax-exempt
    val stockQty: Double,
    val imageUrl: String? = null,
    val unit: String = "pcs"
)

/** One line in the active cart. */
data class CartItem(
    val id: String = UUID.randomUUID().toString(),
    val product: Product,
    var quantity: Double = 1.0,
    var unitPrice: Double = product.unitPrice, // editable at time of sale (manager override)
    var lineDiscount: Discount? = null
) {
    val grossSubtotal: Double get() = quantity * unitPrice

    val lineDiscountAmount: Double
        get() = lineDiscount?.amountFor(grossSubtotal) ?: 0.0

    val netSubtotal: Double get() = grossSubtotal - lineDiscountAmount
}

enum class DiscountType { PERCENTAGE, FLAT }

data class Discount(
    val type: DiscountType,
    val value: Double,     // percentage points (0-100) or flat currency amount
    val reason: String? = null
) {
    fun amountFor(base: Double): Double = when (type) {
        DiscountType.PERCENTAGE -> (base * value / 100.0).coerceIn(0.0, base)
        DiscountType.FLAT -> value.coerceIn(0.0, base)
    }
}

data class TaxRule(
    val id: String,
    val name: String,          // e.g. "SST 6%"
    val ratePercent: Double,   // e.g. 6.0
    val inclusive: Boolean = false // whether unitPrice already includes tax
)

enum class PaymentMethod { CASH, CARD, QR, CREDIT }

data class PaymentSplit(
    val method: PaymentMethod,
    val amount: Double,
    val reference: String? = null // card auth code / QR txn id / credit account note
)

enum class SaleStatus { HELD, COMPLETED, VOIDED, RETURNED, PARTIALLY_RETURNED }

data class SaleTransaction(
    val id: String = UUID.randomUUID().toString(),
    val invoiceNo: String? = null,
    val items: List<CartItem>,
    val cartDiscount: Discount? = null,
    val taxLines: Map<String, Double> = emptyMap(), // taxRuleId -> amount
    val payments: List<PaymentSplit> = emptyList(),
    val customerId: String? = null,
    val outletId: String,
    val cashierId: String,
    val status: SaleStatus = SaleStatus.COMPLETED,
    val createdAt: Long = System.currentTimeMillis(),
    val heldLabel: String? = null // e.g. "Table 4" / "Walk-in - Ali" when status = HELD
) {
    val grossSubtotal: Double get() = items.sumOf { it.grossSubtotal }
    val lineDiscountsTotal: Double get() = items.sumOf { it.lineDiscountAmount }
    val cartDiscountAmount: Double
        get() = cartDiscount?.amountFor(grossSubtotal - lineDiscountsTotal) ?: 0.0
    val taxTotal: Double get() = taxLines.values.sum()
    val grandTotal: Double
        get() = grossSubtotal - lineDiscountsTotal - cartDiscountAmount + taxTotal
    val paidTotal: Double get() = payments.sumOf { it.amount }
    val balanceDue: Double get() = grandTotal - paidTotal
}

enum class ReturnReason { DAMAGED, WRONG_ITEM, CUSTOMER_CHANGED_MIND, EXCHANGE, OTHER }

data class ReturnLine(
    val originalCartItemId: String,
    val product: Product,
    val quantity: Double,
    val unitPrice: Double,
    val reason: ReturnReason
) {
    val refundAmount: Double get() = quantity * unitPrice
}

data class ReturnRecord(
    val id: String = UUID.randomUUID().toString(),
    val originalSaleId: String,
    val lines: List<ReturnLine>,
    val exchangeItems: List<CartItem> = emptyList(), // items given in exchange, if any
    val refundMethod: PaymentMethod? = null, // null if pure exchange with no cash back
    val refundAmount: Double = 0.0,
    val createdAt: Long = System.currentTimeMillis(),
    val staffId: String
)

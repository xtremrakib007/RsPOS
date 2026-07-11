package com.rspos.sales.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * Storage path: companies/{companyId}/branches/{branchId}/<collection>/{docId}
 * (same company-scoped convention as Step 17/19).
 */

enum class SaleStatus { HELD, COMPLETED, VOIDED }

data class SaleLineItem(
    val productId: String = "",
    val productName: String = "",
    val batchId: String? = null,
    val quantity: Double = 0.0,
    val unitPrice: Double = 0.0,
    val discount: Double = 0.0,
    val taxRate: Double = 0.0,
    val lineTotal: Double = 0.0
)

data class Sale(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val saleNumber: String = "",
    val cashierUserId: String = "",
    val customerId: String? = null,
    val items: List<SaleLineItem> = emptyList(),
    val subtotal: Double = 0.0,
    val discountTotal: Double = 0.0,
    val taxTotal: Double = 0.0,
    val total: Double = 0.0,
    val status: SaleStatus = SaleStatus.HELD,
    val heldLabel: String? = null, // e.g. "Table 4", "Walk-in - blue jacket"
    val payments: List<Payment> = emptyList(),
    val isCreditSale: Boolean = false,
    val amountPaid: Double = 0.0,
    val amountDue: Double = 0.0,
    @ServerTimestamp val createdAt: Date? = null,
    val heldAt: Date? = null,
    val completedAt: Date? = null
)

enum class PaymentMethod { CASH, CARD, QR, MOBILE_WALLET, BANK_TRANSFER, STORE_CREDIT, GIFT_CARD }

data class Payment(
    val method: PaymentMethod = PaymentMethod.CASH,
    val amount: Double = 0.0,
    val reference: String? = null, // transaction ID, QR payment ref, card auth code, etc.
    val receivedAt: Date? = null
)

enum class ReturnReason { DEFECTIVE, WRONG_ITEM, CUSTOMER_CHANGED_MIND, DAMAGED_IN_TRANSIT, OTHER }

data class SaleReturn(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val originalSaleId: String = "",
    val items: List<SaleLineItem> = emptyList(),
    val reason: ReturnReason = ReturnReason.OTHER,
    val refundAmount: Double = 0.0,
    val refundMethod: PaymentMethod = PaymentMethod.CASH,
    val restockItems: Boolean = true,
    val processedByUserId: String = "",
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class QrPaymentStatus { PENDING, PAID, EXPIRED, CANCELLED }

data class QrPaymentRequest(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val saleId: String = "",
    val amount: Double = 0.0,
    val provider: String = "", // e.g. "generic_emvco", "bkash", "nagad", "paytm" — set per market
    val qrPayload: String = "", // raw string to render as a QR code
    val providerReference: String? = null,
    val status: QrPaymentStatus = QrPaymentStatus.PENDING,
    @ServerTimestamp val createdAt: Date? = null,
    val expiresAt: Date? = null,
    val paidAt: Date? = null
)

enum class CreditSaleStatus { OPEN, PARTIALLY_PAID, PAID, OVERDUE, WRITTEN_OFF }

data class CreditSale(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val saleId: String = "",
    val customerId: String = "",
    val principal: Double = 0.0,
    val amountPaid: Double = 0.0,
    val balance: Double = 0.0,
    val dueDate: Date? = null,
    val status: CreditSaleStatus = CreditSaleStatus.OPEN,
    @ServerTimestamp val createdAt: Date? = null
)

data class CreditPayment(
    @DocumentId val id: String = "",
    val creditSaleId: String = "",
    val amount: Double = 0.0,
    val method: PaymentMethod = PaymentMethod.CASH,
    val receivedByUserId: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class QuotationStatus { DRAFT, SENT, ACCEPTED, EXPIRED, CONVERTED, REJECTED }

data class Quotation(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val quoteNumber: String = "",
    val customerId: String? = null,
    val customerNameFreeText: String? = null, // for walk-in quotes with no customer record
    val items: List<SaleLineItem> = emptyList(),
    val subtotal: Double = 0.0,
    val taxTotal: Double = 0.0,
    val total: Double = 0.0,
    val validUntil: Date? = null,
    val status: QuotationStatus = QuotationStatus.DRAFT,
    val convertedSaleId: String? = null,
    val createdByUserId: String = "",
    val note: String = "",
    @ServerTimestamp val createdAt: Date? = null
)

enum class BarcodeSourceType { CAMERA, BLUETOOTH_HID, BLUETOOTH_SPP }

data class ScannedBarcode(
    val rawValue: String = "",
    val format: String = "", // e.g. "EAN_13", "CODE_128", "QR_CODE"
    val source: BarcodeSourceType = BarcodeSourceType.CAMERA,
    val scannedAt: Date = Date()
)

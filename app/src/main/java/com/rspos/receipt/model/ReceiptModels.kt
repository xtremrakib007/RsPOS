package com.rspos.receipt.model

enum class PrinterConnectionType { BLUETOOTH, USB, WIFI }

data class PrinterConfig(
    val id: String,
    val name: String,
    val connectionType: PrinterConnectionType,
    // Bluetooth: MAC address. USB: device name from UsbManager. Wi-Fi: IP address.
    val address: String,
    val port: Int = 9100,        // used for Wi-Fi (raw ESC/POS over TCP, standard port 9100)
    val paperWidthMm: Int = 58,  // 58mm or 80mm thermal rolls are the two common sizes
    val isDefault: Boolean = false
)

data class CompanyReceiptSettings(
    val companyName: String,
    val logoUrl: String? = null,       // rendered on printed/PDF receipts if set (Step 15)
    val addressLines: List<String> = emptyList(),
    val phone: String? = null,
    val footerNote: String = "Thank you for your business!",
    val currencySymbol: String = "RM",
    val showQrOnReceipt: Boolean = true,
    /** Base URL used to build a receipt-verification QR, e.g. https://rspos.app/r/{saleId} */
    val receiptVerificationBaseUrl: String? = null
)

/** Flattened, print-ready view of a sale -- built once from SaleTransaction + settings. */
data class ReceiptData(
    val saleId: String,
    val invoiceNo: String?,
    val outletName: String,
    val cashierName: String,
    val createdAtMillis: Long,
    val lines: List<ReceiptLine>,
    val subtotal: Double,
    val discountTotal: Double,
    val taxLines: List<Pair<String, Double>>, // (tax name, amount)
    val grandTotal: Double,
    val payments: List<ReceiptPayment>,
    val customerName: String? = null,
    val balanceDue: Double = 0.0 // > 0 for credit sales
)

data class ReceiptLine(
    val name: String,
    val quantity: Double,
    val unitPrice: Double,
    val lineTotal: Double
)

data class ReceiptPayment(
    val methodLabel: String,
    val amount: Double,
    val reference: String? = null
)

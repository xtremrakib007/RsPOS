package com.rspos.branch

import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId

/* ---------------------------------------------------------
 *  COMPANY SETTINGS  — single doc: settings/company
 * --------------------------------------------------------- */
data class CompanySettings(
    val name: String = "",
    val address: String = "",
    val phone: String = "",
    val email: String = "",
    val taxId: String = "",
    val logoUrl: String = "",
    val currencyCode: String = "USD",      // ISO 4217
    val currencySymbol: String = "$",
    val defaultTaxRateId: String = "",
    val updatedAt: Timestamp = Timestamp.now()
)

/* ---------------------------------------------------------
 *  TAX RATES  — collection: settings/company/taxRates
 * --------------------------------------------------------- */
data class TaxRate(
    @DocumentId val id: String = "",
    val name: String = "",           // e.g. "VAT", "Sales Tax"
    val rate: Double = 0.0,          // percentage, e.g. 7.5
    val isDefault: Boolean = false,
    val appliesToCategories: List<String> = emptyList()  // empty = all
)

/* ---------------------------------------------------------
 *  RECEIPT TEMPLATES  — collection: settings/company/receiptTemplates
 * --------------------------------------------------------- */
data class ReceiptTemplate(
    @DocumentId val id: String = "",
    val name: String = "",
    val headerText: String = "",          // supports {companyName}, {address}, {phone}
    val footerText: String = "",          // e.g. "Thank you for shopping with us!"
    val showLogo: Boolean = true,
    val showTaxBreakdown: Boolean = true,
    val paperWidthMm: Int = 80,           // common thermal widths: 58 / 80
    val fontSizePt: Int = 10,
    val isDefault: Boolean = false
)

/* ---------------------------------------------------------
 *  PRINTER SETTINGS  — collection: settings/company/printers
 * --------------------------------------------------------- */
enum class PrinterConnectionType { BLUETOOTH, USB, NETWORK }

data class PrinterSettings(
    @DocumentId val id: String = "",
    val name: String = "",
    val connectionType: PrinterConnectionType = PrinterConnectionType.BLUETOOTH,
    val address: String = "",             // MAC for BT, IP:port for network, device path for USB
    val paperWidthMm: Int = 80,
    val isDefault: Boolean = false,
    val branchId: String = ""             // "" = shared across all branches
)

/* ---------------------------------------------------------
 *  BACKUP METADATA — collection: backups
 * --------------------------------------------------------- */
data class BackupRecord(
    @DocumentId val id: String = "",
    val fileName: String = "",
    val storagePath: String = "",
    val sizeBytes: Long = 0,
    val collectionsIncluded: List<String> = emptyList(),
    val createdBy: String = "",
    val createdAt: Timestamp = Timestamp.now(),
    val restoredAt: Timestamp? = null
)

/* ---------------------------------------------------------
 *  DEVICE / FCM TOKENS — collection: deviceTokens
 * --------------------------------------------------------- */
data class DeviceToken(
    @DocumentId val id: String = "",       // FCM token itself as doc id
    val userId: String = "",
    val branchId: String = "",
    val platform: String = "android",
    val topics: List<String> = emptyList(),
    val updatedAt: Timestamp = Timestamp.now()
)

/* ---------------------------------------------------------
 *  NOTIFICATION LOG — collection: notifications
 * --------------------------------------------------------- */
data class NotificationRecord(
    @DocumentId val id: String = "",
    val title: String = "",
    val body: String = "",
    val type: String = "general",   // low_stock | daily_summary | transfer | expense | general
    val targetBranchId: String = "",
    val read: Boolean = false,
    val createdAt: Timestamp = Timestamp.now()
)

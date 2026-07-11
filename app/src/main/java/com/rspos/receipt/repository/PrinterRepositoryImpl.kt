package com.rspos.receipt.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.core.session.SessionManager
import com.rspos.receipt.model.CompanyReceiptSettings
import com.rspos.receipt.model.PrinterConfig
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

/**
 * Firestore-backed [PrinterRepository]. Was missing entirely before this pass -
 * PrinterConnectionFactory/BluetoothPrinterConnection/UsbPrinterConnection/
 * WifiPrinterConnection, PrinterSettingsScreen, and ReceiptPreviewScreen all
 * existed already, but with no implementation of this interface,
 * ReceiptViewModel (which requires one) could never actually be constructed -
 * the whole printing feature was unreachable dead code, not just unwired
 * navigation.
 *
 * Storage: `companies/{companyId}/printers/{printerId}` (config docs) and
 * `companies/{companyId}/settings/receipt` (single settings doc), consistent
 * with the company-scoped convention the rest of the core app uses.
 */
class PrinterRepositoryImpl @Inject constructor(
    private val firestore: FirebaseFirestore,
    private val sessionManager: SessionManager
) : PrinterRepository {

    private fun printersCollection() = sessionManager.currentOrNull()?.let { session ->
        firestore.collection("companies").document(session.companyId).collection("printers")
    }

    private fun receiptSettingsDoc() = sessionManager.currentOrNull()?.let { session ->
        firestore.collection("companies").document(session.companyId)
            .collection("settings").document("receipt")
    }

    override suspend fun listPrinters(): List<PrinterConfig> {
        val col = printersCollection() ?: return emptyList()
        return col.get().await().toObjects(PrinterConfig::class.java)
    }

    override suspend fun savePrinter(config: PrinterConfig): Result<Unit> = runCatching {
        val col = printersCollection() ?: error("Not signed in")
        col.document(config.id).set(config).await()
        // Firestore doesn't support "at most one true" natively - if this config is being set
        // as the default, unset any other printer that was previously marked default.
        if (config.isDefault) {
            col.get().await().documents
                .filter { it.id != config.id && it.getBoolean("isDefault") == true }
                .forEach { it.reference.update("isDefault", false).await() }
        }
    }

    override suspend fun deletePrinter(id: String): Result<Unit> = runCatching {
        val col = printersCollection() ?: error("Not signed in")
        col.document(id).delete().await()
    }

    override suspend fun getDefaultPrinter(): PrinterConfig? {
        val col = printersCollection() ?: return null
        return col.whereEqualTo("isDefault", true).limit(1).get().await()
            .toObjects(PrinterConfig::class.java).firstOrNull()
            ?: col.get().await().toObjects(PrinterConfig::class.java).firstOrNull()
    }

    override suspend fun setDefaultPrinter(id: String): Result<Unit> = runCatching {
        val col = printersCollection() ?: error("Not signed in")
        val all = col.get().await().documents
        all.forEach { doc ->
            val shouldBeDefault = doc.id == id
            if (doc.getBoolean("isDefault") != shouldBeDefault) {
                doc.reference.update("isDefault", shouldBeDefault).await()
            }
        }
    }

    override suspend fun getReceiptSettings(): CompanyReceiptSettings {
        val doc = receiptSettingsDoc() ?: return CompanyReceiptSettings(companyName = "")
        val snapshot = doc.get().await()
        return snapshot.toObject(CompanyReceiptSettings::class.java)
            ?: CompanyReceiptSettings(companyName = sessionManager.currentOrNull()?.companyName ?: "")
    }
}

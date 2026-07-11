package com.rspos.branch

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.storage.FirebaseStorage
import com.rspos.reports.*
import kotlinx.coroutines.tasks.await

/**
 * Handles Step 15 – Company Settings, Logo Upload, Receipt Templates,
 * Currency, Tax, and Printer Settings.
 *
 * Firestore layout:
 *   settings/company                              (CompanySettings, single doc)
 *   settings/company/taxRates/{id}                (TaxRate)
 *   settings/company/receiptTemplates/{id}        (ReceiptTemplate)
 *   settings/company/printers/{id}                (PrinterSettings)
 *
 * Storage layout:
 *   company_assets/logo.jpg
 */
class SettingsRepository(
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val storage: FirebaseStorage = FirebaseStorage.getInstance()
) {
    private val companyDoc get() = db.collection("settings").document("company")
    private val taxRatesCol get() = companyDoc.collection("taxRates")
    private val templatesCol get() = companyDoc.collection("receiptTemplates")
    private val printersCol get() = companyDoc.collection("printers")

    // ---------- Company Settings ----------

    suspend fun getCompanySettings(): CompanySettings =
        companyDoc.get().await().toObject(CompanySettings::class.java) ?: CompanySettings()

    suspend fun updateCompanySettings(settings: CompanySettings) {
        companyDoc.set(settings.copy(updatedAt = Timestamp.now())).await()
    }

    /** Convenience setters so callers don't have to read-modify-write the whole doc. */
    suspend fun updateCurrency(code: String, symbol: String) {
        companyDoc.set(
            mapOf("currencyCode" to code, "currencySymbol" to symbol, "updatedAt" to Timestamp.now()),
            com.google.firebase.firestore.SetOptions.merge()
        ).await()
    }

    // ---------- Logo Upload ----------

    /** Uploads logo bytes (JPEG/PNG) to Storage and stores the download URL on CompanySettings. */
    suspend fun uploadLogo(imageBytes: ByteArray, contentType: String = "image/jpeg"): String {
        val ext = if (contentType == "image/png") "png" else "jpg"
        val ref = storage.reference.child("company_assets/logo.$ext")
        val metadata = com.google.firebase.storage.StorageMetadata.Builder()
            .setContentType(contentType).build()
        ref.putBytes(imageBytes, metadata).await()
        val url = ref.downloadUrl.await().toString()
        companyDoc.set(
            mapOf("logoUrl" to url, "updatedAt" to Timestamp.now()),
            com.google.firebase.firestore.SetOptions.merge()
        ).await()
        return url
    }

    suspend fun removeLogo() {
        runCatching { storage.reference.child("company_assets/logo.jpg").delete().await() }
        runCatching { storage.reference.child("company_assets/logo.png").delete().await() }
        companyDoc.set(mapOf("logoUrl" to "", "updatedAt" to Timestamp.now()),
            com.google.firebase.firestore.SetOptions.merge()).await()
    }

    // ---------- Tax Rates ----------

    suspend fun listTaxRates(): List<TaxRate> =
        taxRatesCol.get().await().toObjects(TaxRate::class.java)

    suspend fun saveTaxRate(rate: TaxRate): String {
        val ref = if (rate.id.isBlank()) taxRatesCol.document() else taxRatesCol.document(rate.id)
        val toSave = rate.copy(id = ref.id)
        ref.set(toSave).await()
        if (toSave.isDefault) {
            // unset default on all others
            val others = taxRatesCol.get().await().toObjects(TaxRate::class.java)
                .filter { it.id != ref.id && it.isDefault }
            others.forEach { taxRatesCol.document(it.id).update("isDefault", false).await() }
            companyDoc.set(mapOf("defaultTaxRateId" to ref.id), com.google.firebase.firestore.SetOptions.merge()).await()
        }
        return ref.id
    }

    suspend fun deleteTaxRate(taxRateId: String) {
        taxRatesCol.document(taxRateId).delete().await()
    }

    // ---------- Receipt Templates ----------

    suspend fun listReceiptTemplates(): List<ReceiptTemplate> =
        templatesCol.get().await().toObjects(ReceiptTemplate::class.java)

    suspend fun saveReceiptTemplate(template: ReceiptTemplate): String {
        val ref = if (template.id.isBlank()) templatesCol.document() else templatesCol.document(template.id)
        val toSave = template.copy(id = ref.id)
        ref.set(toSave).await()
        if (toSave.isDefault) {
            val others = templatesCol.get().await().toObjects(ReceiptTemplate::class.java)
                .filter { it.id != ref.id && it.isDefault }
            others.forEach { templatesCol.document(it.id).update("isDefault", false).await() }
        }
        return ref.id
    }

    suspend fun deleteReceiptTemplate(templateId: String) {
        templatesCol.document(templateId).delete().await()
    }

    suspend fun getDefaultReceiptTemplate(): ReceiptTemplate? =
        listReceiptTemplates().firstOrNull { it.isDefault } ?: listReceiptTemplates().firstOrNull()

    /** Fills {companyName}/{address}/{phone} placeholders in a template's header text. */
    suspend fun renderHeader(template: ReceiptTemplate): String {
        val company = getCompanySettings()
        return template.headerText
            .replace("{companyName}", company.name)
            .replace("{address}", company.address)
            .replace("{phone}", company.phone)
    }

    // ---------- Printer Settings ----------

    suspend fun listPrinters(branchId: String? = null): List<PrinterSettings> {
        val all = printersCol.get().await().toObjects(PrinterSettings::class.java)
        return if (branchId == null) all else all.filter { it.branchId == branchId || it.branchId.isBlank() }
    }

    suspend fun savePrinter(printer: PrinterSettings): String {
        val ref = if (printer.id.isBlank()) printersCol.document() else printersCol.document(printer.id)
        val toSave = printer.copy(id = ref.id)
        ref.set(toSave).await()
        if (toSave.isDefault) {
            val others = printersCol.get().await().toObjects(PrinterSettings::class.java)
                .filter { it.id != ref.id && it.isDefault && it.branchId == toSave.branchId }
            others.forEach { printersCol.document(it.id).update("isDefault", false).await() }
        }
        return ref.id
    }

    suspend fun deletePrinter(printerId: String) {
        printersCol.document(printerId).delete().await()
    }

    suspend fun getDefaultPrinter(branchId: String? = null): PrinterSettings? =
        listPrinters(branchId).firstOrNull { it.isDefault } ?: listPrinters(branchId).firstOrNull()
}

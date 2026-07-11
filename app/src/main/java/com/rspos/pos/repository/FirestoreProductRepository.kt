package com.rspos.pos.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.core.session.SessionManager
import com.rspos.pos.model.Product
import com.rspos.pos.model.TaxRule
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

/**
 * Firestore-backed [ProductRepository] for the POS screen. Reads the same
 * `companies/{companyId}/products` collection as [com.rspos.data.repository.ProductRepositoryImpl],
 * but maps into `pos.model.Product` (barcode/tax/unit fields the catalogue screen doesn't need).
 *
 * NOTE: this duplicates a Firestore read path that the catalogue module already has cached in
 * Room. It works correctly as-is, but if product volume grows large enough that a live query
 * per POS search feels slow, point this at the existing `ProductDao` cache instead of hitting
 * Firestore directly -- see MERGE_NOTES.md, "recommended next step".
 */
class FirestoreProductRepository @Inject constructor(
    private val firestore: FirebaseFirestore,
    private val sessionManager: SessionManager
) : ProductRepository {

    override suspend fun findByBarcode(barcode: String): Product? {
        val session = sessionManager.currentOrNull() ?: return null
        val snapshot = firestore.collection("companies").document(session.companyId)
            .collection("products")
            .whereEqualTo("barcode", barcode)
            .limit(1)
            .get().await()
        return snapshot.documents.firstOrNull()?.toPosProduct()
    }

    override suspend fun search(query: String, limit: Int): List<Product> {
        val session = sessionManager.currentOrNull() ?: return emptyList()
        if (query.isBlank()) {
            val snapshot = firestore.collection("companies").document(session.companyId)
                .collection("products")
                .limit(limit.toLong())
                .get().await()
            return snapshot.documents.mapNotNull { it.toPosProduct() }
        }
        // Firestore has no case-insensitive "contains" text search. This does a prefix match
        // on `name`, which covers typing-as-you-search for most POS use; swap in Algolia/
        // Firestore full-text extension later if fuzzy search across the whole name is needed.
        val end = query + '\uf8ff'
        val snapshot = firestore.collection("companies").document(session.companyId)
            .collection("products")
            .orderBy("name")
            .startAt(query)
            .endAt(end)
            .limit(limit.toLong())
            .get().await()
        return snapshot.documents.mapNotNull { it.toPosProduct() }
    }

    override suspend fun getTaxRule(taxRuleId: String): TaxRule? {
        val session = sessionManager.currentOrNull() ?: return null
        val doc = firestore.collection("companies").document(session.companyId)
            .collection("taxRules").document(taxRuleId)
            .get().await()
        if (!doc.exists()) return null
        return TaxRule(
            id = doc.id,
            name = doc.getString("name").orEmpty(),
            ratePercent = doc.getDouble("ratePercent") ?: 0.0,
            inclusive = doc.getBoolean("inclusive") ?: false
        )
    }

    private fun com.google.firebase.firestore.DocumentSnapshot.toPosProduct(): Product = Product(
        id = id,
        sku = getString("sku").orEmpty(),
        barcode = getString("barcode"),
        name = getString("name").orEmpty(),
        unitPrice = getDouble("price") ?: 0.0,
        taxRateId = getString("taxRateId"),
        stockQty = getDouble("stockQty") ?: (getLong("stockQty")?.toDouble() ?: 0.0),
        imageUrl = getString("imageUrl"),
        unit = getString("unit") ?: "pcs"
    )
}

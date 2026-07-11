package com.rspos.data.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.core.session.SessionManager
import com.rspos.data.local.dao.ProductDao
import com.rspos.data.local.entity.ProductEntity
import com.rspos.data.mapper.toDomain
import com.rspos.domain.model.Product
import com.rspos.domain.repository.ProductRepository
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

class ProductRepositoryImpl @Inject constructor(
    private val productDao: ProductDao,
    private val firestore: FirebaseFirestore,
    private val sessionManager: SessionManager
) : ProductRepository {

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeProducts(): Flow<List<Product>> =
        sessionManager.sessionFlow.flatMapLatest { session ->
            if (session == null) {
                flowOf(emptyList())
            } else {
                productDao.observeByCompany(session.companyId).map { list -> list.map { it.toDomain() } }
            }
        }

    override suspend fun syncFromRemote() {
        val session = sessionManager.currentOrNull() ?: return
        // Every tenant's catalog lives under companies/{companyId}/products -- there is
        // no top-level "products" collection, so there's no path that could accidentally
        // read a different company's rows even if companyId were guessed.
        val snapshot = firestore.collection("companies").document(session.companyId)
            .collection("products").get().await()
        val entities = snapshot.documents.map { doc ->
            ProductEntity(
                id = doc.id,
                companyId = session.companyId,
                sku = doc.getString("sku").orEmpty(),
                name = doc.getString("name").orEmpty(),
                price = doc.getDouble("price") ?: 0.0,
                stockQty = (doc.getLong("stockQty") ?: 0L).toInt(),
                category = doc.getString("category").orEmpty(),
                imageUrl = doc.getString("imageUrl")
            )
        }
        productDao.upsertAll(entities)
    }

    override suspend fun getById(id: String): Product? {
        val session = sessionManager.currentOrNull() ?: return null
        return productDao.getById(id, session.companyId)?.toDomain()
    }

    override suspend fun clearLocalCache() {
        productDao.clearAll()
    }
}

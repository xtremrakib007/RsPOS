package com.rspos.domain.repository

import com.rspos.domain.model.Product
import kotlinx.coroutines.flow.Flow

interface ProductRepository {
    /** Emits the current company's products; emits an empty list when no session is active. */
    fun observeProducts(): Flow<List<Product>>
    suspend fun syncFromRemote()
    suspend fun getById(id: String): Product?
    /** Wipes the entire local cache (all companies) -- used on logout. */
    suspend fun clearLocalCache()
}

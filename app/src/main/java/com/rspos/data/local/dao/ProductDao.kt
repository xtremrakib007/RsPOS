package com.rspos.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.rspos.data.local.entity.ProductEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface ProductDao {

    @Query("SELECT * FROM products WHERE companyId = :companyId ORDER BY name ASC")
    fun observeByCompany(companyId: String): Flow<List<ProductEntity>>

    @Query("SELECT * FROM products WHERE id = :id AND companyId = :companyId")
    suspend fun getById(id: String, companyId: String): ProductEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(products: List<ProductEntity>)

    @Query("DELETE FROM products WHERE companyId = :companyId")
    suspend fun clearCompany(companyId: String)

    @Query("DELETE FROM products")
    suspend fun clearAll()
}

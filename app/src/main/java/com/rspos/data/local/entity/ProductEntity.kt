package com.rspos.data.local.entity

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "products", primaryKeys = ["id", "companyId"])
data class ProductEntity(
    val id: String,
    // Tenant tag on every cached row. Without this, two companies sharing one device
    // (or one company's data lingering after a logout) could bleed into each other's
    // product list purely from the local Room cache, even if Firestore itself is secure.
    val companyId: String,
    val sku: String,
    val name: String,
    val price: Double,
    val stockQty: Int,
    val category: String,
    val imageUrl: String?
)

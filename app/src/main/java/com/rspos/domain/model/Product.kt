package com.rspos.domain.model

data class Product(
    val id: String,
    val sku: String,
    val name: String,
    val price: Double,
    val stockQty: Int,
    val category: String,
    val imageUrl: String? = null
)

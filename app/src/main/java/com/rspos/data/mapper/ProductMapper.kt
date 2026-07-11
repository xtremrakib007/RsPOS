package com.rspos.data.mapper

import com.rspos.data.local.entity.ProductEntity
import com.rspos.domain.model.Product

fun ProductEntity.toDomain() = Product(
    id = id,
    sku = sku,
    name = name,
    price = price,
    stockQty = stockQty,
    category = category,
    imageUrl = imageUrl
)

fun Product.toEntity(companyId: String) = ProductEntity(
    id = id,
    companyId = companyId,
    sku = sku,
    name = name,
    price = price,
    stockQty = stockQty,
    category = category,
    imageUrl = imageUrl
)

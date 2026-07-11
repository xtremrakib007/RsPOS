package com.rspos.domain.model

data class Company(
    val id: String,
    val code: String,
    val name: String,
    val ownerUid: String,
    val active: Boolean
)

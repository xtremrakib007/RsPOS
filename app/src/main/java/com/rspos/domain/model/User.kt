package com.rspos.domain.model

data class User(
    val uid: String,
    val email: String,
    val displayName: String,
    val role: UserRole
)

enum class UserRole { OWNER, ADMIN, CASHIER }

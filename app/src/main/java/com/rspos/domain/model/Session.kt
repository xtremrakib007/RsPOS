package com.rspos.domain.model

/**
 * Everything the app needs to scope every subsequent read/write to exactly one
 * company. Built once at login/registration/auto-login and treated as the single
 * source of truth for "which tenant am I in" for the rest of the session.
 */
data class Session(
    val uid: String,
    val email: String,
    val displayName: String,
    val role: UserRole,
    val companyId: String,
    val companyCode: String,
    val companyName: String
)

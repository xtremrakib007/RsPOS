package com.rspos.superadmin.domain

enum class CompanyStatus { ACTIVE, SUSPENDED, PENDING_SETUP }

enum class SubscriptionTier(
    val displayName: String,
    val maxUsers: Int,
    val maxProducts: Int,
    val maxMonthlySales: Int,
    val monthlyPriceCents: Long
) {
    STARTER(
        displayName = "Starter",
        maxUsers = 2,
        maxProducts = 200,
        maxMonthlySales = 500,
        monthlyPriceCents = 1900
    ),
    BUSINESS(
        displayName = "Business",
        maxUsers = 10,
        maxProducts = 5_000,
        maxMonthlySales = 10_000,
        monthlyPriceCents = 4900
    ),
    ENTERPRISE(
        displayName = "Enterprise",
        maxUsers = Int.MAX_VALUE,
        maxProducts = Int.MAX_VALUE,
        maxMonthlySales = Int.MAX_VALUE,
        monthlyPriceCents = 14900
    )
}

data class CompanyLimits(
    val maxUsers: Int,
    val maxProducts: Int,
    val maxMonthlySales: Int,
    // Optional per-company overrides beyond the plan default, set by super admin.
    val customOverridesEnabled: Boolean = false
)

data class SuperAdminCompanyView(
    val id: String = "",
    val name: String,
    val ownerEmail: String,
    val status: CompanyStatus = CompanyStatus.PENDING_SETUP,
    val subscriptionTier: SubscriptionTier = SubscriptionTier.STARTER,
    val limits: CompanyLimits = CompanyLimits(
        maxUsers = SubscriptionTier.STARTER.maxUsers,
        maxProducts = SubscriptionTier.STARTER.maxProducts,
        maxMonthlySales = SubscriptionTier.STARTER.maxMonthlySales
    ),
    val createdAt: Long = System.currentTimeMillis(),
    val trialEndsAt: Long? = null,
    val currentUserCount: Int = 0,
    val currentProductCount: Int = 0,
    val currentMonthSalesCount: Int = 0
) {
    fun isOverUserLimit() = currentUserCount >= limits.maxUsers
    fun isOverProductLimit() = currentProductCount >= limits.maxProducts
    fun isOverSalesLimit() = currentMonthSalesCount >= limits.maxMonthlySales
}

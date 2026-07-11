package com.rspos.superadmin.domain

data class PlatformAnalytics(
    val totalCompanies: Int,
    val activeCompanies: Int,
    val suspendedCompanies: Int,
    val companiesByTier: Map<SubscriptionTier, Int>,
    val monthlyRecurringRevenueCents: Long,
    val totalSalesThisMonth: Int,
    val totalUsersAcrossPlatform: Int,
    val companiesNearingLimits: List<CompanyLimitWarning>
)

data class CompanyLimitWarning(
    val companyId: String,
    val companyName: String,
    val limitType: String, // "users" | "products" | "sales"
    val currentValue: Int,
    val maxValue: Int
) {
    val percentUsed: Int get() = if (maxValue == 0) 100 else ((currentValue.toDouble() / maxValue) * 100).toInt()
}

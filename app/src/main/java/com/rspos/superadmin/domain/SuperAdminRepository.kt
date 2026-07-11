package com.rspos.superadmin.domain

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.rspos.security.AuditLogger
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

class SuperAdminRepository @Inject constructor(
    private val firestore: FirebaseFirestore,
    private val auditLogger: AuditLogger
) {
    private val companies get() = firestore.collection("companies")

    // ---- SuperAdminCompanyView CRUD ----

    suspend fun createCompany(company: SuperAdminCompanyView, actorId: String): String {
        val docRef = companies.document()
        val withDefaults = company.copy(id = docRef.id, status = CompanyStatus.PENDING_SETUP)
        docRef.set(withDefaults.toMap()).await()
        auditLogger.log(
            action = "COMPANY_CREATED",
            targetRef = "company:${docRef.id}",
            details = "Created company '${company.name}' on ${company.subscriptionTier.displayName} plan",
            actorId = actorId
        )
        return docRef.id
    }

    suspend fun setCompanyStatus(companyId: String, status: CompanyStatus, actorId: String, reason: String? = null) {
        companies.document(companyId).update("status", status.name).await()
        auditLogger.log(
            action = if (status == CompanyStatus.SUSPENDED) "COMPANY_SUSPENDED" else "COMPANY_ACTIVATED",
            targetRef = "company:$companyId",
            details = reason ?: "Status changed to ${status.name}",
            actorId = actorId,
            companyId = companyId
        )
    }

    suspend fun listCompanies(statusFilter: CompanyStatus? = null, limit: Long = 50): List<SuperAdminCompanyView> {
        var query: Query = companies.orderBy("createdAt", Query.Direction.DESCENDING).limit(limit)
        if (statusFilter != null) {
            query = companies.whereEqualTo("status", statusFilter.name)
                .orderBy("createdAt", Query.Direction.DESCENDING)
                .limit(limit)
        }
        return query.get().await().documents.mapNotNull { it.toCompany() }
    }

    // ---- Subscription plan management ----

    suspend fun changeSubscriptionTier(companyId: String, newTier: SubscriptionTier, actorId: String) {
        val newLimits = CompanyLimits(
            maxUsers = newTier.maxUsers,
            maxProducts = newTier.maxProducts,
            maxMonthlySales = newTier.maxMonthlySales
        )
        companies.document(companyId).update(
            mapOf(
                "subscriptionTier" to newTier.name,
                "limits" to mapOf(
                    "maxUsers" to newLimits.maxUsers,
                    "maxProducts" to newLimits.maxProducts,
                    "maxMonthlySales" to newLimits.maxMonthlySales,
                    "customOverridesEnabled" to false
                )
            )
        ).await()
        auditLogger.log(
            action = "SUBSCRIPTION_CHANGED",
            targetRef = "company:$companyId",
            details = "Plan changed to ${newTier.displayName}",
            actorId = actorId,
            companyId = companyId
        )
    }

    /** Super admin can grant bespoke limits beyond the plan default (e.g. negotiated enterprise deal). */
    suspend fun setCustomLimits(companyId: String, limits: CompanyLimits, actorId: String) {
        companies.document(companyId).update(
            "limits", mapOf(
                "maxUsers" to limits.maxUsers,
                "maxProducts" to limits.maxProducts,
                "maxMonthlySales" to limits.maxMonthlySales,
                "customOverridesEnabled" to true
            )
        ).await()
        auditLogger.log(
            action = "COMPANY_LIMITS_CUSTOMIZED",
            targetRef = "company:$companyId",
            details = "Custom limits set: users=${limits.maxUsers}, products=${limits.maxProducts}, sales=${limits.maxMonthlySales}",
            actorId = actorId,
            companyId = companyId
        )
    }

    // ---- Analytics ----

    suspend fun getPlatformAnalytics(): PlatformAnalytics {
        val all = companies.get().await().documents.mapNotNull { it.toCompany() }

        val byTier = SubscriptionTier.entries.associateWith { tier -> all.count { it.subscriptionTier == tier } }
        val mrr = all.filter { it.status == CompanyStatus.ACTIVE }
            .sumOf { it.subscriptionTier.monthlyPriceCents }

        val warnings = all.flatMap { company ->
            buildList {
                if (company.currentUserCount.toDouble() / company.limits.maxUsers.coerceAtLeast(1) >= 0.8) {
                    add(CompanyLimitWarning(company.id, company.name, "users", company.currentUserCount, company.limits.maxUsers))
                }
                if (company.currentProductCount.toDouble() / company.limits.maxProducts.coerceAtLeast(1) >= 0.8) {
                    add(CompanyLimitWarning(company.id, company.name, "products", company.currentProductCount, company.limits.maxProducts))
                }
                if (company.currentMonthSalesCount.toDouble() / company.limits.maxMonthlySales.coerceAtLeast(1) >= 0.8) {
                    add(CompanyLimitWarning(company.id, company.name, "sales", company.currentMonthSalesCount, company.limits.maxMonthlySales))
                }
            }
        }

        return PlatformAnalytics(
            totalCompanies = all.size,
            activeCompanies = all.count { it.status == CompanyStatus.ACTIVE },
            suspendedCompanies = all.count { it.status == CompanyStatus.SUSPENDED },
            companiesByTier = byTier,
            monthlyRecurringRevenueCents = mrr,
            totalSalesThisMonth = all.sumOf { it.currentMonthSalesCount },
            totalUsersAcrossPlatform = all.sumOf { it.currentUserCount },
            companiesNearingLimits = warnings
        )
    }

    private fun SuperAdminCompanyView.toMap(): Map<String, Any?> = mapOf(
        "id" to id,
        "name" to name,
        "ownerEmail" to ownerEmail,
        "status" to status.name,
        "subscriptionTier" to subscriptionTier.name,
        "limits" to mapOf(
            "maxUsers" to limits.maxUsers,
            "maxProducts" to limits.maxProducts,
            "maxMonthlySales" to limits.maxMonthlySales,
            "customOverridesEnabled" to limits.customOverridesEnabled
        ),
        "createdAt" to createdAt,
        "trialEndsAt" to trialEndsAt,
        "currentUserCount" to currentUserCount,
        "currentProductCount" to currentProductCount,
        "currentMonthSalesCount" to currentMonthSalesCount
    )

    private fun com.google.firebase.firestore.DocumentSnapshot.toCompany(): SuperAdminCompanyView? {
        val data = data ?: return null
        val limitsMap = data["limits"] as? Map<*, *>
        return SuperAdminCompanyView(
            id = id,
            name = data["name"] as? String ?: return null,
            ownerEmail = data["ownerEmail"] as? String ?: "",
            status = (data["status"] as? String)?.let { runCatching { CompanyStatus.valueOf(it) }.getOrNull() } ?: CompanyStatus.PENDING_SETUP,
            subscriptionTier = (data["subscriptionTier"] as? String)?.let { runCatching { SubscriptionTier.valueOf(it) }.getOrNull() } ?: SubscriptionTier.STARTER,
            limits = CompanyLimits(
                maxUsers = (limitsMap?.get("maxUsers") as? Number)?.toInt() ?: 0,
                maxProducts = (limitsMap?.get("maxProducts") as? Number)?.toInt() ?: 0,
                maxMonthlySales = (limitsMap?.get("maxMonthlySales") as? Number)?.toInt() ?: 0,
                customOverridesEnabled = limitsMap?.get("customOverridesEnabled") as? Boolean ?: false
            ),
            createdAt = (data["createdAt"] as? Number)?.toLong() ?: 0L,
            trialEndsAt = (data["trialEndsAt"] as? Number)?.toLong(),
            currentUserCount = (data["currentUserCount"] as? Number)?.toInt() ?: 0,
            currentProductCount = (data["currentProductCount"] as? Number)?.toInt() ?: 0,
            currentMonthSalesCount = (data["currentMonthSalesCount"] as? Number)?.toInt() ?: 0
        )
    }
}

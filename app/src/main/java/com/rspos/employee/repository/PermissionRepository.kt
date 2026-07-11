package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.Permission
import com.rspos.employee.model.RolePermissionSet
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Permissions. Company-scoped (not branch-scoped) since roles are typically
 * shared across a company's branches: companies/{companyId}/rolePermissions/{role}.
 */
class PermissionRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun rolePermissionsRef(companyId: String) =
        firestore.collection("companies").document(companyId).collection("rolePermissions")

    private val defaultOwnerAdminPermissions = Permission.values().map { it.name }

    suspend fun setPermissionsForRole(companyId: String, role: String, permissions: List<Permission>, updatedByUserId: String): AppResult<RolePermissionSet> = try {
        val set = RolePermissionSet(
            id = role, companyId = companyId, role = role,
            permissions = permissions.map { it.name }, updatedByUserId = updatedByUserId, updatedAt = Date()
        )
        rolePermissionsRef(companyId).document(role).set(set).await()
        AppResult.Success(set)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getPermissionsForRole(companyId: String, role: String): AppResult<List<Permission>> = try {
        if (role == "owner" || role == "admin") {
            // Owner/admin always have full access regardless of what's stored, matching the
            // existing STFM convention of `role == 'admin' && isOwner == true` implying full trust.
            AppResult.Success(Permission.values().toList())
        } else {
            val snap = rolePermissionsRef(companyId).document(role).get().await()
            val stored = snap.toObject(RolePermissionSet::class.java)
            AppResult.Success(stored?.permissions?.mapNotNull { name -> Permission.values().find { it.name == name } } ?: emptyList())
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun hasPermission(companyId: String, role: String, permission: Permission): AppResult<Boolean> {
        val result = getPermissionsForRole(companyId, role)
        return when (result) {
            is AppResult.Success -> AppResult.Success(result.data.contains(permission))
            is AppResult.Error -> result
        }
    }

    suspend fun listAllRoleSets(companyId: String): AppResult<List<RolePermissionSet>> = try {
        val snap = rolePermissionsRef(companyId).get().await()
        AppResult.Success(snap.toObjects(RolePermissionSet::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

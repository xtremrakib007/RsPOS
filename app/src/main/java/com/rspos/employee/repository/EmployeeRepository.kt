package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.EmployeeProfile
import com.rspos.employee.model.EmploymentStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Employee Profiles. Document ID is the Firebase Auth uid, matching STFM's existing user convention. */
class EmployeeRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun employeesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("employees")

    suspend fun createEmployee(employee: EmployeeProfile): AppResult<EmployeeProfile> = try {
        require(employee.id.isNotBlank()) { "EmployeeProfile.id must be set to the auth uid" }
        employeesRef(employee.companyId, employee.branchId).document(employee.id).set(employee).await()
        AppResult.Success(employee)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun updateEmployee(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        updates: Map<String, Any?>
    ): AppResult<Unit> = try {
        employeesRef(companyId, branchId).document(employeeUserId)
            .update(updates + ("updatedAt" to Date())).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun setStatus(companyId: String, branchId: String, employeeUserId: String, status: EmploymentStatus): AppResult<Unit> = try {
        employeesRef(companyId, branchId).document(employeeUserId)
            .update(mapOf("status" to status.name, "updatedAt" to Date())).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getEmployee(companyId: String, branchId: String, employeeUserId: String): AppResult<EmployeeProfile> = try {
        val snap = employeesRef(companyId, branchId).document(employeeUserId).get().await()
        snap.toObject(EmployeeProfile::class.java)?.let { AppResult.Success(it) }
            ?: AppResult.Error(AppError.NotFound("Employee $employeeUserId not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listActiveEmployees(companyId: String, branchId: String): AppResult<List<EmployeeProfile>> = try {
        val snap = employeesRef(companyId, branchId)
            .whereEqualTo("status", EmploymentStatus.ACTIVE.name)
            .get().await()
        AppResult.Success(snap.toObjects(EmployeeProfile::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listByRole(companyId: String, branchId: String, role: String): AppResult<List<EmployeeProfile>> = try {
        val snap = employeesRef(companyId, branchId)
            .whereEqualTo("role", role)
            .get().await()
        AppResult.Success(snap.toObjects(EmployeeProfile::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

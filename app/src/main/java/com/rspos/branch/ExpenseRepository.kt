package com.rspos.branch

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.storage.FirebaseStorage
import com.rspos.reports.Expense
import kotlinx.coroutines.tasks.await
import java.util.*

/**
 * Handles Step 15 – Expense Tracking (create/edit/delete + optional receipt photo).
 * Firestore collection: "expenses"
 * Storage path for receipt images: "expense_receipts/{expenseId}.jpg"
 */
class ExpenseRepository(
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val storage: FirebaseStorage = FirebaseStorage.getInstance()
) {
    private val collection get() = db.collection("expenses")

    suspend fun addExpense(expense: Expense): String {
        val ref = collection.document()
        val toSave = expense.copy(id = ref.id, createdAt = Timestamp.now())
        ref.set(toSave).await()
        return ref.id
    }

    suspend fun updateExpense(expense: Expense) {
        require(expense.id.isNotBlank()) { "Expense id required for update" }
        collection.document(expense.id).set(expense).await()
    }

    suspend fun deleteExpense(expenseId: String) {
        collection.document(expenseId).delete().await()
        // best-effort receipt cleanup; ignore if none exists
        runCatching { storage.reference.child("expense_receipts/$expenseId.jpg").delete().await() }
    }

    suspend fun getExpense(expenseId: String): Expense? =
        collection.document(expenseId).get().await().toObject(Expense::class.java)

    suspend fun listExpenses(
        branchId: String? = null,
        category: String? = null,
        from: Date? = null,
        to: Date? = null,
        limit: Long = 100
    ): List<Expense> {
        var q: Query = collection.orderBy("createdAt", Query.Direction.DESCENDING)
        if (branchId != null) q = q.whereEqualTo("branchId", branchId)
        if (category != null) q = q.whereEqualTo("category", category)
        if (from != null) q = q.whereGreaterThanOrEqualTo("createdAt", Timestamp(from))
        if (to != null) q = q.whereLessThan("createdAt", Timestamp(to))
        return q.limit(limit).get().await().toObjects(Expense::class.java)
    }

    /** Uploads a receipt photo (JPEG bytes) and returns its download URL. */
    suspend fun uploadReceipt(expenseId: String, jpegBytes: ByteArray): String {
        val ref = storage.reference.child("expense_receipts/$expenseId.jpg")
        ref.putBytes(jpegBytes).await()
        return ref.downloadUrl.await().toString()
    }

    /** Distinct categories seen so far, useful for populating a category picker/autocomplete. */
    suspend fun listCategories(branchId: String? = null): List<String> {
        var q: Query = collection
        if (branchId != null) q = q.whereEqualTo("branchId", branchId)
        val all = q.get().await().toObjects(Expense::class.java)
        return all.map { it.category }.filter { it.isNotBlank() }.distinct().sorted()
    }
}

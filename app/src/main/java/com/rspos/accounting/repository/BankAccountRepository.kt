package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.BankAccount
import com.rspos.accounting.model.BankTransaction
import com.rspos.accounting.model.BankTransactionType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Bank Accounts. */
class BankAccountRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun accountsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("bankAccounts")

    private fun transactionsRef(companyId: String, branchId: String, accountId: String) =
        accountsRef(companyId, branchId).document(accountId).collection("transactions")

    suspend fun createAccount(
        companyId: String,
        branchId: String,
        bankName: String,
        accountName: String,
        accountNumber: String,
        currency: String = "MYR",
        openingBalance: Double = 0.0
    ): AppResult<BankAccount> = try {
        val ref = accountsRef(companyId, branchId).document()
        val account = BankAccount(
            id = ref.id, companyId = companyId, branchId = branchId, bankName = bankName,
            accountName = accountName, accountNumber = accountNumber, currency = currency,
            currentBalance = openingBalance, isActive = true
        )
        ref.set(account).await()
        AppResult.Success(account)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun recordTransaction(
        companyId: String,
        branchId: String,
        accountId: String,
        type: BankTransactionType,
        amount: Double,
        description: String,
        recordedByUserId: String,
        reference: String? = null,
        transactionDate: Date = Date()
    ): AppResult<BankTransaction> {
        val ref = accountsRef(companyId, branchId).document(accountId)
        return try {
            val transaction = firestore.runTransaction { txn ->
                val snap = txn.get(ref)
                val account = snap.toObject(BankAccount::class.java) ?: throw IllegalStateException("Bank account not found")
                val isCredit = type == BankTransactionType.DEPOSIT || type == BankTransactionType.TRANSFER_IN || type == BankTransactionType.INTEREST
                val delta = if (isCredit) amount else -amount
                val newBalance = account.currentBalance + delta

                val txRef = transactionsRef(companyId, branchId, accountId).document()
                val transaction = BankTransaction(
                    id = txRef.id, companyId = companyId, branchId = branchId, bankAccountId = accountId,
                    type = type, amount = amount, runningBalance = newBalance, description = description,
                    reference = reference, recordedByUserId = recordedByUserId, transactionDate = transactionDate
                )
                txn.set(txRef, transaction)
                txn.update(ref, "currentBalance", newBalance)
                transaction
            }.await()
            AppResult.Success(transaction)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun listAccounts(companyId: String, branchId: String): AppResult<List<BankAccount>> = try {
        val snap = accountsRef(companyId, branchId).whereEqualTo("isActive", true).get().await()
        AppResult.Success(snap.toObjects(BankAccount::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listTransactions(companyId: String, branchId: String, accountId: String, fromDate: Date, toDate: Date): AppResult<List<BankTransaction>> = try {
        val snap = transactionsRef(companyId, branchId, accountId)
            .whereGreaterThanOrEqualTo("transactionDate", fromDate)
            .whereLessThanOrEqualTo("transactionDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(BankTransaction::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}

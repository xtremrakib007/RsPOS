package com.rspos.util

/**
 * Shared result/error types used across all modules (Reports, Branches,
 * Expenses, Offline Sync, Super Admin, Inventory, Sales, etc). Introduced in
 * Step 18; this is the single canonical copy — the per-step packages each
 * shipped a duplicate of this file so they'd compile standalone, but now
 * that Inventory (Step 19) and Sales (Step 20) are merged, only this one
 * should remain.
 */
sealed class AppResult<out T> {
    data class Success<T>(val data: T) : AppResult<T>()
    data class Error(val error: AppError) : AppResult<Nothing>()
}

sealed class AppError(val message: String, val cause: Throwable? = null) {
    data class NetworkError(val msg: String, val t: Throwable? = null) : AppError(msg, t)
    data class ValidationError(val msg: String) : AppError(msg)
    data class InsufficientStock(val productId: String, val available: Double, val requested: Double) :
        AppError("Insufficient stock for product $productId: available=$available, requested=$requested")
    data class NotFound(val msg: String) : AppError(msg)
    data class PermissionDenied(val msg: String) : AppError(msg)
    data class PaymentMismatch(val msg: String) : AppError(msg)
    data class Unknown(val t: Throwable) : AppError(t.message ?: "Unknown error", t)
}

inline fun <T> runCatchingApp(block: () -> T): AppResult<T> =
    try {
        AppResult.Success(block())
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

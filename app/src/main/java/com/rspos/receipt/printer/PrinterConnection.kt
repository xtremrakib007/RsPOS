package com.rspos.receipt.printer

/** Result of attempting to send bytes to a physical printer. */
sealed class PrintResult {
    object Success : PrintResult()
    data class Failure(val message: String, val cause: Throwable? = null) : PrintResult()
}

/**
 * Common contract for all three printer transports (Bluetooth SPP, USB host,
 * Wi-Fi raw socket). Callers build ESC/POS bytes once via
 * EscPosReceiptFormatter and hand them to whichever connection matches the
 * cashier's configured printer -- the bytes themselves don't change.
 */
interface PrinterConnection {
    suspend fun connect(): PrintResult
    suspend fun printBytes(data: ByteArray): PrintResult
    fun disconnect()
}

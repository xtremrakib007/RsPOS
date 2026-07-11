package com.rspos.receipt.repository

import com.rspos.receipt.model.CompanyReceiptSettings
import com.rspos.receipt.model.PrinterConfig

interface PrinterRepository {
    suspend fun listPrinters(): List<PrinterConfig>
    suspend fun savePrinter(config: PrinterConfig): Result<Unit>
    suspend fun deletePrinter(id: String): Result<Unit>
    suspend fun getDefaultPrinter(): PrinterConfig?
    suspend fun setDefaultPrinter(id: String): Result<Unit>
    suspend fun getReceiptSettings(): CompanyReceiptSettings
}

package com.rspos.receipt.viewmodel

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.receipt.escpos.EscPosReceiptFormatter
import com.rspos.receipt.model.CompanyReceiptSettings
import com.rspos.receipt.model.PrinterConfig
import com.rspos.receipt.model.ReceiptData
import com.rspos.receipt.pdf.PdfInvoiceGenerator
import com.rspos.receipt.printer.PrintResult
import com.rspos.receipt.printer.PrinterConnectionFactory
import com.rspos.receipt.repository.PrinterRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import javax.inject.Inject

data class ReceiptUiState(
    val printers: List<PrinterConfig> = emptyList(),
    val settings: CompanyReceiptSettings? = null,
    val isPrinting: Boolean = false,
    val lastPdfFile: File? = null,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

/**
 * Was a plain (non-Hilt) class with three no-default constructor params before this
 * pass, so `hiltViewModel()` could never construct it - nothing in the app ever did.
 * `pdfOutputDir`/`fileProviderAuthority` are derived from the injected Context instead
 * of being passed in by a caller, since they're the same for every screen that uses
 * this ViewModel (see AndroidManifest's FileProvider authority, `${applicationId}.fileprovider`).
 */
@HiltViewModel
class ReceiptViewModel @Inject constructor(
    @ApplicationContext private val appContext: Context,
    private val printerRepository: PrinterRepository
) : ViewModel() {

    private val pdfOutputDir: File = File(appContext.cacheDir, "receipts").apply { mkdirs() }
    private val fileProviderAuthority: String = "${appContext.packageName}.fileprovider"


    private val _uiState = MutableStateFlow(ReceiptUiState())
    val uiState: StateFlow<ReceiptUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            val printers = printerRepository.listPrinters()
            val settings = printerRepository.getReceiptSettings()
            _uiState.update { it.copy(printers = printers, settings = settings) }
        }
    }

    fun savePrinter(config: PrinterConfig) {
        viewModelScope.launch {
            printerRepository.savePrinter(config)
            _uiState.update { it.copy(printers = printerRepository.listPrinters()) }
        }
    }

    fun deletePrinter(id: String) {
        viewModelScope.launch {
            printerRepository.deletePrinter(id)
            _uiState.update { it.copy(printers = printerRepository.listPrinters()) }
        }
    }

    fun setDefaultPrinter(id: String) {
        viewModelScope.launch {
            printerRepository.setDefaultPrinter(id)
            _uiState.update { it.copy(printers = printerRepository.listPrinters()) }
        }
    }

    /** Prints a receipt to the given printer, or the configured default if none is passed. */
    fun printReceipt(receipt: ReceiptData, printer: PrinterConfig? = null) {
        viewModelScope.launch {
            _uiState.update { it.copy(isPrinting = true, errorMessage = null, statusMessage = null) }
            val settings = _uiState.value.settings ?: printerRepository.getReceiptSettings()
            val target = printer ?: printerRepository.getDefaultPrinter()
            if (target == null) {
                _uiState.update {
                    it.copy(isPrinting = false, errorMessage = "No printer configured yet")
                }
                return@launch
            }

            val bytes = EscPosReceiptFormatter.format(receipt, settings, target.paperWidthMm)
            val connection = PrinterConnectionFactory.create(appContext, target)

            val connectResult = connection.connect()
            if (connectResult is PrintResult.Failure) {
                _uiState.update {
                    it.copy(isPrinting = false, errorMessage = "Could not connect: ${connectResult.message}")
                }
                return@launch
            }

            val printResult = connection.printBytes(bytes)
            connection.disconnect()

            when (printResult) {
                is PrintResult.Success -> _uiState.update {
                    it.copy(isPrinting = false, statusMessage = "Printed to ${target.name}")
                }
                is PrintResult.Failure -> _uiState.update {
                    it.copy(isPrinting = false, errorMessage = "Print failed: ${printResult.message}")
                }
            }
        }
    }

    /** Generates a PDF invoice from the receipt and stores it for sharing/viewing. */
    fun generatePdf(receipt: ReceiptData) {
        viewModelScope.launch {
            val settings = _uiState.value.settings ?: printerRepository.getReceiptSettings()
            val file = runCatching {
                PdfInvoiceGenerator.generate(appContext, receipt, settings, pdfOutputDir)
            }.getOrNull()
            if (file == null) {
                _uiState.update { it.copy(errorMessage = "Failed to generate PDF invoice") }
            } else {
                _uiState.update { it.copy(lastPdfFile = file, statusMessage = "PDF ready") }
            }
        }
    }

    fun dismissMessages() {
        _uiState.update { it.copy(statusMessage = null, errorMessage = null) }
    }
}

package com.rspos.receipt.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.receipt.model.ReceiptData
import com.rspos.receipt.sharing.ReceiptSharer
import com.rspos.receipt.viewmodel.ReceiptViewModel

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReceiptPreviewScreen(
    receipt: ReceiptData,
    viewModel: ReceiptViewModel,
    fileProviderAuthority: String,
    onClose: () -> Unit
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var showPrinterPicker by remember { mutableStateOf(false) }

    Scaffold(
        topBar = { TopAppBar(title = { Text("Receipt") }) },
        bottomBar = {
            Surface(tonalElevation = 3.dp) {
                Row(
                    Modifier.padding(12.dp).fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            if (state.printers.size > 1) showPrinterPicker = true
                            else viewModel.printReceipt(receipt, state.printers.firstOrNull())
                        },
                        modifier = Modifier.weight(1f),
                        enabled = !state.isPrinting
                    ) {
                        Icon(Icons.Default.Print, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (state.isPrinting) "Printing..." else "Print")
                    }
                    Button(
                        onClick = {
                            viewModel.generatePdf(receipt)
                        },
                        modifier = Modifier.weight(1f)
                    ) { Text("Save PDF") }
                    OutlinedButton(
                        onClick = {
                            val file = state.lastPdfFile
                            if (file != null) {
                                ReceiptSharer.launchShareChooser(context, file, fileProviderAuthority)
                            } else {
                                viewModel.generatePdf(receipt)
                            }
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Default.Share, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text("Share")
                    }
                }
            }
        }
    ) { padding ->
        LazyColumn(Modifier.padding(padding).padding(16.dp)) {
            item {
                Text(receipt.outletName, style = MaterialTheme.typography.titleLarge)
                Text("Invoice: ${receipt.invoiceNo ?: receipt.saleId.take(8)}")
                Spacer(Modifier.height(12.dp))
            }
            items(receipt.lines) { line ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${line.name}  x${line.quantity}")
                    Text("RM %.2f".format(line.lineTotal))
                }
            }
            item {
                HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Total", style = MaterialTheme.typography.titleMedium)
                    Text("RM %.2f".format(receipt.grandTotal), style = MaterialTheme.typography.titleMedium)
                }
                if (receipt.balanceDue > 0.005) {
                    Text(
                        "Balance due: RM %.2f".format(receipt.balanceDue),
                        color = MaterialTheme.colorScheme.error
                    )
                }
            }
        }
    }

    if (showPrinterPicker) {
        AlertDialog(
            onDismissRequest = { showPrinterPicker = false },
            title = { Text("Choose printer") },
            text = {
                Column {
                    state.printers.forEach { p ->
                        TextButton(onClick = {
                            viewModel.printReceipt(receipt, p)
                            showPrinterPicker = false
                        }) { Text("${p.name} (${p.connectionType})") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { showPrinterPicker = false }) { Text("Cancel") } }
        )
    }

    (state.errorMessage ?: state.statusMessage)?.let { msg ->
        LaunchedEffect(msg) {
            kotlinx.coroutines.delay(2500)
            viewModel.dismissMessages()
        }
        Snackbar(modifier = Modifier.padding(12.dp)) { Text(msg) }
    }
}

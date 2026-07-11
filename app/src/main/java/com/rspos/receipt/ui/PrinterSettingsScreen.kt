package com.rspos.receipt.ui

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.hardware.usb.UsbManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.receipt.model.PrinterConfig
import com.rspos.receipt.model.PrinterConnectionType
import com.rspos.receipt.viewmodel.ReceiptViewModel
import java.util.UUID

@SuppressLint("MissingPermission")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PrinterSettingsScreen(
    viewModel: ReceiptViewModel,
    onClose: () -> Unit
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var showAddDialog by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Printer Settings") },
                actions = {
                    TextButton(onClick = { showAddDialog = true }) { Text("Add") }
                }
            )
        }
    ) { padding ->
        Column(Modifier.padding(padding).padding(16.dp)) {
            if (state.printers.isEmpty()) {
                Text("No printers configured yet. Tap Add to connect one.")
            } else {
                LazyColumn {
                    items(state.printers, key = { it.id }) { printer ->
                        ListItem(
                            headlineContent = { Text(printer.name) },
                            supportingContent = {
                                Text("${printer.connectionType} • ${printer.address} • ${printer.paperWidthMm}mm")
                            },
                            trailingContent = {
                                Row {
                                    IconButton(onClick = { viewModel.setDefaultPrinter(printer.id) }) {
                                        Icon(
                                            if (printer.isDefault) Icons.Default.Star else Icons.Default.StarBorder,
                                            contentDescription = "Set as default"
                                        )
                                    }
                                    IconButton(onClick = { viewModel.deletePrinter(printer.id) }) {
                                        Icon(Icons.Default.Delete, contentDescription = "Remove printer")
                                    }
                                }
                            }
                        )
                        HorizontalDivider()
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            OutlinedButton(onClick = onClose, modifier = Modifier.fillMaxWidth()) { Text("Close") }
        }
    }

    if (showAddDialog) {
        AddPrinterDialog(
            onDismiss = { showAddDialog = false },
            onSave = { config ->
                viewModel.savePrinter(config)
                showAddDialog = false
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("MissingPermission")
@Composable
private fun AddPrinterDialog(
    onDismiss: () -> Unit,
    onSave: (PrinterConfig) -> Unit
) {
    val context = LocalContext.current
    var type by remember { mutableStateOf(PrinterConnectionType.BLUETOOTH) }
    var name by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var paperWidth by remember { mutableStateOf(58) }

    val pairedBtDevices = remember {
        val manager = context.getSystemService(BluetoothManager::class.java)
        manager?.adapter?.bondedDevices?.toList() ?: emptyList()
    }
    val usbDevices = remember {
        val manager = context.getSystemService(UsbManager::class.java)
        manager?.deviceList?.values?.toList() ?: emptyList()
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add printer") },
        text = {
            Column {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PrinterConnectionType.entries.forEach { t ->
                        FilterChip(selected = type == t, onClick = { type = t; address = "" }, label = { Text(t.name) })
                    }
                }
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = name, onValueChange = { name = it },
                    label = { Text("Printer name") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))

                when (type) {
                    PrinterConnectionType.BLUETOOTH -> {
                        Text("Paired Bluetooth devices:", style = MaterialTheme.typography.labelMedium)
                        pairedBtDevices.forEach { d ->
                            TextButton(onClick = {
                                address = d.address
                                if (name.isBlank()) name = d.name ?: d.address
                            }) { Text(d.name ?: d.address) }
                        }
                        OutlinedTextField(
                            value = address, onValueChange = { address = it },
                            label = { Text("MAC address") }, singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    PrinterConnectionType.USB -> {
                        Text("Connected USB devices:", style = MaterialTheme.typography.labelMedium)
                        usbDevices.forEach { d ->
                            TextButton(onClick = {
                                address = d.deviceName
                                if (name.isBlank()) name = d.productName ?: d.deviceName
                            }) { Text(d.productName ?: d.deviceName) }
                        }
                        OutlinedTextField(
                            value = address, onValueChange = { address = it },
                            label = { Text("USB device name") }, singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    PrinterConnectionType.WIFI -> {
                        OutlinedTextField(
                            value = address, onValueChange = { address = it },
                            label = { Text("Printer IP address") }, singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }

                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = paperWidth == 58, onClick = { paperWidth = 58 }, label = { Text("58mm") })
                    FilterChip(selected = paperWidth == 80, onClick = { paperWidth = 80 }, label = { Text("80mm") })
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank() && address.isNotBlank(),
                onClick = {
                    onSave(
                        PrinterConfig(
                            id = UUID.randomUUID().toString(),
                            name = name,
                            connectionType = type,
                            address = address,
                            paperWidthMm = paperWidth
                        )
                    )
                }
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

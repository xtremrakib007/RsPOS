package com.rspos.pos.ui

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.rspos.pos.scanner.BluetoothScannerManager

/**
 * Lists already-paired Bluetooth devices so the cashier can pick their
 * scanner. Most Bluetooth barcode scanners are HID and need only to be
 * paired in Android system Bluetooth settings once -- after that they just
 * type into HidWedgeInputField automatically with zero extra app steps.
 * This screen exists mainly for the SPP fallback path, where the app must
 * explicitly open a socket to the paired device.
 */
@SuppressLint("MissingPermission")
@Composable
fun BluetoothScannerPickerScreen(
    onConnected: (String) -> Unit,
    onScan: (String) -> Unit,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val manager = remember { BluetoothScannerManager() }
    var pairedDevices by remember { mutableStateOf<List<BluetoothDevice>>(emptyList()) }
    var connectionStatus by remember { mutableStateOf("Not connected") }

    LaunchedEffect(Unit) {
        val btManager = context.getSystemService(BluetoothManager::class.java)
        pairedDevices = btManager?.adapter?.bondedDevices?.toList() ?: emptyList()
    }

    Scaffold(
        topBar = { TopAppBar(title = { Text("Bluetooth Scanner") }) }
    ) { padding ->
        Column(Modifier.padding(padding).padding(16.dp)) {
            Text(
                "If your scanner types directly into the search box after pairing, " +
                    "it's already working -- no need to select it below. Use this list " +
                    "only for serial (SPP) scanners.",
                style = MaterialTheme.typography.bodySmall
            )
            Spacer(Modifier.height(12.dp))
            Text("Status: $connectionStatus", style = MaterialTheme.typography.titleSmall)
            Spacer(Modifier.height(12.dp))

            if (pairedDevices.isEmpty()) {
                Text("No paired devices found. Pair your scanner in system Bluetooth settings first.")
            } else {
                LazyColumn {
                    items(pairedDevices, key = { it.address }) { device ->
                        ListItem(
                            headlineContent = { Text(device.name ?: device.address) },
                            supportingContent = { Text(device.address) },
                            modifier = Modifier.then(
                                androidx.compose.foundation.clickable {
                                    connectionStatus = "Connecting..."
                                    manager.connect(
                                        device = device,
                                        onState = { state ->
                                            connectionStatus = when (state) {
                                                is BluetoothScannerManager.ConnectionState.Connected ->
                                                    "Connected: ${state.deviceName}".also { onConnected(state.deviceName) }
                                                is BluetoothScannerManager.ConnectionState.Connecting -> "Connecting..."
                                                is BluetoothScannerManager.ConnectionState.Error -> "Error: ${state.message}"
                                                BluetoothScannerManager.ConnectionState.Disconnected -> "Not connected"
                                            }
                                        },
                                        onScan = onScan
                                    )
                                }
                            )
                        )
                        HorizontalDivider()
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            OutlinedButton(onClick = onClose, modifier = Modifier.fillMaxWidth()) {
                Text("Done")
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose { manager.disconnect() }
    }
}

package com.rspos.pos.scanner

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.io.InputStream
import java.util.UUID

/**
 * Most Bluetooth barcode scanners pair as an HID (keyboard) device: they
 * require zero app-side Bluetooth code, since the OS delivers keystrokes
 * directly to whatever text field has focus (see HidWedgeInputField below).
 *
 * Some cheaper / older scanners instead pair as an SPP (serial) device.
 * BluetoothScannerManager handles that fallback: connect to a paired
 * device's RFCOMM socket and stream decoded barcode strings line-by-line.
 */
class BluetoothScannerManager(
    private val scope: CoroutineScope = CoroutineScope(Dispatchers.IO)
) {
    private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private var socket: BluetoothSocket? = null
    private var connected = false

    sealed class ConnectionState {
        object Disconnected : ConnectionState()
        object Connecting : ConnectionState()
        data class Connected(val deviceName: String) : ConnectionState()
        data class Error(val message: String) : ConnectionState()
    }

    @SuppressLint("MissingPermission")
    fun connect(
        device: BluetoothDevice,
        onState: (ConnectionState) -> Unit,
        onScan: (String) -> Unit
    ) {
        onState(ConnectionState.Connecting)
        scope.launch {
            try {
                BluetoothAdapter.getDefaultAdapter()?.cancelDiscovery()
                val sock = device.createRfcommSocketToServiceRecord(sppUuid)
                sock.connect()
                socket = sock
                connected = true
                withContext(Dispatchers.Main) {
                    onState(ConnectionState.Connected(device.name ?: device.address))
                }
                readLoop(sock.inputStream, onScan)
            } catch (e: IOException) {
                Log.e("BluetoothScannerManager", "SPP connect failed", e)
                withContext(Dispatchers.Main) {
                    onState(ConnectionState.Error(e.message ?: "Connection failed"))
                }
                closeQuietly()
            }
        }
    }

    private fun readLoop(input: InputStream, onScan: (String) -> Unit) {
        val buffer = StringBuilder()
        val bytes = ByteArray(1024)
        while (connected) {
            try {
                val count = input.read(bytes)
                if (count <= 0) break
                for (i in 0 until count) {
                    val c = bytes[i].toInt().toChar()
                    // Most scanners terminate each scan with CR/LF.
                    if (c == '\n' || c == '\r') {
                        if (buffer.isNotEmpty()) {
                            val code = buffer.toString().trim()
                            buffer.clear()
                            if (code.isNotEmpty()) {
                                scope.launch(Dispatchers.Main) { onScan(code) }
                            }
                        }
                    } else {
                        buffer.append(c)
                    }
                }
            } catch (e: IOException) {
                Log.w("BluetoothScannerManager", "Read loop ended", e)
                break
            }
        }
    }

    fun disconnect() {
        connected = false
        closeQuietly()
    }

    private fun closeQuietly() {
        try {
            socket?.close()
        } catch (_: IOException) {
        } finally {
            socket = null
        }
    }
}

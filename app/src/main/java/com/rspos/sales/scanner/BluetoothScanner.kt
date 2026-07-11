package com.rspos.sales.scanner

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import com.rspos.sales.model.BarcodeSourceType
import com.rspos.sales.model.ScannedBarcode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import java.io.IOException
import java.io.InputStream
import java.util.UUID

/**
 * Most Bluetooth barcode scanners in retail (Honeywell, Zebra, generic
 * "2D scanner" units) work in one of two modes:
 *
 *  1. HID (keyboard wedge): the scanner pairs as a Bluetooth keyboard and
 *     "types" the barcode + Enter into whatever field has focus. No code
 *     needed here — just make sure your barcode input EditText/TextField
 *     is focused and has an onValueChange/onSubmit that treats a fast burst
 *     of characters ending in Enter as a scan. This is the simpler, more
 *     reliable option and is recommended as the default.
 *
 *  2. SPP (Serial Port Profile): the scanner pairs as a classic Bluetooth
 *     serial device and the app must open an RFCOMM socket and read bytes
 *     itself. Use BluetoothSppScanner below for this mode.
 *
 * Check the scanner's manual/DIP switches to see which mode it's in — most
 * ship in HID mode by default.
 */
class BluetoothSppScanner {

    companion object {
        // Standard SPP UUID; correct for the overwhelming majority of scanner hardware.
        val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    }

    private var socket: BluetoothSocket? = null

    /**
     * Connects to a paired Bluetooth scanner and emits each scanned barcode
     * as a line of input. Caller must hold BLUETOOTH_CONNECT permission
     * (Android 12+) before calling this.
     */
    fun connectAndListen(device: BluetoothDevice): Flow<ScannedBarcode> = callbackFlow {
        try {
            BluetoothAdapter.getDefaultAdapter()?.cancelDiscovery()
            val sock = device.createRfcommSocketToServiceRecord(SPP_UUID)
            socket = sock
            sock.connect()

            val inputStream: InputStream = sock.inputStream
            val buffer = ByteArray(1024)
            val lineBuilder = StringBuilder()

            while (sock.isConnected) {
                val bytesRead = try {
                    inputStream.read(buffer)
                } catch (e: IOException) {
                    break
                }
                if (bytesRead <= 0) continue

                for (i in 0 until bytesRead) {
                    val c = buffer[i].toInt().toChar()
                    if (c == '\n' || c == '\r') {
                        if (lineBuilder.isNotEmpty()) {
                            trySend(
                                ScannedBarcode(
                                    rawValue = lineBuilder.toString(),
                                    format = "UNKNOWN", // SPP scanners don't report symbology; infer from length/pattern if needed
                                    source = BarcodeSourceType.BLUETOOTH_SPP
                                )
                            )
                            lineBuilder.clear()
                        }
                    } else {
                        lineBuilder.append(c)
                    }
                }
            }
        } catch (e: IOException) {
            close(e)
        }

        awaitClose {
            try {
                socket?.close()
            } catch (_: IOException) {
                // ignore
            }
        }
    }.flowOn(Dispatchers.IO)

    fun disconnect() {
        try {
            socket?.close()
        } catch (_: IOException) {
            // ignore
        }
        socket = null
    }
}

/**
 * Helper for the HID path: call this from the barcode input field's
 * onValueChange, buffering characters and flushing as a scan whenever a
 * burst arrives faster than a human could type (scanners "type" a full
 * barcode in tens of milliseconds) or an Enter/newline terminates it.
 */
class HidScanBuffer(
    private val maxInterCharGapMs: Long = 50,
    private val onScan: (ScannedBarcode) -> Unit
) {
    private val buffer = StringBuilder()
    private var lastCharAtMs = 0L

    fun onChar(c: Char) {
        val now = System.currentTimeMillis()
        if (c == '\n' || c == '\r') {
            flush()
            return
        }
        if (now - lastCharAtMs > maxInterCharGapMs && buffer.isNotEmpty()) {
            // Gap too large — likely manual typing, not a scanner burst. Reset.
            buffer.clear()
        }
        buffer.append(c)
        lastCharAtMs = now
    }

    private fun flush() {
        if (buffer.isNotEmpty()) {
            onScan(ScannedBarcode(rawValue = buffer.toString(), format = "UNKNOWN", source = BarcodeSourceType.BLUETOOTH_HID))
            buffer.clear()
        }
    }
}

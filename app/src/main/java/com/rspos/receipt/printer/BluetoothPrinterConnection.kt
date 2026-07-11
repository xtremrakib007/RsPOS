package com.rspos.receipt.printer

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothSocket
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

/**
 * Nearly all Bluetooth thermal receipt printers (unlike barcode scanners)
 * expose an SPP serial profile, not HID -- so this is the primary Bluetooth
 * path for printing, no HID wedge equivalent applies here.
 */
class BluetoothPrinterConnection(
    private val deviceAddress: String
) : PrinterConnection {

    private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private var socket: BluetoothSocket? = null

    @SuppressLint("MissingPermission")
    override suspend fun connect(): PrintResult = withContext(Dispatchers.IO) {
        try {
            val adapter = BluetoothAdapter.getDefaultAdapter()
                ?: return@withContext PrintResult.Failure("Bluetooth not supported on this device")
            val device = adapter.getRemoteDevice(deviceAddress)
            adapter.cancelDiscovery()
            val sock = device.createRfcommSocketToServiceRecord(sppUuid)
            sock.connect()
            socket = sock
            PrintResult.Success
        } catch (e: IOException) {
            PrintResult.Failure(e.message ?: "Bluetooth connection failed", e)
        }
    }

    override suspend fun printBytes(data: ByteArray): PrintResult = withContext(Dispatchers.IO) {
        val sock = socket ?: return@withContext PrintResult.Failure("Not connected to printer")
        try {
            sock.outputStream.write(data)
            sock.outputStream.flush()
            PrintResult.Success
        } catch (e: IOException) {
            PrintResult.Failure(e.message ?: "Print failed", e)
        }
    }

    override fun disconnect() {
        try {
            socket?.close()
        } catch (_: IOException) {
        } finally {
            socket = null
        }
    }
}

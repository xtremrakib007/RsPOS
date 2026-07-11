package com.rspos.receipt.printer

import android.content.Context
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Most USB thermal printers present a single interface with a bulk-OUT
 * endpoint that raw ESC/POS bytes are written to directly -- no printing
 * "protocol" beyond that. The app must already hold USB permission for the
 * device (request via UsbManager.requestPermission before calling connect(),
 * typically triggered by a device-attached intent filter).
 */
class UsbPrinterConnection(
    private val context: Context,
    private val deviceName: String // UsbDevice.deviceName, used to re-find the device
) : PrinterConnection {

    private val usbManager: UsbManager by lazy {
        context.getSystemService(Context.USB_SERVICE) as UsbManager
    }
    private var connection: UsbDeviceConnection? = null
    private var usbInterface: UsbInterface? = null
    private var outEndpoint: UsbEndpoint? = null

    override suspend fun connect(): PrintResult = withContext(Dispatchers.IO) {
        val device: UsbDevice = usbManager.deviceList[deviceName]
            ?: return@withContext PrintResult.Failure("USB printer not found -- check cable/power")

        if (!usbManager.hasPermission(device)) {
            return@withContext PrintResult.Failure(
                "USB permission not granted for this device. Request permission before connecting."
            )
        }

        // Find the interface exposing a bulk-OUT endpoint (printer class is usually 0x07).
        var foundInterface: UsbInterface? = null
        var foundEndpoint: UsbEndpoint? = null
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            for (e in 0 until iface.endpointCount) {
                val endpoint = iface.getEndpoint(e)
                if (endpoint.direction == UsbConstants.USB_DIR_OUT &&
                    endpoint.type == UsbConstants.USB_ENDPOINT_XFER_BULK
                ) {
                    foundInterface = iface
                    foundEndpoint = endpoint
                }
            }
        }

        if (foundInterface == null || foundEndpoint == null) {
            return@withContext PrintResult.Failure("No usable bulk-OUT endpoint found on this USB device")
        }

        val conn = usbManager.openDevice(device)
            ?: return@withContext PrintResult.Failure("Failed to open USB connection")
        conn.claimInterface(foundInterface, true)

        connection = conn
        usbInterface = foundInterface
        outEndpoint = foundEndpoint
        PrintResult.Success
    }

    override suspend fun printBytes(data: ByteArray): PrintResult = withContext(Dispatchers.IO) {
        val conn = connection
        val endpoint = outEndpoint
        if (conn == null || endpoint == null) {
            return@withContext PrintResult.Failure("Not connected to USB printer")
        }
        // Chunk in case the printer's buffer is small; 4KB is a safe default for bulk transfers.
        val chunkSize = 4096
        var offset = 0
        while (offset < data.size) {
            val len = minOf(chunkSize, data.size - offset)
            val chunk = data.copyOfRange(offset, offset + len)
            val transferred = conn.bulkTransfer(endpoint, chunk, chunk.size, 5000)
            if (transferred < 0) {
                return@withContext PrintResult.Failure("USB transfer failed at offset $offset")
            }
            offset += len
        }
        PrintResult.Success
    }

    override fun disconnect() {
        usbInterface?.let { connection?.releaseInterface(it) }
        connection?.close()
        connection = null
        usbInterface = null
        outEndpoint = null
    }
}

package com.rspos.receipt.printer

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket

/**
 * Wi-Fi / Ethernet thermal printers almost universally listen for raw
 * ESC/POS bytes on TCP port 9100 (the de-facto "JetDirect" printing port),
 * so this is just a plain socket write -- no application-layer protocol.
 */
class WifiPrinterConnection(
    private val ipAddress: String,
    private val port: Int = 9100,
    private val connectTimeoutMs: Int = 5000
) : PrinterConnection {

    private var socket: Socket? = null

    override suspend fun connect(): PrintResult = withContext(Dispatchers.IO) {
        try {
            val sock = Socket()
            sock.connect(InetSocketAddress(ipAddress, port), connectTimeoutMs)
            socket = sock
            PrintResult.Success
        } catch (e: IOException) {
            PrintResult.Failure(e.message ?: "Could not reach printer at $ipAddress:$port", e)
        }
    }

    override suspend fun printBytes(data: ByteArray): PrintResult = withContext(Dispatchers.IO) {
        val sock = socket ?: return@withContext PrintResult.Failure("Not connected to Wi-Fi printer")
        try {
            sock.getOutputStream().write(data)
            sock.getOutputStream().flush()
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

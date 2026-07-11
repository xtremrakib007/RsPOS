package com.rspos.receipt.printer

import android.content.Context
import com.rspos.receipt.model.PrinterConfig
import com.rspos.receipt.model.PrinterConnectionType

object PrinterConnectionFactory {
    fun create(context: Context, config: PrinterConfig): PrinterConnection = when (config.connectionType) {
        PrinterConnectionType.BLUETOOTH -> BluetoothPrinterConnection(config.address)
        PrinterConnectionType.USB -> UsbPrinterConnection(context, config.address)
        PrinterConnectionType.WIFI -> WifiPrinterConnection(config.address, config.port)
    }
}

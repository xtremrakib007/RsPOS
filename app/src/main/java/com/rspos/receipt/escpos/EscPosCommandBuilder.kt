package com.rspos.receipt.escpos

import java.io.ByteArrayOutputStream
import java.nio.charset.Charset

/**
 * Builds raw ESC/POS byte streams understood by essentially every thermal
 * receipt printer regardless of connection (Bluetooth SPP, USB, or Wi-Fi
 * raw-socket all just want the same bytes written to them).
 *
 * Reference commands used here are the standard Epson ESC/POS set that
 * clones (Xprinter, Goojprt, Rongta, etc.) also implement.
 */
class EscPosCommandBuilder(private val charset: Charset = Charset.forName("CP437")) {

    private val buffer = ByteArrayOutputStream()

    fun init(): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1B, 0x40)) // ESC @ : initialize printer
    }

    fun alignLeft() = align(0)
    fun alignCenter() = align(1)
    fun alignRight() = align(2)
    private fun align(n: Int): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1B, 0x61, n.toByte())) // ESC a n
    }

    fun bold(on: Boolean): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1B, 0x45, if (on) 1 else 0)) // ESC E n
    }

    fun doubleHeight(on: Boolean): EscPosCommandBuilder = apply {
        // GS ! n -- bit 4 = double height, bit 5 = double width
        val n = if (on) 0x11 else 0x00
        buffer.write(byteArrayOf(0x1D, 0x21, n.toByte()))
    }

    fun text(value: String): EscPosCommandBuilder = apply {
        buffer.write(value.toByteArray(charset))
    }

    fun line(value: String = ""): EscPosCommandBuilder = apply {
        text(value)
        newline()
    }

    fun newline(): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x0A))
    }

    /** A full-width dashed divider, sized for the given paper width (chars per line). */
    fun divider(charsPerLine: Int = 32): EscPosCommandBuilder = apply {
        line("-".repeat(charsPerLine))
    }

    /**
     * Two-column line (e.g. item name left, price right), padded/truncated
     * to fit [charsPerLine]. Useful for receipt line items and totals.
     */
    fun twoColumn(left: String, right: String, charsPerLine: Int = 32): EscPosCommandBuilder = apply {
        val rightPadded = right
        val space = (charsPerLine - left.length - rightPadded.length).coerceAtLeast(1)
        val truncatedLeft = if (left.length > charsPerLine - rightPadded.length - 1) {
            left.take((charsPerLine - rightPadded.length - 1).coerceAtLeast(0))
        } else left
        line(truncatedLeft + " ".repeat(space) + rightPadded)
    }

    /**
     * Prints a QR code using the standard ESC/POS "GS ( k" model-2 QR sequence
     * supported by nearly all modern thermal printers.
     */
    fun qrCode(data: String, moduleSize: Int = 6): EscPosCommandBuilder = apply {
        val bytes = data.toByteArray(Charset.forName("UTF-8"))
        val storeLen = bytes.size + 3

        // Select QR model (model 2)
        buffer.write(byteArrayOf(0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00))
        // Set module size
        buffer.write(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, moduleSize.toByte()))
        // Set error correction level (48 = L)
        buffer.write(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x30))
        // Store data
        buffer.write(byteArrayOf(0x1D, 0x28, 0x6B, (storeLen and 0xFF).toByte(), ((storeLen shr 8) and 0xFF).toByte(), 0x31, 0x50, 0x30))
        buffer.write(bytes)
        // Print stored QR
        buffer.write(byteArrayOf(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30))
    }

    fun feed(lines: Int = 3): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1B, 0x64, lines.toByte())) // ESC d n
    }

    fun cut(partial: Boolean = true): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1D, 0x56, if (partial) 0x01 else 0x00)) // GS V n
    }

    /** Opens a connected cash drawer wired to the printer's RJ11 port, if present. */
    fun openCashDrawer(): EscPosCommandBuilder = apply {
        buffer.write(byteArrayOf(0x1B, 0x70, 0x00, 0x19, 0xFA.toByte()))
    }

    fun build(): ByteArray = buffer.toByteArray()
}

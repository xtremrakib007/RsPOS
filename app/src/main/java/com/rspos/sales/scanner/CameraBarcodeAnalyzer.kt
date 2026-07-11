package com.rspos.sales.scanner

import android.annotation.SuppressLint
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.rspos.sales.model.BarcodeSourceType
import com.rspos.sales.model.ScannedBarcode
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

/**
 * Wraps ML Kit's barcode scanner as a CameraX ImageAnalysis.Analyzer.
 *
 * Wire-up in the calling screen (Compose/CameraX setup itself is left to the
 * UI layer since it needs a PreviewView + lifecycle owner):
 *
 * ```
 * val analyzer = CameraBarcodeAnalyzer { scanned -> viewModel.onBarcodeScanned(scanned) }
 * imageAnalysis.setAnalyzer(cameraExecutor, analyzer)
 * ```
 *
 * Supports the common retail symbologies out of the box: EAN-13, EAN-8,
 * UPC-A, UPC-E, CODE-128, CODE-39, QR (for QR-coded price tags/loyalty cards).
 */
class CameraBarcodeAnalyzer(
    private val onBarcodeDetected: (ScannedBarcode) -> Unit
) : androidx.camera.core.ImageAnalysis.Analyzer {

    private val scanner = BarcodeScanning.getClient()

    // Simple debounce so a barcode held in frame for several consecutive
    // frames doesn't fire onBarcodeDetected dozens of times per second.
    private var lastValue: String? = null
    private var lastDetectedAtMs: Long = 0
    private val debounceMs = 1500L

    @SuppressLint("UnsafeOptInUsageError")
    override fun analyze(imageProxy: ImageProxy) {
        val mediaImage = imageProxy.image
        if (mediaImage == null) {
            imageProxy.close()
            return
        }

        val image = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
        scanner.process(image)
            .addOnSuccessListener { barcodes ->
                val barcode = barcodes.firstOrNull { !it.rawValue.isNullOrBlank() }
                if (barcode != null) {
                    val now = System.currentTimeMillis()
                    val value = barcode.rawValue!!
                    if (value != lastValue || now - lastDetectedAtMs > debounceMs) {
                        lastValue = value
                        lastDetectedAtMs = now
                        onBarcodeDetected(
                            ScannedBarcode(
                                rawValue = value,
                                format = formatName(barcode.format),
                                source = BarcodeSourceType.CAMERA
                            )
                        )
                    }
                }
            }
            .addOnCompleteListener {
                imageProxy.close()
            }
    }

    private fun formatName(format: Int): String = when (format) {
        Barcode.FORMAT_EAN_13 -> "EAN_13"
        Barcode.FORMAT_EAN_8 -> "EAN_8"
        Barcode.FORMAT_UPC_A -> "UPC_A"
        Barcode.FORMAT_UPC_E -> "UPC_E"
        Barcode.FORMAT_CODE_128 -> "CODE_128"
        Barcode.FORMAT_CODE_39 -> "CODE_39"
        Barcode.FORMAT_QR_CODE -> "QR_CODE"
        else -> "UNKNOWN"
    }
}

/**
 * Alternative Flow-based wrapper, useful if the ViewModel prefers collecting
 * a Flow over a lambda callback.
 */
fun cameraBarcodeFlow(): Flow<ScannedBarcode> = callbackFlow {
    val analyzer = CameraBarcodeAnalyzer { scanned -> trySend(scanned) }
    awaitClose { /* scanner client released when the CameraX use case is unbound */ }
    // Caller still needs to bind `analyzer` to an ImageAnalysis use case;
    // this flow just gives a suspend-friendly collection point for results.
}

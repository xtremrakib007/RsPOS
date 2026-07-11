package com.rspos.security

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import javax.inject.Inject
import kotlin.math.max

/**
 * Step 18: Image Compression.
 * Downscales to a max dimension and re-encodes as JPEG at a quality that keeps
 * product photos / receipt scans well under 300KB before they ever touch
 * Firestore/Storage — important both for upload cost and for offline queue size.
 */
class ImageCompressor @Inject constructor(
    private val context: Context
) {
    suspend fun compress(
        uri: Uri,
        maxDimensionPx: Int = 1280,
        targetMaxBytes: Int = 300 * 1024
    ): File = withContext(Dispatchers.IO) {
        val original = decodeSampledBitmap(uri, maxDimensionPx)
        var quality = 90
        var bytes: ByteArray

        do {
            val stream = ByteArrayOutputStream()
            original.compress(Bitmap.CompressFormat.JPEG, quality, stream)
            bytes = stream.toByteArray()
            quality -= 10
        } while (bytes.size > targetMaxBytes && quality > 30)

        val outFile = File(context.cacheDir, "compressed_${System.currentTimeMillis()}.jpg")
        FileOutputStream(outFile).use { it.write(bytes) }
        original.recycle()
        outFile
    }

    private fun decodeSampledBitmap(uri: Uri, maxDimensionPx: Int): Bitmap {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, options)
        }

        val (width, height) = options.outWidth to options.outHeight
        var sampleSize = 1
        val largestDimension = max(width, height)
        while (largestDimension / sampleSize > maxDimensionPx) {
            sampleSize *= 2
        }

        val decodeOptions = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        return context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, decodeOptions)
        } ?: throw IllegalStateException("Unable to decode image at $uri")
    }
}

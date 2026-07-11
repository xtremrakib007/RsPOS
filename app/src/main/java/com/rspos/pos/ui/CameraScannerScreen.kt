package com.rspos.pos.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.rspos.pos.scanner.BarcodeCameraScanner

/**
 * Full-screen camera scanner. Requests CAMERA permission if not already
 * granted, then streams detected barcodes to [onBarcodeScanned]. Each
 * detection is debounced inside BarcodeCameraScanner, but the caller still
 * decides whether to close the screen after one scan or keep scanning
 * (useful for quickly ringing up several units of the same product).
 */
@Composable
fun CameraScannerScreen(
    closeAfterFirstScan: Boolean = false,
    onBarcodeScanned: (String) -> Unit,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var hasPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
        )
    }
    var lastScanned by remember { mutableStateOf<String?>(null) }
    var errorText by remember { mutableStateOf<String?>(null) }

    val permissionLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()
    ) { granted -> hasPermission = granted }

    LaunchedEffect(Unit) {
        if (!hasPermission) permissionLauncher.launch(Manifest.permission.CAMERA)
    }

    Box(Modifier.fillMaxSize()) {
        if (hasPermission) {
            val scanner = remember { BarcodeCameraScanner(context) }
            AndroidView(
                factory = { ctx ->
                    val previewView = PreviewView(ctx)
                    scanner.start(
                        lifecycleOwner = lifecycleOwner,
                        previewView = previewView,
                        onBarcodeDetected = { code ->
                            lastScanned = code
                            onBarcodeScanned(code)
                            if (closeAfterFirstScan) onClose()
                        },
                        onError = { e -> errorText = e.message }
                    )
                    previewView
                },
                modifier = Modifier.fillMaxSize()
            )
            DisposableEffectRelease(scanner)
        } else {
            Column(
                Modifier.fillMaxSize().padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                Text("Camera permission is needed to scan barcodes.")
                Spacer(Modifier.height(12.dp))
                Button(onClick = { permissionLauncher.launch(Manifest.permission.CAMERA) }) {
                    Text("Grant permission")
                }
            }
        }

        IconButton(
            onClick = onClose,
            modifier = Modifier.align(Alignment.TopEnd).padding(16.dp)
        ) {
            Icon(Icons.Default.Close, contentDescription = "Close scanner")
        }

        lastScanned?.let {
            Surface(
                modifier = Modifier.align(Alignment.BottomCenter).padding(24.dp),
                tonalElevation = 4.dp
            ) {
                Text("Scanned: $it", modifier = Modifier.padding(12.dp))
            }
        }

        errorText?.let {
            Surface(
                modifier = Modifier.align(Alignment.Center).padding(24.dp),
                color = MaterialTheme.colorScheme.errorContainer
            ) {
                Text("Camera error: $it", modifier = Modifier.padding(12.dp))
            }
        }
    }
}

@Composable
private fun DisposableEffectRelease(scanner: BarcodeCameraScanner) {
    androidx.compose.runtime.DisposableEffect(Unit) {
        onDispose { scanner.release() }
    }
}

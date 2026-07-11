package com.rspos.pos.scanner

import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

/**
 * A near-invisible, always-focused text field that "catches" keystrokes from
 * an HID (keyboard-emulating) Bluetooth or USB barcode scanner. Scanners of
 * this type type the barcode digits followed by Enter, exactly like a fast
 * typist -- this field listens for that Enter (IME "Done"/"Go") and reports
 * the accumulated text as one scan, then clears and refocuses itself.
 *
 * Place this once at the root of the POS screen. It has effectively zero
 * visual footprint (1dp) so it doesn't interfere with layout, but must stay
 * focused for scans to be captured -- avoid stealing focus with autofocused
 * dialogs while scanning is expected.
 */
@Composable
fun HidWedgeInputField(
    modifier: Modifier = Modifier,
    onScan: (String) -> Unit
) {
    val focusRequester = remember { FocusRequester() }
    val text = remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    OutlinedTextField(
        value = text.value,
        onValueChange = { text.value = it },
        modifier = modifier
            .size(1.dp)
            .focusRequester(focusRequester),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(
            onDone = {
                val scanned = text.value.trim()
                if (scanned.isNotEmpty()) {
                    onScan(scanned)
                }
                text.value = ""
            }
        ),
        singleLine = true
    )
}

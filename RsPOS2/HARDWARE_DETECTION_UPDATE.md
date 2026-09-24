# Hardware Detection + Bluetooth — Update

Follow-up to `HARDWARE_INTEGRATION_UPDATE.md`. That delivery built the
central Hardware Manager but left wired detection as "click Connect,
hope it's the right device" and left Bluetooth as a dropdown option with
no code behind it. This closes both gaps as far as a browser sandbox
actually allows — and is explicit about the one thing it can't close.

## What changed

- **`src/lib/cashDrawer.js` / `src/lib/scale.js`** — new
  `getAuthorizedDevices()` / `getAuthorizedPorts()` (plural — lists every
  USB device / serial port this origin already has permission for, not
  just the first one), `useDevice()` / `usePort()` to pick which one to
  use when more than one is granted, and `onDeviceChange()` /
  `onPortChange()` wrapping the browser's native USB/serial plug-unplug
  events for live status.
- **New `src/lib/bluetooth.js`** — real Web Bluetooth (BLE/GATT)
  integration: `scanForDevice()` (opens the native BLE picker),
  `getPairedDevices()` (Chrome's persistent-permission list, no reprompt),
  connect/disconnect handling, and a `streamBleWeight()` reader
  implementing the Bluetooth SIG standard Weight Scale service (0x181D) —
  a real spec, not a guess, same "configurable preset" pattern as
  `scale.js`'s serial protocols.
- **`src/pages/Hardware.jsx`** — Cash Drawer and Scale config modals now
  show a "Found on this till" list of already-authorized devices with a
  per-device "Use this device" button, instead of one blind Connect
  button. Scale gains a full Bluetooth tab (scan, pair, live read) next
  to the existing serial tab. The main device-card grid now updates
  live on USB/serial plug-unplug via the new event listeners, not just
  on page load or a manual Test.
- **`src/components/WeighModal.jsx`** — the till's "place on scale" flow
  now works over Bluetooth too when a scale is configured that way, not
  only serial.

## Known limitation — can't be coded around, not attempted

**Update:** classic-Bluetooth printers and scales paired in the OS appear
as serial (COM) ports, and the Web Serial connections added later reach
them. See `HARDWARE_SETUP.md`.

Browsers cannot silently enumerate connected hardware (USB, serial, or
classic Bluetooth) without a permission-granting user gesture — that's a
deliberate privacy boundary in the WebUSB/WebSerial/Web Bluetooth specs,
not a gap in this implementation. "Connect"/"Scan" opens the browser's
own native device picker, which *is* the real hardware scan (it lists
everything actually present); after that first grant, this app can find
the device again silently.

Separately: **Web Bluetooth only reaches BLE/GATT peripherals.** Most
Bluetooth barcode scanners (HID keyboard-emulation) and most Bluetooth
receipt/label printers (SPP serial-profile) are classic Bluetooth, which
Web Bluetooth cannot see at all — no browser API exists for it. Those
still work, but only after pairing at the OS level first (Settings →
Bluetooth), exactly as before this update; the scanner/printer config
modals say this explicitly rather than showing a Scan button that would
never find anything. BLE scales that expose the SIG Weight Scale service
are the one hardware class here Bluetooth scanning genuinely reaches.

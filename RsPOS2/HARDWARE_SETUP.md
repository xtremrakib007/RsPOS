# Hardware Setup Guide

How to connect each device to an RsPOS till. Every device is configured
per till in **Settings → Hardware & Devices**. Use Chrome or Edge. The site
must be served over HTTPS, or `localhost` during development. The POS keeps
working with any device missing, and weight can always be typed in by hand.

## Which printing option should I pick?

| Till | Receipts | Cash drawer | Labels |
|---|---|---|---|
| **Windows** (most common) | **QZ Tray** | **Same as receipt printer** | QZ Tray or Browser |
| Windows, no helper app allowed | Browser + kiosk printing | Serial (only if the printer has a COM port) | Browser |
| macOS / Linux / ChromeOS | Direct USB (ESC/POS), or QZ Tray | Same as receipt printer | Browser or QZ Tray |
| Android tablet | Direct USB or Serial/Bluetooth (ESC/POS) | Same as receipt printer | Browser |
| Printer with RS-232, a virtual COM port, or Bluetooth pairing | Serial / COM (ESC/POS) | Same as receipt printer | — |

## Receipt printer

**Browser print.** Works with any installed printer. The print dialog
appears for each receipt, so to print silently start Chrome/Edge with
kiosk printing and set the receipt printer as the Windows default printer:

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing https://your-rspos-site
```

(Put that in the till's desktop / startup shortcut. For Edge use
`msedge.exe` with the same flag.) In the printer driver, set the paper to
the roll width (58 or 80 mm) with no margins.

**QZ Tray (recommended on Windows).** Install the free QZ Tray app from
<https://qz.io/download> on the till and leave it running (it starts with
Windows). In Configure, choose **QZ Tray**, then choose the printer from
the list. Receipts print silently through the normal Windows driver, and
the same printer can open the cash drawer.

By default QZ Tray asks "Allow this site?" when printing. To stop the prompts:

1. Create a certificate and private key (QZ Tray's *Site Manager → +
   Create New*, or `openssl req -x509 -newkey rsa:2048 -keyout private-key.pem -out digital-certificate.txt -days 3650 -nodes`).
2. Build the web app with the certificate in `.env`:
   `VITE_QZ_CERTIFICATE="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"`
3. Store the private key as a Firebase secret and deploy the signing
   function:
   `firebase functions:secrets:set QZ_PRIVATE_KEY < private-key.pem`
   `firebase deploy --only functions:qzSign`
4. On each till, add the certificate to QZ Tray (*Site Manager*, or copy
   it to QZ Tray's `override.crt`) so it's trusted.

**Direct USB (ESC/POS).** Sends receipts straight to the printer with no
dialog or helper app. Works on macOS, Linux, ChromeOS and Android. It
**doesn't work on Windows** unless the printer's driver is replaced with
WinUSB (e.g. using Zadig), which then stops normal Windows printing to that
printer. Use QZ Tray on Windows instead.

**Serial / COM / Bluetooth (ESC/POS).** For printers with an RS-232 port,
USB printers that install a virtual COM port, and Bluetooth printers
paired in the OS settings (they appear as a COM port). Set the baud rate to
match the printer (often 9600, 19200 or 115200 — see its self-test
printout).

Direct ESC/POS receipts are plain text in the printer's built-in font,
with a barcode. X/Z reports on such tills use browser printing.

## Cash drawer

The drawer plugs into the receipt printer's **DK / RJ11** port. The till
opens it by sending the printer a "kick" pulse, so it needs a connection
that can send raw bytes to that printer. The browser print dialog can't
send the pulse.

- **Same as receipt printer.** Use this when receipts go through QZ Tray,
  direct USB or serial.
- **QZ Tray / Direct USB / Serial.** Use one of these when receipts use
  browser printing but you still want the drawer to open.
- **Pin.** Almost all drawers use pin 2. Try pin 5 if the drawer doesn't
  open.

Use **Open drawer now (test)** in Configure, or **Open drawer** in the
Test Center, to check. The drawer opens automatically for the payment
methods you tick; a split payment opens it if any part uses a ticked
method (e.g. cash + card). If a kick fails during a sale, the cashier sees
a message saying the drawer didn't open.

## Barcode scanner

USB and Bluetooth scanners work in keyboard mode. Plug them in, or pair
them in the OS Bluetooth settings. Configure the scanner to send
**Enter (CR)** after each code; that's the factory default on almost every
model.

On the POS screen a scan is picked up wherever the cursor is. The till
recognises scanner-speed typing: if the cursor was in another field (e.g.
a quantity box), that field is put back and the code goes to the cart. A
scan always goes to the barcode lookup, even if the search list is open.
Products sold by kg/g open the weigh window when scanned.

The camera scanner works offline. It uses the device's built-in barcode
reader where available and otherwise a bundled one.

**Weight-embedded barcodes** (deli / meat counter labels): turn on in the
scanner's Configure window and pick the layout your scale's labels use.
Give each weighed product a PLU. Leading zeros are ignored when matching
("04011" matches "4011"). Labels printed from the weigh window carry a
valid EAN-13 check digit.

## Weighing scale

**USB / serial / Bluetooth-serial.** Connect the scale, click
**Connect serial port** and pick it. Then set the options from the
scale's manual:

- **Baud rate, data bits, parity, stop bits.** Common settings are
  9600-8-N-1, 2400-7-E-1 and 4800-7-E-1.
- **Data format:**
  - *Continuous output with unit.* Most CAS / Toledo-style scales that
    stream readings like `ST,GS,+001.234kg`.
  - *Plain number per line.* For scales that only send the number.
  - *Poll with "W".* Mettler Toledo 8217 mode, Avery Berkel, Brecknell.
  - *Poll with ENQ.* CAS-compatible command mode.
  - *Custom.* Your own regex (the number in group 1, an optional unit in
    group 2) and poll command. Escapes like `\r`, `\n` and `\x05` work.

Use **Test reading**. It shows the weight and the raw data the scale sent,
which helps when choosing the format. Units kg, g, lb and oz are
understood. Products priced per gram are charged per gram.

**Bluetooth Low Energy.** For BLE scales. The standard Bluetooth "Weight
Scale" profile (mostly personal scales) reports in 5 g steps. For a retail
scale with its own BLE service, choose **Custom** and enter the service
UUID, characteristic UUID and data format from the scale's manual. Scales
that pair as classic Bluetooth appear as a serial/COM port, so use the
serial option for those.

## Label printer

Each label prints as its own page at the chosen size (e.g. 40 × 30 mm).
Barcodes and customer QR codes are drawn by the app, so they work offline.
With **Browser** printing, choose the label printer in the dialog and set
its paper size to the label stock in the driver. With **QZ Tray**, labels
go to the chosen printer silently.

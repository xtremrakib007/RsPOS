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
| **Android phone / tablet** | **Bluetooth printer** (BLE), or **USB cable** with an OTG adapter | Same as receipt printer | Browser |
| Windows + Bluetooth printer | Serial / COM (pair in Windows first), or Bluetooth printer for BLE models | Same as receipt printer | — |
| Wi-Fi / LAN printer (Windows / macOS) | **Network** (IP address, via QZ Tray) | Same as receipt printer | QZ Tray |
| Printer with RS-232 or a virtual COM port | Serial / COM (ESC/POS) | Same as receipt printer | — |
| **iPhone / iPad** | **Wi-Fi printer — Epson ePOS** (see below), or Browser (AirPrint) | Same as receipt printer (Epson ePOS only) | Browser |
| Any till with an Epson ePOS-Print printer | Wi-Fi printer — Epson ePOS (no helper app) | Same as receipt printer | Browser |

The Hardware page only offers the options this device's browser can
actually use, and shows a tip for Android or Windows at the top of each
Configure window.

**What the status badges mean.** *Connected* only appears after the app
has really reached the device (opened the USB printer, opened the COM
port, connected to the Bluetooth printer, or received a scan). *Print
dialog (not linked)* means Browser print — the app can't see the printer,
it just opens the print dialog. *Waiting for first scan* means no scan has
reached this till yet.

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

**Bluetooth printer (ESC/POS) — Android.** For the Bluetooth thermal
printers sold for mobile POS (58 / 80 mm: Xprinter, MTP-II, Goojprt,
Rongta, Munbyn, HPRT…). Use Chrome. Switch the printer on, open Configure,
choose **Bluetooth printer**, press **Connect Bluetooth printer** and pick it
from the list (it may show as the model name or "Printer001"). You don't
need to pair it in Android settings first — if it's connected to another
phone or app, disconnect it there. Keep Bluetooth *and* Location switched
on (older Android versions need Location to find Bluetooth devices). Then
**Print a test receipt**. Receipts and the drawer kick go straight to the
printer, no dialog. After Chrome restarts you may be asked to press
**Reconnect** once. Printers that only support *classic* Bluetooth (not
BLE) don't appear in this list — on Windows pair them in Settings and use
Serial / COM.

**Network / Wi-Fi printer.** For printers on your LAN (port 9100). Browsers
can't open a network printer port themselves, so this needs **QZ Tray**
running on the till computer (not available on phones/tablets). Print the
printer's self-test page (hold FEED while switching it on) to find its IP
address, give it a fixed IP in the router, and enter it in Configure.

**Wi-Fi printer — Epson ePOS (iPad, iPhone, any browser).** iPhone and
iPad browsers can't reach USB, serial or Bluetooth printers, but Epson's
network printers with **ePOS-Print** accept print jobs straight from a web
page. RsPOS sends the same receipt (and the cash-drawer pulse) to them over
Wi-Fi, with no helper app, from Safari, Chrome or any other browser.

*Printers:* Epson models with ePOS-Print and a network port or Wi-Fi, e.g.
**TM-m30II / TM-m30III, TM-m50, TM-T88VI / TM-T88VII**. Before buying, check
the model's specifications list "ePOS-Print" or "ePOS SDK for JavaScript".
Printers without it (most Xprinter and other generic LAN printers) need the
*Network* option and QZ Tray on a computer. Star printers are not supported
by this option yet.

*Set up the printer once:*

1. Connect it to the shop's Wi-Fi or router and print its status sheet
   (hold FEED while switching it on) to find its **IP address**. Give it a
   fixed IP in the router so it doesn't change.
2. Open `http://<printer IP>/` on a computer (Epson's web settings, Web
   Config; the admin password is in the printer's manual) and make sure
   **ePOS-Print** is enabled. Note the printer's **Device ID**, normally
   `local_printer`.

*Set up each iPad / iPhone till once:*

1. RsPOS is opened at an `https://` address, so it can only talk to the
   printer over HTTPS, and the printer uses its own self-signed
   certificate. In Safari open `https://<printer IP>/`, tap
   **Show Details → visit this website**, and confirm.
2. In RsPOS: **Settings → Hardware & Devices → Receipt Printer →
   Configure**, choose **Wi-Fi printer — Epson ePOS**, enter the IP address
   (and the Device ID if it isn't `local_printer`), keep **Use HTTPS** on,
   and tap **Print a test receipt**.
3. Cash drawer: wire it to the printer's DK port, then **Cash Drawer →
   Configure → Same connection as the receipt printer** and **Open drawer
   now (test)**.

If printing stops working later with "Couldn't reach the printer", Safari
has forgotten the certificate. Repeat step 1, or trust it permanently:
download the printer's certificate from its web settings (*Certificate*
page), open it on the iPad, install it in **Settings → General → VPN &
Device Management**, then turn it on in **Settings → General → About →
Certificate Trust Settings**. The iPad and the printer must be on the same
network.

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
  direct USB, serial, Bluetooth or network.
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
them in the OS Bluetooth settings (on Android the scanner pairs as a
keyboard). Browsers can't list keyboard-mode scanners, so the card says
*Waiting for first scan* until a code arrives — scan into the test box in
Configure to check it. Configure the scanner to send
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

**Bluetooth Low Energy.** For BLE scales (the picker lists every nearby
device, since many scales don't advertise their service). The standard Bluetooth "Weight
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

# Link to the STSB ERP — one stock for every channel

A company can be linked to the STSB ERP (ERP → Settings → 🧾 RsPOS). Then the
ERP's stock is the only stock count, shared by:

- Sales App orders, website orders and WhatsApp orders: delivered from the ERP;
- this till (RsPOS): outlet sales.

## What the link does
- **ERP → RsPOS.** The ERP copies its products, barcodes and prices into this
  company's products (marked `erpLinked`). It also writes the stock it can
  still sell: on hand less what is reserved for delivery orders. The stock
  goes into the linked branch (the home branch unless the ERP sets one). This
  happens on every change in the ERP, and as a full pass every hour.
- **RsPOS → ERP.** Every till sale or refund is an `inventoryMovements` entry
  of type `sale` / `refund`.
  - `functions/erpLink.js` sends the ERP its id the moment it is saved.
  - The ERP reads the movement and takes the quantity off its stock, or puts
    it back. It shows in the ERP's Stock Movements as *Sold at outlet (POS)* /
    *Outlet refund (POS)*.
  - Each movement counts once. The ERP checks every two minutes for anything
    missed, for example a till that was offline.
- **Products from the ERP** cannot be received, adjusted, counted,
  transferred or returned to a supplier here; that is done in the ERP
  (`assertNotErpManaged` in `src/lib/stock.js`). Inventory and Products show a
  banner when the company is linked.
- **The outlet's own products** (not from the ERP) keep their stock here as
  before. The ERP ignores their sales.
- **Prices:** the till price is the ERP price plus the ERP's till markup, or
  the product's own till price set in the ERP. To keep a different price
  here, set `priceLocked: true` on the product.

## Setup
1. **In the RsPOS Google Cloud project:** grant the ERP project's functions
   service account (`<erp-project>@appspot.gserviceaccount.com`) the role
   **Cloud Datastore User**.
2. **Deploy this project's functions** (`firebase deploy --only functions`).
   This adds `erpLinkMovement`.
3. **In the ERP:** Settings → 🧾 RsPOS. Enter this company's id, tick Link and
   Save.

The ERP then writes `erpLinks/{companyId}` (its address and a shared secret;
no rule lets a browser read it) and `companies/{id}.erpLinked`. Sales made
before the link are not taken off the ERP's stock.

The Android app (`RsPOS2/android/`, see PLAY_STORE.md) runs this same web
POS, so it is linked too. The older Kotlin prototype in `app/` keeps its own
data and is not.

Tests: `tests/unit/erplink.cjs` here; `tests/rspos-link.test.js` in the ERP
repository.

## One login from the ERP
ERP staff click **Apps → 🧾 Open RsPOS ↗** in the ERP and are signed in here,
with no second password:

1. The ERP writes a one-time ticket into `ssoTickets/{ticket}`. No Firestore
   rule opens that collection. The ticket lasts 2 minutes and holds the
   company, the person's e-mail and their ERP role.
2. It opens `/sso#t=<ticket>` here (`src/pages/Sso.jsx`).
3. `redeemSsoTicket` (`functions/sso.js`) deletes the ticket, so it can be used
   once. It checks that it has not expired and that `erpLinks/{company}` is still
   enabled. It then signs in the shop member with the same e-mail, or the shop
   owner if the person is the ERP's super admin. Anyone else is refused.

**Setup:**
- Give this project's functions' service account the role **Service Account
  Token Creator**, because it signs custom tokens.
- In the ERP, set Settings → RsPOS → *RsPOS web address* to this site's
  address. Companies set up by the STSB SaaS get this, and the whole link, by
  themselves.

**Note:** in this design every linked ERP has Datastore access to this whole
project. Only link ERPs that you run yourself.

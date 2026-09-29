# Retail Phase 2 — wholesale, delivery, stock control, second screen, accounts

What's new for grocery / minimarket / pasaraya / wholesale shops, where to
find it and what to set up.

## Invoices & Aging (Accounting → Invoices & Aging)

A sale paid by **Credit** is an invoice. To make one at the till: New Sale →
pick the customer → add items → pay by **Credit**. Stock, credit limit,
e-Invoice and the receipt work as for any sale.

- **Credit days**: Customers → Edit → Credit → *Credit days* (or leave blank
  and it's read from *Payment terms*, e.g. "Net 30"). Each credit sale
  saves its due date when it's made, so changing terms later doesn't move
  old invoices.
- **Invoices tab**: every invoice with due date, amount, paid, balance and
  status (Unpaid / Part paid / Overdue / Paid, with days overdue). Filter
  and export CSV.
- **Payments**: *Payment* records money received (bank transfer, cash,
  cheque, DuitNow, card) with a reference. Payments go to the **oldest**
  unpaid invoice first; refunds of credit sales count as credit notes.
- **Aging tab**: what each customer owes — not yet due, 1–30, 31–60, 61–90,
  over 90 days overdue — with totals; *Remind* sends a WhatsApp reminder.
- **Statement**: month-by-month statement of account (balance brought
  forward, invoices, payments, credit notes, amount due, aging) — print A4.
- **A4 printouts**: *Invoice* prints an A4 tax invoice (company SSM / TIN /
  SST, bill-to, deliver-to, terms, due date, lines, tax, paid, balance due,
  signature boxes). *DO* prints a delivery order (quantities only, receiver
  signature and chop).
- **Settings → Printer & appearance → A4 invoices & statements**: invoice
  title, payment details (bank / DuitNow) and footer terms.

Roles: owner, manager, accountant, auditor can view; owner and manager
record payments (same as Customers).

## Home delivery

- POS → **Home Delivery**: receiver, phone, address (filled in from the
  customer), date, time slot, note for the driver. The sale shows the
  delivery before payment; take payment as usual (or Credit). To charge a
  delivery fee, create an open-price "Delivery charge" product and add it
  from Quick items.
- **Deliveries** page (Sell menu): To deliver / Out now / Not delivered,
  assign a driver, print the delivery order, and the delivered list for the
  last 7 days.
- **Delivery Driver** role: signs in straight to Deliveries (works on a
  phone), sees their jobs and unassigned ones, can *Take this delivery*,
  *Out for delivery*, *Delivered* (receiver's name) or *Couldn't deliver*
  (reason; can go out again). Call, WhatsApp and Google Maps buttons.
- Security: drivers and cashiers can only change the `delivery` part of a
  sale that already is a delivery — never totals, items or payments
  (firestore.rules).

## Expiry alerts (Inventory → Batches & expiry)

- Record batches with expiry dates (Receive batch). The tab shows what's
  **expired but probably still on the shelf** and what **expires within
  7 / 14 / 30 / 60 / 90 days**, with the value at cost.
- "Est. left" is worked out first-in-first-out: today's stock at the branch
  is counted against the newest batches, older ones are assumed sold first.
- **Write off** takes expired units out of stock (History shows type
  `expired`) and off the batch. Notifications lists the same alerts.

## Reorder suggestions (Purchase Orders → Suggested order)

- Products → Edit: **Minimum stock** and **Order up to** (optional), and
  "Suggested orders in whole cartons" when the product has a carton pack.
- Suggested when stock at the branch is at/below the minimum, or will run
  out within 7 days at the last 30 days' selling rate. Quantity fills up to
  "Order up to", or 14 days of sales (at least twice the minimum).
- Grouped by supplier: tick, adjust and **Create PO** per supplier (items
  without a supplier get a supplier picker). Low-stock alerts' *Reorder*
  opens it.

## Profit per product and price history (Reports)

- **Profit by product**: quantity sold, sales before tax, cost, profit and
  margin for the date range — after refunds, line and promotion discounts;
  cost is what the item cost when it was sold. Products sold below cost
  are counted.
- **Price changes**: every change to a product's selling or cost price
  (Products → Edit): old and new, who, when.

## Shelf labels after a price change (Barcode Labels)

When a selling price changes, the product is queued under **Price changed
— reprint shelf labels** (was / now). *Print all* prints every new label in
one job and clears the list; *Done* clears one without printing.

## Customer display (second screen)

POS → **Customer display** opens the customer-facing screen: items as
they're scanned, discount, tax and the big total, then "Terima kasih! Thank
you!" with the change for 10 seconds, and a welcome screen with the shop's
name and logo when idle. On a till with two monitors (or a built-in
customer screen), Chrome/Edge places it on the second screen when allowed
(Window Management permission); otherwise drag it across and press F11. It
runs in the same browser as the till, so it works offline.

## Accounting export (Reports → Accounting export)

A balanced daily **sales journal**: Dr Cash / Card / E-wallet / DuitNow /
Trade debtors, Cr Sales, Cr SST (sales tax / service tax), Cr/Dr rounding;
refunds reversed on the day they were made (Dr Sales returns, Dr SST, Cr
the payment method). *Export CSV* for AutoCount / SQL Account journal
import, *Xero journal CSV* for Xero manual journals. Set your own account
codes under **Account codes** (owner / manager).

## Bahasa Melayu and 中文 in the back office

The language picker now also translates the back-office screens (products,
inventory, purchasing, customers, accounting, reports, settings, deliveries):
labels, buttons, tabs and table headings. Product and customer names, numbers
and anything typed are never changed. Wording that isn't in the dictionary
yet stays English (add it in `src/lib/i18nBackOffice.js`).

## Deploy

```
firebase deploy --only firestore:rules,hosting
```

Rules: sales `delivery` updates for cashiers / drivers; new `priceChanges`
(append-only) and `labelQueue` collections. No new Cloud Functions.

# Gift cards & store credit, layby, clock-in, returns without a receipt

Four till features. The logic is in `src/lib/storeExtras.js` (no Firestore,
checked by `tests/unit/storeextras.cjs`), the writes in `src/lib/storeOps.js`,
the security rules in `firebase/firestore.rules` (checked by
`tests/rules/rules-store.cjs`).

## Gift cards and store credit — `/gift-cards`
- One kind of card: a code like `GC-7KQ2-M9XA` with a balance
  (`companies/{id}/giftCards/{code}`; every change also goes into
  `giftCardMoves`).
- **Sell** a card (cash / card / e-wallet / DuitNow) or **give** one as
  goodwill (owner/manager). **Top up**, see the **history**, or **cancel** a
  lost card (owner/manager, with a reason). Cards can expire after 6/12/24
  months.
- **Spend** at checkout with the new **Gift card** payment, alone or as a
  line in a Split. The balance is checked and taken inside the sale's
  transaction, so a card can't be spent twice. Gift cards need a
  connection (not accepted offline).
- **Store credit**: Refunds has a "give it back as store credit" tick; a
  refund of a gift-card payment goes back onto the same card.
- Money taken in cash goes into the open till as cash in, so Close Day
  still balances. The page shows the balance still owed on active cards.
- A card sale is not a sale (no revenue, no SST); the revenue is the sale
  the card is spent on.

## Layby — sales screen "Layby" button, `/laybys`
- The cart is put on layby with a deposit (at least the company's
  minimum, Settings, default 20%). The goods leave stock at once (set
  aside, movement type `layby`).
- More payments can be taken from the Layby page. When it's paid in full,
  **Collect** rings it up as a normal sale paid by `layby` (receipt, SST,
  loyalty) without taking the stock a second time.
- **Cancel** (supervisor and above): the goods go back into stock and the
  money paid is given back in cash, as store credit, or kept per the
  terms (owner/manager only).

## Clock in / out — `/attendance`
- Anyone clocks themselves in and out; at a shared till a cashier or
  above can clock in someone else after that person types their own
  username and password (it doesn't sign the till out).
- Times are the server's (the rules refuse any other time). The rules let
  an owner/manager correct a shift with a reason, but there's no screen
  for that yet. Hours per person for a date range,
  with a CSV export for payroll.

## Returns without a receipt — Refunds → "No receipt…"
- Items back into stock, money out in cash or as store credit, with a
  reason and an owner/manager's login, up to the company's limit
  (Settings, default RM 100; the rules check it too). Recorded in
  `noReceiptReturns`, which can't be changed or deleted.

## Deploy
Deploy the Firestore rules (`firebase deploy --only firestore:rules`) with
the web app; the new collections are refused until then.

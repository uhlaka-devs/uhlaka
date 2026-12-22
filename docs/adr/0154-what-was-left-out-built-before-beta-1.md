# ADR 0154 — What was left out, built before beta 1: coupons that leave things alone and make pieces cheaper, sales by the hour, days free told apart, plans changed into another currency, files dropped into a block, links in every language, a video's own poster, a rule between two fields, a feed for each person

- **Status:** Accepted (David, 2026-12-22: "unește și continuă", the deposit as recommended: the owner picks for each service how the rest is paid)
- **Date:** 2026-12-22
- **Asked by:** David, 2026-12-22, thread "Build the postponed features
  before beta 1": asked whether booking deposits, "buy one, get one"
  coupons and the other small things set aside in ADRs stay out of beta 1,
  he answered "fa si punctul 2 inainte de beta" (do point 2 before beta too)
- **Changes:** ADR 0151 "Not done" (coupons, a sale by the hour, days free,
  a plan's change in another currency), ADR 0149 "Not done" (files dropped
  onto a gallery or a list of files, links in another language), ADR 0046
  and ADR 0047 (a video's poster from the video), ADR 0109 "What this does
  not do" (a rule comparing two fields), ADR 0148 d8 (a calendar feed for
  each person), ADR 0153 d5 (a booking deposit, d10), ADR 0146 d3
- **Builds on:** ADR 0065 d8 and ADR 0151 d3 (coupons), ADR 0151 d1 (a sale
  planned for some days), ADR 0151 d4 (days free, plan changes), ADR 0134
  (currencies), ADR 0149 d1 and d3, ADR 0109 d1, ADR 0148 d4

The final check before beta 1 (`uhlaka-private`
`decisions/final-check-2026-12-21.md`) listed what accepted ADRs written
after ADR 0146 left out with a reason, and a few older ones no record had
taken back. David chose to build them before beta 1 rather than leave them
out. This record says how each is done, the way WordPress and its plugins
do it, kept as small as the program's own words allow.

## Decisions

### d1. A coupon that leaves things alone, a limit for each buyer, pieces made cheaper

WooCommerce's coupon has each of these; Uhlaka's now does too, all optional,
kept with the coupon's other limits in `shop_coupon_limits` (ADR 0151 d3), so
the coupons' table and the content file's older shape do not change.

- **Never taken off** (`notProducts`, `notCategories`, `notSale`): products,
  products in categories, or any product bought at its sale price now. What
  is named here wins over what the coupon names (WooCommerce's "Exclude
  products", "Exclude categories", "Exclude sale items"). The cart marks such
  a line "The coupon takes nothing off this", as before.
- **A limit for each buyer** (`perBuyer`, WooCommerce's "Usage limit per
  user"): how many orders one buyer may use it on, counting their orders not
  cancelled. A buyer is told apart as d3 says (account, mailbox, phone). It
  is checked where the buyer is known, at checkout and in an order an
  extension makes (a booking), and said in words; the cart says nothing.
- **Pieces made cheaper** (a third kind, `items`): for every `buy` pieces,
  `get` more are made cheaper by `value` percent (100, free, when not given),
  the **cheapest** pieces of those the coupon takes off; `once` gives it once
  an order. 1 and 1 is "buy one, get one free", 2 and 1 "three for two"; `buy`
  0 makes the cheapest `get` pieces of the order cheaper, once ("the cheapest
  at half price"). Each VAT rate gives up exactly what its own pieces gave.
  A renewal is one piece, so such a coupon takes nothing off it.

The WooCommerce import brings the exclusions, sale items and the limit for
each user (ADR 0136 d2); only a largest order and a limit of items stay named
in its report.

### d2. A sale planned by the hour

A product's `saleFrom` and `saleUntil` (ADR 0151 d1) may each hold a minute
as well as a day: `2026-12-24T18:00Z`, kept in UTC, with `saleZone`, the time
zone the owner chose it in. The product's screen offers an hour beside each
day, in the owner's own zone; a day alone is the whole day in UTC, as before.
The sale starts at its first minute and ends at its last (that minute not
included). The product's page says "Sale until 24 December, 20:00" in the
owner's zone.

The pages that carry a sale's state are drawn again when it starts or ends:
the shop's chore now looks at the next start or end of every planned sale and
again every five minutes, in place of once a day, so a sale by the hour
changes the pages within a minute of its time.

### d3. Days free, and a limit for each buyer, told apart by more than an address

A visitor who is not signed in was told apart by their address alone (ADR
0151 d4), so `ana+2@example.com` had the days free again. A buyer is now the
same buyer when any of these is the same: their account; their **mailbox**,
the address in small letters without what follows a `+` and, at Gmail,
without its dots (which reach the same mailbox); or their **phone**, its last
nine digits (`+40 722 …` and `0722 …` are one). The same rule counts the
uses of a coupon limited for each buyer (d1). A second card or another
address and another phone still makes a new buyer: Uhlaka keeps no card and
no device's fingerprint.

### d4. A plan changed into another currency

`host.orders.changePlan` (ADR 0151 d4) takes `currency` in its period: one
the shop sells in. The new order is in it at the plan's price there; what is
left of the period paid is counted in the earlier order's currency, taken
back to the main currency at the rate frozen on the earlier order, then to
the new one at today's rate. Without `currency`, the new order is in the
earlier order's currency, or the main one when the shop no longer sells in
it, its credit converted the same way (before, it was taken as it was).

### d5. Files dropped onto a gallery or a list of files go into it

Files dropped from the computer onto a **gallery** are added to its pictures,
after its own, and onto a **list of files** to its documents (ADR 0149 d1),
as far as each holds (48 pictures, 30 files); the rest, and any other kind,
is placed under it as before. A picture block still takes the first picture
in its place.

### d6. The list of links names an entry in each language by its own title

Where a link's address is typed (ADR 0149 d3), an entry in each of the
site's other languages is offered too, by its own title there and at its
own address there: "Articol: Stejar (ro)", `/ro/jurnal/stejar/`. An entry
written only in another language (ADR 0117 d6) is offered at its address.
A language the site no longer has is not offered.

### d7. A video's poster made from the video itself

Under a video block's "Picture shown before it plays", for a video the site
keeps (`/media/…`), **Take the picture from the video** opens the video: the
author plays or moves it to the moment they want and keeps it. The browser
draws that moment, which is uploaded to the library as a JPEG like any
picture (made light, its place removed) and becomes the poster. A video on
another site cannot be drawn by the browser, and a player from another
service brings its own picture, so neither offers it.

### d8. A rule that compares two fields

A number or a date field may be **not before** another field of its type of
the same kind (`notBefore`): an end not before its start, a highest price not
below the lowest. It is checked with the other rules, when the entry is
published (ADR 0109 d1), only when both hold a value and both are shown, and
said as "Ends must not be before Starts" (`rule: notBefore`, its `limit` the
other field's name). Not in a repeating group; it names a field of the type,
not a fixed value.

### d9. A calendar feed for each person or room

Beside the owner's feed (ADR 0148 d4), Settings → Bookings lists **each
person's or room's own feed**, one a line, for the owner to give each the
address of their calendar alone. Its secret is made from the owner's secret
and the name, so it shows that calendar only and never leads back to the
owner's; a new owner's address (cleared, ADR 0148) makes new ones for all.
Bookings 1.4.0.

### d10. A deposit for a booking

A service may ask for a **percent when booking**, the rest paid later, as
WooCommerce Deposits and the hotel and salon plugins do. How the rest is paid
was put to David on 2026-12-22, recommending that the owner choose it for
each service; built so while the answer waits.

- **The program.** `host.orders.make({ deposit })` (1 to 99) makes an order
  that holds only that part of the whole: a line "Deposit (30%)" for each VAT
  rate, its percent of what the rate comes to after the coupon, nothing sent.
  The whole (its lines, its coupon, its totals) is kept on the order
  (`data.deposit`), whose page says it. Its invoice is the **advance
  invoice**.
- **The rest.** `host.orders.rest(id, tell?)`, once the deposit is paid,
  makes one order, once: the whole, its coupon as it was, then each line of
  the deposit **taken off at its VAT rate**, a line of quantity -1 (its price
  positive, as EN 16931 wants: BR-27). Its invoice is therefore the **final
  invoice that deducts the advance**, as Romanian VAT asks, and its VAT each
  rate's of the whole less the deposit's. A deduction takes no share of the
  coupon, of a part refund, or of stock; `restOf` names the deposit, and the
  deposit's `deposit.rest` the rest. The coupon took one use, with the
  deposit; the rest's never counts again for a buyer's limit.
- **Bookings 1.4.0.** A service's **Deposit paid when booking, in percent**,
  **The rest is paid** (online, before the date, or at the place) and **Days
  before the date the rest is asked for** (3). One date, with the services
  added after it, or a stay; a series is paid whole. The clock asks for the
  rest those days before: online, the visitor is e-mailed their booking's
  page, which says what is left and offers to pay it; at the place, nobody is
  told and the owner marks that order paid in Orders when the money is taken.
  Cancelled with the money back, a rest already paid goes back too.
- **The invoicing apps.** SmartBill and Oblio (Accounting, Romania 1.3.0) put
  the coupon before the deduction, so it takes off only what is bought, and a
  line of no product (a deposit, a form) is a service, out of the stock; FGO
  already took lines of quantity -1. NETOPIA (1.2.0) is sent one product of
  what is paid when a line is negative. e-Factura writes the program's own
  invoice, quantity -1 included, and needs nothing.

## Also found built, and struck through

- ADR 0068 "Not yet": the letter spacing and weight of headings are style
  values since ADR 0085 d5 (`layout.text.heading`).

## Still left out

- A/B tests for the newsletter (ADR 0153 d5: nothing to choose by without
  counting openings), a second factor role by role (ADR 0106, David: "not
  now"), and everything ADR 0146 d3 keeps out with its reason.
- Newsletter segments other than the lists a visitor chooses (ADR 0115,
  ADR 0148 d8): which segments a site would want is a choice of its own.

## Consequences

- The coupon gains seven optional parts and a kind; the product gains
  `saleZone`; a type's field gains `notBefore`; nothing in the store's tables
  changes (no schema step).
- `docs/content-schema.json` and `docs/openapi.json` say the new parts; the
  SDK's `orders.changePlan` takes `currency`.
- The user's guides (`uhlaka-website`, `docs/en/`) say how to do each.
- Bookings 1.4.0 (the feed for each person, the deposit) needs the program
  with `orders.rest` (0.1.0-alpha.18). Accounting (Romania) 1.3.0 and
  NETOPIA 1.2.0 take the deduction's lines.
- An order may now hold a line of quantity -1 (only the rest of a deposit);
  `OrderData` gains `deposit` and `restOf`, the SDK `orders.make({ deposit })`
  and `orders.rest`.

## Verification

`test/shop-postponed.test.ts`: coupons kept with what they leave alone, their
limit for each buyer and their pieces; what is left alone winning; the
cheapest pieces made cheaper for each group and once; each VAT rate giving up
its own pieces; in the cart and at checkout, a sale left alone, the cheapest
free and a second use by another spelling of the address refused; a mailbox
and a phone told apart; a minute kept in UTC with its zone, a sale holding
from its minute, the next start or end, and the page saying the hour in the
owner's zone. `test/renewals.test.ts`: days free not given again to a `+tag`
address or the same phone, given to another buyer; a plan bought in RON
changed into EUR with what was left converted. `test/fields.test.ts`: "not
before" kept only between two numbers or two dates, and an end before its
start refused. `test/editor-admin-beta.test.ts`: an entry offered in another
language by its own title and address. `e2e/editor-beta.cjs`: a picture
dropped onto a gallery and a PDF onto a list of files go into them; a video
dropped on the page gives its own poster. In `uhlaka-extensions`,
`bookings/test/bookings.test.ts`: each person's feed shows that calendar
alone and a new owner's address makes new ones.

For d10, `test/booking-deposit.test.ts`: a deposit of 30% of two rates with a
coupon, a line each; its page saying the whole and the rest; the rest made
once, after payment only, deducting each line at its rate, its VAT that of
the whole less the deposit; the final invoice adding up to what is paid,
the coupon shared by the goods alone, the UBL line of quantity -1 with a
positive price; a percent out of bounds refused before the coupon is taken.
In `uhlaka-extensions`: Bookings, the deposit order, the rest asked for the
days before (online with the page sent, at the place untold), paid in full;
Accounting (Romania), SmartBill's and Oblio's lines in order; NETOPIA, one
product for an order with a deduction.

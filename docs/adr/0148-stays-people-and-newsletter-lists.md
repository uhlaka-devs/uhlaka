# ADR 0148 — Bookings by the night and by person, a paid booking cancelled and refunded, and newsletter issues in HTML, by list, at a chosen time

- **Status:** Accepted (David, 2026-12-19: "Da, acceptă și unește", on the
  question "Accepți ADR 0148 și unesc cele patru PR-uri când trece CI?")
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18 ("da", to building the items of
  ADR 0146 d2 in parallel threads): items 22 (Bookings) and 23 (Newsletter)
- **Changes:** ADR 0114 d8 (what Bookings left out), ADR 0115 d6 (what the
  Newsletter left out), ADR 0019 (the site's mail is plain text: an issue is
  now sent in HTML too)
- **Builds on:** ADR 0114 (Bookings, `host.orders.make`), ADR 0115
  (Newsletter, `mail.send` with `entry`), ADR 0135 d1 (refunds through the
  way that paid), ADR 0065 d5 (coupons), ADR 0089 (a large feature looks
  native), ADR 0146 (what is built before beta 1)

WooCommerce Bookings and MailPoet, the plugins ADR 0146 measures against,
do more than the first versions of Bookings and Newsletter: a hotel books
rooms by the night, a salon has a calendar for each hairdresser, a coupon
lowers a booking, the owner sees bookings in their own calendar app, a
guest cancels and gets their money back; a newsletter looks like the site,
a reader chooses what they receive, an issue goes out on Monday at nine.
This record says what the two extensions do now (d6, d7) and the small
things the program gains so that they can (d1–d5). As before, the program
knows no booking and no subscriber: those stay inside the extensions.

## Decisions

### d1. An order an extension makes counts more than one

`host.orders.make` takes **`quantity`**, a whole number from 1 to 366
(`MAKE_QUANTITY_MAX`): a stay of four nights is one line of four. The price
is still the product's price now, times the quantity; stock, VAT and the
order's page work as for any line. Without it the order counts one, as
before.

### d2. A coupon on an order an extension makes

`host.orders.make` takes **`coupon`**, the code a visitor typed. The shop's
own rules decide (ADR 0065 d5, ADR 0135): the coupon must exist, be in its
dates, not used up, and the order must reach its least sum; it is counted
on the order, taken as used, and given back if the order cannot be placed.
When it does not apply, `make` throws an error that starts with `coupon:`
and makes no order, so the extension can tell the visitor and release what
it held. An extension never learns what a coupon gives, nor its list.

### d3. Money given back when an extension asks

`host.orders.refund(id, reason)` gives back **the whole of an order**, by
the way that paid it (ADR 0135 d1), when the order was paid, is not given
back already, and that way gives money back by itself (a card, through the
payment provider). Otherwise it throws, and nothing changes: a bank
transfer or cash is given back by the owner, from the order, as before.
`host.orders.get` says **`refundable: true`** when such a refund would
work, so an extension can offer the button only then. The refund is
written on the order with the extension's name as who gave it and the
reason (at most 300 characters). It needs `uses: ["orders"]`. A partial
refund stays the owner's.

### d4. Block fields that depend on the entry and on each other; the calendar by person and over several days

- A block's `select` field may name **`from`**, a text field of the entry
  the block stands on: its options are that field's lines (one person or
  room a line). Any one line is accepted; empty lines are not options.
- A block's field may name **`when`**: `{ "field": "<key of the entry>",
  "is": ["<value>", …] }`. It is shown only while the entry's field has one
  of those values (`""` for empty). A field with `when` or `from` is not
  required when it is hidden.
- A calendar view may name **`until`**, a date or date-and-time field: a row
  is drawn on every day from its start to that day (at most 62), as a stay
  is. It may name **`by`**, a field whose values become a choice above the
  calendar, "Everyone" first.
- A trait may give a type up to **16** fields of its own (was 8, cut
  without a word: `TRAIT_FIELDS_MAX`).

### d5. A newsletter's issue in HTML, in the site's look

`host.mail.send(…, { entry, …, html: true })` sends the message as
`multipart/alternative`: the plain text as before, and beside it an HTML
version the **program** draws from the entry's blocks (`src/core/mailhtml.ts`),
in the colours and fonts of the published style, light, with inline styles
only, pictures by their absolute address with their words, buttons as
links, and at its foot "Read it on the site", why the reader receives it
and how to leave, in the reader's language. Blocks that make no sense in a
letter (a form, code, a quiz's answers, a member's own content) are left
out. `html` is refused without `entry`: an extension never writes HTML
into a message itself, so nothing it sends can carry a tracker (ADR 0001
d3). The mail queue keeps the HTML beside the text (schema step 18).

### d6. Bookings 1.1.0

- **By the night.** A service's **Booked by** may be *the night*: the
  visitor picks the day they arrive and the day they leave (at most 60
  nights); every night must be free, or none is taken; the order counts the
  nights (d1). *Arrives from* and *leaves by* are shown on the booking.
  When the stay is not free, the visitor is shown the next stays of the
  same length that are, as buttons (looked for over 62 days).
- **People or rooms.** A service may name its people or rooms, one a line:
  each has its own calendar. The visitor chooses one (d4 `from`) or takes
  the first that is free. The calendar in the Shop shows one or everyone
  (d4 `by`), a stay drawn over its days (d4 `until`).
- **A coupon.** A service may let visitors type a coupon (d4 `when`); it
  is passed to the order (d2). One that does not apply releases the time
  and says so.
- **The owner's calendar feed.** Settings → Bookings shows a secret address
  (`/_/x/bookings/calendar?k=…`) of an iCal feed (RFC 5545) of the bookings
  confirmed and held, from a month ago on; clearing it makes a new one. It
  carries the name, address and phone given, so it is kept like a password.
- **A paid booking cancelled by the visitor.** When the owner allows it
  (off by default), a paid booking may be cancelled on its page within the
  same hours as a free one, and the whole order is given back (d3). When the
  way it was paid cannot give money back by itself, the button is not shown
  and the visitor asks the owner, as before; if the refund fails, the
  booking is taken again and the visitor is told.

### d7. Newsletter 1.1.0

- **HTML in the site's look**: every issue is sent with `html: true` (d5).
- **Lists.** The owner may name lists in Settings → Newsletter, one a line
  (at most 20). Confirming offers every list or one; the page each message
  links to joins or leaves each list, and leaving the last one leaves the
  newsletter. A subscriber who chose nothing (as everyone before lists)
  receives every list. An issue's **List** field sends it to one list only;
  empty, it goes to everyone subscribed. A list the settings no longer name
  stops the issue, with a note the owner sees in the column Sent.
- **A time to send.** An issue's **Send at** (`2026-12-24 09:00`, or a day
  alone at 09:00) holds it, once published, until that time in the time
  zone of Settings → Newsletter (Europe/Bucharest by default). The time is
  read again each minute, so moving it moves the sending; taking the issue
  off the site stops it.

### d8. Left out, for now

- Bookings: ~~several services in one booking, bookings that repeat, a
  deposit, SMS, a price that changes by day or season, a calendar feed for
  each person~~ (ADR 0146 d3 keeps them out of beta 1). *Several services, a
  series, text messages and prices by day or season: built, ADR 0153 d1, d2;
  a feed for each person and a deposit: built, ADR 0154 d9, d10.*
- Newsletter: segments other than lists the visitor chooses, A/B tests,
  importing subscribers (ADR 0115 d6; ADR 0159, Proposed), a mail service with its own API.
  Opening and click tracking: never.

## Versions

The program gains d1–d5 in **0.1.0-alpha.18** (the SDK's
`orders.make` `quantity` and `coupon`, `orders.refund`, `orders.get`
`refundable`, `mail.send` `html`; block fields `from` and `when`; the
calendar's `until` and `by`; schema step 18). Bookings 1.1.0 and
Newsletter 1.1.0 say `uhlakaMinVersion` 0.1.0-alpha.18.

## What changes in the earlier records

ADR 0114 d8 loses stays by the night, people and rooms, a coupon on a
booking, the calendar feed and a visitor cancelling a paid booking: they
are d6 here. ADR 0115 d6 loses mail in HTML, lists and sending at a chosen
time: they are d5 and d7 here. ADR 0019's plain-text mail gains, only for a
newsletter's issue, an HTML part the program draws.

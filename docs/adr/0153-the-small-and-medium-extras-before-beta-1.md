# ADR 0153 — The small and medium extras before beta 1: bookings that repeat or take several services, prices by day and season, text messages, more cart reminders, and forms that count more than sums

- **Status:** Accepted (David, 2026-12-20: "da"), with a booking deposit
  and A/B tests left out (d5)
- **Date:** 2026-12-20
- **Asked by:** David, 2026-12-20, thread "Review what was left out before
  beta 1": ADR 0146 d4 put its d3 list before him again; of the plugin
  features it lists, with their size, he answered "eu le-as face pe toate
  astea mici/medii" (I would do all these small and medium ones)
- **Changes:** ADR 0146 d3 (these leave it), ADR 0114 d8 and ADR 0148 d8
  (what Bookings leaves out), ADR 0135 "Not done here" (a series of cart
  e-mails), ADR 0143 d4 (sums other than adding)
- **Builds on:** ADR 0114 and ADR 0148 (Bookings), ADR 0135 d3 (carts left
  behind), ADR 0143 (forms with sums), ADR 0064 d7 and ADR 0114 d3 (whom an
  extension may write to), ADR 0062 (extensions), ADR 0146 (what is built
  before beta 1)

ADR 0146 d4: once its 26 pieces were built (they are, with ADR 0147–0152),
the items it left out went back to David. Most are left out for good reasons
(nobody asked, WordPress does not do them, or they are unsafe). The plugin
features, the ones WordPress gets from separate plugins, were explained with
their size, and David chose to build every small and medium one before
beta 1.

## Decisions

### d1. Bookings: a series, several services, a price by day or season

In `uhlaka-extensions`, `bookings/` (next minor version):

- **Bookings that repeat.** A visitor books the same time every day, week or
  two weeks, for a number of times the owner allows (up to 12 by default).
  Every date is held at once; one that is taken is shown before booking, and
  the visitor books the rest or nothing. The owner chooses whether the series
  is paid at once (one order, the quantity being the number of dates) or each
  date on its own. The visitor and the owner cancel one date or all that are
  left; a paid date is refunded within the owner's limit, as one booking is
  (ADR 0148 d3).
- **Several services in one booking.** A service may let the visitor add
  others the owner names (a cut, then a colour). Their times follow each
  other with the same person or room, and only a start where all of them fit
  is offered. One order carries a line for each service.
- **A price by day or by season.** A service, or a room by the night, may
  have a price for some days of the week (Saturday and Sunday) and for dates
  between two days (a summer season); the dearest rule that applies wins,
  shown before booking. A night's stay adds each night's price.

The program gains one thing: **`host.orders.make` with `lines`**, several of
the extension's selling entries in one order, each with its quantity and
detail, under the same rules as one (ADR 0114 d2, ADR 0148 d1–d2): the
prices are the program's, a coupon applies to the whole order, and a refund
gives back the whole order.

#### Amendment 2026-12-20: who counts the price, and what the build added

Accepted 2026-12-20 (David chose "The program counts it" on the question
"Decide who works out the weekend or season price of a booking"; he then
answered "da" to merging the work).

- **The program counts the price of each day.** A selling type may give one
  long-text field the flag `prices`: the owner writes one rule a line
  (`Sat-Sun 180`, `06-01 to 08-31 220`, `2027-12-24 300`). The program reads
  the rules (`parsePriceRules` and `priceOn` in `@uhlaka/sdk`, shared with
  extensions so they can show the same price before booking) and prices each
  day itself; the dearest rule that holds wins, else the entry's price. No
  extension ever sets a price.
- **`on`.** A line of `host.orders.make` may name its days (`on`, each once);
  its quantity is then one a day, and the program refuses a line whose days
  have different prices, so the extension gives each price its own line.
  An order an extension makes has 1 to 24 lines.
- **A refund of part of an order.** `host.orders.refund` takes an optional
  part (a line and a quantity), so one date of a series paid at once can be
  given back. Shipping is only given back with the whole order. This changes
  "a refund gives back the whole order" above.
- **A trait's fields are counted apart.** A type keeps up to 12 fields of its
  own, and the traits an extension adds to it (ADR 0114 d1) up to 16 more,
  since Bookings now adds more than 12.
- **Booked times overlap, not only start.** A 60-minute service at 10:00 now
  also takes 10:30 from another booking with the same person or room, which
  several services in a row need.
- No schema step was needed; 21 stays free.

### d2. Text messages: an extension that sends them, for any part of the site

A new extension, **`sms/`** in `uhlaka-extensions`, is a way to send text
messages, as a payment extension is a way to pay. The owner signs up with a
provider of their choice and pastes their key in its settings; every message
is paid by the owner to the provider, never through Uhlaka.

- **Providers.** Proposed: Twilio (any country) and one Romanian provider,
  chosen in the work after reading their current APIs and prices. Each is a
  small adapter inside the extension; others may be added later.
- **What the program gains.** `host.sms.send(number, text)` for an action
  that declares `uses: ["sms"]`, routed to the text-message extension that
  is on. The same limit as e-mail (ADR 0114 d3): only to a **number a
  visitor typed** into an extension's block or the checkout, **with a box
  they ticked** ("Send me a text message about my booking", not ticked by
  default), and forgotten with that visitor's data. Text messages are only
  about something the visitor did (a booking, an order): never marketing,
  never a list.
- **Who uses it.** Bookings: the confirmation, a reminder a time before
  (the owner's, a day by default), a cancellation. The shop: an order paid,
  sent (with its tracking), ready to collect. The owner: a text when a new
  booking or order comes, to their own number. Each is off until the owner
  turns it on, and the words come from the language files.
- The admin shows how many were sent this month, and a failed send is
  written to the site's log, never retried more than three times.
- The extension reaches only its provider's address (declared in its
  manifest). On a Cloudflare Worker an extension has no network (ADR 0116);
  the work says whether texts are sent there through the program instead,
  or the admin says that they are not.

### d3. Carts left behind: up to three e-mails

ADR 0135 d3 sends one. The owner may now set **up to three**, each with its
own delay after the cart was left (by default 1 hour, 1 day, 3 days; the
last at most 7 days) and its own optional coupon, proposed on the last one
only. The rules stay: only to a buyer who ticked the box, an order, an
emptied cart or the stop link ends the series, the address is forgotten 30
days after it was given. The admin counts each e-mail and the carts each one
brought back. This is in the program, where the first one is.

*Built* (`uhlaka` #265, 2026-12-20) without a schema step: the row keeps
the hash of each e-mail's link, and their number is how many were sent. The
address is kept between e-mails and forgotten after the last, or when the
series ends (the tick taken away too). Old settings read as one e-mail.

### d4. Forms that count more than a sum

ADR 0143 adds prices. A form may now also have:

- **A percentage**, added or taken off the sum (a 10% fee, a 5% discount),
  shown as a line of its own.
- **Steps for quantity**: a price for one that falls with more (1–9 at 50,
  10 or more at 45).
- **A formula** the owner writes for the total, with the form's numbers and
  choices by name: numbers, `+ - * /`, brackets, comparisons, `min`, `max`,
  `round`, and `if(condition, then, else)`. Nothing else: no other
  functions, no loops, no text. It is read by Uhlaka's own small parser (no
  `eval`, no new dependency), at most 500 characters, and refused on save
  when it names a field that does not exist or cannot be read. The server
  counts the total, as for a sum; the page shows it as the visitor types
  with the same code. A negative or impossible result refuses the form with
  a message, and the total is rounded to the currency's smallest unit.

*Built* (`uhlaka` #265, 2026-12-20): `src/core/formula.ts` reads the formula
into a tree; the page is given the tree, never the words, and its script
counts it with the same rules, checked by a test on the same cases. In
another currency the formula is counted in the main one, then converted.

### d5. Still left out

- **A deposit for a booking** (part now, the rest later): *David chose on
  2026-12-22 to build it before beta 1 after all (ADR 0154 d10).* Not chosen;
  after beta 1. It needs an advance invoice and a final one that cancels it
  in `accounting-ro`, which is larger than the rest.
- **A/B tests for the newsletter**: left out, as recommended; without
  counting openings and clicks (never, ADR 0148 d8) there is nothing to
  choose the better issue by (David accepted it so, 2026-12-20).
- Everything else in ADR 0146 d3 stays as it is there.

### d6. Then beta 1

When d1–d4 are built, each with its guide, ADR 0146 d4 goes on: the check
of ADR 0131 d4 once more, the translations of ADR 0137, then
`1.0.0-beta.1` (ADR 0141).

## Consequences

- Beta 1 waits for four more pieces of work: Bookings (d1, with its small
  program change), text messages (d2), and two pieces in the program (d3,
  d4); the formula is the only medium-sized part there.
- A site that sends text messages depends on a provider it pays; Uhlaka
  works the same without one.
- The next free schema step is 21; the first of these pieces that needs one
  takes it.

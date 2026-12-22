# ADR 0143 — Forms with sums and payments

- **Status:** Accepted (David, 2026-12-17, given by Elena in the thread
  "Adaugă formulare cu sume și plăți": "ai da de la David"), with the
  answers proposed to the three questions below
- **Date:** 2026-12-17
- **Asked by:** Elena, 2026-12-17 (work through what is left before beta 1,
  "începi cu ce vrei tu"): item 1 of the list in `uhlaka-private`'s handoff
  of 2026-12-17, the last part of ADR 0131 d2's "forms" row that was not
  built
- **Builds on:** ADR 0049 (forms built on their own screen), ADR 0107 d5
  (stronger forms: steps, conditions, files), ADR 0065 (the shop), ADR 0114
  d2 (an order made for one thing, paid on its page), ADR 0134 d5 (VAT)

WordPress sites take money through forms all the time: a registration with
a fee, a quote that adds up the options chosen, a donation, an order for a
few things that are not worth a product each. Uhlaka's forms could only
send words. This record lets a form add up a sum from what the visitor
chose and, when the owner wants, be paid through the shop like a booking.

## Decisions

### d1. Prices on a form's fields

Written on the Forms screen, in the site's main currency
(`settings.business.currency`), as the shop writes money (cents, ADR 0065):

- **A choice** (drop-down, one of several, several boxes) may give each of
  its options a price (`prices`, one for each option, in their order; 0 is
  no price). Several boxes add every box ticked.
- **A number** may have a price for one (`unit`): then it is a quantity, a
  whole number from 0 to 999, and adds the number times that price.
- **The form** may have a price that is always counted (`base`): a fee.

A field hidden by its condition (ADR 0107 d5) counts nothing, as it sends
nothing. A price is shown beside its option, and the price for one beside
the number's label, in the language of the page.

### d2. The server adds up; the page only shows it

The total is what the server counts from what was sent: never a number the
page sends. A page whose form has prices carries the site's script (ADR
0107 d2), which shows the total under the fields as the visitor chooses
(`data-price`, `data-unit`, `data-base`); without the script there is no
running total, and the same sum is counted when it is sent.

A message from a form with prices keeps its total as one more line,
"Total" (in the e-mail, the Messages screen and the CSV file), so the owner
sees what was asked for and what it came to, paid or not.

### d3. A form that is paid

A form may be paid (`pay: true`) while the shop is on (ADR 0065). When its
total is more than 0, sending it:

- makes **an order of one line without a product**: the form's title, the
  total as its price, quantity 1, under it the priced choices (as a
  booking's day and time, ADR 0114 d2), no delivery, in the main currency;
- at **the form's VAT rate** (`rate`, one of the shop's rates; absent, the
  shop's first), when the shop charges VAT;
- for the name and the address the form asked for (the field `name`, or the
  first text field; `email`, or the first e-mail field). A form that is paid
  must have a required e-mail field, or it is not kept as paid;
- and takes the visitor to **the order's page**, where they choose how to
  pay, as after a booking. The order's e-mails go as for any order.

The message is kept too, with "Order" and the order's number as one more
line. A total of 0 makes no order: the visitor reads the form's thank-you
words or goes to its page, as before. An order made from a form has no
product, so there is no stock to take, no file to download and no review
to ask for; a coupon or a gift card is not offered on it, as on a booking.

A form sent to an outside service (ADR 0086 d6) is not paid and draws no
total: that service does not know Uhlaka's shop.

### d4. Not done

- **A least total** a form must reach before it is sent (asked of David:
  left out until a site needs it).
- ~~**Prices in the shop's other currencies** (ADR 0134 d1): a form's sum is
  in the main currency only.~~ Done in ADR 0151 d7.
- **Places that run out** (a form for an event with 30 seats): that is a
  booking (ADR 0114) or a product with stock.
- ~~**Sums other than adding**: a percentage, a discount for more, a formula.~~
  Built: ADR 0153 d4.

## Questions for David, answered as proposed

1. **A VAT rate for each form?** Proposed: yes, chosen among the shop's
   rates, the shop's first when none is chosen (a course and a book are
   taxed differently in Romania).
2. **Quantity fields?** Proposed: yes, a number with a price for one (d1).
3. **A least total?** Proposed: no, not before a site needs it (d4).

## Consequences

- `FormField` gains `prices` (choices) and `unit` (numbers); `Form` gains
  `base`, `pay` and `rate`. `checkAnswers` returns the total; `total` and
  `order` are names no field may take.
- The shop gains `formOrder` (`src/parts/shop/shop.ts`), reached through
  the shop's gate, never lent to an extension.
- `content-schema.json`, `AGENTS.md`, `docs/status.md` and the guide
  "Forms" on uhlaka.org say what a form with prices is.

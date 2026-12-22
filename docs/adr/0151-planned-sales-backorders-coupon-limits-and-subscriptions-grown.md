# ADR 0151 — Planned sales, backorders, coupon limits, subscriptions by the week with days free and plan changes, and a form's sum in other currencies

- **Status:** Accepted (David, 2026-12-19: "poti uni tot", merge everything,
  with the three questions below answered as proposed)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18 ("da" to building ADR 0146 d2 in parallel
  threads); this record builds its items 20, 21 and 24
- **Changes:** ADR 0065 d8 (a coupon: limits, free delivery), ADR 0112 d1–d5
  (weeks, days free, plan changes, coupons on renewals, the Shop's screen),
  ADR 0136 d2 (what the WooCommerce import brings), ADR 0143 d4 (the sum in
  other currencies)
- **Builds on:** ADR 0146 (what a WordPress site expects is built before
  beta 1), ADR 0134 (currencies), ADR 0089 d2 (where an extension's views go)

ADR 0146 d2 lists what WooCommerce, WooCommerce Subscriptions and an ordinary
form plugin do that Uhlaka's shop did not. This record says how each is done,
the way those plugins do it, kept as small as the shop's own words allow.

## Decisions

### d1. A sale planned for some days

A product's sale price may hold from a day (`saleFrom`), until a day
(`saleUntil`), or both; the last day is included, and days are UTC, as
every day the shop keeps. Outside them the product costs its price: the
cart, the checkout, its page, its card and its structured data all ask
`priceOf(product, variant, now)` and so agree. A day that is not one is not
kept; a last day before the first keeps only the first.

A built page does not change by itself. Each page's key carries whether the
sale of its product holds (`saleState`), and the shop's daily chore says the
site changed when a sale starts today or ended yesterday, so those pages,
and only those, are drawn again. The first chore after the server starts
looks once at every planned sale, as a day may have passed while it was
off. The product's page says "Sale until 24 December" while one holds.

### d2. Backorders

A counted product (not a gift card) may be ordered once none is left
(`backorders: true`, "Let it be ordered when none is left"). Its stock then
goes below nought by what is owed; the owner may also write a stock below
nought for it, and only for it. The product's page says "Available on
backorder", a combination "(on backorder)"; the cart, the order's page and
its e-mails say how many of a line wait ("2 on backorder, sent when it
comes"), and the order's line keeps the number (`backorder`). The
structured data says `BackOrder`. A product that comes back above nought
tells those waiting for it (ADR 0135 d4) as before.

### d3. A coupon's limits

A coupon may be limited, all of these optional and together:

- **to products** (`products`, `<type>/<slug>`) **or categories**
  (`categories`): it takes off only those lines, and the VAT it lowers is
  shared among them alone. A cart with none of them is told so; the
  other lines say "The coupon takes nothing off this".
- **to buyers** (`emails`): an address, or a domain written `@example.com`.
  At checkout another address is refused with its reason, and may take the
  coupon off in the cart; nothing is said of the list in the cart, where
  the buyer is not known yet.
- **to free delivery** (`free`): the order's delivery costs nothing. A
  coupon may do only that (no percentage or sum).

The limits are kept in `shop_coupon_limits` (code → JSON), beside the
coupons' table, so the coupons' columns and the content file's older shape
do not change; they are backed up, exported and imported with the coupons.
At most 100 of each list.

### d4. Subscriptions by the week, with days free, and plan changes

The three fields a subscriptions extension's trait marks (ADR 0112 d1)
become three:

- `renews` (a number), as before;
- `renewsIn` (a choice of two options, months then weeks): the second
  makes `renews` count weeks, at most 52;
- `trial` (a number, 1–90): days free before the first payment.

`renewalOf(type, fields)` reads them; `renewsOf` stays for what counts only
months. A line with days free costs nothing at checkout and says "Free for
the first 7 days, renews every 2 weeks"; the order keeps `trial` on the line.
**Days free are given once to a buyer for a product**: an address or an
account with an earlier order for it that had them (not cancelled) pays from
the first day. Since the buyer is known only once they type their address,
such a checkout is shown again with the price, as any price that changed
(the buyer agrees to what they saw).

A plan is changed by an extension, never by the program on its own:

- **into another plan when this one ends**: `host.orders.again(id,
  product, to)` renews into `to`, a product that renews too;
- **at once**: `host.orders.changePlan(id, product, to, { from, until })`
  makes an order for `to` at its price now, less what is left of the
  period paid, counted by the minute (never below nought, never above the
  new price), its line saying "Less RON 15.00 left of Monthly"; the order
  carries `changes` (the earlier order). It is paid the way the earlier one
  was when that way takes it by itself (`checkout.again`), otherwise the
  buyer is sent it.

The Subscriptions extension (1.1.0) changes to a dearer plan (by the day)
at once and to a cheaper one when the period paid ends, from the block
"Change to this plan" on the other plan's page, as WooCommerce
Subscriptions does by default.

### d5. A coupon on renewals

A coupon marked `renewals` ("Also on renewals") is taken off again on every
renewal of an order it was used on, until its end day, on what it is for
(d3), without counting a use. Others are not: a renewal is at the price of
the day, as before.

### d6. A screen of every subscription in the Shop

A view may be placed in `shop` (ADR 0114 already added the place). The
Subscriptions extension's view "Subscriptions" there lists every
subscription with its member, plan, state, end and the plan it changes to.

### d7. A form's sum in the shop's other currencies

A form with prices is drawn in every currency the shop sells in, like a
product, and the site's script shows the buyer's (ADR 0134 d3). The server
counts the sum in the buyer's currency, each price converted to the cent
(rounding `none`, as fees and coupons, never to .99); the message keeps
"€54.10 (RON 270.50)", and a paid form's order is in that currency, with
its rate frozen on it. A currency the shop does not sell in is the main one.

### d8. The WooCommerce import brings them

A planned sale's days, backorders (`_backorders` yes or notify, or the
state "on backorder"), and a coupon's products, categories, e-mails and
free shipping now come with the shop (ADR 0136 d2); only what the shop
still does not do (excluding sale items, a variation's own sale days) is
named in the report.

## Not done

- ~~A coupon that excludes products or sale items, a limit of uses for each
  buyer, a cheapest-item or buy-one-get-one coupon: none was asked for.~~
  Built: ADR 0154 d1.
- ~~A sale planned by the hour: days are enough for a shop.~~ Built: ADR
  0154 d2.
- ~~Days free for a plan bought by a visitor who is not signed in, told
  apart by more than their address.~~ Built: ADR 0154 d3.
- ~~A plan's change counted in another currency than the earlier order's.~~
  Built: ADR 0154 d4.

## Questions for David, answered as proposed

1. **Days free once for each buyer?** Proposed: yes, by address and by
   account, as WooCommerce Subscriptions' option "one trial per customer";
   otherwise a buyer renews the trial for ever.
2. **A cheaper plan at once or when the period ends?** Proposed: when the
   period ends, nothing given back; a dearer plan at once with what is
   left counted. That is WooCommerce Subscriptions' default.
3. **A coupon on renewals counts a use?** Proposed: no, only the first
   order counts it; its end day still holds.

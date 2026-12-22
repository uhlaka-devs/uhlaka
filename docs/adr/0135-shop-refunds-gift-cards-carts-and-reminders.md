# ADR 0135 — The shop, part 2: partial refunds, gift cards, carts left behind, stock e-mails, a wishlist and reviews asked for

- **Status:** Accepted (David, 2026-12-16: option A to all four questions). Step 5 of ADR 0131.
- **Date:** 2026-12-16
- **Builds on:** ADR 0065 (the shop), ADR 0076 (extensions answer the
  checkout), ADR 0102 (webhooks), ADR 0122 (invoices and credit notes made by
  Uhlaka), ADR 0125 (nothing set before the visitor agrees), ADR 0126 (product
  reviews), ADR 0131 (everything built before beta), ADR 0134 (currencies,
  zones, EU VAT)
- **Revisits:** ADR 0122 d4 ("partial refunds are not in the shop yet"),
  ADR 0126 d1 (no pictures in a review, no e-mail that asks for one)

ADR 0131 lists what a shop must do before beta. ADR 0134 built currencies,
shipping zones and EU VAT. What is left: giving back part of an order, gift
cards, reminding a buyer of a cart they left, telling the owner that stock is
low and a buyer that it is back, a wishlist, an e-mail that asks for a review,
and pictures in a review.

All of it is in the program, in the shop part (`src/parts/shop/`): it is what
WooCommerce does with its own plugins or a few common ones, and none of it
needs an outside service.

## Decided

David chose A to every question below (2026-12-16): the payment
extension asked to give money back, gift cards as multi-purpose vouchers,
carts reminded only to buyers who ticked a box, and a wishlist for every
visitor.


- **d1. Partial refunds.** On an order paid, sent or completed, the owner
  presses **Give money back** and picks what: some of each line's quantity,
  the delivery, or a sum of their own (with its VAT rate). Each refund is
  kept on the order (what, how much, when, by whom, why) and makes a **credit
  note for that part** (UBL `CreditNote`, ADR 0122 d4), naming the invoice it
  corrects, in the order's currency (ADR 0134 d6: the invoice's rate). The
  owner chooses whether the pieces return to stock. The order keeps its state
  and shows "Partly refunded" and what is left; when everything is given back
  it becomes `refunded`, as today. A coupon's discount is shared over the
  lines as on the invoice, so a refund never gives back more than was paid.
  - **Where the money goes. Option A (recommended):** a payment extension
    may answer a new question, `checkout.refund` (ADR 0076), and is asked to
    return the sum to the card or account the buyer paid with; its answer is
    kept on the refund. Payment on delivery, a bank transfer, or a provider
    that does not refund: the owner returns the money themselves and the
    refund says so. The owner may also give it back **as a gift card** (d2).
  - Option B: Uhlaka only records the refund and makes the credit note; the
    owner always returns the money in the provider's own dashboard.
  - Webhooks and extensions hear `order.refunded` with the part refunded
    (`partial: true`, the sum, the lines).
- **d2. Gift cards.** A product may be a **gift card**: the owner gives the
  values it comes in (25, 50, 100) or lets the buyer type one between two
  limits. The buyer may send it to someone else, with their name, e-mail, a
  message and the day it arrives. When the order is paid, Uhlaka makes a code
  (16 letters and digits, in groups of four, shown once and kept hashed) and
  e-mails it. At checkout the buyer types it beside the coupon; the card pays
  part or all of the order, and what is left stays on it for next time. A
  card lasts 12 months by default (the owner chooses, or never). The owner
  sees each card, its balance and where it was used, can make one by hand
  (a gift, store credit, a refund under d1) and can stop one. A card is kept
  in the currency it was bought in and is taken in another at the shop's
  frozen rate (ADR 0134 d1).
  - **VAT. Option A (recommended): a multi-purpose voucher** (Directive
    2016/1065, Art. 30a–30b of Directive 2006/112/EC). Selling the card
    charges no VAT and makes no invoice line with VAT (a receipt for it);
    what is bought with it is invoiced in full with its own VAT, and the card
    shows on the invoice as a payment already made, not a discount. Right
    for a shop with more than one VAT rate or buyers in more than one
    country, which a gift card cannot know in advance.
  - Option B: a single-purpose voucher: the VAT is charged when the card is
    sold. Only right when everything in the shop has one rate in one
    country; a shop like that is rare enough to be an extension's.
- **d3. Carts left behind.** When a buyer has typed their e-mail at checkout
  (or is signed in) and leaves without ordering, Uhlaka may send **one
  e-mail** after a time the owner sets (one hour by default, up to three
  days), with the cart's lines and a link that fills the cart again, and
  optionally a coupon the owner chooses. An order placed, a cart emptied or a
  link to stop ends it. The cart's e-mail is forgotten 30 days later. The
  admin counts carts left, reminded and brought back.
  - **Option A (recommended): only to buyers who agreed.** The checkout shows
    a box, not ticked, "E-mail me my cart if I don't finish", under the
    e-mail field. Safe under the GDPR and ePrivacy rules in every EU country;
    fewer carts are reminded.
  - Option B: to everyone who typed their e-mail, with a sentence under the
    field saying so and a link in the e-mail to stop. More carts reminded;
    in the EU it rests on "legitimate interest", which some data protection
    authorities do not accept for this.
  - Off until the owner turns it on, as every e-mail here.
- **d4. Stock e-mails.** **Low stock**, to the owner: once when a counted
  product or combination goes down to a number (the shop's, 3 by default, or
  the product's own), again only after it has gone back above it. **Back in
  stock**, to buyers: a product or combination sold out shows "E-mail me when
  it's back" (an e-mail field, nothing else); when stock comes back, one
  e-mail goes to each address, in the order they asked, and the address is
  then forgotten (or after 6 months). The owner sees how many wait for each.
- **d5. A wishlist.** A heart on each product and in the product's lists;
  the list at `/_/wishlist`, with each product's price and whether it is in
  stock, a button to put it in the cart, and the back-in-stock e-mail (d4)
  for what is sold out. Not shared, not public, no e-mails about it.
  - **Option A (recommended): for everyone.** A visitor not signed in keeps
    it in their browser (local storage, no cookie, nothing sent to the
    server until they look at the list); when they sign in it joins their
    account's.
  - Option B: only for visitors signed in (ADR 0064); others are asked to
    sign in when they press the heart.
- **d6. An e-mail that asks for a review.** When the owner turns it on, a
  number of days after an order is completed (7 by default), the buyer gets
  one e-mail with each product they bought and a link straight to its review
  form (the link signs them in to it, as the order's link does). The checkout
  says so in a sentence, with a box to say no. Never twice for an order, and
  not for a product they have already reviewed.
- **d7. Pictures in a review.** A review may carry up to three pictures
  (JPEG, PNG or WebP, 10 MB each at most), made smaller (1600 pixels on the
  long side) and stripped of what the camera wrote in them (place, device).
  They are kept with the review in the shop, never in the library, shown
  only once the owner approves the review (as its words are), and deleted
  with it.

## Questions for David

1. **d1:** a payment extension may be asked to return the money
   (A, recommended), or Uhlaka only records the refund (B).
2. **d2:** gift cards as multi-purpose vouchers, VAT when used (A,
   recommended), or single-purpose, VAT when sold (B).
3. **d3:** carts left behind are reminded only to buyers who ticked a box
   (A, recommended), or to everyone who typed their e-mail (B).
4. **d5:** the wishlist for every visitor, kept in the browser until they
   sign in (A, recommended), or only for visitors signed in (B).

## How it will be built

In three pieces of work, each with its guide (uhlaka-website, The shop) and
its notes in `AGENTS.md` / `docs/`:

1. d1 and d2: refunds and gift cards (they meet in "refund as a gift card"
   and both change the invoice).
2. d3 and d4: carts left behind and stock e-mails (both through the site's
   mail queue and clock).
3. d5, d6 and d7: the wishlist, the review e-mail and pictures in reviews.

## Not done here

- Points and loyalty, subscriptions boxes, gift cards sold by others
  (marketplaces): extensions.
- A wishlist shared with others or made public; a registry (weddings).
- ~~More than one e-mail per cart left behind (a series): an extension's, or
  later if asked.~~ Built: ADR 0153 d3 (up to three).

## As built

- **d3:** the box is sent to the site by its script as soon as it is
  ticked (`/_/checkout/remind`), so a buyer who leaves without sending the
  form is reminded; for that the published site's policy allows
  `connect-src 'self'`, and the script sends nothing else. The address is
  forgotten once the e-mail is sent; the counts are of the last 30 days.
- **d4:** an address waiting for stock is sent its e-mail even if the owner
  turned the offer off after it was given.
- **d5:** the wishlist is on with the shop, and the owner may turn it off
  (Settings → Shop); a list joined to an account follows what the browser
  took off since (`removed`).
- **d6:** an order completed before the e-mail was turned on is asked only
  when it was completed within the last few days (three past the days set).
- **d7:** pictures sent again with a review replace those it had.

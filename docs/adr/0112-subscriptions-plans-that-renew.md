# ADR 0112 — Subscriptions: plans that renew, sold by the shop, renewed by the card kept or by an order sent to pay

- **Status:** Accepted (Elena, 2026-12-05: "Da, acceptă și unește", on the question "Accepți ADR 0112 și unesc cele trei PR-uri de abonamente?")
- **Date:** 2026-12-05
- **Asked by:** Elena, 2026-12-05 ("da, uneste. continua apoi cu restul":
  build the rest of the next wave), stage 3 of ADR 0037 d4 as ordered by
  ADR 0060 d6 and ADR 0076 d5 (subscriptions, then bookings and the
  newsletter). How a renewal is paid was chosen by Elena the same day, on
  the question "Cum se reînnoiesc abonamentele?": **automatically by card,
  otherwise by a link** (d3).
- **Builds on:** ADR 0060 (stage 3), ADR 0064 (visitor accounts, members and
  their levels), ADR 0065 (the shop), ADR 0076 d3 (subscriptions are an
  extension) and d4 (the format for a shop's providers), ADR 0089 (a large
  feature looks native: content, places, one "My account"), ADR 0096
  (extensions in their own repository)

ADR 0076 d3 took subscriptions out of the program: "an extension keeps its
plans, offers a public block, sends the buyer to the provider in subscription
mode, and gives or takes a member level by `members`". ADR 0089 then said
that whatever a feature sells is a product bought through the one cart and
checkout (d3), and whatever it shows visitors is content (d1). This record
says how the two meet: what the program gains so that a product can renew,
how a renewal is paid, and what the extension does.

## Decisions

### d1. A product that renews, marked by a trait

An extension's trait may mark **one number field** of its type with
`"renews": true` (`uhlaka.extension/5`): the months after which an entry,
sold, is bought again, a whole number from 1 to 36. The owner fills it in
like any field ("Renews every … months": 1 for a month, 12 for a year). Only
a trait can mark a field so; the owner's own fields cannot.

An extension's type may also say `"sells": true`: made by it, the type sells
and is said to search engines as products, so the shop's price, VAT and Buy
part come with it, as they do for any type that sells (ADR 0065 d1).

The shop reads the field. A line of such a product:

- is bought **one at a time** (the cart keeps a quantity of 1);
- says **"Renews every month"** (or every so many months) under its name, in
  the cart, at checkout, on the order's page and in the order's messages;
- carries `renews` (the months) on the order's line, so the payment
  extension and every extension that reads the order know it.

A product that renews may share a cart with others: the first order pays for
all of them, and only the line that renews is bought again (d2).

### d2. A renewal is a new order

An extension that uses `orders` asks for a renewal with
**`host.orders.again(order, product)`**: a new order for that one line of an
earlier **paid** order, at the product's **price now**, to the same buyer and
their account, paid **the same way**, with no delivery and no coupon. Its
`renews` is the earlier order's id. It is told as any order (`order.made`,
then `order.paid` when it is paid), counted in the Orders screen, invoiced
when invoices are made by themselves, and refunded from its page.

A renewal is an order, not a hidden charge, so that each period has its
invoice (e-Factura included, ADR 0081), its line in the owner's books, and
its page the buyer can open. A product no longer sold, or no longer renewing,
cannot be renewed: the call is refused, and the extension ends what it kept.

### d3. Taken by the card kept, otherwise sent to the buyer to pay

Elena's choice (2026-12-05). When the renewal is made:

1. The extension whose way paid the earlier order is asked
   **`checkout.again`** with the new order and the earlier one's id. It
   answers `{ paid: true }` when it took the payment by itself; the order is
   then marked paid at once. Only an extension that answers
   `checkout.payment` may answer it.
2. Otherwise (no such answer, a refusal, a card that asks its holder to
   confirm, no answer within the time a payment is waited for), the order
   waits for payment, and the buyer is sent the message **"Time to renew"**
   (Settings → E-mail, shown while the shop is on) with the order and the
   link to its page, where they pay it as any order: with the way it names,
   again, or by the transfer's details.

**Stripe** (1.2.0) is the first to answer. An order with a line that renews
keeps the card: Stripe Checkout makes a customer and keeps the card for
payments without the buyer (`setup_future_usage: off_session`). A renewal is
a payment of that card without the buyer (`off_session`, `confirm`), made
once for each order (an idempotency key). The card's bank may still ask the
holder to confirm (Strong Customer Authentication); Stripe then refuses, and
step 2 follows. The card stays at Stripe: the site keeps only the ids of the
payments, as before.

Paid by NETOPIA, by transfer or on delivery, a renewal is sent to pay (step
2). NETOPIA's own recurring payments may answer `checkout.again` later
without changing anything here.

### d4. The Subscriptions extension

In `uhlaka-extensions`, `subscriptions/` (1.0.0), on the model of Courses
(ADR 0089):

- **Plans are content**: a type it brings with the trait `plan`, named by the
  owner when it is turned on ("Plans" is proposed), which sells (d1). Its
  trait adds **Renews every … months** (the field of d1) and **Member level
  it gives** (a level the owner named in People → Visitors, by its name).
- **An order paid** for a plan starts the buyer's subscription, or extends
  theirs from where it ends, and gives the level. A buyer with no account is
  kept by their address and given it when they make one (as Courses does).
  Each period paid is kept by its order, once.
- **Every hour** a subscription that is due is renewed (d2, d3). While the
  renewal waits, the member keeps the level for the days the owner sets
  (Settings → Subscriptions, 7 by default); not paid by then, the
  subscription ends and the level is taken. Paid later, it starts again.
- **Stop renewing**: a block on the plan's page (on it from the start) for the
  member, and an action on the order for the owner. The plan stays theirs
  until the end of what they paid, then ends. **A refund** of the last order
  ends it at once.
- **Where it shows** (ADR 0089 d2): the part "Your subscription" on the plan's
  page, a section **Subscriptions** in My account and a block of the same, the
  column **Subscribers** on the plans' list, a tab **Subscriptions** in
  Statistics, the period an order paid for on the order's page, its settings
  in Settings, and two messages, "started" and "ended", in Settings → E-mail.
- **What it keeps** is not content: who has which plan until when, and each
  period paid, in "download my data", and nothing once a visitor leaves.

### d5. Left out, for now

- ~~Periods shorter than a month, free trials, and changing plan with what was
  paid counted (upgrades and downgrades). A member who wants another plan
  stops one and buys the other.~~ Done in ADR 0149 d4.
- ~~A coupon on renewals: a renewal is at the price of the day.~~ Done in
  ADR 0149 d5.
- ~~A screen of the Shop listing every subscription. The owner sees them by
  plan (the column), by member (My account, as the member sees it), by order
  and in Statistics. A screen in the Shop group of the menu is a place a view
  cannot name yet (ADR 0089 d2); it is decided with bookings, whose calendar
  needs the same.~~ Done in ADR 0149 d6.

## Versions

The program gains d1 and d2 in **0.1.0-alpha.16** (`host.orders.again` in the
SDK, `checkout.again` among the questions, the message "Time to renew").
Stripe 1.2.0 and Subscriptions 1.0.0 say `uhlakaMinVersion` 0.1.0-alpha.16.

## What changes in the earlier records

ADR 0076 d3's "sends the buyer to the provider in subscription mode" becomes
d3 here: the program makes each renewal as an order, and the provider only
takes its payment. ADR 0060 d5 point 1's events "a subscription renewed and
ended" are not added: a renewal is an order, told by `order.made` and
`order.paid`, and only the extension knows a subscription.

# ADR 0114 — Bookings: appointments, free or paid, kept by an extension and paid through the shop

- **Status:** Accepted (Elena, 2026-12-05: "Da, acceptă și unește", on the question "Accepți ADR 0114 (programările) și unesc cele trei PR-uri când trece CI?")
- **Date:** 2026-12-05
- **Asked by:** Elena, 2026-12-05 ("da, uneste. continua apoi cu restul":
  build the rest of the next wave), stage 3 of ADR 0037 d4 as ordered by
  ADR 0060 d6 and ADR 0076 d5 (subscriptions, then bookings and the
  newsletter). What a booking is was chosen by Elena the same day, on the
  question of what bookings should cover: **appointments, free or paid**
  ("Programări, gratuite sau plătite"): each service has a duration, weekly
  hours and places at once (a class is a time with several places), paid
  optionally through the shop. Stays by the night come later.
- **Builds on:** ADR 0062 (the extension's routes, blocks, views; d7 the
  calendar), ADR 0064 d7 (what an extension may do with visitors), ADR 0065
  (the shop), ADR 0076 d4 (the providers of the shop), ADR 0089 (a large
  feature looks native: content, places, one "My account"), ADR 0110 d3 (one
  transaction for each action), ADR 0112 (a type an extension makes may sell)

Bookings are an extension, as Courses (ADR 0089 step 6) and Subscriptions
(ADR 0112) are. This record says what the extension does, and the five
small things the program gains so that it can: an order an extension makes
for one product (d2), a message to an address a visitor gave (d3), buttons
that post on a page a route answers (d4), a field for a time of day (d5),
and a place for a screen in the Shop group of the menu (d6). The newsletter
(next) uses d3 and d4 too.

## Decisions

### d1. The Bookings extension

In `uhlaka-extensions`, `bookings/` (1.0.0):

- **Services are content**: a type it brings with the trait `service`, named
  by the owner when it is turned on ("Services" is proposed), which sells
  (ADR 0112 d1). A service **with no price is free**; one with a price is
  paid through the shop (d2). Its trait adds:
  - **Minutes** it lasts (60 when empty);
  - **Places at once** (1; more for a class or a group);
  - **Weekly hours**, as words: `Mon-Fri 09:00-17:00; Sat 10:00-13:00`
    (several spans a day are allowed: `Mon 09:00-12:00, 14:00-18:00`);
  - **Starts every … minutes** (the duration when empty);
  - **Days ahead** that may be booked (30) and **hours of notice** at least
    (2).
- **Settings → Bookings**: the time zone the hours are said in
  (`Europe/Bucharest`), the days closed (a list of dates), the minutes a paid
  booking is held for its payment (30), whether a visitor may cancel and up
  to how many hours before (24), the reminder (on, 24 hours before), and the
  messages that go.
- **The block "Book"** (group Forms), on the service's ready-made page from
  the start: day, time, name, e-mail, phone. A time that is free is booked.
  A day without a time, or a time that is not free (outside the hours, too
  soon, too far, a closed day, full), is answered with a page of **the free
  times of that day**, each a button that books it (d4); a day with none
  names the next day that has some.
- **No two people take the last place.** A place is a row whose key is
  `<service>:<start>:<n>`, unique (ADR 0110 d3): the seats of a time are
  numbered 1 to the places, and a booking takes the first free one.
- **A free booking** is confirmed at once, and the visitor is sent
  "Booked" (d3), with the time and a link to cancel. **A paid one** is held,
  and the visitor is sent to the order made for it (d2); paid
  (`order.paid`), it is confirmed and "Booked" is sent; not paid within the
  minutes held, the hourly job releases it (and the order stays, to be
  cancelled by the owner or paid late, which then books the time again if it
  is still free, otherwise tells the owner on the order); a refund
  (`order.refunded`) cancels it.
- **Cancelling.** The link in "Booked" opens a page with one button that
  posts (d4): never a link that changes anything when opened, which a mail
  scanner may open. A visitor cancels a free booking up to the hours the
  owner set; a paid one is cancelled by the owner (a refund of its order).
  The owner cancels any booking from the calendar (its state).
- **A reminder** the day before (24 hours, a setting), by the hourly job.
- **Where it shows** (ADR 0089 d2): **the calendar** of bookings in the
  **Shop group** of the menu (d6, the view of kind `calendar`, ADR 0062 d7),
  a section **Bookings** in My account and a block of the same, the column
  **Booked** (bookings to come) on the services' list, a tab **Bookings** in
  Statistics, the booking's time on the order's page, its settings in
  Settings, and the messages "Booked", "Cancelled" and "Reminder" in
  Settings → E-mail.
- **What it keeps** is not content: each booking (the service, the time,
  the name, address and phone given, the state, its order). In "download my
  data" for a member, and nothing once a member leaves; a visitor without an
  account asks the owner, who removes the booking in the calendar.

### d2. A paid booking is an order the extension makes (`host.orders.make`)

An action that uses `orders` may make an order for **one product** of a
type that sells: **`host.orders.make({ product, detail, name, email,
phone, visitor?, language? })`**. The order:

- has one line, the product at **its price now**, quantity 1, with
  **`detail`** under its name (at most 120 characters: "Saturday 12
  December, 10:00"), in the order's page, its messages, the admin's Orders
  and what a payment or invoicing extension is told;
- has **no delivery**, and **no way to pay chosen yet**: its page offers the
  shop's ways (transfer, and those of the extensions that are on, not
  payment on delivery) and its button **Pay** takes the one chosen, as the
  checkout would; once chosen, the page is as any order's (a way of an
  extension offers **Pay now** again, a transfer shows the account);
- is made as checkout makes one: told (`order.made`, then `order.paid`),
  counted, invoiced when paid if invoices are made by themselves, and the
  buyer and the owner are sent "Order received" and "New order";
- answers the order (as `host.orders.get`) and **`link`**, the buyer's page
  of it, where the route sends the visitor (`303`).

A product that is not sold (no price, a type that does not sell), that has
options, or that renews (ADR 0112) is refused. Stock that is counted is not
taken: a time's places are the extension's to count.

**Why not a line in the cart** (the other way considered): the cart, the Buy
part and every page that draws lines would carry a detail that only the
extension can set, signed so a buyer cannot change it, and the visitor would
go through the cart and checkout's delivery and address for an appointment.
An order of one line, with nothing to deliver, is what a booking is, and it
changes only the order's page.

### d3. A message to an address a visitor gave the extension

`host.mail.send(to, message, values)` took a member's id. It now also takes
**an e-mail address that a visitor typed into one of the extension's blocks**
(a field of kind `email`): the program records the address, for that
extension, when the block is posted, with the page's language. Any other
address is refused, so an extension still cannot write to whomever it likes.
`values` may give the `name` the message greets (else the address's name
part); `{site}` and `{link}` are as before. At most 10 messages an hour go to
one address from extensions, as to a member. Removed with the extension,
and by **`host.mail.forget(address)`**, which the extension calls when it
forgets what it kept of that person.

Bookings need it because most people who book have no account; the
newsletter needs it for the same reason (double opt-in).

ADR 0159 (Proposed) adds one exception, with its own limits: an address the
owner brought from another service may be written to once, to ask.

### d4. Buttons that post, on a page a route answers

A page a route answers (`{ page: { title, blocks } }`, ADR 0062 d6) may
carry **`posts`**: at most 24 buttons, each `{ label, values }`, drawn after
its blocks as forms that post `values` (at most 12, words of at most 500
characters) to the same route, in the same language. A value named `block`
(with `back` and `form`) makes it a post of that block again, checked as the
block's own form is. Used for the free times of a day (each books its time)
and for cancelling (one button). The forms carry no script, like every form
of the site.

### d5. A time of day in a block's form

A block's field may be of kind **`time`**: drawn as the browser's own time
field, sent as `HH:MM` (24 hours), anything else refused as the block's
form refuses a bad field.

### d6. A screen in the Shop group of the menu

A view may name the place **`shop`**: it is a screen of its own, listed in
the **Shop** group of the admin's menu after Orders and Coupons, under its
title, shown to whoever sees the Shop (ADR 0089 d2 allowed a screen inside
the group it belongs to; ADR 0112 d5 left this for bookings). While such a
screen exists the group is shown even with the shop off, holding only those
screens: free bookings need no shop. Bookings' calendar is the first.

### d7. A selling entry's price, for the extension's own types

`host.entries(trait)` gives, for a type that sells, each entry's **`price`**
(what one costs now, with VAT, in the smallest unit; `null` while it has
none) and the site's **`currency`**: what anyone sees on the page anyway.
Bookings reads it to know whether a service is free.

### d8. Left out, for now

- ~~Stays by the night (a room by the night, from a day to a day): later, as
  Elena said.~~ Built: ADR 0148 d6.
- ~~People and rooms of their own (one calendar for each hairdresser): a
  service is one calendar; a salon with two makes a service for each.~~
  Built: ADR 0148 d6.
- ~~Several services in one booking, bookings that repeat~~, a deposit, ~~a
  coupon on a booking~~, ~~SMS~~, ~~a calendar feed (iCal) for the owner~~ (the
  coupon and the feed built: ADR 0148 d6; several services, a series and
  text messages: ADR 0153 d1, d2).
- ~~A visitor cancelling a paid booking by themselves, with its refund: the
  owner does it, from the order.~~ Built: ADR 0148 d3, d6.

## Versions

The program gains d2–d7 in **0.1.0-alpha.16** (the SDK's `orders.make`,
`mail.forget` and `TraitEntry.price`, a block field `time`, the view place
`shop`). Bookings 1.0.0 says `uhlakaMinVersion` 0.1.0-alpha.16.

## What changes in the earlier records

ADR 0064 d7's "never to an address the extension gives" becomes d3 here:
never to an address a visitor did not give the extension in one of its
blocks. ADR 0062 d6's page answered by a route gains `posts` (d4). ADR 0060
d5 point 1's events for bookings are not added: a paid booking is an order,
told by `order.made` and `order.paid`, and only the extension knows a
booking.

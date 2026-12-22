# ADR 0115 — Newsletter: subscribers kept by the site, issues that are pages, sent by an extension

- **Status:** Accepted (Elena, 2026-12-06: "Da, acceptă și unește", on the question "Accepți ADR 0115 (newsletterul) și unesc cele trei PR-uri când trece CI?")
- **Date:** 2026-12-05
- **Asked by:** Elena, 2026-12-05 ("da, uneste. continua apoi cu restul":
  build the rest of the next wave), stage 3 of ADR 0037 d4 as ordered by
  ADR 0060 d6 and ADR 0076 d5: subscriptions (ADR 0112), bookings
  (ADR 0114), then the newsletter, "as an extension with types, like
  Courses". The plan is `drafts/newsletter-plan-2026-12-05.md` in
  `uhlaka-private`.
- **Builds on:** ADR 0001 d3 (no tracker in a page), ADR 0062 (an
  extension's routes, blocks, views), ADR 0064 d6–d7 (what an extension may
  do with visitors, what is forgotten), ADR 0089 (a large feature looks
  native), ADR 0110 d3 (one transaction for each action), ADR 0114 d3–d4 (a
  message to an address a visitor gave, buttons that post)

The newsletter is an extension, as Courses, Subscriptions and Bookings are.
This record says what it does (d1), and the three small things the program
gains so that it can: an issue's words in its message (d2), where a reader
leaves, said in the message and in its headers (d3), a place for a screen
in the People group of the menu (d4), and its mail sent with the shop and
accounts off (d5).

## Decisions

### d1. The Newsletter extension

In `uhlaka-extensions`, `newsletter/` (1.0.0):

- **Issues are content**: a type it brings with the trait `issue`, named by
  the owner when it is turned on ("Newsletter" is proposed), dated, so each
  issue is a page of the site and the type's list is the archive. Its trait
  adds one field, **"Publish it on the site only, without sending it"**,
  and a column **Sent** (how many it went to) on the type's list. Its
  ready-made page ends with the block Sign up.
- **The block "Sign up"** (group Forms): e-mail, a name if they like, and
  consent ("Send me this site's newsletter by e-mail. I can leave at any
  time, with the link in each message."). It can be put on any page, in a
  footer or in a pop-up (ADR 0107 d4). The address **waits** and is sent
  **"Confirm"** (ADR 0114 d3), whose link opens a page with one button that
  confirms (ADR 0114 d4): a mail scanner that opens the link confirms
  nothing. Confirmed, it is a subscriber. The visitor is answered the same
  whatever the address's state, so nobody learns who is subscribed;
  "Confirm" goes again to a waiting address only after ten minutes, never to
  one subscribed. The consent's words, the time and the page are kept with
  the sign-up. A sign-up not confirmed within the days set (7) is forgotten.
- **Sending.** An issue **published for the first time** is sent, unless
  "Publish it on the site only" is ticked; publishing it again, after an
  edit, sends nothing (a row of the extension, unique for the entry). A job
  queues it each minute for the next 100 confirmed subscribers, the oldest
  first, one issue at a time; the site's mail queue sends them at its own
  pace (20 every 30 seconds, about 2,400 an hour). A subscriber who confirms
  while it is sent gets it too; one who leaves does not. An issue taken off
  the site while it is sent stops. The message is the extension's "Issue",
  which the owner may change in Settings → E-mail: the issue's title as its
  subject, its words (d2), its link, and where to leave (d3).
- **Leaving.** Every issue links to a page with one button that leaves, and
  its headers let the reader's mail program offer its own "Unsubscribe",
  which posts to the same page (d3). Left, only the address and the day are
  kept (the owner sees who left), and the address is no longer one the
  extension may write to (`host.mail.forget`). Signing up again asks for a
  confirmation again.
- **Where it shows** (ADR 0089 d2): **Subscribers** in the **People** group
  of the menu (d4), for the owner, who may remove one and add none (an
  address is given by its owner, through the block); **Settings →
  Newsletter** (the days a sign-up waits); a tab **Newsletter** in
  Statistics (subscribed, waiting, joined and left in the time asked, and
  how many each issue went to); **Newsletter** in My account (subscribed or
  not, with the link to leave), in "download my data", and nothing kept
  once a member removes their account; the messages "Confirm" and "Issue"
  in Settings → E-mail.

### d2. An entry's title and words in a message

`host.mail.send(address, message, values)` to an address a visitor gave
(ADR 0114 d3) takes **`entry`**: `<type>/<slug>` of a published entry of a
type that carries one of the extension's traits; any other is refused. The
program fills **`{title}`** and **`{text}`** in the message with its title
and its words, in the address's language when the entry is translated
(ADR 0054), as plain text: each paragraph, heading and list item apart, a
link's address after its words, made whole with the site's address, a
picture's `alt` in brackets. What is left out of a description is left out
here: a block not everyone sees (ADR 0107 d6), code, a Test's right
answers. An entry or a type **not for everyone** (ADR 0064 d4) gives its
title and no words: the message carries its link, and only those allowed
read it. The words come from the program, never from the extension, so a
message can only carry what the site published.

Mail stays plain text (ADR 0019): no HTML, no picture, no tracker, so there
is nothing to open or click that tells the owner who read what.

### d3. Where a reader leaves

The same call takes **`unsubscribe`**: an address of the site (`/…`, any
other is refused). It fills **`{unsubscribe}`** with the whole address, and
the message carries the headers **`List-Unsubscribe: <…>`** and
**`List-Unsubscribe-Post: List-Unsubscribe=One-Click`** (RFC 8058) when the
site's address is `https`. Gmail and Yahoo ask this of anyone who sends to
many, and mail programs show their own "Unsubscribe" for it, which posts
`List-Unsubscribe=One-Click` to that address: the page a route answers takes
the post as any other (no origin is asked of an extension's route).

The site's mail queue keeps that address with the message: a column
`unsubscribe` of `mail_queue`, added by step 11 of the schema (ADR 0098 d5)
to a site whose queue is already made.

### d4. A screen in the People group of the menu

A view may name the place **`people`**: a screen of its own in the **People
and messages** group of the admin's menu, after People, shown to the owner.
The newsletter's subscribers are people, not the shop's. ADR 0114 d6 did the
same for the Shop.

### d5. The mail queue is sent with the shop and accounts off

The site's clock sent its mail queue only while visitor accounts or the shop
were on (ADR 0064 d5, ADR 0065 d7). A newsletter, like free bookings
(ADR 0114), needs neither, and their messages waited for ever. The queue is
now sent whenever it is made: it is made by the first message queued.

### d6. Left out, for now

- Opening and click tracking: never (ADR 0001 d3).
- ~~Mail in HTML, with pictures and a layout: later, if asked, as a decision
  of its own (the site's mail is plain text, ADR 0019).~~ Built: ADR 0148 d5.
- ~~Lists~~ and segments (several newsletters, by language or by interest), A/B
  tests, ~~sending at a time chosen apart from publishing (an issue scheduled
  to be published is sent when it is)~~ (lists a visitor chooses and a time
  to send built: ADR 0148 d7).
- Importing subscribers from another service: an address is written to only
  when its owner gave it in one of the extension's blocks (ADR 0114 d3), and
  a list brought from elsewhere carries no consent the site can show.
  (ADR 0159, Proposed: a list comes, and each person is asked once.)
- Sending through a mail service with its own API: the site's own SMTP is
  used, as for every message (ADR 0019).

## Versions

The program gains d2–d5 in **0.1.0-alpha.16** (the SDK's `entry` and
`unsubscribe` in `mail.send`, the view place `people`, schema step 11).
Newsletter 1.0.0 says `uhlakaMinVersion` 0.1.0-alpha.16.

## What changes in the earlier records

ADR 0114 d3's message to an address gains `{title}`, `{text}` and
`{unsubscribe}` (d2, d3). ADR 0089 d2's places gain `people` (d4). The
message that ADR 0019 sends gains, only for a newsletter's issue, the two
headers of d3.

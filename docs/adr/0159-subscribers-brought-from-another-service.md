# ADR 0159 — Subscribers brought from another service, each asked once and written to only after they confirm

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui David pentru toate")
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: build what leaves Uhlaka behind its
  competition (the comparison of 2026-12-22 in `uhlaka-private`, item 7)
- **Builds on:** ADR 0114 d3 (a message only to an address a visitor gave),
  ADR 0115 (the newsletter), ADR 0148 (lists)
- **Changes:** ADR 0115 d6, which left importing subscribers out, because "a
  list brought from elsewhere carries no consent the site can show"; and
  ADR 0114 d3, by one exception with its own limits (d2)

Someone who leaves Mailchimp, Ghost or Kit loses their list, which is often
the most valuable thing they have. The reason ADR 0115 gave still stands:
the site cannot show that a person on a list agreed. So the list comes, and
the consent is asked again: each person gets one message, and only those who
press its button become subscribers.

## Decisions

### d1. The owner brings a CSV

**People and messages → Subscribers** gains a tab **Bring a list**: the owner
chooses the CSV the other service gave. It is read in the browser and the
screen says how many addresses it found before anything is kept. The columns
of Mailchimp, Ghost, Kit, MailerLite and Brevo are known by their names; any
file with a column of e-mail addresses works.

Left out, and counted on the screen:

- anyone the file says **unsubscribed, bounced, complained or never
  confirmed** there, by a column, or by the file's name (Mailchimp gives
  one file for each state);
- lines without an address that can be written to, and addresses twice.

The owner must tick: **"These people agreed to receive this by e-mail, and I
can show it."** The program refuses the list without it.

### d2. An address brought may be written to once

The program, not the extension, holds this. An action of an extension may
ask for `people` (a kind of its `ask`): the program takes the list from the
admin, 500 at a time, keeps each address as **brought**, and gives the
action the people whose address may still be asked. To a brought address the
extension may send **one message, ever**, plain and with a link to one of
the extension's own pages; not an entry (an issue), and no second message.

The program adds a secret of its own to that link. When the person **presses
a button** on the page it opens (a POST carrying the secret), the address
becomes one its owner gave, as if typed into a block, and may be written to
as any other. Opening the page changes nothing, so a mail scanner agrees to
nothing (ADR 0114 d4).

A brought address the extension forgets before that is kept only as a hash
(SHA-256), so the same list brought again never asks the same person twice.

### d3. The newsletter (1.2.0)

- Each person brought is kept **waiting**, and sent **"Keep receiving"**:
  the site has a new newsletter, you were on its list, press the button to
  go on; if you do nothing, you are not written to again. It has a link that
  leaves, in the headers too. A hundred go out each minute, after any issue
  being sent.
- Pressing the button subscribes them, choosing lists as for anyone. The
  consent kept is theirs, given then: the words, the time, and the file and
  date they came with.
- One who does not confirm in **30 days** is forgotten (a sign-up made on
  the site keeps the days in the settings).
- Someone already subscribed, waiting, or who **left** is untouched: a list
  never brings back a person who left.

### d4. What is not offered

Bringing people as subscribed at once, without asking. It is what other
services do on the owner's word, and it would keep more of the list. But one
old or bought list is enough to get a site's own mail server refused by
Gmail, with its orders and passwords' messages too, and the site would hold
consents it cannot show.

## Asked of David

1. **Are people brought from another service asked to confirm?**
   - **A (recommended, built):** yes, once each (d2, d3).
   - B: no: on the owner's word they are subscribed at once, and only new
     sign-ups confirm. More of the list is kept, with the risks of d4.

   A, chosen by Elena on 2026-12-23.

## Left out

- Reading from the services' own APIs: a file is enough, and asks for no key.
- Their groups and tags as lists: the person chooses when they confirm.
- Taking the subscribers out as a CSV: not asked here.

# ADR 0160 — Notes between colleagues on a draft

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui David pentru toate", you have David's agreement for all of them)
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: "facem tot ceea ce ne lasa in urma fata de
  competitie si in plus peste competitie" (we do everything that leaves us
  behind the competition, and more on top)
- **Builds on:** ADR 0055 (roles and review), ADR 0098 d2 (who has a page
  open), ADR 0075 (the admin bar), ADR 0101 and ADR 0103 (the API and MCP),
  ADR 0106 d2 (the activity log)

People who write a site together talk about it: "is this price still right?",
"shorten this", "Mihai, a picture here". WordPress and EmDash keep
such notes on the content. Uhlaka had one note, the editor's when an entry is
sent back (ADR 0055 d4): one way, one at a time, for entries only, and gone
at the next step.

## Decisions

### d1. A note is on a page, or on one of its blocks

A note is left on a page, a section or an entry, on the whole of it or on the
block selected. It may be for one person, or for anyone. It is plain text, up
to 2,000 characters. Others answer it, in one line of answers; then it is
marked done, which hides it under "notes done", and an answer opens it again.

- A note on a block stays with the block's id, wherever the block is moved.
  When the block is deleted the note stays, and says so.
- A note written on a translation says which language. All of a page's notes
  are shown together, as the page and its translations are one draft.
- Notes follow a page or an entry to a new address, and go to the
  trash with it (ADR 0155): out of every list and count while they are
  there, back when it is put back, deleted when it is deleted for good.
- A type's page and the pages of the site (the cart, My account) take none:
  only the owner edits them.

### d2. Every role takes part

A note changes nothing on the page, so whoever may read the page may leave a
note and answer one: contributors and authors too.

- **Words** are changed only by who wrote them.
- **Done** is marked by the owner, the editors, who wrote the first note, whom
  it is for, and the entry's author.
- **Deleting** is for the owner and the editors; and for one's own answer, or
  one's own note while nobody else answered it.

When someone's account is removed their notes stay, under the name they had.

### d3. What waits for you

A conversation waits for a person when it is open, someone else spoke last,
and it is theirs to see to: the note is for them, it is on an entry they
wrote, or they spoke in it. That number is beside **Notes** in the menu, for
every role, and in the admin bar over the site. The Notes screen lists every
open note, those that wait for you first.

When the site sends email, the same people are told of a new note or answer,
with its words and a link that opens the page with its notes beside it.
ADR 0055 d4 sends no email for a review, and that stays as it is.

### d4. Beside the page, in the builder

**Notes** in the builder's bar opens them in the panel on the right, in the
place of the block's settings or of Design. A block with open notes carries
their number on its corner, on the canvas only; pressing it opens them.
A builder already asks every 20 seconds who else has the page open (ADR 0098
d2); the answer now also says whether its notes changed, so an answer appears
in an open builder without a push.

### d5. Agents take part, under their own name

`GET`, `POST` and `PUT /api/v1/notes`, and the tools `list_notes`, `add_note`
and `update_note`, with the scopes keys already have (`read`, `write`). A note
written with a key shows the key's name beside its person's, and counts as
news to that person. So someone may leave notes on a page, ask an agent to
see to them, and read on each what was done.

### d6. Never on the site

Notes are in a table of their own (`notes`), which nothing that draws,
exports or publishes the site reads: not the pages, the open data, a preview
link or the content export. A backup of the site keeps them.

The table is a step of the database's schema. It is the next number free when
this is merged (21 on this branch; 24 is kept for it among the work going on
at the same time).

## Not done

- A person's name typed with `@` inside the text: the "For" list does it
  without anything to learn.
- A note on some words inside a block.
- Turning the emails off for oneself.
- The editor's note when an entry is sent back becoming one of these.

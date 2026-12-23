# ADR 0155 — A trash, and a question before deleting

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui
  David pentru toate", you have David's agreement for all of them)
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: build what leaves Uhlaka behind the systems
  it is compared with
- **Builds on:** ADR 0028 (published versions kept), ADR 0033 (sections), ADR
  0040 and ADR 0120 (comments, conversations), ADR 0043 and ADR 0152 (pages
  and entries behind a password), ADR 0051 (backups), ADR 0055 (authors and
  contributors)

"Delete this page" deleted at the first click, with no question, and took the
page's versions with it. The only way back was a whole backup, which also
undid everything done since. WordPress keeps what is deleted for 30 days;
people who come from it count on that.

## Decisions

### d1. What is deleted goes to a trash

A page, a section or an entry deleted from the admin leaves the site, the
menu and every list at once, as before, and is kept in the trash: its draft,
what was published, its place, its password and who may see it.

Its versions, author, notes, comments, conversation and reactions stay in their own
tables, under an address no page can have (`~` and the item's id). So the
export and the erasing of a person's data (ADR 0040, ADR 0064) still find
what they wrote, and none of it shows in the admin's lists or counts.

### d2. Put back, it is as it was

At its address, with its versions and comments; what was published is
published again. It is refused, with the reason, and nothing changes, when
another page is at that address now, or when its content type is gone.

Two things are not brought back:

- the links other entries had to it, which are taken out when it is deleted
  so that nothing points nowhere (ADR 0052 d4);
- a time set for publishing it, which may have passed.

### d3. For 30 days, or until deleted for good

The site's clock deletes for good what has been there for 30 days. "Delete
for good" does it at once, after a question. The number of days is fixed: one
setting fewer, and it is the number people know.

### d4. Media, personal data and backups count the trash

- A picture something in the trash shows counts as used: it is not deleted
  while that is there, and the reason says where it is. A picture replaced
  everywhere is replaced there too.
- A visitor whose account is erased takes the topics they started with them,
  from the trash as well.
- A backup holds the trash.

### d5. Who sees it

The owner and the editors see all of it. An author or a contributor sees
their own entries that they deleted themselves. A contributor does not put back what was published:
they publish nothing (ADR 0055).

### d6. A question before deleting

The admin asks before it deletes a page, a section or an entry, and says that
it stays in the trash, and that visitors stop seeing it if it was published.

One language of a page is deleted at once and is not kept in the trash: it is
part of the page, whose versions have it if it was published. The question
says so.

## What stays as it is

What a program deletes on purpose is deleted for good: a topic a moderator
deletes, and the pages a ready-made site replaces.

## The change to the database

Schema step 21: a new table, `trash`. Nothing that was there changes.

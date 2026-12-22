# ADR 0109 — Fields with rules, a repeating group, and lists kept and ordered by a field

- **Status:** Accepted (David, 2026-12-05: "da")
- **Date:** 2026-12-05
- **Asked by:** David, 2026-12-05 ("continuăm?", continuing the plan); wave 3,
  workstream F, of the recommendations decided by Liviu on 2026-12-02
  (`uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`,
  point 8: "a content model level with Payload and Craft, still simple")
- **Builds on:** ADR 0010 (content types), ADR 0011 (the block that lists
  entries), ADR 0032 and 0054 (entries in other languages), ADR 0052 (more
  kinds of field, relations), ADR 0088 (a type's template), ADR 0098 d5
  (numbered schema steps), ADR 0099 (publishing that scales), ADR 0101 and 0103
  (the public API and MCP)

A type's fields could hold ten kinds of value, but nothing could be asked of
them: a price could be left empty, an e-mail could be "tomorrow", two products
could share a code. A tour could not list its dates, a house its rooms, unless
each was an entry of another type. And a list could only show the newest, or
the order the owner gave: never "upcoming concerts", "under €100", or "by
price". Payload, Craft, Strapi and WordPress with ACF all do these three; this
ADR brings them, from closed lists, so a beginner still follows every choice.

## Decisions

### d1. Rules on a field, checked when an entry is published

A field may carry rules, chosen under it on the content type's screen (only
those its kind can keep are offered):

- **Must be filled in** (`required`), every kind.
- **The fewest and the most** (`min`, `max`): characters for a short or long
  text (up to 300 and 2,000, what the entry keeps), the value of a number, the
  items of a group (d2).
- **Must be** (`format`), for a short text: an e-mail address, a phone number
  (six digits or more), a web address (`https://…`), a code (letters, digits,
  dashes, dots and slashes). Plain patterns; nothing is looked up.
- **No two entries the same** (`unique`), for a short text or a number: among
  the type's published entries, without minding case or accents for text.
- **Shown only when** (`when`): another field of the type, a yes-or-no or a
  choice that is itself always shown, holds a value (`yes`, `no` or one of its
  choices). Until it does, the field is out of the way in the editor, not
  drawn on the site and not checked; what it held is kept, so ticking back
  loses nothing. One step only: a field shown only when another is, cannot
  itself be what a third waits for.

The rules are **checked when an entry is published, never when its draft is
saved**: an author may save half a thing and come back. They are checked in
one place, `Store.publishEntry`, with the core's `checkEntryFields`, so every
road to publishing keeps them alike: the editor, the public API and MCP
(answered `422` with `fields`, each issue with its path, rule and limit), a
content file brought in (the entry comes as a draft and the report says why),
and a scheduled publish (the entry stays a draft). The editor checks before it
asks, says how many fields need attention, and marks each under its field;
only uniqueness waits for the site's answer. Rules are part of the type, so
they are in backups, exports and the content schema.

### d2. A repeating group, one level deep

A field may be a **repeating group** (`group`): a list the author fills in item
by item, each item with the group's own fields (up to 8: short and long text,
number, date, yes or no, choice, image, file, link). The dates of a tour, the
rooms of a house, the speakers of a session. It holds up to 50 items; its
fewest and most are rules (d1), and its fields may be required, have a fewest
and most, and a format.

**One level only**: no group inside a group, and no link to entries inside a
group (a list of linked entries is already a link field that holds several).
That is the line the recommendation drew: nested groups and formulas are
Zveltio's place.

On the site, a group is drawn among the entry's fields as a numbered list,
each item its fields' names and values, empty ones left out. In another
language its words are written like the entry's other words, item by item
(`sessions.0.room`); pictures, numbers and dates are the main entry's.

### d3. Lists kept and ordered by a field

The block that lists entries and a type's own list (its template, ADR 0088)
gain **"Only entries where"**, up to three conditions that must all hold, and
**"Ordered by"** one of the type's fields, either way.

- A condition names a field of the listed type and compares it: **is**, **is
  not**, **is at least**, **is at most** (numbers and dates), **is filled
  in**, **is empty**. A short text, a choice, a yes-or-no, a number, a date or
  a link to entries ("projects of this client") can be compared; text without
  minding case or accents. The value is chosen as the kind is written: a
  choice from its list, yes or no, a day, a number.
- A list can be ordered by a short text, a number, a date or a choice; those
  without a value come last whichever way it runs, and those that hold the
  same keep the type's own order.
- A type's list kept so keeps only those entries on its pages, its categories
  and its tags; **every entry keeps its own page**, its place in the feed and
  in the sitemap. Ordered so, the same order is its "previous and next".
- In another language, a list keeps and orders by what the main entry holds,
  so "Concerts" finds the same entries whatever the choice is called there.
- A condition or an order the type can no longer answer (its field removed or
  changed to another kind) is left out rather than emptying the list.
- ~~"Today" as a value is not offered yet: a list that changes by itself each
  day needs the site to draw it again each day, which is a step of its own.~~
  *Built: amended 2026-12-22, below.*

The site draws these lists from the entries it already holds when it builds
(ADR 0099), with the core's `queryEntries`. A block kept or ordered by a field
is drawn again when any entry of its type is published, since any may come
first.

**The table of field values.** For the public API and MCP, and to know
whether a value is taken (d1), the database keeps a table, `entry_values`:
one row for each value a published entry holds in a field a list can use
(type, entry, field, text folded as the search folds it, number), indexed by
type and field on SQLite, PostgreSQL and MySQL alike. It is written when an
entry is published, cleared when it is deleted, and made again for a type
whose fields change, after a backup is put back, and by the schema step that
brings it (version 9). It is derived, so it is never in a backup. The API
takes `where=price:from:10;kind:is:Talk` and `order=-price` on
`GET /api/v1/types/{type}/entries`; MCP's `list_entries` takes the same. The
public API's answer and the site's lists are held to the same result by the
tests.

## For AI agents and programs

- A type in a content file or through the API carries its fields' rules,
  groups and its list's `where` and `order`, as `docs/content-schema.json`
  says.
- Publishing an entry that breaks its rules is answered `422` with `fields`:
  read each issue's `path` and `rule`, fix the draft and publish again.
- `list_entries` with `where` and `order` finds what an agent needs without
  reading every entry.

## What this does not do

- No group inside a group, no formulas, no field computed from others.
- ~~No rule that compares two fields ("end after start"): later, if asked.~~
  Built: ADR 0154 d8 ("not before").
- ~~No "today" in a list's condition yet (d3).~~ *Built: amended
  2026-12-22.*
- The table of field values serves the API and uniqueness; the site's own
  build still reads the published entries it holds, as before.

## Amended 2026-12-22: "today" in a list's condition

The final check before beta 1 found "today" missing (`uhlaka-private`,
`decisions/final-check-2026-12-21.md`); a list of the events still to come
is what a WordPress site gets from its events plugin. Built at David's word,
2026-12-22 ("continua", to the recommendation to build it before beta 1).

- **a1.** A date condition takes the value `today` (the admin's **Today**
  beside the day; the public API's `where=day:from:today`; MCP the same).
  It is the site's day when the list is drawn, in the owner's time zone
  (the statistics' zone, ADR 0053 d3; UTC until it is known). On a field
  that is not a date it is only a word.
- **a2.** A page that shows such a list carries the day in its inputs
  (ADR 0099 d3), so only those pages are drawn again when it changes; a
  type's list kept so changes when the entries it keeps change.
- **a3.** The site's clock (ADR 0039 d2) notes the site's day; when it has
  changed and anything published keeps a list by `today` (a page, a
  section, a type's list or its templates), it says the site has changed,
  once, and the build draws those pages again. A static export shows the
  day it was exported, as it does for everything that changes by the clock
  (ADR 0039, ADR 0086).

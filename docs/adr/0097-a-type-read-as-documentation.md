# ADR 0097 — A type read as documentation: its guides beside, in an order you choose

- **Status:** Accepted (David, 2026-12-01, through Liviu: "da, il ai", to the proposal of a "Documentation" template in the program that any site may pick). Asked by Liviu, 2026-12-01: the guides on uhlaka.org should be laid out as the documentation on zveltio.com.
- **Date:** 2026-12-01
- **Builds on:** ADR 0010 and 0015 (content types), ADR 0035 (layouts), ADR 0085 d7 (an entry's extras: contents, previous and next), ADR 0088 (templates), ADR 0090 (ready-made templates)
- **Sketches:** [`docs/adr/0097/`](0097/): `before.jpg`, a guide on uhlaka.org as it is drawn today; `after-light.png`, `after-dark.png` and `after-phone.png`, the same guide as built here; `list-light.png`, the list in sections.

uhlaka.org keeps its guides as a content type, as any site would keep a
manual, a help centre or a knowledge base. Drawn today, the type reads as a
blog: its list is ten cards a page, in alphabetical order; a guide is a post,
its title large and centred, with no way to the other guides but back to the
list. A reader of documentation wants what every documentation site gives
(WordPress has plugins for it): the guides in their sections down one side,
the one being read marked, the text wide beside them, what the page holds,
and the next guide at the end.

The program has most of the parts: a contents list from an entry's headings,
previous and next, a sidebar a layout can hold, a search field. Three are
missing: an order the owner chooses, the guides grouped by section beside an
entry, and a list that reads as a table of contents.

## Decisions

### d1. An undated type's entries in an order the owner chooses

An entry of a type without dates may carry an **order**, a whole number
(`order`, 0 to 9999), set in the entry's settings under "Order". The type's
entries are listed by it, smallest first; those without one come after, by
title, as before. The categories follow their entries: a category stands where
its first entry stands. A dated type keeps its dates; its entries ignore an
order.

So the sections of a manual are ordered by numbering the guides, and nothing
else needs a place to set an order of its own.

### d2. The list look **In sections**

The list of a type gains a look, **In sections** (`list.look: "sections"`): its
categories in order, each a heading with its entries' titles and their
excerpts under it, all on one page with no numbered pages. Entries without a
category come first, under no heading. A category's own page shows that
category the same way.

### d3. The entry extra **The type's entries beside it**

An entry's extras (ADR 0085 d7) gain **The type's entries beside it, in
sections** (`entry.nav`). On a wide screen the entry is drawn in three columns:

- on the left, the type's entries grouped as in d2, the one being read marked
  (`aria-current="page"`), with a search field above them while the site is
  served (a static host answers no search, ADR 0044); this column stays in
  view as the page scrolls;
- in the middle, the entry, as wide as the style's content width;
- on the right, its contents (when the contents extra is on), staying in view.

On a screen narrower than that, the contents go back above the text and the
guides go under it, after previous and next. All of it is HTML and CSS, with
no script. It is drawn inside the type's layout, so a layout with a sidebar of
its own is not the one to pick for such a type; the template says so.

### d4. The ready-made templates **Sections** and **Three columns**

Design → Templates offers a ready-made list template **Sections** (d2) and a
ready-made entry template **Three columns**: the entries beside, the contents,
previous and next, no picture and no author's box. A beginner turns a type
into a manual with two clicks. They are named by how they look, not by what
the type holds (ADR 0090 d4): a help centre, a course's notes and a recipe
book may each want them.

### d5. Not now

- A **block** that draws a type's guides anywhere (a page, a layout's
  sidebar). The extra of d3 covers the documentation; a block waits for a site
  that needs it elsewhere.
- **Search limited to one type.** The field searches the whole site, as the
  Search block does.
- A **theme** of its own for documentation: the look stays the style's.

## Consequences

- uhlaka.org's guides use both ready-made templates; its build gives each
  guide an order from its section and its file's number, so the order of
  `docs/` in `uhlaka-website` is the order on the site.
- The content file's entry gains `order`; the type's `list.look` gains
  `sections` and its `entry` gains `nav`.
- User documentation: the Templates guide (the look, the extra, the two
  ready-made templates) and the Content types guide (Order).

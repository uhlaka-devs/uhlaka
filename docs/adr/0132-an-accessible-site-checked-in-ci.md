# ADR 0132 — What the site draws is accessible, and CI checks it

- **Status:** Proposed
- **Date:** 2026-12-11
- **Asked by:** ADR 0131 d2 ("An accessibility check of what the site draws,
  WCAG 2.1 AA, in CI"), step 2 of the plan of 2026-12-11 (David: "continua
  cu toate").
- **Builds on:** ADR 0074 (dark mode and the check of contrast), ADR 0083
  (palettes), ADR 0107 (pop-ups, tabs, carousels), ADR 0121 (styles),
  ADR 0124 (the check before beta)

## Context

The European Accessibility Act applies to online shops sold to consumers in
the EU since 2025-06-28 (micro enterprises are exempt); its technical
standard, EN 301 549, takes WCAG 2.1 AA for the web. A shop made with
Uhlaka should meet it without its owner knowing the words.

Today only colour is checked: a style's palettes against 4.5:1 (ADR 0074
d5). Nothing in `e2e/` or `test/` looks at the rest of what a visitor gets:
names of buttons and fields, headings, landmarks, the keyboard, focus, the
language of a page, a pop-up that keeps the focus, a page at 320 pixels. A
first run of axe-core on the sample site found nothing, but the sample has
no shop, no account and only one form; the parts most likely to fail are
the ones it does not draw.

What the program draws is the program's to get right. What the owner writes
(a picture without its words, a heading level skipped, a colour of their
own) is theirs; the program can only point it out.

## Decisions

### d1. A check in CI, on everything the site draws

A browser test, `e2e/accessibility.cjs`, run in the CI `check` job beside
the others. It builds one site that holds every block of the content
schema, the shop with a product with variants, a coupon and a download,
visitor accounts, comments and a conversation, every kind of form field, a
pop-up, tabs and a carousel, and visits as a visitor:

- every page kind: the pages, a type's list and an entry, a category,
  search with and without results, the page not found, the cart empty and
  full, checkout and its errors, the order received, sign in, register, a
  lost password, My account and its parts, a form and its errors;
- in each of the three ready-made styles (Blueprint, Studio, Plain), in
  light and in dark, wide and at 320 pixels wide.

Each visit runs **axe-core** (MPL-2.0, a test tool only, never shipped to
sites) with the rules of WCAG 2.0 and 2.1 A and AA. **Any finding fails the
build**, whatever its weight; there is no list of findings let through. A
rule that is wrong about Uhlaka may be turned off only in the test, with a
line saying why.

### d2. What a machine cannot find, checked by the test itself

axe-core finds about a third of what WCAG asks. The same test also checks,
by pressing keys as a visitor does:

- the first Tab reaches "Skip to content", and it goes to the page's main;
- every link, button and field is reached by Tab, in the order it is read,
  and shows where the focus is (2.4.7);
- the menu on a phone, a pop-up, the search and the cart panel open and
  close from the keyboard, keep the focus inside while open, close on
  Escape and give the focus back (2.1.2);
- tabs and a carousel move with the arrow keys and a carousel stops when
  asked (2.2.2);
- a form's errors are said to a screen reader and the focus goes to the
  first one (3.3.1);
- nothing moves for a visitor who asked their device for less motion;
- at 320 pixels and at 200 % text nothing needs a sideways scroll (1.4.10,
  1.4.4).

### d3. The fixes are made in the same piece of work

What d1 and d2 find in the program is fixed before this ADR's code merges,
in the site's markup and in the three styles. A style (or a palette an owner
makes) is still held to 4.5:1 by ADR 0074 d5; d1 adds the 3:1 of borders of
fields and of focus.

### d4. What the owner writes is pointed out, never refused

The admin's **Site check** gains an "Accessibility" part listing, by page:
a picture without words (unless marked as decoration), a heading level
skipped or a page without a first heading, a link or button whose text is
only "here" or "click", a video without captions marked, and a colour the
owner chose for a block below 4.5:1. The editor shows the same beside the
block. Publishing is never stopped for it.

### d5. An accessibility statement, ready-made

The Act asks a shop to say how it meets the requirements. Settings offer a
ready-made page "Accessibility" with what the program meets (from this
ADR), a place for what the owner knows does not, and how to write to them;
the owner edits and publishes it like any page. It is offered, not made
alone.

### d6. The admin

The admin is checked by the same tool, with the same rules, in its main
screens (pages, the editor, media, settings, orders), but a finding there
is reported, not failing, until beta 1; before beta 1 they reach zero
(ADR 0131 d4).

## Not yet

Everything above is to be built in this piece of work.

## Consequences

- A change to the markup of a block, a style or a page of the shop fails CI
  if it makes the site harder to use with a keyboard or a screen reader.
- The CI job installs `axe-core` with Playwright, as it does Playwright; it
  is not a dependency of the program.
- The guides gain "An accessible site" (what Uhlaka does, what the owner
  does, the statement), and `AGENTS.md` the rules for agents.

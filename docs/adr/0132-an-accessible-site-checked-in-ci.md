# ADR 0132 — What the site draws is accessible, and CI checks it

- **Status:** Accepted (David, 2026-12-11: "da", to the four choices as
  proposed: everything the site draws checked in CI and any finding fails;
  the owner warned, never stopped; a ready-made statement offered; the
  admin reported until beta 1)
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

- the first Tab reaches "Skip to content", seen once it has the focus, and
  it takes the focus to the page's main part (2.4.1);
- every place Tab reaches on a page with every block shows where the focus
  is (2.4.7);
- a pop-up opens from the keyboard, takes the focus, closes on Escape and
  gives the focus back to its button (2.1.1, 2.1.2); it is the browser's own
  popover, not a modal, so the focus is not held inside it;
- the menu on a phone opens and closes from the keyboard (its button is a
  checkbox, so the menu works without a script);
- a carousel is reached by Tab, is named by its title, moves with the arrow
  keys and never by itself (2.1.1, 2.2.2);
- a form's errors are said where the browser checks them, and a form the
  server refuses comes back to its page with the words of the failure, never
  to a bare page without a title or a language (3.3.1);
- nothing moves for a visitor who asked their device for less motion (2.3.3
  is AAA, but the program already promised it, ADR 0085 d8);
- at 320 pixels wide no page needs a sideways scroll (1.4.10).

The colour check of d1 is read with less motion asked for, so a block caught
half-way through appearing is not taken for a colour of the site.

### d3. The fixes are made in the same piece of work

What d1 and d2 found in the program is fixed before this ADR's code merges:

- **Skip to content**, the first link of every page, to `<main id="main">`.
- **Every page has a first heading.** A hero's title is it; a page without
  one is given its title as a heading only screen readers say, so a page
  started from "About us" (whose first heading is a level 2) is still named.
- **A carousel** is in the keyboard's order, named by its title ("Slides"
  without one), and shows the focus, on itself and on its dots.
- **A date field** shows the focus like the other fields.
- **A field's edge** is drawn in the style's muted colour, which ADR 0074 d5
  already holds to 4.5:1, instead of the border colour (about 1.2:1 in the
  three styles): WCAG 1.4.11 asks 3:1 to find a field. The same for the
  search boxes and a review's stars.
- **A header that gets smaller** as the page scrolls does so only where less
  motion is not asked for; over a hero, it still fills in with its colour,
  so it can be read.
- **A form refused on a site with no address yet** goes back to its page
  with the words of the failure, where the browser came from, instead of a
  page of plain text with no title or language.

A style (or a palette an owner makes) is still held to 4.5:1 by ADR 0074 d5.

### d4. What the owner writes is pointed out, never refused

The admin's **Site check** ("Check the site" under Pages) gains an
"Accessibility" part listing, by page: a heading level skipped, a link
whose words are only "here", "click here", "read more" and the like (in the
six interface languages), a link with no words at all, and a block whose own
colours read under 4.5:1 (its text on its background, its buttons' words on
their colour, in each scheme). A picture without words was already listed.
The command line's export says the same, as warnings. Publishing is never
stopped for it. What no machine can tell (captions of a video, a document
that should also be words on the page, a colour carrying the meaning alone)
is said in the guide.

### d5. An accessibility statement, ready-made

The Act asks a shop to say how it meets the requirements. A new page may
start from "Accessibility statement", and the Site check offers "Start an
accessibility statement" while the site has none. The page holds what the
program does (from this ADR), the standard it aims at, a place for what the
owner knows is not accessible yet, and the contact details with the form. Its
words may be published as they are (the check of example words lets them
by); the owner edits and publishes it like any page, and links it in the
footer. It is offered, never made alone.

### d6. The admin

The admin is checked by the same tool, with the same rules, in its main
screens (pages, the editor, media, settings, orders), but a finding there
is reported, not failing, until beta 1; before beta 1 they reach zero
(ADR 0131 d4).

Done before beta 1: the admin reached zero findings, and the check now
fails on any, as the site's does. It reads every screen the menu reaches
(a list's first item open too), and the editor with each of its first
blocks chosen, in light on a wide screen and in dark on a phone.

## Not yet

Everything above is to be built in this piece of work.

## Consequences

- A change to the markup of a block, a style or a page of the shop fails CI
  if it makes the site harder to use with a keyboard or a screen reader.
- The CI job installs `axe-core` with Playwright, as it does Playwright; it
  is not a dependency of the program.
- The guides gain "An accessible site" (what Uhlaka does, what the owner
  does, the statement), and `AGENTS.md` the rules for agents.

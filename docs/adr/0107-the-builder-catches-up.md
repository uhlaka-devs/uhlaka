# ADR 0107 — The builder catches up: ready-made parts, more blocks, the phone, pop-ups, and four more

- **Status:** Accepted (David, 2026-12-04: "aprob tot" on the eight
  additions, then "ai acordul meu" on this ADR as written)
- **Date:** 2026-12-04
- **Asked by:** David, 2026-12-04 ("constructorul nostru este la fel de avansat
  ca elementor de exemplu? ar mai trebui sa adaugam ceva?")
- **Builds on:** ADR 0003 (the editor on the real page), ADR 0017 and 0047
  (blocks), ADR 0039 (the site's clock), ADR 0033 (sections), ADR 0035 (who decides what), ADR 0049
  (forms), ADR 0064 (who sees a page), ADR 0073 (Add a block), ADR 0085
  (everything a theme offers), ADR 0086 d7 (what a static host will not do),
  ADR 0090 (ready-made templates), ADR 0102 (webhooks)
- **Changes:** ADR 0017 d2 and ADR 0085 d8 ("without script"), for the
  countdown, the pop-ups and a form in steps, which cannot work without one
  (d2, d4, d5)

David asked whether the builder is as advanced as Elementor. It is not as free,
on purpose: Uhlaka's rule is that a beginner builds a site touching only pages,
and that every choice is a closed list (ADR 0085 d1). As a core it compares
well (about 40 blocks, groups with columns, backgrounds, overlays, gradients,
motion, hidden on a phone, reusable sections, layouts, templates, undo,
versions, the check before publishing), and in places it does more (the
editor is the real page, the public site runs no script, translation is by
field, the shop and forms are native).

The comparison found eight gaps worth closing. David approved all eight. They
come in two stages, in the order of what a beginner gains:

| Stage | # | What | Elementor's name for it |
| --- | --- | --- | --- |
| 1 | d1 | Ready-made sections and pages to start from | Templates, Kits |
| 1 | d2 | Six more blocks | Tabs, Accordion, Icon Box / Icon List, Carousel, Counter, Countdown, Divider / Spacer |
| 1 | d3 | A few values for the phone | Responsive controls |
| 1 | d4 | Pop-ups | Popup Builder (Pro) |
| 2 | d5 | Stronger forms | Form widget actions, steps, conditions (Pro) |
| 2 | d6 | Who sees a block, and when | Display Conditions (Pro) |
| 2 | d7 | An entry's fields inside ordinary blocks | Dynamic Tags (Pro) |
| 2 | d8 | The page's tree, a style copied, a block kept for later | Navigator, Paste Style, Saved Templates |

What stays out, and why, is at the end ("Not doing").

## Decisions

### Stage 1

### d1. Ready-made parts to start from

**"Add a block" gains a second tab, Ready-made.** Next to the blocks (ADR
0073), it lists parts of a page made of blocks that already work together:
a top of a page (a hero with two buttons; a hero beside a picture), about us
(a picture and text in two columns), services (three and four with icons),
prices, a team, testimonials, questions and answers, a call to action, a
contact band (text, address and the form). Each is shown with a small picture
of how it looks in the site's own style, in groups in the order a page is built,
with the same search as the blocks.

**A new page can start from a ready-made page.** Beside the title and the
layout (ADR 0035 d4), "Start from" offers: Empty (as now, the default), Home,
About, Services, Contact, and a landing page (which also picks the Landing page
layout). Each is a few ready-made parts in order.

**Inserting copies; nothing follows afterwards.** As with ready-made
templates (ADR 0090 d2), the blocks become the page's own, to change freely.
What is the same on many pages and must stay the same is a section (ADR 0033),
and the Ready-made tab says so in one line.

**Words, pictures, look.** The words are placeholders in the admin's
language, from the language packs, written as an example a person replaces
("Say in one sentence what you do"). Pictures are left empty: the editor shows
"Choose a picture" and the site leaves an empty picture out (as ADR 0017 d2).
They carry no colour, typeface or size of their own: they use the theme's
tokens and its block variants, so they look right under every style. Unlike
templates (ADR 0090 d4), they are named by what they hold, because that is
what a person looks for ("Prices", "Team").

**Where they come from.** The program's are data in the core
(`src/core/patterns.ts`), each a tree of blocks that passes the same cleaning
as a page. An extension may bring its own for its blocks (as ADR 0090 d5). A
person's own come in d8. A test holds that each one is valid, uses only known
blocks, and draws in every shipped style.

*Why not whole-site kits now:* a site already starts from a kind of site
(ADR 0087), a ready-made style and its templates. Ready-made pages cover the
rest of what a kit gives, without a second way to set up a site.

**Added with David, 2026-12-04: a new site starts with sample pages, or
empty.** Asked by David ("oare nu puteam pune in installer o optiune de
instalare sample pages?", then "da, hai sa facem asa", in the manner of
SvelteKit's `sv create`, which offers a demo or a minimal project). *Not in
this ADR as first accepted; confirmed by David on: (to be confirmed).*

- **The choice.** Where a new site is made, the person chooses how it
  starts: **with sample pages** (the default) or **empty**. The installer in
  steps (ADR 0048) asks it for a server and for Docker; on one's own computer
  `uhlaka` asks it in the terminal when it makes the site. For scripts,
  `--start=sample|empty` on `uhlaka` and `uhlaka init`, `UHLAKA_START` for
  Docker and the platforms, and `--start=` on `install.sh`. Nobody there to
  answer means sample pages.
- **What the sample pages are.** The ready-made pages of this decision, in
  the site's style: Home, About, Services and Contact, in the menu, their
  buttons leading to Contact and About. They replace the fixed furniture
  workshop every new site had until now (it stays only for the program's own
  tests, as `--start=demo`). **Empty** is one home page with nothing on it.
- **Drafts, not published.** The sample pages carry the same example words
  as the ready-made parts, and a page with example words is not published
  (David, 2026-12-04). So they are made as drafts: visitors never see "Say in
  one sentence what you do", and the person publishes each page once it says
  their own words. *(Recommended; David's answer: to be confirmed.)*
- **In the site's language.** The pages are written in English when the
  site is made, before anyone has chosen a language. When the first page
  (ADR 0048 d4) sets another language, the sample pages are written again in
  it, from the language pack's words, as long as nobody has changed them
  (and none was published); a page someone changed is left as it is.

### d2. Six more blocks

Each is added in `BLOCKS` in one place, drawn in `src/blocks/`, offered in
its group of Add a block (ADR 0073 d1), and works in every language.

| Block | Group | What it holds | On the site |
| --- | --- | --- | --- |
| **Tabs** | Layout | Up to 8 items, each a title and blocks (each item is a group, ADR 0085 d4). A choice: **tabs** (the titles in a row) or **one under another** (an accordion), and whether the first starts open | The browser's `details` elements, one open at a time by their shared `name`. On a wide screen, "tabs" draws the titles in a row where the browser can; elsewhere, and always on a phone, they show one under another. No script |
| **Features** | Text | Up to 12 items: an icon, a title, a line of text, a link. A choice: **in columns** (2, 3 or 4) or **a list** | Plain HTML. The icons are a closed set of about 60, drawn from the Lucide set the admin already uses (ISC licence, ADR 0084 d7), copied into the page as SVG; nothing loaded from elsewhere |
| **Numbers** | Text | Up to 6 items: a number, what goes before and after it ("+", "%", "€"), a label | Plain HTML, the number in words a reader and a search engine see. Counting up as it comes into view uses CSS (`@property` and a view timeline), like the motion of ADR 0085 d8; a browser without them, or a visitor who asked for less motion, shows the number at once |
| **Countdown** | Text | A date and time (in the site's time zone, ADR 0039), a line above it, and what happens at the end: hide the block, or show a line of text | The end date written in words ("until 12 December, 18:00") is always there; a small script turns it into the days, hours and minutes left. Without the script the words stay, which is correct |
| **Divider** | Layout | A choice: a line, or only space; its size from the theme's space tokens | Plain HTML and CSS |
| **Carousel** is not a block | | A choice of **how it is shown** on Gallery, Testimonials and the entries list (ADR 0011): as now, or **one by one, sliding** | CSS scroll snapping: swiped on a phone, scrolled on a wide screen; arrows and dots where the browser draws them by CSS (`::scroll-button`, `::scroll-marker`). No script, no autoplay (it moves only when the visitor moves it) |

*Why a carousel is a way of showing and not a block:* what slides is already
a gallery, testimonials or products. A choice on those keeps one place to
write them, and a site that changes its mind changes one setting.

*Why tabs hold blocks:* a tab of only text is rarely enough (a table, a
picture, a button). Each item is a group, so a beginner drops blocks into a
box, as with columns.

**The one script.** Only the countdown, the pop-ups (d4) and a form in steps
(d5) cannot work without a script. They share one small script of the site's own
(`/assets/site.js`, beside the dark-mode switch's), written in the program,
loaded only by a page that holds one of them, never from another address.
A page that holds none of them has no script, as today.

### d3. A few values for the phone

A block's style (ADR 0003 d4) may give a **second value for a phone** to
these properties only: the room above and below it, the room at its sides,
the space between what it holds, the size of its text, and its alignment
(`paddingBlock`, `paddingInline`, `marginBlock`, `gap`, `fontSize`,
`textAlign`). The values come from the same tokens, and a value of one's own
is marked as everywhere else. They are kept apart in the block's style
(`style.phone`), and drawn as CSS under the one phone width the site has
(48rem, ADR 0085 d4).

**Chosen where the phone is shown.** When the editor shows the page as a
phone (the device switch at the top), those six rows of the style panel edit
the phone's value, each with a small phone mark and "Same as wide screen" to
remove it. On a wide screen they edit the wide value, as now. Nothing else
changes in the panel.

*Why only a phone, and only six:* one width where a site changes is easier to
understand than three, and the menu already changes there. The six are what
people change on a phone; everything else either already adapts (columns, the
headings, ADR 0085 d5) or can be hidden (`hideOn`). A tablet shows the wide
values, as now.

### d4. Pop-ups

**A pop-up is a section** (ADR 0033), written in the builder like any other,
translated by field. In Sections, a section may be **shown as a pop-up**,
with these choices, each a closed list:

| Choice | Values |
| --- | --- |
| Where | every page; pages in a chosen layout; chosen pages |
| When | on arrival, after 0, 5 or 15 seconds; after half the page is scrolled; when the pointer leaves for the browser's bar (a wide screen only); only when a button asks for it |
| How often | once each visit; once, then again after 7 or 30 days; every time |
| How it looks | a box in the middle; a bar at the bottom; a panel at the side |

**A button may open one.** A link in Buttons, a hero or the menu can lead to
a pop-up by its name. That uses the browser's popover (`popovertarget`) and
works without the script.

**Rules that hold for every pop-up.** At most one opens on its own on a page.
None opens on the cart, checkout, order or account pages (ADR 0065), or on a
page in the editor. It always has a close button and closes with Escape and
a click outside; the focus moves into it and back. A visitor who asked for
less motion sees it without animation. "How often" is remembered only on the
visitor's device (`localStorage`), never sent anywhere and never a cookie
(ADR 0053), and only once they have seen or closed it.

**Static export.** Pop-ups work on a static host: everything is in the page
and the script.

*Why a section and not a builder of its own:* the section already has
blocks, translation, versions and publishing. A pop-up only adds where, when
and how often.

### Stage 2

### d5. Stronger forms

What ADR 0049 left for later ("Not yet"), within its screen:

- **Steps.** A form may be split into steps by a "New step" row between its
  fields. The visitor sees one step at a time with "Next" and "Back" and
  where they are (step 2 of 3). Without the script it is one long form, still
  correct.
- **A field shown on a condition.** A field may be shown only when one
  earlier field has a value, or a chosen option, or is ticked. One condition
  per field, chosen from lists, never written. The server checks the same
  condition: a hidden field is not required and its value is dropped.
- **Files.** A field "a file": the kinds allowed from a closed list
  (pictures, PDF, documents), at most 10 MB a file and 3 files. Kept
  privately, not in the media library, linked from the message for the owner
  only, deleted with the message.
- **Where messages go,** by form: the owner (as now) and up to three more
  addresses.
- **After sending:** the form's thank-you words (as now), or go to a page of
  the site.
- **Outside actions** stay where they are: the `message.received` webhook
  (ADR 0102) and extensions. No list of mailing services in the program.

The consent stays on every form (ADR 0049 d2).

### d6. Who sees a block, and when

A block, and a whole section, may have **Who sees it** in its panel, under
"More settings":

- everyone (absent, as now);
- visitors who are signed in; visitors who are not;
- members of chosen levels (the same levels as pages, ADR 0064);
- in the main language only, or in one chosen language;
- between two dates (from, until, or both), in the site's time zone.

They are drawn by the server for each visitor: a block that should not be
seen is not in the HTML at all, not hidden by CSS. The page's HTML cache
keeps a copy for each kind of visitor a page asks about (everyone, signed in,
each level), and a date in the future is when the cached page expires.

**Static export.** Dates are decided when the site is exported; a block for
signed-in visitors or members is left out. The editor marks it as ADR 0086 d7
says, with one line why.

In the editor a block with a condition shows a small mark and the condition
in words ("Members: Premium"), and is drawn, so it can be edited.

### d7. An entry's fields inside ordinary blocks

On a type's own page (ADR 0015), and in a section shown in an entry (ADR 0085
d8), a field of a block may be **filled from the entry**: a hero's title from
the entry's title, its picture from a picture field, a button's address from a
link field, a text from a text field. The field's panel shows "From the
entry" with the type's fields that fit (only a picture field for a picture).
On every page, the same panel offers the site's own values (its name, phone,
address, e-mail), so a footer section or a contact band changes in one place.

It is kept as a name (`{ from: 'field:price' }`, `{ from: 'site:phone' }`),
never as a formula. An empty field leaves the block's part out, as an empty
picture does. A beginner never meets it: it is offered on a type's page and
under "More" everywhere else.

*Why not loops:* lists of entries are already the entries block and the
templates (ADR 0011, ADR 0088). This only puts one entry's values where a
person wants them.

### d8. The page's tree, a style copied, a block kept for later

- **The page's tree.** A panel beside the canvas lists the page's blocks as a
  tree, by their names and first words. A click selects one on the page,
  dragging moves it, including into and out of a group. It helps when a
  block sits inside a group inside columns and is hard to click.
- **Copy and paste.** A block, with what it holds, can be copied and pasted on
  the same page or another one. **Copy the style** and **Paste the style**
  move only the style; a property the other block does not take is skipped.
  The copy is kept by the admin in the browser, never on the server.
- **Kept for later.** A block or a group can be **kept as ready-made**, with a
  name. It shows in the Ready-made tab (d1) under "Mine", for every page of
  the site, and inserts as a copy. Changing it later does not change pages
  that used it; for that, the block says to make it a section instead.

## Not doing

These are what makes Elementor hard for a beginner. They are left out on
purpose (ADR 0085 d1), and a request for one is a new decision for David:

- CSS typed by hand on a block, or classes of one's own.
- Absolute positioning, layers, free placement.
- Breakpoints of one's own, or a third set of values for a tablet.
- Column widths typed by hand (the five proportions stay, ADR 0085 d4).
- Motion beyond appearing and hovering: parallax, following the pointer,
  sticky blocks, animated backgrounds.
- A header or footer built freely from blocks (the theme arranges them, ADR
  0006, ADR 0085 d3).
- Autoplaying carousels and pop-ups that cannot be closed.

## Consequences

- Six block types and a display choice on three more; the content schema,
  the contract test and the language packs follow (AGENTS.md).
- One small script on the site, loaded only where a countdown, a pop-up or a
  form in steps is. ADR 0017 d2 and ADR 0085 d8 ("no script") stay true for
  every other page.
- The style gains `phone`, a block gains `who`, a field value may be
  `{ from }`, a section gains `popup`. Each is absent on what exists today,
  so every site draws as before.
- The HTML cache varies by audience on pages that ask (d6).
- The user guides on uhlaka.org (`docs/en/`) gain a part for each decision,
  written with its code (CLAUDE.md, "documentation during implementation").

## Order of work

Stage 1 in the order d1, d2, d3, d4; then stage 2, d5 to d8. Each decision is
its own pull request with its guide, so each can be reviewed and merged
alone.

# ADR 0157 — A site written from its description: the owner says what they do, an AI proposes the whole site, and nothing is in it until they take it

- **Status:** Accepted (David's agreement, given through Elena on 2026-12-23:
  "ai acordul lui David pentru toate"). Asked for by Elena on 2026-12-22, with
  everything that leaves Uhlaka behind other site builders.
- **Date:** 2026-12-22
- **Builds on:** ADR 0027 (AI writing is an extension with the owner's own
  key; what it writes is a change to look at), ADR 0062 (questions the
  program asks extensions), ADR 0107 d1 (ready-made parts; a page with
  example words is not published), ADR 0123 (ready-made sites: how a whole
  site is taken)

Other site builders ask a new owner to describe the business and show a site
a minute later. Uhlaka has the pieces (parts, styles, palettes, ready-made
sites, an AI extension) but asks the owner to choose and to write. The six
ready-made sites help the businesses they were made for; a dog groomer, a
notary or a climbing club starts from sample pages.

What those builders make has two known faults. The site says things that are
not true: prices, opening hours, clients who praise a business that opened
yesterday. And the page is code or a layout the owner cannot easily change.
Uhlaka should have neither.

## Decided

- **d1. "Describe it" is a way to start, beside the ready-made sites.** On
  the first page it is a card among the others; the site is made empty and
  opens on Design → Ready-made sites, where **Describe your business** is the
  first thing. It is there later too, for a site that already has pages. It
  needs the AI writing extension and the owner's own key; without them the
  screen says so and leads to Extensions. Only the owner may use it.
- **d2. The program asks, an extension answers.** A new question,
  `site.draft`, in every format of extension. The program sends the
  description, the site's name and language, and closed lists: the parts, the
  styles, the palettes, the pictures it carries, the icons, the limits (6
  pages, 10 parts on a page, 12 items in a part). The answer is choices from
  those lists and plain words. **It holds no block, no HTML, no CSS and no
  address outside the site.** The program builds the pages from the same
  blocks a person uses, so everything in them is edited as usual.
- **d3. What only the owner knows is never made up.** A price, opening hours,
  a person's name, a phone number, an e-mail, a street or a city is kept only
  when the owner's own words hold it. This is checked by the program, not
  left to the model. Without it, the ready-made part stands there with its
  example words, and the check before publishing stops the page until they
  are replaced. What clients say is never written: no word of it is taken from
  the answer. Any other sentence with a number the owner did not say is kept
  and listed under **Please check**.
- **d4. Looked at before it is taken.** The draft is kept with the site, not
  in it: the owner looks at each page, reads what is left to fill in, asks for
  something different in words ("What should be different?", as often as they
  want), or throws it away. Writing takes a minute or two in the background;
  the page may be closed meanwhile.
- **d5. Taken the way a ready-made site is** (ADR 0123 d3): whole on a site
  with nothing of its own; otherwise only its style, or its pages beside the
  site's own after a backup. Every page is a draft. Nothing is published by
  the model (ADR 0027).
- **d6. The description goes to the service the owner chose**, and the screen
  says so before it is sent. Nothing else of the site is sent, besides its
  name and language and, when a change is asked for, the draft itself.

## What it does not do

- **Pictures are not generated.** The model chooses among the pictures the
  ready-made sites carry, only when one could be this business; otherwise the
  place is left for the owner's own.
- **No shop, bookings or content types.** It writes pages. Products and
  services to book come from the shop and the Bookings extension.
- **One language**, the site's. "Translate this page" does the others.
- **Agents that work over MCP** (ADR 0103) cannot yet change the menu, the
  style, the content types or the settings as drafts. That is a piece of its
  own, and the natural next one.

## Limits known

- The check of facts compares numbers and words. A number the owner said
  about one thing and the model wrote about another passes ("12 years" said,
  "12 bakers" written); so does an untrue sentence without a number. The
  owner reads the pages before publishing them, and the screen asks for it.
- The quality of the words depends on the model the owner chose.

## How it was built

Means, not direction. `src/core/sitedraft.ts` holds the parts, the cleaning
and the blocks; `src/site/site-draft.ts` asks, keeps (`meta`, `site-draft`: no
new table) and takes; `/api/site-draft` serves the screen
(`src/admin/DescribeSite.svelte`), whose preview is a frame without scripts.
The AI writing extension answers from version 1.8.0. The tests use an
extension that answers as a model would, with things a model should not say
(`test/fixtures/drafter`).

# ADR 0162 — "Ready to publish": every check of the site on one screen, each finding with its fix

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui David pentru toate" (you have David's agreement for all of them))
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: build what leaves Uhlaka behind its
  competition "si in plus peste competitie" (and beyond it). This screen is
  the third proposal of that comparison; the choices below are the
  proposal's.
- **Changes:** ADR 0029 and ADR 0044 (where the site check is, and what it
  reads), ADR 0132 d4 and d5 (where its Accessibility part is)
- **Builds on:** ADR 0032 d6 (untranslated words), ADR 0036 (redirects),
  ADR 0050 d5 (titles), ADR 0133 (the security screen), ADR 0107 d1 and
  ADR 0123 p2 (example words), ADR 0144 d1 (one change made everywhere)

The program already checks links, pictures, headings, colours, titles,
translations, redirects and security. But the site check was a button under
the list of pages, it read only what was published (so a new site, all drafts,
was answered with an error), and it named addresses the owner then had to
find and mend by hand. Security was a screen of its own.

## Decisions

### d1. One screen, "Ready to publish", first in Tools

For the owner and the editors. It replaces the check under the list of pages,
where a button now leads to it. What needs doing (visitors meet something
broken) comes first in each part, then what is worth a look. When nothing is
left, it says so. Nothing is stopped for a finding: publishing stays the
owner's choice, and the export still refuses only broken links.

### d2. The site is read as it would be with every draft published

So a new site is checked before anyone sees it. Reading publishes and writes
nothing. A page visitors are led to today that is still a draft is a finding
of its own, with **Publish** beside it. What is written and not published is
listed under the findings, each with **Publish**; there is no button that
publishes everything at once.

### d3. The checks are the ones the program has

The links, redirects, pictures, accessibility, search engines and languages
of the site check; the home page not published; pages that still hold example
words; the site closed to visitors; and, for the owner of a served site, the
security checks that are not good. No new rule is made here.

### d4. A fix beside each finding

- **Made from the list**, when one answer is enough: where a link leads
  (changed everywhere it is), what a picture shows (everywhere it has no
  words, and in the library), a title for search engines, a block's colours
  given back to the style, the home page shown to search engines again, a
  redirect led elsewhere or removed.
- **Opened where it is made**, for the rest: the page, on the block the
  finding is about when that is known, or the screen of the setting.

The first kind, except a title, is made in the draft and in what visitors see
alike, as replacing a picture everywhere is (ADR 0144 d1): visitors get the
repair at once, and nothing else that waits in the draft is published with it.
A title goes the way of the search engines' table (ADR 0077 d2): published at
once unless the page has other changes waiting. The settings and the
redirects are changed only by the owner.

## Asked of David, kept as built

The agreement was given for the whole, without a separate answer to these
two. Both can be changed later.

1. **d1:** the screen is the first in Tools, not higher in the menu.
2. **d4:** a repair is visible to visitors at once, not kept in the draft
   until the page is published.

## Not done here

- A button that publishes everything at once.
- Marking a picture as decoration, so it is not listed.
- The same list for agents, through the API and MCP.

## How it is built

- `src/site/readiness.ts`: `readiness` builds the site from the store with
  the drafts in the published copies' place (`asIfPublished`), runs
  `fullCheck` on it, and gives findings as values, never sentences;
  `applyFix` makes the fixes. `GET /api/check` and `POST /api/check/fix`.
- `Store.changeKept` makes one small change in every copy the site keeps;
  `replaceMedia` uses it too. The changes themselves are in the core:
  `relinkIn`, `describeIn`, `readableIn`.
- No schema step. A site of up to 500 pages and entries is read as the screen
  opens; a larger one when asked. At most 50 findings of a kind are listed.

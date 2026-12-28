# ADR 0168 — The languages in one button

- **Status:** Accepted (David, 2026-12-28: "perfect")
- **Date:** 2026-12-28
- **Asked by:** David, 2026-12-28, looking at uhlaka.org's header with its
  eight languages: the names in a row weigh the menu bar down, it should be a
  dropdown
- **Changes:** ADR 0071 d2 (how the switcher looks; what it does stays)

## Context

ADR 0024 d5 put the site's languages in the header, and ADR 0071 d2 kept
them in sight on a phone as short codes. Each language was its own link, by
its full name on a wide screen. With two languages that is light; with eight
(uhlaka.org since beta 1) the names take more room than the menu itself and
the header reads as a list of languages.

## Decisions

### d1. One button, and the list under it

The switcher is one small button in the header's tools: a globe and the code
of the page's language (EN, RO, PT-BR), with a small arrow. A click, a tap or
the keyboard opens the list of the site's languages under it, each by its
own name in its own language, the page's language in bold. It is the same on
a wide screen and on a phone, and the same with two languages or twenty.

It is a `<details>`, as the search and the menu's panels are, so it works
without script (ADR 0008). A screen reader hears "Languages: English" on the
button and each language's name in the list.

### d2. What ADR 0071 d2 keeps

The switcher stays outside the folded menu, in the header's row on a phone;
each link still leads through `/_/language` on a served site and remembers
the choice; an exported site's links still go straight to the page.

# ADR 0088 — Templates: how each content type looks, in Design

- **Status:** Accepted (David, 2026-11-29: "de ce apare blog in bara din stanga? nu am zis ca avem content types? blogul poate fi sau nu"; then "in tipuri de continut definim tipurile de continut si atat … modul de vizualizare, ce apare, unde apare, ar trebui sa fie in design … pentru fiecare tip de continut se stabileste un anumit layout … pleaca implicit cu unul dar sa poata fi modificat"; on the name "Șabloane" and the structure shown in the sketch: "da")
- **Date:** 2026-11-29
- **Replaces:** ADR 0085 d7's fifth part of Design, "Blog and pages", and the list's and entry's look kept in the style (`layout.list`, `layout.entry`)
- **Builds on:** ADR 0025 (no built-in blog), ADR 0010 and 0015 (content types and their page), ADR 0035 (who decides what), ADR 0082 (Design and Settings), ADR 0085 d7 and d8

Design had a fifth part named **Blog and pages**. It set how every list of
entries and every entry looked, whatever its type, and the page for a missing
address and the search results. The name said "blog" in a product with no
built-in blog (ADR 0025), and the owner read it as one. The choices were also
split: the look of a list in the style, what an entry shows in Content types.

## Decisions

### d1. A content type says what an entry holds, and only that

Content types keeps a type's name, address, dates, categories, feed,
comments, what it sells or is said to be to search engines, its fields and
its other languages. How its entries look is not set there; a link under the
fields, **How it looks: open the template**, leads to its template.

### d2. Design has Templates: one for each type the site has

Design gains **Templates** ("Șabloane"), after Layouts, in place of "Blog
and pages". It shows one template for each content type the site has, and
none for a type it has not: a site without a blog has no blog anywhere in
the admin. Each type starts with a ready-made template, the look it had
before, which the owner may change.

A template has two tabs:

| Tab | Choices | Kept in |
| --- | --- | --- |
| **The list** | its look (one under another, picture beside, a grid, boxes); what a card shows (picture, date and author, excerpt); the short excerpt; "Read more"; the shop's badge, for a type that sells | the type: `list.look`, `list.hide`, `list.excerpt`, `list.more`; the badge stays the style's (`layout.shop.badge`) |
| **The entry** | where its picture sits; reading time, the author's box, previous and next, sharing, contents; a section after each entry; the layout its pages are drawn in (ADR 0035); its own page of blocks (ADR 0015); a product's zoom and the bar that keeps "Add to cart" in view, for a type that sells | the type: `entry.cover`, the extras of ADR 0085 d7, `entry.section`, `layout`; the page as before; zoom and bar stay the style's |

Under the templates, **Pages of the site**: the section drawn on the page for
a missing address and under the search results (ADR 0085 d7), kept in the site
as before.

### d3. Why "Templates"

"Layout" already names how a page is arranged (ADR 0035): header, width,
sidebar. "Views" reads as "Vizualizări" in Romanian, which a beginner takes
for page views, and as a developer's word in English. "Șablon" is an
everyday Romanian word, and WordPress calls the same thing a template.

### d4. The look moves from the style to the type

The four list looks and the entry's picture stop being the style's and become
the type's, so a shop's products may sit in boxes while a blog stays one post
under another. The CSS for each look is written once, in the site's base
stylesheet, and chosen by the list's and the entry's own attributes
(`data-look`, `data-hide`, `data-excerpt`, `data-more`, `data-cover`); a style
no longer writes it. A style that still has `layout.list` or `layout.entry`
is told they are not a part of it. There are no sites made before, so nothing
is carried over.

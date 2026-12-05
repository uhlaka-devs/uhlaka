# ADR 0113 — The page's frame kept apart from each page, and joined when the page is served

- **Status:** Accepted (Elena, 2026-12-05: "il accepta")
- **Date:** 2026-12-05
- **Asked by:** Elena, 2026-12-05 ("referitor la reconstruirea la o
  schimbare globala, crezi ca aveam sau avem alte optiuni mai bune?", then
  "da" to writing this ADR and building it)
- **Builds on:** ADR 0099 (publishing that scales), ADR 0035 (layouts and
  their sections), ADR 0054 (languages), ADR 0064 d1 and ADR 0065 d4 (pages
  the runtime draws in the site's frame), ADR 0107 d4 (pop-ups), ADR 0111
  (the speed figures)
- **Changes:** ADR 0099 d3 (what every file is drawn from), d5 (the `ETag`
  of a page) and d9 (what is not drawn first)

ADR 0099 d3 put what every page is drawn in, its *frame*, into the inputs of
every file: the site's settings, theme, menus, layouts and the sections they
show. A change to any of them draws the whole site again, in the background.
Measured on 2026-12-05 (`bench/figures.json`), renaming the site takes 16 s at
20,000 articles and 190 s at 100,000; a new link in the menu, a new logo or a
word changed in the footer costs the same. Until it is done visitors see the
site as it was (ADR 0099 d2), so nothing breaks, but an owner who changes the
menu of a large site waits minutes to see it, and the server works for all of
them.

One more cost hides in the same place. A section of a layout that lists
entries (the latest articles in a sidebar, ADR 0035) is read by every page
drawn in that layout, so on such a site a new article draws every page
again, not about ten files (ADR 0099 d3).

WordPress pays nothing for a menu change because it draws every page when it
is asked for, and pays for that on every visit instead. Uhlaka keeps drawing
ahead (ADR 0099, "What we do not do"), but stops keeping the frame inside each
page.

## Decisions

### d1. A page is kept in two parts: its frame and its own part

The *frame* is everything a page shares with the other pages of its layout in
its language: the document's start and the head's shared lines (the icon, the
stylesheet, the scheme switch's script), the bar, the header with the menu,
the layout's top, side and bottom sections, the footer, and the pop-ups. It is
drawn once for each layout and language, and once for the frame the runtime
draws its own pages in (`404.html` today), and kept as a row of `built_files`
like any file (ADR 0099 d1), under a path visitors cannot ask for.

A page's *own part* is what only it holds: its head lines (title,
description, address, share picture, its languages, its data for search
engines, its own styles), what goes in `<main>`, and the few facts the frame
needs from it (d2). It is kept as the page's row, as now.

Pages, entries, lists, archives and a person's page are all kept this way.
Files that are not pages (feeds, the sitemap, `site.json`, the stylesheet,
each page's data) are kept whole, as now; each page's data already holds only
`<main>` (ADR 0057 d3), so it is not drawn again when the frame changes.

### d2. What differs from page to page in the frame is filled when the page is served

A few things in the frame depend on the page. Each is a marked place in the
frame, filled from the page's own part when the page is served:

- **Where the visitor is:** the menu's link to this page gets
  `aria-current="page"`, and the item holding it is marked as current. The
  frame notes where each menu link is when it is drawn, so this is a lookup,
  not a search through the page.
- **The page in the site's other languages:** the language switcher is drawn
  with the page's own part (it names the page's own translations) and put in
  its place.
- **Pop-ups:** each pop-up is drawn once in the frame; the page's own part
  says which of them it shows (ADR 0107 d4 chooses them by address and
  layout), and only those, and the header's links to them, are given.
- **The site's small script:** linked when the page's own part or the
  pop-ups it shows need it (ADR 0107 d2).
- **What the site's name and address put in a page's head:** the
  `· Site name` of a title, and the business named in its data for search
  engines (ADR 0030, ADR 0061 d2), are marks in the page's own part, filled
  from the frame, written for HTML or for JSON as each place needs. Renaming
  the site draws the frames, not the pages.
- **The site's address:** every whole address a page names (its canonical
  address, its languages for search engines, its share link, its data for
  search engines) is written with a mark for the site's address, filled from
  the frame the same way. Moving the site to its domain draws the frames,
  the feeds and the sitemap, not the pages.
- **Breadcrumbs:** a page's breadcrumbs are drawn with it, marked; the
  frame says whether the site shows them (ADR 0050 d4). Turning them on or
  off draws the frames, not the pages. Their data for search engines is in
  every page either way, as now.

Later per-page choices about the frame (a header "over the first block" on
one page, in the decision log's "later" list) are made the same way: a mark
in the frame, a fact in the page's own part.

### d3. Joining is joining strings, and the bytes are the same as before

The served page is the frame's pieces and the page's pieces put one after the
other: about a dozen strings, no parsing. A process keeps every frame in
memory (there are a few dozen at most: layouts × languages), so serving a
page reads one row, as now. A test draws the sample sites both ways and
requires the same bytes as a page drawn whole; the bench's page p95 and HTTP
figures (ADR 0111) are the gate that joining stays free.

The page's `ETag` (ADR 0099 d5) is the hash of the frame's hash and the
page's hash, so a browser or CDN that kept a page asks again after the frame
changed and gets the new one. The pages the runtime draws itself (accounts,
the shop, search, a page behind a password) still take their frame from
`404.html`, as before; it is drawn with the frames.

### d4. What draws what

This replaces the "every file" input of ADR 0099 d3.

- **A frame** is drawn from the program, the site's name, logo, icon,
  header, footer, menus, the layout, the sections it shows and what they
  read of the lists of entries, the pop-ups, the languages and the scheme
  switch. A change to one of these draws the frames: a few dozen files,
  within a second at any size of site, made live in one step (ADR 0099 d2).
- **A page's own part** is drawn from what ADR 0099 d3 names for it, without
  the frame, plus the few site-wide things that change what is inside
  `<main>` (d5). The site's name, its address and its breadcrumbs are not
  among them (d2), nor the theme's values.
- **A new article** draws what ADR 0099 d3 says, plus the frames whose
  sections list it, never every page.

### d5. What still draws every page

The theme is drawn into the stylesheet, not into the pages: a block's own
styles name the theme's values (`var(--…)`), so changing a colour, a font,
a space or a corner changes only the stylesheet and the frames. A page's own
part reads only which values and variants the theme has, whether it follows
the visitor's light or dark, and its widths (a picture's `sizes`, ADR 0005
d8).

Some changes reach inside every page, not around it. These still draw every
page's own part again, in the background, as today (ADR 0099 d2):

- a new program (it carries the language packs, so the words and the way
  each language writes a date, which are not settings);
- the site's main language: the main language has no prefix in its
  addresses and the others do (ADR 0054), so every address and every link
  between pages changes;
- a width of the theme (the pictures' `sizes`), a value or a variant added to
  or taken from the theme, and the light-or-dark switch turned on or off;
- an entry type's own page (its entries only).

The list is written once, in `buildSite`, beside the frame's, and
`BUILD_FORMAT` is raised when drawing changes in a way they do not say, as
now.

### d6. The static export and a host without Uhlaka get whole pages

The static export (ADR 0001 d9) and the upload to a static host (ADR 0086)
join every page when they write it, so their files are the same as today. A
runtime on Cloudflare Workers (stage 3 of ADR 0037 d4) keeps the frames and
the parts as Uhlaka's own server does and joins them in the Worker; a frame
is small enough to stay in each Worker's memory, so it fits a Worker's
limits without drawing anything there.

### d7. The bench measures a frame change, and a frame change is live at once

A build draws every frame first. When the pages' own inputs (d4, d5) are the
same as before and the frames are not, the frames are made live at once, as
ADR 0099 d9 does for a new article, while the build goes on to make sure no
page's own part changed. A change that also reaches inside the pages is made
live in one step, as before.

`bench/publish.ts` measures the site renamed (`siteRenamedMs`) and a link
added to the menu (`menuChangedMs`) until visitors see them, and the whole
site drawn again after a width of the theme (`wholeAgainMs`), which replaces
what `siteRenamedMs` measured before. The first two are gated like a
publication: seen within a second, at 20,000 on every pull request and at
100,000 every night. The figures are measured again and published with the
release (ADR 0111 d4).

Measured on 2026-12-05 on the build machine (4 cores, SQLite), 20,000
articles, `main` before this ADR and after it:

| | Before | After |
|---|---:|---:|
| The site renamed, until visitors see it | 23.4 s | 0.09 s |
| A link added to the menu, the same | 23.4 s | 0.12 s |
| The whole site drawn the first time | 21.6 s | 26.6 s |
| The whole site drawn again (a width of the theme) | 23.4 s | 29.5 s |
| A page served, p95 | 0.16 ms | 0.28–0.43 ms |
| Pages over HTTP, 32 at once, per second | 5,600–8,900 | 3,900–5,200 |

A page that is not in the server's memory costs about 25 µs more to serve:
its frame is joined to it. On the bench's small pages that is a third fewer
pages a second over HTTP on 20,000 articles; it stays far inside the limits
(a page in 20 ms, 99 in 100 over HTTP within 100 ms).

### d8. A page's data no longer carries its breadcrumbs

Each page's data (ADR 0057 d3) holds the HTML of its `<main>` without the
breadcrumbs: where the page is, is said by its path, and the site turns them
on or off without drawing its pages again (d2).

### d9. Visits are told in the order they came

Whether a visit is a visitor's first of the day (ADR 0053) depends on the
visits before it. They were worked out side by side, so a faster answer could
count a second page as the first; they are now worked out one after another.

## What we do not do

- **Draw the frame in the browser** (a script that fetches the menu, or
  frames of HTML). Pages stay whole HTML without script (ADR 0001, ADR 0008),
  and search engines read the menu in every page.
- **Edge Side Includes or another CDN's joining.** The page is joined by
  Uhlaka, so every host and every CDN gets the same whole page.
- **Draw a page when it is asked for** (ADR 0099, "What we do not do"): the
  frame and each part are still drawn ahead.
- **Change the editor.** The builder draws a whole page for its canvas, as
  now.

## What is left

- A CDN told to keep pages (`UHLAKA_CDN_SECONDS`, ADR 0099 d5) still holds
  each page until it asks again; telling it to forget every page after a
  frame change is the same extension ADR 0099 d5 leaves for later.
- The changes in d5 still draw every page. They come with a new program,
  which redraws every page anyway, or are rare; one that becomes common can
  move into the frame the way the site's name and address do in d2.

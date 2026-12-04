# ADR 0099 — Publishing that scales: only what changed is drawn, the site kept in the database

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02: "decizia o iau eu acum. implementam tot ceea ce este necesar." (the architecture recommendations, point 1 and the benchmark of point 9)
- **Builds on:** ADR 0001 d9 (the export), ADR 0042 (search), ADR 0044 (the site is served), ADR 0057 d3 (the site's data), ADR 0085 d6 (the site's own fonts)
- **Changes:** ADR 0044 (how the served site is built and kept), ADR 0042 (how search finds pages)

Until now the server built the whole published site in memory each time
anything visitors see changed: every page, list, archive, feed and file, in
every process that served it, while visitors waited for it. Measured on
2026-12-01 with articles of two paragraphs: 20,000 articles made 48,028 files,
took 9.8 s and 739 MB more memory, at every publication. Search read every
page's text from that memory too. WordPress renders a page when it is asked
for and keeps it; Statamic and Craft draw again only the pages an entry
touches. A news site of 20,000 articles is ordinary for WordPress, so this was
the one point of the architecture where WordPress was clearly better.

The target set on 2026-12-02 for beta: 100,000 entries on a server with 2 GB,
a publication seen within a second, a page from the cache served in under
20 ms (p95). Every pull request is checked on a site of 20,000 entries.

## Decisions

### d1. The built site is kept in the database, one row for each file

The served site is no longer a map in each process's memory. Each file is a
row of `built_files` in the site's own database (SQLite, Postgres or MySQL),
with its bytes, the hash of its bytes and what it was drawn from. Every
process serves from the same rows, so a second process does not build the
site again, and none holds it whole. A process keeps the files it served last
at hand, at most 32 MB of them.

The tables are not in a backup: they are drawn again from the content. A
restored site, or a new program, draws them whole.

### d2. A publication is a new generation, made live in one step

A build writes the files that changed as a new generation, which nobody reads
yet, then makes it the live one in one step. Until that step every visitor
gets the generation before, whole: never half of each. A build that ends
within a second is waited for, so whoever published sees the change at once;
one that takes longer, such as the whole site after a change of theme, is
built in the background while visitors are given the site as it was.

One process builds at a time, whichever it is: it takes the right in the
database, for a minute it renews as it goes, so one that stops while building
is replaced. The rows a generation replaced are forgotten at a later build,
once nobody can still be reading them.

A site that cannot be built (nothing published yet, a picture it does not
have) is served as no site, as it was before this ADR.

### d3. Each file is drawn again only when what it is drawn from changes

Every file is written with a short hash of its inputs, and is drawn again
only when they differ. The inputs are named once, in `buildSite`:

- **Every file:** the program (its version, or its sources when it runs from
  them), the site's settings, theme, menus, layouts and the sections they
  show. A change to one of these draws the whole site again, in the
  background (d2).
- **A page:** its blocks with their sections, the sizes of its pictures, and
  what it reads of the lists of entries: the first entries of a type for a
  block that lists the latest ones, the dates of a type for an archive.
- **An entry:** the entry as drawn (with its translation, author and
  comments), its type and the type's page, its neighbours when the type shows
  them, whether a product is in stock, and every entry of a type it is linked
  with (ADR 0052), since it shows them.
- **A list, an archive, a person's page:** the entries on that page of it and
  how many pages it has.
- **The sitemap, `robots.txt`, `site.json`, the stylesheet:** their own text,
  made each time (it is quick) and written only when it differs.

A new article draws its own page and data, the pages of the lists whose
entries moved, and the files that name every entry (the type's data, the
sitemap). An edit to an article's words draws about ten files. A file the
program forgets to name an input of would be left stale, so `BUILD_FORMAT`
in `export.ts` is raised when drawing changes in a way the inputs do not say.

The fonts the stylesheet declares (ADR 0085 d6) are chosen by the characters
of every page drawn since the last whole build: the set only grows between
two whole builds, which only adds a face a browser does not download unless a
page needs it.

The static export (ADR 0001 d9) and the upload to a static host (ADR 0086)
still draw everything, in memory, as before: they are for small sites.

### d4. Search uses the database's own index

What search finds is read from each page as it is drawn, and kept in
`search_docs`: FTS5 in SQLite, a `tsvector` with a GIN index in Postgres,
`FULLTEXT` in MySQL. Words are kept lower case and without accents, so
`paduri` finds `păduri` on all three, and a word finds the longer words it
begins. A title that holds the words ranks first. What search leaves out is
the same as before: pages behind a password, for members, hidden from search
engines, lists and old addresses. MySQL's index leaves out words shorter than
three letters; those are looked for in what it finds.

A file of the library (a picture, a document, a sound) is read from the
library when it is asked for, as documents already were (ADR 0046); the built
site only marks that something published shows it.

### d5. A CDN may keep the pages

Every page and file is sent with an `ETag`, the hash of its bytes; a browser
or a CDN that asks again with `If-None-Match` gets `304 Not Modified` and no
body. A file of the library is named by its bytes, so it is kept a year.
`UHLAKA_CDN_SECONDS` lets the operator say how long a CDN may keep a page
(`s-maxage`); it is 0 by default, so nothing changes for a site behind
Cloudflare until its operator decides. Telling Cloudflare to forget a page at
a publication will be an extension. A page with something for the visitor
signed in, for members, or behind a password is never kept by a cache.

### d6. Drawing itself is cheaper

Two costs that grew with the site went: a date formatter was made for every
date written (37% of the time on 5,000 articles), and the pages of a list
each worked out the address of every other page of it. A year's or a month's
archive is gathered once instead of copied for each entry.

### d7. The benchmark is a gate

`bench/publish.ts` makes a site of N articles (two paragraphs, a category, two
tags, a date) and measures the first build, one article changed, one added,
the site renamed, a page served and a search. CI runs it on 20,000 articles
for every pull request and fails past the limits written in it; a nightly run
measures 100,000. Each run writes `bench/results/latest.json` (the nightly one keeps
it as an artifact of the run), to be published on uhlaka.org with the rest of
point 9.

Measured on 2026-12-02, SQLite, one core of the build machine:

| Articles | Files | Whole build | One edited | One added | Page p95 | Search p95 |
|---:|---:|---:|---:|---:|---:|---:|
| 2,000 | 7,260 | 2.2 s | 0.22 s | 0.26 s | 0.1 ms | 4 ms |
| 20,000 | 54,024 | 18.7 s | 1.2 s | 2.8 s | 0.1 ms | 17 ms |

Before this ADR, 20,000 articles took 9.8 s at every publication, and every
visitor waited for it. The whole build is slower than that 9.8 s, because it
now writes each file to the database, but it only happens after a change to
the whole site, in the background.

### d8. A server keeps the entries it read, and reads again only those that changed

*Added 2026-12-02, on Liviu's ask to close the first wave first.*

The process that builds keeps each type's published entries between two
builds, with a hash of the text each was read from. A build still reads the
texts (0.2 s for 100,000 in SQLite), but an entry whose text is the same is
the same object as before, and nothing worked out of it is worked out again:
its key, its pictures, its excerpt, what its blocks read of the lists, its
byline and comments. The times the sitemap gives are read with the texts.
After a restart the first build reads everything once, as before.

### d9. What was just published is live before the lists it moves

The entries whose text changed since the last build (at most 50; more is an
import) are drawn first, after the site's pages, in every language. That
generation is made live at once; the rest (every list the entry moved, the
type's data, the sitemap) is drawn as the next generation and made live when
it is done. A visitor may see, for a few seconds on a large site, the new
article on the home page but not yet on page 40 of its category. Each file is
always whole.

It is not done when what every file is drawn in (the frame: settings, theme,
menus, layouts) changed with it, nor on a site that had nothing drawn yet:
those are made live in one step, as d2 says. The bench's `editMs` and `addMs`
are the time until visitors see the publication; `editAllMs` and `addAllMs`
until the last list is drawn.

### d10. A sitemap of more than 50,000 addresses is split

The sitemaps protocol allows 50,000 addresses in one file. A larger site's
`sitemap.xml` is an index of `sitemap-1.xml`, `sitemap-2.xml` and so on;
IndexNow reads them all. A part that did not change is not written again.

### d11. Memory is let go of as the build goes

A build collects what it drew and wrote every 10,000 files and once at the
end, instead of when the process next asks for memory. On 20,000 articles
this took the most a process held from 840 MB to 480 MB.

Measured on 2026-12-02, SQLite, the same machine:

| Articles | Edited, seen | Added, seen | Added, every list | Whole build | Search p95 | Most memory |
|---:|---:|---:|---:|---:|---:|---:|
| 20,000 | 0.15 s | 0.17 s | 2.9 s | 22 s | 23 ms | 480 MB |
| 100,000 | 0.81 s | 0.84 s | 26 s | 208 s | 104 ms | 1.56 GB |

Before d8–d11, 100,000 articles took 5.7 s for an edit and 28 s for a new
article, and the process held 2.5 GB. The nightly run now fails, as the pull
request one does, past the limits in `bench/publish.ts`: a publication seen
within a second, and at most 2,000 MB at 100,000.

## What we do not do

- **Draw a page when it is asked for, without keeping it.** Every page is
  drawn ahead and kept; a visitor never waits for a page to be drawn.
- **A JavaScript framework on the page.** Pages stay plain HTML (ADR 0001).
- **A second copy of the site in Valkey.** The database is shared by every
  process already; Valkey keeps what it kept before (ADR 0044 d4).

## What is left

- A build still reads the text of every published entry to see what changed
  (d8): 0.2 s of the 0.8 s at 100,000. Reading less needs the store to mark
  each change itself, on every database; it is not needed for the target.
- A new article on 100,000 moves about 14,000 list pages, drawn in the
  background in 26 s (d9). Lists numbered from the oldest entry would move
  none, but would change every address of a list page; not done.
- Search takes about 100 ms at 100,000 (p95), more than at 20,000, because
  the bench's words are in every article. A real site's words are rarer.
- `GET /api/check` (the site check in the admin) still builds the whole site
  in memory, as an export does; it runs only when the owner asks.

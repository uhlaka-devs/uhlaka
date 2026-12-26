# ADR 0123 — Ready-made sites: a whole site for a kind of business, in one click

- **Status:** Accepted (David, 2026-12-11: option A to all seven questions,
  "da, merge asa"; the languages: "acolo incearca sa puna limba originala.
  daca nu exista trece la engleza"). Asked by David on 2026-12-07.
- **Date:** 2026-12-07
- **Builds on:** ADR 0057 (a complete export: the content file), ADR 0082 d1
  (one style, ready-made styles), ADR 0090 (ready-made templates; d5, brought
  by extensions), ADR 0107 d1 (ready-made parts and pages; the sample pages a
  new site starts with), ADR 0114 (bookings), ADR 0121 (a style, not a theme)
- **Revisits:** ADR 0107 d1, "Why not whole-site kits now"

Someone who picks a WordPress theme is rarely after a theme. They want a site
that already looks like theirs: a restaurant with its menu and opening hours,
a clinic with its services and appointments, a lawyer's office. Uhlaka has
every piece of that (a style, ready-made parts and pages, templates, the
sample pages a new site starts with), but a person has to put them together.
ADR 0107 d1 left whole-site kits out, because ready-made pages covered most
of it; they do not cover the part a beginner notices first: "this already
looks like my kind of business".

## Decided

David chose A to every question below (2026-12-11). So:

- **d1. The name is "Ready-made sites"** ("Site-uri gata făcute"), like the
  ready-made styles, parts and templates. The proposal's word "starter site"
  below means the same thing; in a content file the part is called `ready`.
- **d2. Chosen when the site is made, and later in the admin.** The first
  page asks "What is your site for?" with a card for each, "Something else"
  (the sample pages) and "Empty"; Design → Ready-made sites lists them again.
  `uhlaka init --start=<name>` takes one from the command line.
- **d3. On a site with pages of its own it asks, and never replaces a page:**
  "Use only its style" (the site's style becomes a draft of its style) or
  "Add its pages too" (its pages as drafts beside the site's own, a page whose
  address is taken under another, links following it, the menu left alone).
  A backup is made first (`before-ready-site-…`, kept by hand). A site with
  nothing of its own yet (no page published, every page a sample page as it
  was made) takes it whole: the sample pages go, the site keeps its name and
  languages, and the ready-made site's style is published.
- **d4. Real words and real pictures**, written for the business, the pictures
  free of rights (CC0, from Wikimedia Commons), WebP, at most 400 KB a site,
  carried in the file. Pages and entries always come in as drafts.
- **d5. Six in the program** (`sites/`): restaurant or café, clinic,
  professional office, small shop, salon with bookings, portfolio. More come
  as extensions (p3).
- **d6. One that needs an extension says so and offers it**, never turns it
  on alone. Without it, what needs it (its types and blocks) is left out and
  the report says so; the rest works. The salon's booking page has a form
  asking for a time until Bookings is turned on.
- **d7. In the site's language, else English** (David). The words are carried
  in the file itself, under `ready.words` (English → each language), rather
  than in the interface's language packs: an extension's ready-made site then
  brings its own languages, as the program's do. The program's six are in all
  six interface languages (English, French, Spanish, Portuguese, Italian,
  Romanian); a test fails while any word lacks one.
  *Amended 2026-12-23:* German is a seventh language of every ready-made site,
  the program's six and the fourteen in the extensions; the test asks for it
  too.

### How it was built (2026-12-12)

Means, not direction, recorded so the code can be read against this:

- **An extension's sites and styles live in its manifest** as `sites` and
  `styles`, each carried whole (the packer reads the files the folder's
  manifest names, `"sites": ["sites/school.uhlaka.json"]`), so the package's
  signature covers them. p3's example `starters: [{ id, file }]` becomes
  that; the id is the file's own `ready.id`. A package may now be 14 MB (its
  code still at most 5 MB) to hold 8 MB of sites.
- **The check before publishing** stops a page that holds one of a ready-made
  site's example sentences, 40 characters or more, in any of its languages;
  shorter words ("Book a table") may be the owner's own and are not stopped.
- **The newsletter and booking bands** of p4 are a title, a line and a
  button, so they need no extension; the owner points the button at the
  sign-up or booking page.

## Proposal

### p1. A starter site is a content file

A **starter site** is a site for one kind of business, ready to be made
yours: a style (ADR 0121), its main pages with example words and pictures, the
menu, the header and footer, and where it fits, a form, a few entries (dishes,
services, products) and the templates of their types.

It is not a new kind of thing. It is a **content file** (`uhlaka.content/1`,
ADR 0057), the same file a site exports and `uhlaka import` takes, with a
small header saying what it is:

```json
{
  "format": "uhlaka.content/1",
  "starter": {
    "id": "restaurant",
    "name": "Restaurant",
    "line": "A menu by course, opening hours, a map and table bookings.",
    "picture": "media/restaurant-preview.webp",
    "needs": ["bookings"]
  },
  "settings": { … }, "style": { … }, "pages": [ … ], "forms": [ … ], "types": [ … ], "media": [ … ]
}
```

So it is cleaned on the way in like any import, can be made by exporting a
site built in the editor, read and written by an agent (`AGENTS.md`), and
tested by the program's tests like the ready-made parts are.

### p2. Applying one is one click, and copies

A starter site is applied like a ready-made template (ADR 0090 d2): what it
brings becomes the site's own, and nothing follows it afterwards. Its pages
come in as **drafts**, as the sample pages do (ADR 0107 d1), so example words
are never published by accident; the check before publishing already warns
of them.

### p3. Extensions may bring starter sites

As with ready-made templates (ADR 0090 d5), an extension may bring starter
sites in its package, listed in its manifest:

```json
{ "starters": [{ "id": "salon", "file": "starters/salon.uhlaka.json" }] }
```

Checked when the extension is installed: each file is a valid content file,
uses only known blocks (an extension's own blocks included), its pictures are
in the package, at most 6 starter sites and 8 MB in all. A starter site of an
extension can use that extension's types and blocks (a course site from an
LMS extension). Like everything an extension brings, it is data: no code
runs to apply it.

### p4. Small things around it

- **A style as a file, easier to find.** Downloading and uploading a style
  already exists (Design → Style → More settings → "Save or load a style
  file"). It moves up, next to the ready-made styles: "Download my style",
  "Use a style from a file". A starter site's style can be used alone, without
  its pages ("Use only its style").
- **Extensions may bring ready-made styles**, as a list of style files in the
  manifest (`"styles": ["styles/warm.json"]`), checked with the same parser as
  any style, shown among the ready-made styles with the extension's name.
- **More ready-made sections** in the Ready-made tab (ADR 0107 d1), which the
  starter sites need anyway and which any page can use: a hero over a
  picture; numbers (a band of figures); how it works (steps); logos of
  clients; latest posts; featured products; a menu by course (tabs of
  dishes and prices); opening hours and a map; an event with a countdown; a
  newsletter sign-up band (ADR 0115); a booking band (ADR 0114); a video with
  text beside it. Each in the site's style, tested in every shipped style.

## Decisions for David

Each has a recommendation; the questions are independent.

### q1. What do we call them?

- **A. "Ready-made sites"** ("Site-uri gata făcute"), like ready-made styles,
  parts and templates. *Recommended:* one word for every starting point in
  the admin, and a beginner reads it at once.
- B. "Starter sites" ("Site-uri de pornire"), the word other builders use.
- C. "Site templates": clashes with Uhlaka's templates (ADR 0088).

### q2. Where is one chosen?

- **A. When the site is made, and later in the admin.** The first page in
  the browser (ADR 0048 d4) asks "What is your site for?", with the starter
  sites as cards and "Something else" (today's sample pages) and "Empty". The
  same list is under Design → "Ready-made sites". *Recommended:* it is the
  moment a beginner decides, and the sample-or-empty choice already happens
  there (ADR 0107 d1).
- B. Only in the admin, after the site is made.
- C. Only on uhlaka.org, as files to download and import.

### q3. What happens on a site that already has pages?

- **A. It asks, and never replaces a page.** "Use only its style" or "Add
  its pages too": the style is replaced (after "Download my style", as ADR
  0082 d4 asks today), pages are added as drafts beside the site's own, a page
  at an address already taken comes in under another address, the menu is
  left alone. A backup is made first. *Recommended:* safe, and useful to try a
  look without losing anything.
- B. Only on a site with no pages of its own (a new site, or the sample pages
  untouched). Simplest; a person who changed their mind starts a new site.
- C. Replaces everything after a backup. Fast, but one click loses work.

### q4. Example words and pictures

- **A. Words written for the business, and real pictures.** "Trattoria del
  Ponte, fresh pasta since 1998", dishes with prices, a clinic's services.
  Pictures: free of rights (CC0), small (WebP, at most 400 KB per starter
  site), carried in the file. *Recommended:* a starter site sells itself by
  looking real; drafts and the check before publishing keep the example words
  off the live site.
- B. The placeholders of the ready-made parts ("Say in one sentence what you
  do") and empty pictures. Light, but every starter site looks the same.
- C. Words for the business, pictures left empty.

### q5. Which starter sites first, and where do they live?

- **A. Six in the program, more as extensions.** Restaurant or café; clinic
  (medical or dental); professional office (lawyer, accountant, consultant);
  small shop (with the shop); salon with bookings; portfolio (photographer,
  designer). Kept in the program's repository like the ready-made styles,
  about 2.5 MB in all. Others (an association, a school with courses, an
  event, a hotel) come later, from us or from anyone, as extensions.
  *Recommended:* covers the most asked-for kinds without making the program
  heavy.
- B. Twelve or more in the program from the start.
- C. None in the program: a catalogue on uhlaka.org, downloaded when chosen.
  Lighter, but needs the network and a service to keep running.

### q6. A starter site that needs an extension

The salon needs bookings (an extension, ADR 0114); a course site needs an LMS
extension.

- **A. It says what it needs and offers to turn it on.** "This site uses
  Bookings. Turn it on?" If the person says no, the blocks that need it are
  left out and the import's report says which. *Recommended:* nothing breaks
  and nothing is turned on behind the person's back.
- B. Only offer starter sites whose extensions are already on.
- C. Turn the extensions on by themselves.

### q7. In which languages?

- **A. English and Romanian from the start, the words in the language packs.**
  The example words are keyed like the ready-made parts' words (ADR 0107 d1,
  `admin.patterns.words.*`), so a language pack translates them and a site in
  that language gets them in it. *Recommended:* the same way the sample pages
  already work.
- B. English only until beta.

## What this does not change

- The style stays one per site (ADR 0121); a starter site brings a style, it
  does not add a second kind of look.
- Ready-made parts, pages and templates stay as they are; starter sites are
  made of them.
- The content file keeps its format: `starter` is one more optional field,
  ignored by an older program.

## Not part of this

- A public gallery where anyone uploads starter sites.
- Paid starter sites.
- A starter site that follows its author's updates after it is applied.

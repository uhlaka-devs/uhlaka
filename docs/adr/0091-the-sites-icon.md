# ADR 0091 — The site's icon: in the browser's tab and on a phone's home screen

- **Status:** Accepted (David, 2026-11-30, through Elena: "legat de adr0091 si 0092 raspunsul este da"). Asked by Elena, 2026-11-29, after a check of uhlaka.org found no favicon and no Apple touch icon: "faviconul … poate fi creat din ce exista".
- **Date:** 2026-11-29
- **Builds on:** ADR 0001 d3 (no request leaves the site), ADR 0050 (search engines and sharing: the site's picture for sharing), ADR 0080 d4 (the admin's own icon)

A site made with Uhlaka shows the browser's blank icon in its tab, and a
phone that adds it to its home screen draws a letter or a screenshot. The
admin has its own icon since ADR 0080 d4; the owner's site has none, and no
way to have one. Search engines and SEO checks count it among the basics.

## Decisions

### d1. One picture, in Settings, beside the picture for sharing

**Icon of the site** sits in Settings, under **Search and sharing**, as an
image field like the picture for sharing: one picture from the media
library, square, at least 180 pixels wide. Absent, nothing is said, as
today.

*Why one:* a browser scales one picture down for its tab, and a phone uses
the same one on its home screen. Sizes for each device are a generator's
work; a beginner has one logo.

### d2. Every page names it twice

The head of every page says `<link rel="icon">` (with its type, when the
file's ending says it) and `<link rel="apple-touch-icon">`, both to the same
picture, served by the site itself (ADR 0001 d3).

### d3. It is the site's like any picture it shows

The static export carries it, a site that names an icon it does not have is
not exported quietly, and the media library says where it is used before it
is deleted, as for the logo and the picture for sharing.

## Not decided

- `/favicon.ico` answered by the site for the browsers and tools that ask
  there without reading the page. *Built: ADR 0117 d1.*
- A separate drawing for 16 pixels, as Uhlaka's own logo has (ADR 0080 d3).

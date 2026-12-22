# ADR 0149 — The editor and the admin before beta 1: files dropped on the page, the site's own links, Undo for the style, and pictures edited by an agent

- **Status:** Accepted (David, 2026-12-19: "poti uni tot", after
  being told it merges once he accepts it; built on his "da" of
  2026-12-18 to building ADR 0146 d2 in parallel threads, of which this is
  items 8 to 16)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18, project thread "Build beta 1 editor and
  admin pieces", ADR 0146 d2 "The editor and the admin"
- **Changes:** ADR 0005 (images, dragging), ADR 0004 (Undo), ADR 0007 (posts),
  ADR 0008 (the menu), ADR 0082 (ready-made styles), ADR 0127 and ADR 0144
  (pictures edited and replaced), ADR 0130 (pictures of people)
- **Builds on:** ADR 0070 (what an AI agent is given), ADR 0100 (pictures
  made by the server), ADR 0101 (the public API), ADR 0103 (MCP), ADR 0056
  d2 (a person's picture in Me)

ADR 0146 d2 lists what a WordPress site's owner expects of the editor and
the admin and Uhlaka still lacked: dropping a photo onto the page, picking a
page for a link instead of typing its address, undoing a colour, typing a
post's title where it is shown. Each is small; together they are what makes
the editor feel finished. Nothing here changes what ADR 0141 d1 keeps: the
site's data gains two optional values (`logoSize` in the settings, `face` on
a comment shown), the API and MCP gain calls and tools, and nothing is taken
away.

## Decisions

### d1. A file dropped onto the page is uploaded there (item 8)

Files dragged from the computer onto the canvas show the same line as a
block dragged there, and land where it is. Each file goes to the library
exactly as the panel's upload sends it (a photograph made light first,
ADR 0005 d3), then onto the page, as one step to undo:

- one picture becomes a **picture block**, several a **gallery**;
- a video or a sound becomes its own block, titled by its file's name;
- documents become one **list of files**, each named by its file;
- dropped onto a **picture block**, the first picture takes its place there.

A picture is offered words from its file name, as the panel offers them
(`altFromName`). A file the library refuses (an SVG, a program) is named in
the bar with the reason, and the rest are still added. On a page that is
too deep for a block at that place, the blocks go at the end of the page.
At most 48 files are taken in one drop, the most a gallery holds.

### d2. Where a picture was taken is removed by the server (item 9)

Until now only the admin removed it (ADR 0005 d3), so a photo sent through
the API, by an agent, or by an import kept its GPS. `Store.addMedia` now
runs every picture through `withoutPlace` (`src/core/placeless.ts`) before
it is named and kept: the GPS fields of its EXIF are zeroed and emptied, and
an XMP packet that names a place becomes spaces, in JPEG, PNG (the chunk's
CRC counted again), WebP and AVIF. Nothing is moved and no length changes,
so the picture, its orientation and its colours stay exactly as they came;
the server needs no image library for it, on any host. A GIF carries no
place. The name is the hash of what is kept, so the same photo sent twice is
still kept once.

### d3. The site's own pages offered for a link; menu items dragged (item 10)

Wherever a link's address is typed (the formatting bar's link, a block's
link field, the header's button, the menu's "Another address"), the browser
offers the site's places by name as the author types: every page, each
type's list, its 200 newest entries, its categories, and the pop-ups
(`linkChoices` in `src/core/choices.ts`). Only the main language's: a page
in another language links within it by its own address. An address that is
not offered is still typed, as before.

In the menu builder, each item has a handle: dragged, it goes before or
after another item at any level, or under an item when dropped on its
"Add a sub-item". `moveMenuNode` refuses a place inside the item itself,
deeper than three levels, or a level that is full; the up and down buttons
stay, for the keyboard and for a touch screen.

### d4. The logo's size is chosen (item 11)

Design → Header, under the logo, gains **Logo height**, from 24 to 160
pixels (40 is the style's own and is not kept). It is drawn as a CSS value
on the logo (`--uh-logo`), so a style that makes the logo smaller on a
phone, or as the page scrolls, makes it smaller from there. A logo is never
wider than the header.

### d5. An entry's title typed on the page (item 13)

On an entry's canvas (a post, a project, a product), the title is typed
where it is drawn, as a hero's title is on a page; the field in the panel
stays. It is one line: Enter does not break it. Typing goes into the
entry, not into its type's page: in a type's page being designed, the
title stays an example.

### d6. A picture scaled to exact pixels; edited and replaced through the API and MCP (item 15)

The picture editor gains **Width in pixels**: the result's width, with its
height following the part kept. It is never made larger than the part kept.

An agent has no canvas, so the server edits for it: `POST /api/v1/media/edit`
(the key needs `media`; MCP's `edit_picture`) takes the picture's name and
what is done to it, in its own pixels as the library lists its size:
quarter turns, flips, a crop, light and colour (the same values as the
editor, `cleanTone`) and a width. The server reads it as a PNG through the
library that already makes its sizes (Bun's, or the Images binding on
Cloudflare), turns, flips, crops and tones the pixels with the core's own
`toneMatrix` (`src/site/picture-edit.ts`), and makes the result a WebP (a
PNG stays a PNG) at the width asked for. As in the admin, the result is a
new picture, "<name> (edited)" unless named, with the original's
description; the original is never changed (ADR 0127). An edit that changes
nothing, a GIF and anything that is not a picture are refused with a
sentence. `POST /api/v1/media/replace` (MCP's `replace_picture`) puts one
file in another's place everywhere, as Media's "Replace everywhere" does
(ADR 0144 d1), for the owner's and the editors' keys only.

### d7. Undo for the style (item 12)

While Design is open at the style, the header or the footer, the bar's Undo
and Redo (and Ctrl+Z, Ctrl+Shift+Z) are the style's: each change of a
colour, a typeface, a size or a ready-made style chosen is a step, with
changes less than a second apart (a colour dragged, a slider slid) one
step. The history lasts while the admin is open, across pages, as the style
is one for the whole site; it keeps 50 steps. An undone step is saved as
any change is, and visitors see it after "Publish style". With Design
closed, Undo is the page's again. "Bring back the colours from before"
(ADR 0083) stays.

### d8. A ready-made style seen on the page before it is chosen (item 14)

The larger picture of a ready-made style is the page itself: each style in
the gallery offers **See <name> on this page**, and the canvas draws the
page being edited in that style (its colours, typefaces and spacing), with a
line that says nothing has changed yet, **Use <name>** and **Back to my
style**. Nothing is saved until it is used; closing the style's panel goes
back to the site's own. The canvas asks for it by name (`/admin/site.css?try=`,
and `try` in the page it draws), and only a ready-made style is shown so.

### d9. The admin's people beside the site's replies (item 16)

A reply written as the site from the moderation screen (ADR 0120 d9) keeps
who of the admin wrote it (`@site:<their id>`), and is drawn with that
person's picture, the one they give in Me (ADR 0056 d2), over the site's
initial. It is still the site's reply, under the site's name: a visitor does
not see who wrote it otherwise, and there is no profile to open. A reply
written before this, or by someone without a picture, shows the initial, as
before. The picture is a library picture, so it is served and exported as
any other.

## Not done

- ~~A file dropped onto a block other than a picture (a gallery, a list of
  files) is added beside it, not into it.~~ Built: ADR 0154 d5.
- ~~The list of links names an entry in another language by its main
  language's title only.~~ Built: ADR 0154 d6.

## Verification

`test/editor-admin-beta.test.ts`: the GPS of a TIFF wiped with the
orientation kept, a JPEG's, PNG's, WebP's and AVIF's place removed, the
library keeping a photo without it; the server's edit turning, cropping,
toning and scaling a picture, a PNG staying a PNG, empty edits refused, the
API's routes and the MCP tools; the editor's width; the logo's size
cleaned; the links offered; menu moves and the places refused; a reply
showing its writer's picture. `e2e/editor-beta.cjs` (in CI) drops two
pictures and a PDF onto a page and one picture onto a picture block, reads
the links offered in the canvas and the admin, shows a ready-made style on
the page and goes back, chooses one, undoes and redoes it, drags a menu item
to the end, and types a post's title on the page, each checked by what the
server keeps. `e2e/accessibility.cjs` still finds nothing.

## Versions

Alpha (ADR 0045): in the next alpha after it is merged; a MINOR change by
ADR 0145.

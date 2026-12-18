# ADR 0127 — A picture cropped, turned and flipped, into a new one

- **Status:** Accepted (David, 2026-12-11: "da", to the proposal)
- **Date:** 2026-12-11
- **Asked by:** David, 2026-12-08, thread "Check readiness for beta"
  ("acoperim acum tot … ce consideri tu ca ar mai trebui adaugat"): one of the
  features the check before beta found missing next to WordPress (ADR 0124).
  Proposed in Romanian on 2026-12-11, thread "Build the next planned step
  (ADR 0127)"; David answered "da".
- **Builds on:** ADR 0005 (the media library), ADR 0072 (a file's details),
  ADR 0100 (files on disk, sizes made by the server, the point that stays in
  sight), ADR 0116 d4 (pictures on Cloudflare)

A photograph taken sideways, a logo with too much around it, a product shot
that needs to be square: WordPress's media screen has "Edit image" for these
(crop, rotate, flip). Uhlaka had only the point that stays in sight when a
page cuts a picture (ADR 0100 d4), which does not help a picture that is
turned the wrong way or holds what should not be shown at all.

## Decisions

### d1. Where: in Media, and in the picture's own field

**Edit the picture** sits in a picture's details in Media, and beside
"Upload" in every picture field of the builder (a block's picture, an entry's
cover, a person's picture), so a beginner fixes a picture without leaving the
page they are making. It is offered for PNG, JPEG, WebP and AVIF: not for a
GIF, which may be animated and would keep only its first frame, nor for a
picture at another address, which is not the site's.

### d2. What it does

Turn left and right by a quarter, flip left to right and top to bottom, and
keep a part by dragging a frame or its corners. The frame may be held to a
shape: free, as the picture was, square, 4:3, 16:9 or 3:4. The keyboard
moves the frame with the arrows and changes its size with Shift and the
arrows. The size of the new picture is shown as it changes, and "Start again"
goes back to the picture as it was.

### d3. Made in the browser, uploaded like any picture

The admin draws the result on a canvas and uploads it through the library's
ordinary upload, so the server makes its smaller copies and their WebP as for
any picture (ADR 0100 d3), on Uhlaka's own server, on Cloudflare and in the
desktop app alike. No server route is added, and no dependency: Bun's image
library turns and flips but does not crop, and the browser does all three.
A PNG stays a PNG (a logo's sharp edges); anything else becomes WebP, as a
photograph uploaded from the admin does. The result is no longer than 2,400
pixels on its long side, as an upload is. The geometry is the core's
(`src/core/crop.ts`), tested without a browser.

### d4. The original never changes

The edited picture is a new picture in the library, beside the original,
named "<name> (edited)" in the admin's language and offered with the
original's words for people who cannot see it. A library file is named by
its bytes (ADR 0100), so changing a picture in place would change every page
that shows it, at once and without the owner seeing it; a new picture changes
only what the owner chooses:

- from **Media**, the new picture's details open; pages that show the
  original keep it until the owner puts the new one there;
- from a **field**, that field takes the new picture at once, and nothing
  else changes.

The original can be deleted from Media once nothing uses it, as any file.
Its point that stays in sight is not carried over, since the crop moves it.

### d5. Who

Whoever may upload there: in Media, the owner and the editors, who already
rename and describe its files; in a field, whoever edits that page or entry.

## Not done

- Changing a picture everywhere it is used at once: done by ADR 0144 d1.
- Brightness, contrast, filters (done by ADR 0144 d4), and a size in exact
  pixels (*built: ADR 0149 d6*).
- ~~An edit through the public API: an agent uploads the picture it made.~~ *Built: ADR 0149 d6.*

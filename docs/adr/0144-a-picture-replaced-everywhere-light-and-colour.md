# ADR 0144 — A picture replaced everywhere, its light and colour

- **Status:** Accepted (David, 2026-12-17, given by Elena in the thread
  "Înlocuiește imaginile și adaugă filtre": "da de la David")
- **Date:** 2026-12-17
- **Asked by:** Elena, 2026-12-17 (work through what is left before beta 1,
  "da continua"): item 2 of the list in `uhlaka-private`'s handoff of
  2026-12-17, ADR 0131 d2's row "A picture replaced everywhere it is used;
  brightness and filters", which is ADR 0127's "Not done"
- **Builds on:** ADR 0005 (the media library), ADR 0072 (a file's details and
  where it is used), ADR 0100 (files named by their bytes), ADR 0127 (a
  picture cropped, turned and flipped into a new one)

A new logo, a photograph of the team taken again, a price list in a new PDF:
WordPress owners do this with a plugin ("Enable Media Replace") that swaps
the file under its old address. In Uhlaka a library file is named by its
bytes (ADR 0100), so its address cannot keep new bytes, and until now the
owner had to find every page that showed the old file and choose the new one
on each. And a photograph a little dark, or one that should match the
others in black and white, needed another program before it was uploaded.

## Decisions

### d1. Replace everywhere: one file put in another's place

In a file's details in Media, when "Used on" lists anything, **Replace
everywhere** asks for the file that takes its place: one uploaded there and
then, or one already in the library, of the same kind (a picture for a
picture, a document for a document). Pressing **Replace everywhere** puts the
new file's address wherever the old one's was: a picture's `src`, a link's or
a file field's address, in rich text too; in pages, entries, sections, the
types' pages, the site's own pages (Design → Templates), the settings (logo,
the logo for the dark, the icon, the picture for sharing, the picture around
the page) and the owner's kept parts.

No file is changed in place: the old file keeps its name, its bytes' hash
(ADR 0100), and only the pages' addresses move to the new one.

### d2. At once, drafts and the site alike

The draft and what visitors see change together, and the site is built
again (a publication, `touch`): the owner chose the file and saw the list of
places in the details before pressing. A page's other unpublished changes
stay unpublished: only the address changes in each copy. The saved versions
of a page (its history) are left as they were.

Both files stay in the library. The old one, used nowhere now, can be
deleted as any file, or put back by replacing the new one with it. Nothing
else is kept to undo it.

### d3. The words a picture is offered with

A place keeps the words written for it, as ADR 0072 d3 says. Only a place
whose words are the old picture's own in the library (as Media gave them)
takes the new picture's library words, when it has some; a place without
words stays without (it may be a decoration).

### d4. Light and colour, in the picture editor

**Edit the picture** (ADR 0127) gains **Light and colour**: four slides from
-100 to 100, brightness, contrast, colour and warmth, and eight filters
shown on a small copy of the picture (none, black and white, sepia, vivid,
warm, cool, faded, dramatic). The filter is drawn first, the slides over it.
"Start again" puts them back with the rest.

As with a crop, the result is a new picture beside the original (ADR 0127
d3, d4), made in the browser and uploaded through the library's ordinary
upload. The pixels pass through one colour matrix made by the core
(`src/core/tone.ts`), not through the canvas's own `filter`, so every browser
draws the same picture and the arithmetic is tested without one. No
dependency is added.

### d5. A picture edited from Media may take the original's places

When the picture was edited from Media and the original is used somewhere,
the new picture's details offer **Use it everywhere the original is used**,
which is d1 with the original as the old file. From a field, only that field
takes it, as before (ADR 0127 d4).

### d6. Who

The owner and the editors, who already rename, describe and delete the
library's files (`POST /api/media/replace` refuses authors and
contributors): replacing changes pages that are not theirs.

## Not done

- ~~A size in exact pixels (the smaller copies are made by themselves).~~ *Built: ADR 0149 d6.*
- ~~Replacing through the public API: an agent uploads the new file and saves
  each page that shows the old one.~~ *Built: ADR 0149 d6.*
- A file in a product's files to download (ADR 0126), in a review or in a
  visitor's picture: those are not the library's.

## Also

"Used on" did not look in sections, so a picture shown only in a header, a
footer or a pop-up could be deleted while still shown. It looks there now,
and replacing changes sections too.

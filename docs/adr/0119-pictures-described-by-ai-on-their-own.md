# ADR 0119 — Pictures described by AI on their own, and all at once in Media

- **Status:** Accepted (David, 2026-12-07: "da", to the recommendation "the
  description is written automatically when the picture is uploaded, and you
  can change it; and a button 'Describe every picture without a description'
  in the media library")
- **Date:** 2026-12-07
- **Builds on:** ADR 0026 (extensions), ADR 0027 (AI writing, as an
  extension), ADR 0059 d2–d3 (pictures described from the pictures, and an
  extension that sees them), ADR 0072 d3 (a picture's words kept in the
  library)

ADR 0059 let the AI extension describe the pictures of one block, when asked
on that block. The library already keeps a description for each picture
(ADR 0072 d3), offered each time the picture is put on a page. Most pictures
are uploaded and never described: the owner meant the description to come by
itself.

## Decisions

### d1. A picture uploaded is described in the background

When an extension that describes pictures is turned on, each picture uploaded
(in Media, in the editor, through the public API) gets its description written
in the background: the upload does not wait for it, and on Cloudflare the
Worker waits for it as for other background work (ADR 0116). The description
is kept in the library, where the owner sees it and may change it in the
picture's details; it is offered on a page like one written by hand.

**The owner's leave** is the one they gave when installing: the extension
declares an action on the media library, which must also declare that it sees
the site's pictures (ADR 0059 d3), and before installing the owner reads
"describe each picture uploaded, and those without a description in Media".
Turning the extension off stops it.

### d2. "Describe every picture without a description", in Media

While such an extension is on, Media shows a button with how many pictures
have no description and who writes them. It describes them twelve at a time
(as ADR 0059 d2), each twelve one request of the admin, and says how many are
left; a picture the model cannot look at is tried once in a round and left for
a person to describe. The owner and the editors use it, as they are the ones
who describe pictures in Media.

### d3. Never over a person's words

The program sends only pictures without a description, and keeps what comes
back only for a picture that still has none when the answer arrives: a
description written while the model was looking stays. An answer for a picture
it was not given is dropped, and every description is cleaned (one line, at
most 300 characters) as one typed in the library.

### d4. A new place for an action: `media`

An action may be `"on": "media"`. It is given
`{ pictures: [{ src, name, alt }], language, site }` (at most twelve, all of
the library, `language` the site's main language) and answers
`{ pictures: [{ src, alt }] }`. It reaches each picture with `host.picture`
(ADR 0059 d3), so it declares `"pictures": true`; a manifest that does not is
refused. Only the program runs it: the editor's "run" refuses an action on the
library, so nobody hands it pictures of their own choosing. The first
extension turned on that has one is the one used.

The AI extension (`uhlaka-extensions`, `ai` 1.5.0) gains this action,
"Describe the pictures", written with the same rules as its block action.

## What this does not change

- What is sent to a model is still only words, except pictures of the site's
  own library, now also when they are uploaded (ADR 0027 d4, ADR 0059 d3).
- A page's own words for a picture stay its own (ADR 0072 d3): a description
  written in the library later does not change pages that already show it.

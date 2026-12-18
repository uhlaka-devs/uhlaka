# ADR 0130 — A visitor's picture on their profile

- **Status:** Accepted (David, 2026-12-11: "da", to the proposal and to merging)
- **Date:** 2026-12-11
- **Asked by:** David, 2026-12-11, project chat ("da, te rog"), to start the
  next step before beta: a picture on a visitor's profile (ADR 0120 d5, left
  out of its steps 2–6 because the account had none). Proposed in Romanian on
  2026-12-11, thread "Add profile pictures for visitors", and built on that
  proposal while David answers.
- **Builds on:** ADR 0064 (visitor accounts), ADR 0089 d6 (My account), ADR
  0100 d3 (pictures made by the server), ADR 0116 d4 (pictures on
  Cloudflare), ADR 0120 d5 (one profile)

ADR 0120 d5 says a visitor's profile shows "a picture if they give one". The
account had no picture, so conversations showed only names. In WordPress the
picture comes from Gravatar: the visitor's address, hashed, is sent to
another company with every page that shows a comment.

## Decisions

### d1. Given in My account, with a plain form

My account gains **Your picture**, after the name and address: the picture
or the visitor's initial, a file field (PNG, JPEG, WebP or GIF, at most
5 MB), "Use this picture" and, once there is one, "Remove the picture". It is
a plain form (`multipart/form-data`, posted to `/_/account/picture`), with no
script, as everything else in the account. At most 20 pictures an hour from
one visitor.

### d2. Made small and square by the server

The server cuts a square from the picture's middle and makes it a 256×256
WebP (`profilePicture`, through the same `Pictures` as the library's sizes:
Bun's library on a server, the Images binding on Cloudflare). Only that is
kept: nothing of the file that came, such as where a photo was taken. A
file that is not a picture, or cannot be read, is refused with a sentence
that says what is taken.

### d3. Kept beside the account, never in Media

The picture is one row of `visitor_pictures` (`visitor_id`, `bytes`,
`updated_at`), a table of the visitor accounts made with theirs (schema
version 15 makes it where the accounts were ever on). It is not a file of
the library: it is not listed in Media, no page of the owner's names it, and
it belongs to the visitor. It is in a backup with the accounts, in the
visitor's "Download my data" (as a `data:` address) and in the owner's copy
of it, and it is deleted with the account.

### d4. Where it is shown

Beside the writer's name on every comment and reply, beside "Started by" in
the Community list, and at the top of the public profile (`/_/people/<id>`).
A page is built once for everyone, so it never says whether a writer gave a
picture: it draws the writer's **initial** in a circle and, for a visitor
signed in, the picture `/_/people/<id>/picture` over it. That address gives
the picture, or an empty one when there is none, so the initial shows; the
answer is the same for an id that is nobody's. Browsers keep it five
minutes, so a new picture is seen within minutes without building pages
again. Writers without an account, and the site's own replies, have the
initial only. While visitor accounts are off, every picture is the empty one.

### d5. The owner may take one away

People → Visitors shows each visitor's picture and **Remove the picture**,
for a picture that does not belong on the site. The visitor may give
another. There is no review of pictures before they are shown, as there is
none of a name.

### d6. No Gravatar

The site sends no visitor's address, hashed or not, to another service to
find a picture (ADR 0001 d3: nothing from a third party in a page).

## Not done

- Cutting the picture by hand before it is sent (the admin's picture editor,
  ADR 0127, is for the library); the middle is taken.
- ~~A picture for the people of the admin beside the site's own replies.~~ *Built: ADR 0149 d9.*
- An extension asked to check a picture, as `comment.check` checks words.

## Versions

Alpha (ADR 0045): in the next alpha after it is merged.

# ADR 0152 — Content and the site before beta 1: entries moved and locked, comments approved, category pages, words per language, captions and playlists, the header's social links

- **Status:** Accepted (David, 2026-12-19, asked whether it was recommended:
  "fa-l atunci", do it then), with the choices as written: a product keeps
  its address (d1), a locked entry is named in lists (d2), one e-mail only for
  a comment that waited (d3), text social links and a faint picture (d7)
- **Date:** 2026-12-18
- **Number:** 0147–0151 were taken by other pull requests of the same day
- **Asked by:** David, 2026-12-18: ADR 0146 d2, "Content and the site",
  items 1–7, built in one piece of work ("da")
- **Builds on:** ADR 0015 (a type's own page, designed in Templates), ADR
  0034 and ADR 0054 (a site in several languages, the AI's action for each
  language), ADR 0036 (redirects), ADR 0040 (comments), ADR 0043 (a page
  behind a password), ADR 0046 and ADR 0047 (video and sound), ADR 0085 (the
  header, the page's box, the faces), ADR 0146 (what is built before beta 1)

ADR 0146 d2 lists what a WordPress site expects and Uhlaka did not yet do.
Its first seven items are about content and how the site shows it. Each is
small; together they close the "Not yet" of eight older records. This record
says how each was built and the few choices made on the way.

## Decisions

### d1. An entry at another address, its old one kept as a redirect

The address of an entry (a post, a product of no shop, an entry of any type)
is changed in the entry's panel, as a page's is (ADR 0036): **Address** shows
the slug; changed and confirmed, the entry moves and every old address, one
for each language it is in, becomes a redirect to the new one.

- Everything that names the entry moves with it: its drafts and versions,
  its schedule, its authors, its comments and reactions, its conversations
  and their summaries, who follows it, its password, the audiences that hold
  it, and the relation fields of other entries that link to it.
- A **product** keeps its address: carts, orders and stock name it, and an
  order already placed must still say what was bought. The field is not
  offered on a type that sells.
- Only staff move an entry (as only staff change a page's address); a
  writer's own entry keeps the address it was published at.
- The slug is checked as a new entry's is (`entrySlugProblem`); an address
  another entry of the type has is refused with its title.

### d2. An entry behind a password

An entry is locked as a page is (ADR 0043), from the same **Password** part
of its panel. The lock is kept with the pages' (`page_locks`) under the key
`entry:<type>/<slug>`, so no table changes.

- A locked entry asks for its password on the served site, through the same
  form and cookie as a page.
- It is still **named** where its type is listed (its title and picture, as
  a page's link is in a menu), so a visitor knows it is there; its excerpt is
  not shown.
- It is out of everything that would give its words away: the sitemap, the
  site's search, the feed, the site's data files (`site.json`, the type's
  JSON), the public API and what extensions are given to publish.
- An exported content file says it was locked; imported, it comes back as a
  draft, with a note, since the password is not exported.

### d3. The writer told when their comment is approved

When a comment that waited for approval is **approved**, its writer gets
one e-mail in the language they wrote in: their comment is on the page now,
with a link to it (`#comment-<id>`).

- Only once, and only for a comment that waited: one approved at once (a
  writer trusted already, ADR 0040) gets nothing, since the writer saw it
  appear.
- Not for a visitor signed in with the site's own accounts and no address of
  their own, nor on a site without an address (`site.url`), since the link
  needs it.
- It goes through the mail queue, as every message of the site does.

### d4. A different page for each category of a type

In **Templates**, a type with categories has a part **A page for a
category**: the owner picks a category and makes its page, which starts as a
copy of the type's own page and is designed the same way (ADR 0015). It is
kept as `template:<type>@<category>`, drafted and published like the type's.

- An entry is drawn with the page of its **first category that has one**;
  an entry in no such category, with the type's page.
- Deleted, the category's page is gone and its entries take the type's page
  again.
- Exported and imported with the type, as its page is.

### d5. A type's own page in each language, and the AI filling a type's fields

- **The words of a type's page** (a heading, a button, a line written in the
  template) are translated in the template's panel, under **In each
  language**, as a section's words are (ADR 0034): each place has a field in
  each of the site's other languages, kept by place (`template:<id>:words`).
  An entry in that language is drawn with them; a word left empty is the
  main language's. They are published with the template.
- **The AI's action for each language** (ADR 0054) is now told the keys of
  the type's own text fields (`texts`), besides the entry's title and blocks,
  so it fills a recipe's "Ingredients" in each language as it fills its
  body. What it writes is kept in the entry's translation, field by field.

### d6. Captions for a video, a poster, a playlist

- **Captions**: a video block takes a file of captions, a WebVTT (`.vtt`)
  file from the library, at most 1 MB. The library recognises it by its
  first line (`WEBVTT`). It is drawn as the video's captions in the page's
  language, on by default; a visitor turns them off in the player.
- **A poster** chosen from the library was already a field of the video
  block (`poster`, ADR 0046); nothing changed.
- **A playlist**: a video block or a sound block takes a list of up to 30
  more files from the library, each with a title. The page shows the first
  in the player and the titles below it; the site's small script plays the
  one clicked and the next one when one ends. Without the script the titles
  are links to the files.
- Only files from the library, so the site serves them and their sizes are
  known; a video from another site (YouTube) stays an embed.

### d7. Social links in the header; a picture behind a page not boxed; Han in the page's language

- **The business's profiles**: "Your business" (Settings → Site) takes the
  business's pages elsewhere, one `https://` address per line, at most ten.
  Search engines are told they are the same business (`sameAs`).
- **Social links in the header**: a switch in the header's panel draws them
  as small links named by their service (Instagram, Facebook, LinkedIn,
  YouTube, TikTok, X and others; the host for any other). On a phone they
  are in the menu's panel when the header has one. Text, not brand icons:
  the names are clearer to read and need no artwork of other companies.
- **A picture behind a page that is not boxed**: the site's picture (ADR
  0085 d8) is drawn there too, still as the page scrolls, under a veil of
  the page's background colour (88%), so writing on it keeps the contrast
  the style was checked for; the header, the footer and any block with its
  own background cover it. On a boxed page it stays around the box, as
  before.
- **Japanese and Korean pages**: the four Noto faces of Han characters come
  in the page language's order (`--t-han`): Japanese first on a Japanese
  page, Korean on a Korean one, traditional Chinese on a `zh-Hant` (or `TW`,
  `HK`, `MO`) one, simplified Chinese otherwise. A site carries the files of
  the face its languages draw with.

## Consequences

- ADR 0015, 0034, 0036, 0040, 0043, 0047, 0054 and 0085 have the items of
  their "Not yet" that this record builds struck through.
- `docs/status.md` drops these rows from what remains before beta 1.
- The user's guides (`uhlaka-website`, `docs/en/`) say how to do each.
- Nothing in the store's tables changes. A site's data gains: `business.profiles`,
  `header.social`, the meta keys `template:<type>@<category>` and
  `template:<id>:words`, a video block's `captions` and `playlist`, a sound
  block's `playlist`.
- An extension that publishes entries is not given the locked ones.

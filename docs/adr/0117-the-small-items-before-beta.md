# ADR 0117 — The small items before beta: the favicon, encrypted backups, the cart's count, the header over a page's hero, entries in one language, WordPress translations, extension hardening, Cloudflare's cache

- **Status:** Accepted (David, 2026-12-07: "la 1 accept adr-ul si unirea")
- **Date:** 2026-12-07
- **Asked by:** David, 2026-12-07 ("implementează ce poți și la care nu ai
  nevoie de mine"), for the items left open by earlier records
- **Builds on:** ADR 0009 (the WordPress import), ADR 0051 (backups),
  ADR 0054 (entries in more than one language), ADR 0085 (the header),
  ADR 0091 (the site's icon), ADR 0096 (signed extensions), ADR 0110
  (extensions kept in bounds), ADR 0116 (the site on Cloudflare Workers)
- **Answers:** the known gaps of ADR 0051 (encryption, an e-mail on failure),
  ADR 0054's "Not yet" (an entry only in another language, translations from
  WordPress), ADR 0085's "Not yet" (the cart's count, "over" page by page),
  ADR 0091's "Not decided" (`/favicon.ico`), ADR 0116's "Not built"
  (Cloudflare's cache)
- **Changes:** ADR 0116 d3 (Cloudflare's cache is keyed by the site's live
  generation, not by each page's ETag)

Each record below closes something an earlier record left as *not yet* or
*not built*. None changes the product's direction; each is small enough to be
read and turned down on its own.

## Decisions

### d1. `/favicon.ico` from the site's icon

Browsers and some readers ask for `/favicon.ico` whatever the page links.
The server answers it from the icon the owner chose (Settings → Site),
drawn square at 16, 32 and 48 pixels as PNGs in one ICO file. It is made
once for each icon and cached by its name; a site with no icon answers 404,
as before. A static export writes the same file.

### d2. Copies of a backup kept elsewhere are encrypted with a passphrase

ADR 0051 kept backups on the site's own disk and, when the owner chose,
copied them to a folder or an S3 bucket. Those copies leave the server, so the
owner may now give a passphrase (at least 12 characters) and each copy sent
elsewhere is sealed with it: a key drawn from the passphrase by scrypt
(N = 2^16, r = 8, p = 1), then AES-256-GCM in frames of 1 MiB, each with its
own nonce and a mark on the last one, so a copy cut short is refused. The
file starts with `UHLAKAE1`. The copy on the site's own disk stays as it was,
so a restore from the admin needs nothing more.

A sealed file is opened by the upload in the admin (it asks for the
passphrase), and by `uhlaka restore`, which reads `UHLAKA_BACKUP_PASSPHRASE`
or the saved passphrase. The passphrase is kept with the settings and never
shown again; a lost passphrase cannot be recovered, and the admin says so.

### d3. An e-mail to the owners when a scheduled backup fails

When a backup the clock started fails, or a copy of it could not be sent,
each active owner gets an e-mail in their language with what failed and a
link to Backups. A backup started by hand shows its failure where it was
started and sends nothing.

### d4. The cart's count beside the cart in the header

ADR 0085 put a cart link in the header. Pages are cached, so the count cannot
be drawn into them: the shop sets a cookie, `uhlaka_items`, holding only the
number of items (not HttpOnly, SameSite=Lax, 30 days; removed when the order
is placed), and the site's one script writes it beside the cart. The script
is linked only on pages with the cart link, reads that cookie and writes
none. Without the script the link works as before, without a number.

### d5. The header over the first block, chosen page by page

ADR 0085 lets a style lay the header over a hero that opens a page, for the
whole site. A page whose first block is a hero may now choose otherwise:
"as the style says", "over the hero" or "above it" (the page's `over`, kept
in each of its languages). The style's rules skip a page that says no; a page
that says yes gets the rules in its own CSS.

### d6. An entry written only in another language

ADR 0054 showed every entry in each of the site's languages, translated or
not. An entry may now be written in one language only (its `only`, chosen
when it is made): it is listed and served only in that language, has no
translations, and its address is in that language's part of the site.

### d7. Translations brought from WordPress

The WordPress import reads the languages Polylang and WPML's export write
(`language` and `post_translations` categories; `_wpml_import_language_code`
and `_wpml_import_translation_group`). A page or entry in the site's main
language comes with its translations beside it; one that exists only in
another language comes as written in that language only (d6). The old
addresses of translations are remembered, and the import says how many came
over in each language. Importing into an existing site that lacks one of
those languages leaves those translations out and says so; a new site gets
the languages.

### d8. Extensions kept from other processes' memory, and their signature checked at each start

The filter of ADR 0110 now also refuses `ptrace`, `process_vm_readv`,
`process_vm_writev` and `pidfd_getfd`, and the check made after it is set
tries to read memory and expects a refusal. An extension's signature
(ADR 0096) is checked again each time it is started, not only when it is
installed: a package changed in the database, or signed by a key the site no
longer trusts, is not started, and the admin says why.

### d9. Pages kept in Cloudflare's cache by the site's live generation

On Cloudflare (ADR 0116) a visitor's page is kept in the data centre's cache
under its address and the site's live generation, the number a publish
changes once its build is live. A publish is seen at once, since the next
visit asks for a new key; Cloudflare lets go of keys no one asks for. Only
what is the same for everyone is kept: a GET without a query, not the home
page (it greets by language), not `/_/`, the admin, the API or media, not a
visitor with any cookie but the cart's or the chosen language, and only a
response with an ETag, no `Set-Cookie`, no `Vary` and nothing private.
Browsers are told what the site told them; a page served from the cache is
counted as a visit.

This is how ADR 0116 d3's "kept under its ETag" is built: keyed by each
page's ETag, the cache could not be asked without reading the ETag from D1
first, which is what it saves.

The generation looked up is the one a page asked of the program would be
served from: a publish not drawn yet is drawn first (ADR 0147 d3). Looked up
by the live generation alone, a kept page hid a publish until something else
started its build.

## Not decided here

- A second header for phones (ADR 0085 waits for someone to ask).
- A second drawing for 16 pixels (ADR 0091): the ICO draws the icon smaller.
- A Cloudflare column in the speed figures (ADR 0111): measured once a real
  site runs there.
- Ready-made templates brought by extensions (ADR 0090 d5).

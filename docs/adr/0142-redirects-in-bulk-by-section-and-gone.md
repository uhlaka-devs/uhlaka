# ADR 0142 — Redirects in bulk, by section, for a while, to another site, and gone

- **Status:** Accepted (David, 2026-12-17, through Elena: "are da", has his yes)
- **Date:** 2026-12-17
- **Asked by:** the beta 1 list (`uhlaka-private`, handoff of 2026-12-16:
  "bulk redirects with a 404 monitor", among the new ideas); built in Elena's
  thread "Află ce mai lipsește până la beta" ("incepi cu ce vrei tu",
  2026-12-17).
- **Builds on:** ADR 0009 (old addresses from an import), ADR 0036 (redirects
  written by hand, kept without hops, written for every host), ADR 0063 d1
  (addresses not found), ADR 0131 (everything built before beta)

Settings → Old addresses holds one redirect a line, written one at a time,
always a 301 from one address of this site to another. That is enough for a
page that moved. It is not enough for a site that moves here: a WordPress
site of a few hundred posts brings its old addresses through the import, but
an owner who changed the shape of the addresses (`/2019/05/post/` to
`/blog/post/`), closed a whole section, or moved part of the site to another
domain has to type every line. The list of addresses not found (ADR 0063)
said what visitors missed, not where they most likely meant to go.

WordPress does this with a plugin (Redirection, about two million sites):
import and export as CSV, regular expressions, 301/302/307/308/410/451, hits
per redirect, and a 404 log. Rank Math and Yoast Premium have the same.
Netlify and Cloudflare Pages read a `_redirects` file with splats
(`/blog/* /news/:splat`); Apache reads `RedirectMatch`.

## Decisions

### d1. A list is brought and taken whole, as CSV

Old addresses has "Bring a list (CSV)" and "Download the list (CSV)". A list
brought is one redirect a line: from, to, and a code if wanted (301, 302,
410), separated by commas, semicolons (Excel in many languages) or tabs,
quoted as CSV quotes, with a heading or without (a first line whose first
cell is no address is a heading). A host's `_redirects` (`from to code`,
`:splat`) is read too, so a site leaving Netlify or Cloudflare brings its
list as it is. A whole address (`https://old.example/about-us`) gives its
path. Each line is cleaned as one written by hand; an address already listed
takes the new line. The answer says how many were added, changed and not
kept, and names each line not kept by its number. The limit stays at 5,000.
`POST /api/redirects/import` (`{ text }`, the owner only) does it for the
admin and for scripts.

### d2. A whole section, with `/*`

An old address that ends in `/*` is a section: every address under it. Its
"To" is one address (everything goes there) or ends in `*` too, and the rest
of each address is kept (`/blog/*` → `/news/*` sends `/blog/2019/hello/` to
`/news/2019/hello/`). An address with its own redirect is answered by it
first, then the longest section that holds it. A page published at an
address always answers before any redirect, as before. Not kept: `/*` (the
site would never say "not found" again, and its list of addresses not found
would be lost), a star not after a slash, and a section that leads into
itself (it would grow at every hop). No regular expressions: a section is
what owners ask for, and a pattern an owner cannot read is one they cannot
check.

### d3. For a while (302) and gone (410)

Each redirect is "Moved for good (301)", the default, "Moved for a while
(302)", which search engines do not take as the new address, or "Gone for
good (410)", which has nowhere to lead: search engines drop the address
sooner than for a 404. A visitor at an address gone sees the site's "not
found" page, answered 410. Neither is noted as an address not found.

### d4. To another site

"To" may be an address on another site, `http://` or `https://`, with no
name or password in it, at most 400 characters; after a section it may end
in `*` too. It is checked for nothing else: the owner sends visitors where
they choose.

### d5. Written for every host, as before

A redirect of one address that is not gone is still a small page with
`<meta http-equiv="refresh">` (ADR 0036 d5), marked
`<meta name="uhlaka-moved" content="302">` when it is for a while, so the
site's own server answers 302. A section and an address gone cannot be a
small page: the site's server answers them from the list (read again only
when the list written for hosts changes), and the export writes them in
`_redirects` (a section as `:splat`; 410 left out, which neither Cloudflare
nor Netlify answers from it) and `.htaccess` (`RedirectMatch` for a section,
`gone` for 410). The check before uploading a static site says that these
work only on a host that reads one of those lists.

The check before publishing (ADR 0036 d4) reads what it can: a section
whose one target is missing, an address gone or a redirect to another site
hidden by a page. A section that keeps the rest of the address, and another
site's address, are not followed.

### d6. Where a visitor most likely meant to go

Each address not found is shown with the page the visitor most likely meant,
among the pages and entries published: the page whose last part is the same
(`/old/web-design/` → `/services/web-design/`), else one a few letters away
(`/abuot/` → `/about/`, at most a quarter of the address's length). Its
button says "Redirect to /about/" and fills both fields; the owner still
presses Add. The list is downloaded as CSV too (address, times, last, from
where, likely page), to be filled in a spreadsheet and brought back (d1).

## What this does not do

- No regular expressions, no conditions on the visitor (country, language,
  device, signed in), no query string matched: the site's own pages ignore
  the query, so its addresses never had one to match.
- No count of how often each redirect is followed: the list of addresses not
  found says what is missing, and the statistics count pages, not hops.
- No 307, 308 or 451: 302 and 301 are what browsers and search engines treat
  differently; the others change nothing a site owner can see.
- No redirect made by itself for an address not found: a guess published
  without the owner could send visitors to the wrong page for good.

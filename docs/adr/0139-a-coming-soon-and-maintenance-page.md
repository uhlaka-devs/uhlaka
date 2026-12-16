# ADR 0139 — A "coming soon" and maintenance page

- **Status:** Accepted (David, 2026-12-16: "Accept așa" (accept it as it
  is), on the decision card in the thread "Add coming soon and maintenance
  page")
- **Date:** 2026-12-16
- **Asked by:** David, 2026-12-16, project chat ("da, te rog", to the
  coordinator's proposal to continue beta 1 with the "coming soon" /
  maintenance page). Listed in ADR 0131 d2 and in `uhlaka-private`,
  `decisions/beta-readiness-2026-12-11.md`.
- **Builds on:** ADR 0089 d5 (the pages of the site the owner designs),
  ADR 0107 d2 (countdowns, moments), ADR 0075 (the admin bar), ADR 0098 d3
  (a link to a draft), ADR 0039 (the site's clock), ADR 0086 (the static
  export), ADR 0099 d5 and ADR 0117 d9 (caches), ADR 0060 d3 (off costs
  nothing)

A new site is built in the open: from the first publish, anyone who finds
the address sees half-written pages. A site being reworked, or moved, has
the same problem for an hour. WordPress has a bare maintenance screen of
its own (during updates) and leaves the rest to plugins (SeedProd, Coming
Soon Page & Maintenance Mode, LightStart), which are among its most
installed. Shopify and Squarespace have a password page; Wix a "coming soon"
page. Here it comes with the program, off until the owner turns it on.

## Decisions

### d1. One switch, three positions

Settings → Site has **Who sees the site**: *Everyone* (the default),
*Coming soon* or *Under maintenance*. The two are the same page and the
same rules; they differ in what they tell browsers and search engines:

| | Coming soon | Under maintenance |
| --- | --- | --- |
| Meant for | a site not launched yet | a launched site, closed for a while |
| Status of every page address | 200 | 503, with `Retry-After` when an end is set |
| Search engines | the home address may be listed (the site's name is findable); every other address says `noindex` | nothing listed or dropped: 503 tells them to come back (Google's advice for a planned closing) |
| Ready-made words | "Coming soon" | "We'll be back soon" |

### d2. The page is one more page of the site the owner designs

Beside the cart, checkout, order and account pages (ADR 0089 d5) there is a
fifth, **closed**, edited in the same builder. Its own part, drawn by the
program, is the site's name, a heading ("Coming soon" or "We'll be back
soon"), one line, and the day and hour it opens when one is set. The owner
adds any block around it: a countdown to that moment (ADR 0107 d2), a form
for "tell me when it opens" (a form of the site, ADR 0049), pictures, the
contact details, links to social profiles.

It is drawn in the site's style and colours, **without the header's menu,
the header's button or the footer's links**: they lead to pages a visitor
cannot open. The words have a translation in each of the site's languages,
and a visitor gets the one their browser prefers, as the home page does
(ADR 0071 d3).

### d3. Who sees the site as it is

- **People signed in to the admin**, of any role: they see the site with
  the admin bar (ADR 0075), which says in its colour that the site is closed
  to visitors, with a link to turn it back on. A person who turned the bar
  off sees it too.
- **Anyone with the link the owner shares** ("Let someone see the site"): a
  secret address that leaves a cookie for 30 days, so a client or a friend
  can look before the launch without an account. A new link makes the old
  ones stop working. It is the same kind of signed link as a draft's
  (ADR 0098 d3), kept by no cache and listed by no search engine.

Visitor accounts are not a way in: a member does not see a site that is
closed to visitors.

### d4. What keeps working while it is closed

- Kept: the files the page itself needs (style, script, fonts, pictures,
  `favicon.ico`), `robots.txt`, a form sent from the page (`/_/send`), the
  extensions' addresses (`/_/x/…`: a payment provider's or a courier's
  message about an order must still arrive), `/_/health` and `/_/metrics`,
  the admin and the API (`/api/…`), whose keys are the owner's.
- Closed (they answer the page): every page and entry, search, the cart,
  checkout, an order, visitor accounts and sign-in, conversations, the
  sitemap, the feeds, and the JSON beside each page (ADR 0057 d3), which
  would show what the site is hiding.
- The site's clock still runs: scheduled posts are published, mail waits in
  the queue and is sent, backups are made. Nothing is lost while closed.

### d5. An end the owner may set

The owner may give the moment the site opens (a date, a time and its zone,
as a countdown takes, ADR 0107 d2). It is:

- shown on the page, in the site's language and in the zone it was chosen in;
- sent as `Retry-After` while under maintenance;
- **when it comes, the site's clock opens the site** (back to *Everyone*),
  as it publishes what was scheduled (ADR 0039). A launch at 09:00 happens
  at 09:00 without the owner at the keyboard.

No end: closed until the owner opens it.

### d6. Caches

The closed page and the site behind it are never confused:

- every answer while closed is `cache-control: private, no-store`, so no
  browser, CDN (ADR 0099 d5) or Cloudflare's cache (ADR 0117 d9) keeps it;
  `edgeKey` gives no key while the site is closed;
- turning the switch either way counts as a publication (the site's
  version changes), so what a cache kept from before is asked again.

### d7. The static export

A site exported to a static host (ADR 0086) has no server to decide who
sees what. While the switch is not *Everyone*, the export writes **only the
closed page**, as the home page and as the page for a missing address, with
its style and pictures; nothing else of the site leaves the program. The
admin says so beside the switch and on the export screen, as it does for
the other features a static site lacks (`NeedsServer`). The link of d3 and
the end of d5 do not work there: the site opens when it is exported again.

### d8. The owner never forgets it is on

While the site is closed, the admin's top bar shows *Coming soon* or *Under
maintenance* in the warning colour, a link to the setting; the site check
(ADR 0124) lists it as the first thing to see to before sharing the site.

## What is not done

- No closing of single pages: a page behind a password (ADR 0043) or for
  members (ADR 0064 d4) already does that.
- No list of visitors' IP addresses let through: the link of d3 does it
  without the owner knowing what an IP address is.
- No automatic closing during an update: an update of Uhlaka takes seconds
  and the site keeps answering from what was built (ADR 0044).

## How it is built

- `Site.closed?: { how: 'soon' | 'maintenance'; until?: Moment }` in
  `src/core/page.ts`, cleaned by `normalizeSite`. Absent: open.
- `closed` joins `SITE_PAGES` (`src/core/blocks.ts`) with its ready-made
  blocks; the builder lists it with the others.
- The runtime (`src/site/runtime.ts`) answers the closed page before the
  built files, except for what d4 keeps. `server.ts`'s `barred` lets a
  signed-in person through; the runtime reads the cookie of d3.
- The export writes the closed page alone while closed (d7).
- The site's clock opens the site at `until` (d5).
- The user guide: Settings → "Close the site while you build it"
  (`uhlaka-website`, `docs/en/`), with this ADR.

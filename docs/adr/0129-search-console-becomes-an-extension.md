# ADR 0129 — Google Search Console becomes an extension

- **Status:** Accepted (David, 2026-12-11: "da", to accepting it and merging)
- **Date:** 2026-12-11
- **Asked by:** David, 2026-12-11, thread "Decide which features move to
  extensions" ("crezi ca ar trebui mutat ceva din functionalitati in
  extensii?"; do you think any features should move to extensions?). The
  review found one feature in the program that ADR 0076 d1b does not hold
  there; David chose to move it ("Da, doar Search Console", only Search
  Console)
- **Builds on:** ADR 0076 d1b and d6 (what stays in the program), ADR 0062 d7
  (a report as a tab of Statistics), ADR 0089 d2 (a screen's place), ADR 0096
  (extensions in their own repository, signed and listed)
- **Changes:** ADR 0077 d3 (Search Console was in the program)

## What the review found

ADR 0076 d1b keeps a feature in the program only if it decides who may see or
do what or is how data is kept and served (a), must run as the program itself
(b), or confines code the program did not write (c). Everything else is an
extension. Payments, couriers, invoicing apps, subscriptions, bookings, the
newsletter, courses, AI and the statistics' totals already are.

Of what is still in the program, everything holds by one of the three, or was
decided to stay by David: conversations (ADR 0120), reviews and products to
download (they hang on the shop's orders, ADR 0126), the shop's own invoices
(ADR 0122, numbered in the order's transaction; nothing runs while the shop is
off), the import from WordPress and the static deploy (they must work in the
desktop app, where extensions with server code are refused, ADR 0076 d7).

**Google Search Console** (ADR 0077 d3) holds none of them. It keeps the
private key of a Google service account of the owner's, and it does nothing but
ask Google with it. ADR 0076 d6 already says that what holds a site's keys and
talks to the world stays an isolated extension. The extension format has all
it needs: a settings form with a secret, calls to the hosts it declares, and a
report as a tab of Statistics.

## Decisions

### d1. The extension `search-console`

In `uhlaka-extensions`, `search-console/` (1.0.0), signed and listed like the
others:

- **Settings → Google Search Console**: the service account's key (the JSON
  file Google gives, pasted whole, kept as a secret and never shown again) and
  the property (`https://example.com/` or `sc-domain:example.com`);
- **Statistics → Google Search Console**, a report: clicks, times shown,
  clicks for each 100 times shown and the average position as totals; the
  clicks and times shown of each day as bars; what people searched for and the
  pages they found, 25 of each, with their clicks and average position. It
  offers the last 30, 7 or 365 days Google has counted, ending three days ago,
  where the program offered 28 days only;
- each report asked is kept an hour for the same key, property and days, so
  opening the tab again does not ask Google again;
- it reaches `oauth2.googleapis.com` and `www.googleapis.com` only, and signs
  the token's request itself with WebCrypto, so it runs in its own process and
  on Cloudflare (ADR 0116) alike.

### d2. What leaves the program

`src/site/search-console.ts`, the Search Console section of Statistics,
`/api/search-console` and the key kept in `meta`. A site brought forward
(schema version 14) forgets the key it kept: a private key is not left behind
where nothing reads it. An owner who had connected it installs the extension
and gives it the key again.

The activity log keeps the area `search-console` only to name lines written
before.

### d3. What is lost, and why it is accepted

The table of every title and description (ADR 0077 d2) no longer shows each
page's clicks and place beside it: that would need a way for one extension to
add a column to a screen of the program, which the format does not have. The
extension's report lists the pages Google showed, with their clicks and place.
If owners miss it, a column offered by an extension is a change of the format,
for its own record.

## Not decided

- Signing in to Google with a button (OAuth) stays as ADR 0077 left it.
- Other features may leave the program by the same rule, each when it is found
  and agreed.

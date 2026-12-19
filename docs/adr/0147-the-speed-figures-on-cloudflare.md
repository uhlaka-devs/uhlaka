# ADR 0147 — The speed figures on Cloudflare: measured on a real account from outside, and a publish no longer hidden by the edge cache

- **Status:** Accepted (David, 2026-12-19, project chat: "tu o recomanzi?",
  then "fa-l atunci": do it then, on whether to accept ADRs 0147, 0150
  and 0152)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18 ("da" to building ADR 0146 d2): item 26,
  "A Cloudflare column in the speed figures (ADR 0116)"
- **Builds on:** ADR 0111 (the speed figures), ADR 0116 (the whole site on
  Cloudflare Workers, its "Not decided here": the column "until it is
  measured"), ADR 0117 d9 (pages kept in Cloudflare's cache)
- **Changes:** ADR 0117 d9 (which generation a kept page is looked up by)

ADR 0111 measures one machine: the program, its database and the visitors
on the same server, with no network between them. A site on Cloudflare has
no machine to name: the Worker runs in whichever data centre is nearest the
visitor, its database is D1 in one region, and every page crosses the
internet. Its numbers cannot be had by `bun run bench`, and a column of
guesses would break ADR 0111's rule that we publish only what we measured.

## Decisions

### d1. Measured on a real account, from outside, by one command

`bun bench/cloudflare.ts [--sizes=1000,20000]` does, for each size:

1. makes a site with `uhlaka cloudflare` from the sources
   (`uhlaka-bench-<size>`), and the owner through the installer's link;
2. writes the same articles as `bench/site.ts` straight into its D1
   database (`wrangler d1 execute --file`), as a site that grew over years;
3. measures, from the machine that runs it, what a visitor and an editor
   see: the whole site drawn (until the live build is the new version and
   nothing is left on the queue of ADR 0116 d3), an article changed and an
   article added (from the editor's publish until a visitor's page shows
   it), a page and a search one at a time, 32 visitors at once
   (`bench/load.ts`, the same as on a server), and the Worker sent again
   until its first page (a cold start, as after an update);
4. deletes the Worker, its queue, its D1 database and its R2 bucket, in the
   order Cloudflare accepts, unless `--keep`.

It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (Workers
Scripts, D1, R2 and Queues Edit; Account Settings and Billing Read) and the
Workers Paid plan, as the site itself does. `--local` runs the same steps
under `wrangler dev` (Cloudflare's runtime on this machine), to try the
bench; its numbers are never published.

### d2. What the column says, and what it leaves out

The 1,000 and 20,000 article sizes (100,000 would take hours of D1 writes
for a figure a site on Workers rarely meets). Every time holds the round
trip from the measuring machine to Cloudflare; that round trip is measured
too (`/cdn-cgi/trace`, which Cloudflare answers before the Worker) and
printed beside them, with the data centre that answered and the country the
machine asked from. Memory has no row: a Worker has 128 MB, whatever the
site. Building again after a change of the frame or the style is a server's
row; on Cloudflare it is the same build as the first, in parts.

The results go to `bench/figures-cloudflare.json`, and the column to the
guide "How fast Uhlaka is", in the same pair of pull requests as ADR 0111
d3 says, at each release that changes the Worker (ADR 0111 d4).

### d3. A publish is drawn before a kept page is served

Trying the bench found that on Cloudflare an article changed was seen
after about 50 seconds, an article added after one. A page kept in
Cloudflare's cache (ADR 0117 d9) was looked up by the live generation
alone; a publish changes the site's version, but nothing drew the new
generation until a request reached the program (a page not kept, like the
new article) or the clock's next look, up to a minute later. On a server
every request reaches the program, which draws a publish before it answers.

`edgeKey` now asks the same as a page asked of the program
(`builder.ready()`): a publish not drawn yet is drawn first, waited for as
long as a page waits, and the page is then looked up by the new
generation. The cost on a kept page is what it was: the live generation and
the site's version, each read at most once a second in an isolate.
`test/edge-cache.test.ts` publishes with nothing drawing and expects the
next visitor's page to hold the new words.

## Consequences

- Anyone choosing where to host reads what a site on Workers costs, from
  the same bench, with the round trip that is in it named.
- A real account is touched only while the bench runs; nothing is left on
  it.
- On Cloudflare a publish is seen as soon as it is drawn, as ADR 0117 d9
  promised.

## Built

The bench, its test (`test/bench-cloudflare.test.ts`) and d3. Under
`wrangler dev` with 1,000 articles: the whole site drawn in 5.4 s, an
article changed seen after 1.1 s (52 s before d3), an article added after
1.2 s.

Not measured yet: the column itself, on a real account. The API token given
on 2026-12-08 ended on 2026-12-15; the run waits for a new one.

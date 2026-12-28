# ADR 0116 — The whole site on Cloudflare Workers, with D1, R2 and the installer's Cloudflare step

- **Status:** Accepted (Elena, 2026-12-06: "Da, accept ADR 0116", on the question "Accepți ADR 0116: tot site-ul pe Cloudflare Workers, planul plătit de 5 $ pe lună?")
- **Date:** 2026-12-06
- **Asked by:** Elena, 2026-12-06 ("da" to starting the Cloudflare hosting,
  the last part of stage 3), as ordered by ADR 0060 d6 point 9
- **Builds on:** ADR 0037 d3–d5 (the runtime, isolation, the order), ADR 0048
  d3 (on Cloudflare: authorised in the browser, then made for you), ADR 0060
  d1 and d5 point 7, ADR 0098 (nothing lost), ADR 0099 (publishing that
  scales), ADR 0100 (media on disk, sizes made by the server), ADR 0110 (one
  transaction for each action), ADR 0113 (the frame kept apart)
- **Changes:** ADR 0060 d5 point 7 (how an extension is kept apart on
  Cloudflare), ADR 0048 d3 (what the installer makes)

Stage 3 ends with the runtime on Cloudflare Workers (ADR 0037 d4, ADR 0060
d1). Since ADR 0037 the runtime grew into the whole program: the site is
served dynamically, the admin and the public API are the same server
(ADR 0044, ADR 0104). So "the runtime on Workers" now means the whole site
on Workers, as ADR 0048 d3 already pictured it: "the Worker that serves it,
a D1 database, and an R2 bucket for the media library".

Measured against Cloudflare's published limits (checked 2026-12-06):

| | Free | Workers Paid ($5 a month) |
|---|---|---|
| CPU time for a request | 10 ms | 30 s by default, up to 5 min |
| Database queries for a request | 50 | 1,000 |
| D1 database | 500 MB | 10 GB |
| A cron trigger or a queue's consumer | 10 ms | up to 15 min |
| Memory | 128 MB | 128 MB |

Drawing one page, or checking one password, takes more than 10 ms of CPU.
The free plan cannot run Uhlaka.

## Decisions

### d1. The whole program as one Worker, on the Workers Paid plan

The same source is built a second way, `bun tools/build.ts worker`: the
public site, the runtime's pages, the admin, the public API, MCP and the
webhooks, in one Worker. What a server has, Cloudflare has under another
name:

| On a server | On Cloudflare |
|---|---|
| SQLite, Postgres or MySQL | D1 (d2) |
| The media folder (ADR 0100) | An R2 bucket (d4) |
| The background drawing of ADR 0099 | A queue (d3) |
| The clock (`clock.ts`) | A cron trigger, every minute (d5) |
| SMTP over a socket | SMTP over `cloudflare:sockets` (d6) |
| A process for each extension | A Dynamic Worker for each extension (d7) |
| Valkey (ADR 0044) | Not needed: one Worker, D1 and Cloudflare's cache |
| Backups in a folder | D1's Time Travel and backup files in R2 (d8) |

It needs the **Workers Paid** plan. The installer checks the account's plan
before it makes anything and says plainly why the free plan is not enough;
a site that must stay free uses the static export to Cloudflare Pages
(ADR 0086), as today.

Code that only a server has (`Bun.serve`, the file system, `Bun.spawn`,
`ssh2`, `Bun.S3Client`) stays out of the Worker's build behind the few
places that already choose between a server and a static site. What the
Worker cannot do is shown in the admin the way a static site's limits are
(`NeedsServer`), from the same list in `check.ts`.

Passwords stay **argon2id**, so a site moved from a server keeps every
account: `Bun.password` on a server, a WebAssembly argon2id in the Worker,
with the same encoded form.

Two dependencies are added by this record, neither inside a server's
program: `wrangler`, Cloudflare's own tool, for building, trying and
deploying the Worker (a development dependency, and fetched by the installer
in d9); and a WebAssembly argon2id, only in the Worker's build.

### d2. The store on D1

D1 is SQLite: the store's SQLite dialect runs on it unchanged, FTS5 search
included (ADR 0099). A small adapter gives the store the two calls it uses,
`unsafe(query, params)` and `begin(work)`.

D1 holds no transaction open across awaits. `begin` collects the writes of
the work and sends them as one `batch`, which D1 applies all or nothing. The
few transactions that read what they have just written in the same
transaction are reordered so that they read first; the one transaction of
each extension action (ADR 0110 d3) is already written when the action
answers, so it becomes one batch as it is.

The store's migrations run at the first request after a new version, as on
a server. A row is at most 2 MB in D1; a drawn file larger than that is
kept in R2 instead, under the same path.

### d3. Pages drawn ahead, in a queue

ADR 0099 draws every file ahead and serves it from `built_files`. On a
server the drawing runs in the background of the same process. In the
Worker a publish draws at once what is cheap (the page itself, its frame
under ADR 0113, about ten files) and puts the rest on a **queue**; each
message draws a batch of files and puts the remainder back, so no
invocation comes near the 15-minute limit. ADR 0113 keeps a change of the
menu, the header or the footer to a few frames, so a whole site is drawn
again only for what d3 of that record lists (a width, the main language, a
new version of the program).

A visitor's page is read from `built_files` and kept in Cloudflare's cache
under its `ETag`; a publish changes the `ETag` of what it changed, so
nothing stale is served.

### d4. The media library in R2, sizes made by the Images binding

Uploaded files go to the site's R2 bucket under the same names as in the
media folder. The sizes of an image (ADR 0100) are made once, at upload, by
Cloudflare's **Images binding** (on a server: `Bun.Image`), as WebP of the
same widths, and kept in R2 beside the original. Each size is made once, so
the 5,000 transformations a month that Cloudflare includes cover about a
thousand photos a month; beyond that Cloudflare charges $0.50 for each
thousand. The Worker serves the files from R2 with the same long caching.

The separate storage of ADR 0086 step 6 is for static hosts and is not
offered: the files are already in R2.

### d5. The clock as a cron trigger

A cron trigger each minute runs what one tick of `clock.ts` runs: scheduled
publishing, the mail queue, renewals, reminders, extension jobs, backups.
The tick is the same function on both.

### d6. Mail over `cloudflare:sockets`

The site's SMTP settings do not change. The Worker connects with
`cloudflare:sockets` on port 465 (TLS) or 587 (STARTTLS). Port 25 is closed
by Cloudflare; the settings screen says so when it is chosen.

Amended 2026-12-28 (1.0.0-beta.3): a site on its own server follows the same
rule. With TLS chosen, port 465 is TLS from the start and any other port is
STARTTLS, which the server must accept before the password is sent. Hetzner
Cloud and other hosts close outgoing 25 and 465 by default and leave 587
open.

### d7. Each extension in a Dynamic Worker of its own

ADR 0060 d5 point 7 said each extension would be a Worker of its own, bound
to the runtime by a service binding. That needs an API token kept by the
site, and a new upload of the site's Worker whenever an extension is
installed. Cloudflare's **Dynamic Workers** (the Worker Loader binding) give
the same isolation without either:

- The extension's signed code (ADR 0096) is loaded into an isolate of its
  own, never into the site's.
- It has **no network** (`globalOutbound` set to a gate in the site's Worker
  that lets through only the hosts the extension declared), no database, no
  setting and no secret of the site.
- Its only binding is the host: the same questions it asks a process on a
  server today (`extension-runner.ts`), answered by the site's Worker for
  what the extension declared and nothing else.

An extension is the same file on a server and on Cloudflare. The time and
memory limits of ADR 0110 are held by the isolate's own limits.

Dynamic Workers need the Workers Paid plan (d1). A site's few extensions
stay inside the 1,000 Dynamic Workers a month that Cloudflare includes.
They were in open beta when this was written; if Cloudflare withdraws them,
the fallback is ADR 0060's own: a Worker for each extension, bound by a
service binding, uploaded by the program.

### d8. Nothing lost: Time Travel and backup files in R2

D1 keeps every change for 30 days and can go back to any minute (Time
Travel). The site's own backups (ADR 0098) are written as on a server, the
same file, to the R2 bucket, on the same schedule, and listed in Backups. A
backup from a server opens on Cloudflare and back, so a site moves both
ways.

### d9. The installer's Cloudflare step

ADR 0048 d3, as built:

1. `install.sh` (and `install.ps1`) offers **Cloudflare** beside a server,
   Docker and a ready platform. The program is installed on this computer,
   since it is what deploys and updates the site.
2. The owner signs in to Cloudflare **in the browser**, with Cloudflare's
   own sign-in for its command-line tool (OAuth). No token is copied by
   hand, and none is kept by the site.
3. The installer checks the plan (d1), then makes the D1 database, the R2
   bucket, the queue, and the Worker with its bindings and its cron trigger,
   and prints the site's `workers.dev` address.
4. The site is set up in the browser the first time it is opened, as on a
   server (ADR 0048 d4).
5. `uhlaka update` on the same computer sends a new version to the same
   Worker; a domain of the owner's is added with `uhlaka cloudflare domain
   <name>` or in Cloudflare's dashboard.

### d10. In this order

1. The Worker's build, with the store on D1 (d1, d2), serving a site and
   its admin under `wrangler dev`, in CI.
2. The media library in R2 with the Images binding (d4).
3. The queue and the cron trigger (d3, d5); mail (d6).
4. Extensions in Dynamic Workers (d7); backups (d8).
5. The installer's step (d9) and the guide "On Cloudflare".

Each part comes with its guide on uhlaka.org, and the speed figures of
ADR 0111 get a Cloudflare column once the Worker serves a real site.

## Versions

The first release that carries any part of this is the next alpha after
0.1.0-alpha.16. Nothing changes for a site on a server.

## What changes in the earlier records

ADR 0060 d5 point 7 and ADR 0048 d3 point here. ADR 0037 d3's "a Worker for
each extension, bound to the runtime by a service binding only" is met by
d7's isolate of its own, with its only binding the host.

## Not decided here

- Several sites from one Cloudflare account, for managed hosting (stage 4).
- A Cloudflare column in the speed figures, until it is measured: how it
  is measured is ADR 0147.

## Built

**Step 1 (2026-12-06):** the Worker's build and the store on D1.

- `bun tools/worker.ts [folder]` builds `src/worker/index.ts` into one ES
  module with `wrangler.json` beside it: `nodejs_compat`, `DB` (D1),
  `MEDIA` (R2), `ASSETS` (the fonts the program carries, read only by the
  Worker).
- `src/worker/bun.ts` gives the Worker what the program uses of Bun:
  `CryptoHasher` from `node:crypto`, `hash` (cyrb53, a key only the Worker
  reads), `password` as argon2id with Bun's settings and encoded form
  (`hash-wasm`, its WebAssembly loaded as modules beside the Worker, since a
  Worker may not compile WebAssembly from bytes). What only a server has
  (`Bun.file`, `Bun.serve`, `bun:ffi`, `ssh2`, `SQL`) throws if reached.
- `src/site/d1.ts` is the store's SQL on D1 (`Store.openD1`): a transaction's
  writes sent as one batch; an extension's unique value asked first, since a
  write's count is known only after the batch; at most 100 values in one
  statement (`Database.paramsAtMost`, used by the built site's writes).
- The media library in R2 (`r2Files`), under `media/<name>`.
- A new site starts as on a server (`fill`, moved to `start.ts`): the theme
  published, the sample pages as drafts. The first owner's link is written to
  the Worker's log until the installer hands it over (d9).
- `test/worker-runtime.test.ts`, run by CI with `UHLAKA_TEST_WORKER=1`, builds the Worker, starts it under
  `wrangler dev` (Cloudflare's runtime with a local D1 and R2), makes the
  owner, refuses a wrong password, publishes the home page and reads it back
  with its stylesheet and a font. `test/d1.test.ts` runs the store against a
  stand-in for D1 with D1's limits.

The visitor's address is Cloudflare's `cf-connecting-ip`.

**Steps 2–5 (2026-12-06, uhlaka #198):**

- **Step 2, d4.** `media-files.ts` reads and makes pictures through
  `Pictures`: Bun's image library on a server, the Images binding in the
  Worker (`imagesPictures`, `makePicturesWith`), each size made once at
  upload as WebP. A JPEG taken on its side is said as it is shown
  (`exifTurned`). The separate S3 storage is not offered on R2.
- **Step 3, d3.** A build may have a time (`budgetMs`, 20 s in the Worker).
  Past it, once it has drawn at least 25 files, it keeps what it drew as the
  generation it was making, notes where it stopped (`built_state`
  `paused`), and the Worker puts a message on its queue; the next build, from
  the queue or a request, takes the files already drawn and draws the rest.
  Nothing it drew is live until the whole build is. Pages are kept in
  Cloudflare's cache by the site's live generation (ADR 0117 d9).
- **Step 3, d5.** The cron trigger, each minute, runs `EditorServer.tick`
  (one look of the clock, then what is left to draw); background work is
  waited for with `ctx.waitUntil(server.settle())`. Since the trigger reaches
  one isolate or another, when it last looked is kept in what they share,
  and `/_/health` reads it from there.
- **Step 3, d6.** Mail goes through `SmtpConnect`: Bun's sockets on a server
  as before, `cloudflare:sockets` in the Worker, TLS on port 465 and STARTTLS
  on any other TLS port. Port 25 is refused when it is saved in
  Settings → E-mail, which says why as soon as it is typed.
- **What isolates share** (sessions, tries, locks): `d1Shared`, a table in D1,
  each call one statement.
- **Step 4, d7.** `src/worker/extensions.ts` (`dynamicRunner`) loads each
  extension's code with the Worker Loader binding (`LOADER`), keyed by its
  name and hash, with `globalOutbound: null` (no network at all: an extension
  calls out with `host.fetch`), no `env`, and a runner module whose host is
  an RPC object answering the same questions as a server's runner. The
  host's methods are one list (`extension-host.ts`). Without the binding, an
  extension that runs code is refused.
- **Step 4, d8.** `backup.ts` keeps backups on a shelf: a folder on a server,
  the R2 bucket under `backups/` in the Worker (`r2Shelf`), written as gzip
  in 8 MB parts as it is made. The copies to S3 or a folder are a server's;
  on Cloudflare the backups are in R2, beside D1's Time Travel.
- **Step 5, d9.** `uhlaka cloudflare [name]` (`src/site/cloudflare.ts`) runs
  `wrangler` at the version the program is tried with (the program itself as
  Bun, `BUN_BE_BUN=1 uhlaka x wrangler@…`): sign-in in the browser, the plan
  read from the account's subscriptions (refused when it is free; left to
  Cloudflare's own refusal when it cannot be read), the D1 database, the R2
  bucket and the queue made once, the Worker sent with its bindings, its cron
  trigger and five minutes of CPU, and the first owner's link printed. Its
  secret is the Worker's secret `UHLAKA_SETUP`, so every isolate gives the
  same link. What it made is kept in `~/.uhlaka/cloudflare/<name>/site.json`;
  run again, or after `uhlaka update`, it sends the new version to the same
  Worker. `uhlaka cloudflare domain <host>` serves it at the owner's domain.
  The Worker is the release's `uhlaka-worker.json` (`bun tools/worker.ts
  --pack`), listed in the signed checksums. `install.sh --host=cloudflare
  [--name=]` installs the program and runs the step; `install.ps1` does with
  `$env:UHLAKA_HOST = 'cloudflare'`.

Not built yet: a Cloudflare column in the speed figures (its bench is
ADR 0147).

**The first run on a real account** (2026-12-08, Workers Paid, a
`workers.dev` address, alpha.17 from the sources): `uhlaka cloudflare` made
the D1 database, the R2 bucket, the queue and the Worker (5.3 MB) and printed
the owner's link; the owner's account, a wrong password refused, pages saved
and published, a picture's WebP copies by the Images binding, a backup in R2
read back and put back, an extension installed and its action run in a
Dynamic Worker, a page published by the cron trigger at its set time, and
the edge cache's hits all worked, with no exception in the Worker's log. It
found two faults, fixed in the same piece of work: the installer read
`wrangler`'s JSON from the first bracket it printed, so a warning before it
(behind a proxy) stopped it at the database (`jsonIn`); and a new isolate
checked each of the store's 70 tables and indexes in a trip of its own to
D1, about three seconds before its first answer, now one batch (a later
isolate's opening went from 85 trips to 28, and its wall time in the
Worker from 2 to 4 s down to 0.4 to 1 s). Seen there: a save or a publish took
about 2 s, as it made some 45 trips to D1 one after another, eleven of them
reading the site's settings again. Since then (David, 2026-12-08, "da") a
request keeps the settings it read until it writes (`d1Request` in
`src/site/d1.ts`, the Worker's `fetch` runs in it), and the admin's lists
are read at once rather than one by one. Tried again on the same account: a
save went from 2.2 s to 0.9 s and a publish from 2.4 s to 1.2 s (medians of
ten, seen from the test machine). Left for later:
Cloudflare started the cron
trigger about ten minutes after the first upload; and a Worker that consumes
a queue cannot be deleted before the queue's consumer is removed, so taking a
site off Cloudflare goes in that order (the guide says it).

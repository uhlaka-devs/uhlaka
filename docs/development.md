# Working from the sources

Needs [Bun](https://bun.sh) 1.4 or newer.

```sh
bun install
bun run cms init site.db              # a new site with sample pages as drafts, in one file
bun run cms edit site.db              # the site and its editor; open the address it prints
bun run cms run site.db               # the site alone, for visitors
bun run cms export site.db dist       # or the published site as static files (site.zip: as a ZIP)
bun run cms export site.db site.uhlaka.json   # the content in one file; `import` takes it back
```

A new site starts with the sample pages (the ready-made pages of ADR 0107
d1, as drafts) or, with `--start=empty`, with an empty home page. The tests
and the browser tests use `--start=demo` instead: a published furniture
workshop ("Atelier Nord", `src/site/demo.ts`) they are written against.

The site's forms, comments and search are answered by its own server. To be
told of a message by email, set `UHLAKA_SMTP` and `UHLAKA_MAIL_TO`. A site
exported as files can send its forms to the small form service (ADR 0019): run
it where visitors can reach it, put its address in Settings, and export
again:

```sh
UHLAKA_SMTP=smtps://user:pass@mail.example.com UHLAKA_MAIL_TO=you@example.com \
  bun run cms forms site.db 4322     # receives at /send; messages show in the admin
```

With `smtps://`, port 465 (the default) is TLS from the start; any other port,
such as `smtps://user:pass@mail.example.com:587`, turns to TLS with STARTTLS.

`site.db` can be a Postgres or MySQL address instead of a file, and every
command takes it the same way (ADR 0013):

```sh
bun run cms init postgres://user:pass@localhost:5432/mysite
bun run cms edit mysql://user:pass@localhost:3306/mysite
```

MySQL 8.4 must allow `mysql_native_password` for the site's user for now
(`--mysql-native-password=ON`); Postgres needs nothing special. To run the
store's tests on them too, set `UHLAKA_TEST_POSTGRES` and `UHLAKA_TEST_MYSQL`
to the address of an empty database each.

The admin opens on the list of pages, with the navigation in groups: Content,
Design, People and messages, Tools. Choose a page to open it in the builder.
There, click any text on the page and type. Add blocks from the left, style the
selected block on the right, then Publish. **Design** opens beside the page: the
site's style (start from a ready-made one, then change the colours and
typefaces), the header with its menu and the footer. A click on the header or
the footer in the page opens it there. The style is published separately from
pages, with **Publish the style**. **Settings** holds the rest: the name,
languages, address, forms, e-mail and so on. `export` writes what is published; serve `dist` with any static file
server, and read what it says a static host cannot do.

To bring a WordPress site: in WordPress choose Tools, Export, All content. Then open
**Import** in the admin and choose the file; it shows what would come over before
anything is written. Or, from the command line:

```sh
bun run cms import site.db export.xml   # a new site.db from the export
```

Add `--types=portfolio,team` to bring a plugin's kinds of entry as content types, and `--categories=projects` to make the posts of a category a content type of their own (ADR 0016).

It copies the images, rewrites links, keeps old addresses working, and prints
what could not come over (forms, shortcodes, comments).

The address `edit` prints carries a key. The editor answers only on your own
computer and only to that key.

To let a client edit their site from anywhere, serve the editor at an address
of its own, behind a server that holds the certificate (ADR 0022):

```sh
bun run cms serve site.db --public=https://cms.example.com   # listens on 127.0.0.1:4321
```

While the site has no owner it prints a link that works once, for an hour: open
it and make the owner's account. The owner invites others from **People**; an
editor writes and publishes pages, posts and entries, and the rest stays with
the owner. Locked out: `bun run cms reset-link site.db you@example.com --public=https://cms.example.com`.

## Checks, coverage and builds

```sh
bun run check              # types, then tests
bun test                   # tests only
node e2e/editor.cjs        # the editor in a real browser, start to exported files (needs Playwright)
```

`bun test` runs every test file in one process, and in an order that changes
from run to run. A test file that changes something the whole process shares
gives it back when it ends: a Worker hook (`connectMailWith`,
`makePicturesWith`, `readFontsWith`), a `mock.module`, a global. A file that
runs after it would otherwise get its stand-in: once, a mail test timed out
because the Worker's tests had left mail going through a socket that never
answers. To look for such a leak, run the files in another order with
`bun test --randomize --seed=<n> <files>` (it also reorders the tests inside
each file, and some of them rely on their order, so read only the leak).
CI gives each test 15 seconds (`--timeout=15000`) instead of Bun's 5: the
shared runners stall now and then, and a test of 2 seconds once took 16.

Coverage is counted over the whole source tree: the unit tests, and what the
browser ran in the end-to-end tests, traced back to the source lines. CI fails
when it drops under the floor in `package.json`, or when a source file is
measured by no test.

```sh
bun test --coverage --coverage-reporter=lcov --coverage-dir=coverage
for t in editor import templates forms admin accounts translations export; do UHLAKA_COVERAGE=coverage node e2e/$t.cjs; done
bun run coverage           # the table, coverage/all.lcov, and the gate
```

```sh
bun tools/build.ts dist-bin --targets=linux-x64   # the program as one file (all platforms without --targets)
```

The desktop app (ADR 0087 d2) is a small launcher in Go (`desktop/`) around that program: `uhlaka desktop <folder>` (`src/site/desktop.ts`) makes and serves the site, and the launcher starts it, opens the browser and draws the icon in the tray. The two speak by lines on the program's output that start with `@uhlaka-desktop `. After `tools/build.ts`, `bun tools/desktop.ts dist-bin --apps=windows,linux` packs `Uhlaka-Setup.exe` and the AppImages (needs Go, `makensis` and `mksquashfs`); `--apps=macos` packs `Uhlaka.dmg`, on a Mac only. `bun e2e/desktop.ts <the app>` tries one; the workflow "Desktop app" does it on the three systems, and the release publishes the files it tried. `cd desktop && go test .` runs the launcher's own tests. The icons are drawn from `brand/` by `node tools/desktop-icons.cjs`.

The site as a Cloudflare Worker (ADR 0116): `bun tools/worker.ts dist-worker` builds it, with `wrangler.json` beside it; `cd dist-worker && bunx wrangler dev` runs it on this machine with a local D1 and R2 (the first owner's link is in its log); `UHLAKA_TEST_WORKER=1 bun test test/worker-runtime.test.ts` builds, starts and uses it, as CI does: a picture's sizes by the Images binding, mail through `cloudflare:sockets`, the cron trigger, a backup in R2 and an extension in a Dynamic Worker. `bun tools/worker.ts --pack <file>` writes the Worker as one JSON, the release's `uhlaka-worker.json`, which `uhlaka cloudflare` sends to the owner's account (from the sources it builds it on the spot).

A release: set the version in `package.json` (alpha, beta and release candidate versions carry a dash, ADR 0045; which number goes up is ADR 0145: MAJOR when it breaks an extension, a style, the API or the MCP tools, or takes a database step that cannot be undone; MINOR when it adds; PATCH when it only fixes), write the release notes in `docs/releases/<version>.md` (the Release workflow publishes them; without the file it lists the merged pull requests), then push the tag `v<version>`, or run the Release workflow by hand.

The speed figures (ADR 0111) are measured again for each release: `bun run bench` (1,000, 20,000 and 100,000 articles; about 15 minutes), then copy `bench/results/all.json` to `bench/figures.json` and the table it prints to the guide "How fast Uhlaka is" in `uhlaka-website`, in one pair of pull requests. A figure worse by more than a fifth is explained in the release notes. `bun bench/publish.ts <entries>` measures one size; `--db=<address>` runs it on Postgres or MySQL. The Cloudflare column (ADR 0147): `bun bench/cloudflare.ts` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set (Workers Paid) makes a site for 1,000 and 20,000 articles on that account, measures it from this machine and deletes it; copy `bench/results/cloudflare.json` to `bench/figures-cloudflare.json` and the column to the same guide. `--local` tries it under `wrangler dev`, `--keep` leaves the site on the account, `BENCH_DEBUG=1` shows wrangler's log.

```
src/core/     documents and their rules; pure TypeScript, no database, no framework
src/blocks/   one Svelte 5 component per block type, and the shared layout CSS
src/site/     the store (SQLite, Postgres or MySQL), the static export, the editing server, the command line
src/parts/    the parts (ADR 0076 d6): the shop and visitor accounts, each loaded by its gate only when on
src/admin/    the editor: a Svelte 5 app and the script that runs inside the canvas
styles/       the ready-made styles, as JSON
desktop/      the desktop app's launcher, in Go (ADR 0087 d2)
languages/    the shipped language packs, as JSON (more from UHLAKA_LANGUAGES, and those downloaded, ADR 0137)
docs/adr/     decisions, with their reasons
```

Three rules hold everywhere:

1. **One list of block types** (`src/core/blocks.ts`). The renderer draws
   exactly those; a test fails otherwise.
2. **Nothing an author typed is ever markup or CSS.** Text is escaped by the
   renderer; a style value is a style token or a checked literal.
3. **The core imports nothing but itself.** A test holds it to that.

# AGENTS.md

For AI agents (Claude, Cursor, Codex and the others). Two jobs, two parts:
building a site **with** Uhlaka, and working **on** Uhlaka's code.

## Building a site with Uhlaka

Do not write HTML. A Uhlaka site is data: pages made of blocks, a style, a
menu, forms. Write that data as one content file, import it, and the owner gets
a site they can edit on the page from the first day.

1. **Write a content file** (`<name>.uhlaka.json`) that keeps to
   [`docs/content-schema.json`](docs/content-schema.json). Start from
   [`docs/examples/dental-clinic.uhlaka.json`](docs/examples/dental-clinic.uhlaka.json),
   a whole site: settings, three pages, a form and a post.
2. **Import it into a new site:** `uhlaka import site.db site.uhlaka.json`
   (from the sources: `bun run cms import …`). A new site takes the file's
   settings and style too; a site that already has pages keeps its own and only
   gains what it lacks. Read what the command prints: anything it could not
   take is listed there. Import into a file that does not exist yet, not into
   one `uhlaka init` made: `init` (and `uhlaka` in a new folder) starts a site
   with four sample pages as drafts, unless given `--start=empty`.
3. **Look at it:** `uhlaka edit site.db` prints an address with the editor and
   the site. `uhlaka export site.db dist` writes the published site as files
   and warns of what is wrong (a link to nowhere, two pages with one title).

Rules that keep the site editable and good-looking:

- **Only the blocks in the schema** (`$defs/block-*`), only their fields. An
  unknown block or field is dropped on import, silently.
- **Words, not looks.** A block's `content` holds what it says: never a
  colour, a size or markup. Rich text is a list of nodes (`paragraph`,
  `heading` 2–4, `quote`, `list`), with `bold`, `italic`, `code` and links on
  spans. The look is the site's style: leave a block's `style` out;
  pick a `variant` of the style if one fits.
- **A style is a document** (ADR 0121: Uhlaka has no themes). To give the
  site one, copy a file from [`styles/`](styles/) into `style.published`
  (Blueprint, Studio, Plain, Linen, Gazette, Meadow, Signal, Poster). A file that says `theme` is still read. Do not
  invent token names. Each has light and dark colours and follows the
  visitor's device (`"shows": "visitor"`); leave that as it is.
- **Pictures** are `{ "src": "https://…", "alt": "…" }`, or files carried in
  `media`. Every picture says what it shows in `alt`. To crop, turn, flip,
  tone or scale one to an exact width on a running site, ask the server
  (`POST /api/v1/media/edit`, MCP `edit_picture`, ADR 0149 d6): it keeps the
  result as a new picture and gives its `src`; point the page at it, or put
  it everywhere the old one is with `POST /api/v1/media/replace` (MCP
  `replace_picture`, owner's and editors' keys). The library's file is never
  changed in place (ADR 0127). Where a photo was taken is removed by the
  server from every picture, whatever sends it (ADR 0149 d2).
- **Accessible words** (ADR 0132 d4): a page's first heading is its hero's
  title (a page without a hero is named by its title, for screen readers
  only); go down one heading level at a time (rich text's `heading` 2, then
  3, then 4), write a link's words as where it leads
  (never "here", "click here" or "read more"), and give a block's own text
  and background colours only when they read at 4.5 : 1 or better. The site
  check lists what breaks these; nothing is refused for it. A shop in the EU
  publishes an accessibility statement: start the page from the page start
  `accessibility` (`pageStartBlocks('accessibility')`) and link it in the
  footer.
- **Players from other services** (`video`, `audio` or `embed` with a
  YouTube, Vimeo, Spotify, SoundCloud, Google Maps or OpenStreetMap address)
  reach visitors as a card that loads the player when they press Load, so the
  service sets nothing before they agree (ADR 0125). Leave `embedsAtOnce` out
  of the settings unless the owner asks for players to load at once.
- **Outside services** (ADR 0156): `settings.services` holds ids only
  (`analytics`, `ads`, `adsLabel`, `meta`, and one of `crisp` or `tawk`), set
  by the owner in Settings → Site and never taken from a content file. The
  list and each service's addresses are in `src/core/measure.ts`; the page's
  script, which asks the visitor first, is `src/site/measure-script.ts`. In
  `runtime.ts`, `file()` answers a page with no service allowed unless it is
  given `open`: only a page anyone may see, to someone not signed in to the
  admin. Keep any new page closed. What a page under `/_/` has to tell goes in
  a `measureMark`, never with a name, an address or an order's secret.
- **Every page** gets a `description` (one or two sentences, for search
  engines) and `inMenu` when it belongs in the menu; `settings.menu: null` lets
  the site make the menu from those pages. `published` the same as `draft`
  publishes it; left out, it stays a draft for the owner.
- **Ready-made sites** (ADR 0123): a content file with a `ready` part (`id`,
  `name`, `line`, `picture`, `needs`, and `words`: English → each language)
  is a whole site for one kind of business. The program's six are in
  [`sites/`](sites/) (`restaurant`, `clinic`, `office`, `shop`, `salon`,
  `portfolio`); `uhlaka init site.db --start=<id>` makes a site from one, and
  a running site lists them at `GET /api/ready-sites` and applies one with
  `POST /api/ready-sites/<id>` (`{ "how": "new" | "style" | "pages" }`, the
  owner only; `without: true` takes one whose extension is off, leaving out
  what needs it; `pages` adds them beside the site's own after a backup, never
  replacing a page). Start a new site for a common business from one of
  those rather than from nothing; its pages are drafts, and a page that still
  holds one of its example sentences (40 characters or more, in any of its
  languages) is not published. Fourteen more come in the data-only extensions
  `sites-community`, `sites-services` and `sites-leisure`
  (`uhlaka-devs/uhlaka-extensions`).
- **A page that works** puts blocks together the way the admin's ready-made
  parts do ([`src/core/patterns.ts`](src/core/patterns.ts), ADR 0107 d1): a
  hero, services, a picture beside text in a two-column group, testimonials,
  questions, a band with one button. Start from those shapes, with the site's
  own words.
- **On a phone**, a block may give six values of its own under `style.phone`
  (`paddingBlock`, `paddingInline`, `marginBlock`, `gap`, `fontSize`,
  `textAlign`), drawn up to 48rem (ADR 0107 d3).
- **Tabs** (`tabs`) hold one `group` child for each of `content.items`, at
  the same place: the item is the tab's title, the group its blocks. A
  **countdown**'s `until` is `{ "at": "<UTC instant>", "zone": "Europe/…" }`.
  **Features** take an `icon` from the schema's closed list. To show a
  gallery, testimonials or entries as a carousel, set `slide: true`; there is
  no carousel block (ADR 0107 d2).
- **A pop-up is a section** with `popup`: `where` (`all`, `layout` with
  `layout`, `pages` with `pages`), `when` (`now`, `5s`, `15s`, `half`,
  `leave`, `button`), `often` (`visit`, `7d`, `30d`, `always`) and `look`
  (`box`, `bar`, `side`). A button, a hero or the menu opens one with the
  address `#popup-<slug>`. Keep it short and always worth closing (ADR 0107 d4).
- **Who sees a block** (ADR 0107 d6): a block's `who` may hold `people`
  (`signed`, `guests`, or `members` with `levels`), `language` (one of the
  site's), and `from` / `until` (UTC instants, with the `zone` they are said
  in). Left out, everyone sees it, always. Such a block's words are never in
  a description, an excerpt, search or the site's public data; write the
  page's own `description` so it does not depend on them.
- **A block filled from elsewhere** (ADR 0107 d7): a block's `from` maps a
  text, rich-text, picture or link field to `field:<key>` (on a type's page
  or in a section shown in an entry: the entry's `title`, `excerpt`, `date`,
  `cover` or one of its type's fields) or to `site:name`, `site:phone`,
  `site:email`, `site:address` (the settings' business details). Use it on a
  type's page instead of writing one entry's words, and in a footer or
  contact band instead of copying the phone number.
- **Kept blocks** (ADR 0107 d8): the owner's own ready-made parts, kept
  with `GET`/`PUT /api/parts` (`{ parts: [{ id, name, blocks }] }`, at most
  60, ids made unique), shown under "Ready-made" as "Mine". Authors may read
  them; only the owner changes them. They are not page content and are not
  in `content-schema.json`. A block added from one, or pasted, gets new ids
  all the way down (`freshCopy`); a pasted style keeps only what the other
  block takes (`styleFor`).
- **A page or entry duplicated** (ADR 0128): there is no route for it.
  Read the page or entry, then save it under a new address, as a draft,
  the way the admin does (`copyPage`, `copyEntry` in
  `src/core/duplicate.ts`): new block ids, out of the menu, without its
  translations, `seoTitle`, date, comments or product SKUs.
- **Forms** are defined in `forms` and placed by a `form` block that names
  them. Every form asks for consent; the site has `contact` already. A field
  of kind `step` starts the next step (its label is the step's title); a
  field's `when: { field, is? }` shows it only once an earlier field is
  filled, or holds the option `is`; a `file` field takes `accept`
  (`pictures`, `pdf`, `documents`) and `most` (1–3 files, 10 MB each). A
  form's `to` adds up to three addresses its messages go to, and `then`
  names the page (its main-language address) the visitor goes to after
  sending (ADR 0107 d5). A form may add up a sum (ADR 0143): a choice's
  `prices` (one per option, in cents of the main currency, 0 for none), a
  number's `unit` (its price for one: it is then a quantity, 0–999), the
  form's `base` (a fee). The server counts the total, never the page. With
  `pay: true` (and a required `email` field with no `when`) a total above 0
  becomes a shop order of one line without a product, at the form's `rate`
  (one of the shop's), and the visitor goes to its page to pay. In a shop
  with other currencies (ADR 0151 d7) the form is drawn in each and the
  server counts the sum in the buyer's (the currency cookie), each price
  converted to the cent (`checkAnswers`' fourth argument); the order is
  made in it. A form may count more (ADR 0153 d4): a quantity's `steps`
  (`[{ from, unit }]`, from more and cheaper each; the whole quantity at the
  last step it reaches), the form's `percents` (`[{ label, percent }]`, -100
  to 100, each a line of the message), and `formula`, the total written by
  the owner in the main currency (not cents): numbers, `+ - * /`, brackets,
  comparisons, `min`, `max`, `round`, `if(c, a, b)`, the number and choice
  fields by id (`-` written `_`) and `sum`. Write a formula only with names
  the form has; one that does not read is refused on save and dropped on
  import.
- **More than one language:** `settings.languages`, and each page's
  `translations` (ADR 0032). Write the main language first. An entry written
  in one other language only has `only: "<code>"` and no translations
  (ADR 0117 d6); the WordPress import brings Polylang's and WPML's
  translations this way (d7).
- **The header over a page's hero** (ADR 0117 d5): a page whose first block
  is a hero may set `over: true` or `false` against its style's choice; leave
  it out to follow the style.
- **The logo's height** (ADR 0149 d4): `settings.logoSize`, 24–160 pixels;
  leave it out for the style's 40.
- **The header on a phone** (ADR 0118): `settings.header.call: true` puts a
  Call button beside the menu button on a phone, to the phone number in
  `settings.business` (drawn only while there is one). How the rest looks on a
  phone is the style's (`layout.header.phone`: `search` and `cart` `menu`,
  `logo` `smaller`, `button` `beside` or `hidden`); leave it to the style.
  `settings.business.profiles` lists the business's pages elsewhere
  (`https://` addresses, at most ten, told to search engines as `sameAs`);
  `settings.header.social: true` draws them in the header (ADR 0152 d7).
- **Videos and sounds** (ADR 0152 d6): a `video` block's `captions` is a
  WebVTT (`.vtt`) file carried in `media`, its `poster` a picture; a `video`
  or `audio` block's `playlist` lists up to 30 more files of the library
  (`{ video, title }` or `{ audio, title }`), played one after another. Neither works with a
  player of another service.
- **A different page for a category** (ADR 0152 d4): a type with categories
  may carry `categoryTemplates` (category slug → blocks) beside its
  `template`; an entry is drawn with the page of its first category that has
  one. A type's page's words in each language go in `template.words`
  (language → place → words), as a section's do.
- **A shop's products** (ADR 0065, ADR 0126): a product only downloaded or
  used has `product.delivered: false`; its `files` name files carried in
  `shop.files` (base64) and reach buyers only after payment. A type that
  sells may set `reviews: true`; reviews themselves are written by buyers on
  the site, never in a content file.
- **Google Shopping** (ADR 0165): `shop.settings.google: true` serves
  `/google-products.xml` (and `/<language>/google-products.xml`) for Google
  Merchant Center. A product's `gtin` (its barcode; each combination's own in
  `variants`), `brand` and `condition` (`used`, `refurbished`) are written only
  when known: never invent a barcode. `notOnGoogle: true` keeps one out. In
  code, the file is `googleFeed` in `src/parts/shop/google.ts`; an item's `id`
  is the product's address and must not change shape, or Google forgets it.
- **Shipping zones** (ADR 0134 d4): `ShopSettings.zones` lists countries
  (or `rest: true`, every country no other zone lists); a way that sends
  may carry `zones` (zone id → price). `methodsTo(settings, country)` is the
  one place that says which of the shop's own ways a country is offered and
  at what price: use it, never `settings.shipping` directly, in the cart and
  the checkout. Without zones it returns every way, as before.
- **More than one currency** (ADR 0134 d1–d3): prices are written in the
  main currency (`settings.business.currency`); `shop.settings.currencies`
  adds others, each with a frozen `rate` and a `rounding`. Write a
  product's own price in another currency only when the owner gave one
  (`product.prices: { "EUR": { "price": "9.99" } }`); left out, it is
  converted. In code, a price in a currency is `priceIn(product, variant,
  currency)`, never `priceOf` times a rate; the rates are read only by the
  clock or the owner (`keepRates`, meta `shop:rates`), never at a visitor's
  request. A page draws every currency (`data-currency`) and the site's
  script shows the buyer's, so nothing in a built page depends on the
  visitor. An extension that charges is told the order's `currency`; one
  that offers delivery is asked in the main currency, and its prices are
  converted.
- **EU VAT** (ADR 0134 d5, d6): the rates of every member state are
  `EU_VAT` in `src/core/euvat.ts`, carried and updated with a release
  (change `EU_VAT_AS_OF` with them); never fetch them. `vatRuleOf` says how
  an order is charged (`home`, `oss`, `reverse`), `rateThere` the rate of the
  same kind in the buyer's country. VIES is asked only at checkout, with the
  number alone (`viesCheck`; tests pass `vies` to `startRuntime`). An
  order's `tax` is what its invoice says: category `K` or `AE` with their
  exemption codes, and both VAT numbers.
- **Comments and who writes them** (ADR 0120 d1): a type with `comments: true`
  may set `commentsBy` (`signed`, or `members` with `commentLevels`, the
  member levels' ids); left out, anyone writes with a name and an e-mail.
  Replies are one level deep; a content file's comment carries `id` when a
  reply names it, and the reply carries `parent`.
- **Conversations** (ADR 0120 d2–d6): a type whose writers are known
  (`commentsBy`) may set `topics: true`, and with `categories: true` the
  `topicCategories` a visitor files a topic under; a visitor's topic is an
  entry of that type. The `community` block (`title`, `count` 1–50, `start`)
  lists every conversation of the site, pinned first, then newest activity,
  and offers the form to start one. Put it on a page of its own ("Community")
  rather than writing a list by hand. Questions, votes, the answer, reports,
  following and reactions are what visitors do on the site; a content file
  holds none of them.
- **A type's fields may have rules** (ADR 0109): `required`, `min` and `max`
  (characters, a number's value, a group's items), `format` (`email`,
  `phone`, `url`, `code`), `unique`, `when: { field, is }` (shown only
  when a yes-or-no or a choice holds a value), and `notBefore` (a number or
  a date never below another field of its kind: an end not before its
  start, ADR 0154 d8). An entry that breaks them is
  kept as a draft and not published: fill every required field. A field of
  kind `group` holds a list of items, each with the group's `fields` (one
  level, no links to entries). A type's `list` and an `entries` block may
  keep entries by `where` (`[{ field, op, value }]`, ops `is`, `not`,
  `from`, `to`, `set`, `empty`) and order them by a field (`order`).

**Working on a running site** rather than a file: its public API (ADR 0101)
is at `/api/v1/`, described at `/api/v1/openapi.json` and in
[`docs/openapi.json`](docs/openapi.json). Ask its owner for a key (Me → API
keys); a key that sends for review is the right one for an agent. Publishing
an entry that breaks its type's rules is answered `422` with `fields` (each
problem's `path` and `rule`); `GET /api/v1/types/{type}/entries` takes
`where=price:from:10;kind:is:Talk` and `order=-price` (ADR 0109). An agent
that speaks MCP (ADR 0103) is given the same calls as tools at `/api/mcp`
with that key, or by `uhlaka mcp <site.db>` on the computer that holds the
site; Me → AI agents in the admin gives what to paste.

An agent's key is never asked for a second factor, even on a site whose
owner requires one of people (ADR 0106 d4); everything it writes is in the
owner's activity log under the key's name (People → Activity). Give each
agent its own key, named for it, so the owner can tell what each did and
remove one without stopping the others.

- **Read what was done** (ADR 0108 d2): with a key of the owner's that may
  `activity`, `GET /api/v1/activity` (or the MCP tool `read_activity`) gives
  the activity log, newest first; `key=<its name>` gives what one key did.
  Check what you, or another agent, already did before you go on. The
  addresses people came from are not given.
- **How often** (ADR 0140): calls are counted a minute at a time, by default
  120 from one address without a key, 600 with one key, of which 60 write
  (`PUT`, `POST`); the owner may change these under Me → API keys. Every
  counted answer says what is left (`RateLimit-Policy`, `RateLimit`); over
  the count the answer is `429` with `Retry-After` in seconds, and nothing
  was done. Wait that long, then go on; do not retry at once. MCP tools share
  their key's count.
- **A paused key** is answered 403, `"this key is paused"`, on every call,
  MCP included (ADR 0108 d3). Stop and tell the person: they resume it under
  Me → AI agents, where they also see what each key may do and did lately.
- **Each of a person's keys has its own name**; a name already used is
  refused. Name an agent's key for the agent ("Claude Code", "Cursor").

- **Watching a site** (ADR 0110): `GET /_/health` tells any monitor, without
  a key, whether the database, Valkey, the clock, the extensions and the last
  backup are well (`status` `ok`, `degraded`, or `down` with `503`).
  `GET /_/metrics` gives the server's numbers in Prometheus's format to an
  owner's key with the `metrics` scope. Read health before you blame your own
  calls for a slow or failing site.
- **How fast it is** (ADR 0111): the measured figures for 1,000, 20,000 and
  100,000 articles are in [`bench/figures.json`](bench/figures.json) (with
  the machine, the version and the date) and in the guide "How fast Uhlaka
  is" on uhlaka.org. Quote those, never a guess; `bun run bench` measures
  them again on the machine at hand. On Cloudflare (ADR 0147) they are
  measured from outside, round trip included, by `bun bench/cloudflare.ts`
  on a real account, into `bench/figures-cloudflare.json` once a run is
  published.

What Uhlaka is and what it does: [README.md](README.md),
[docs/status.md](docs/status.md).

## Working on Uhlaka's code

- **Security and dependencies.** Vulnerabilities are reported privately, as
  [`SECURITY.md`](SECURITY.md) says; never discuss one in a public issue or
  pull request before its fix ships. Dependabot (`.github/dependabot.yml`)
  opens weekly grouped updates for the bun packages, the GitHub Actions and
  the Docker base image; treat them like any pull request: `bun run check`
  and the CI `check` job must pass before one is merged. TypeScript stays on
  6 until svelte-check checks the whole project with 7 (the reason is beside
  the ignore rule in `dependabot.yml`).
- **Read the decision first.** Every decision is an ADR in
  [`docs/adr/`](docs/adr/), written before the work it decides; a change of
  direction gets a new one, marked *Proposed* until the maintainer confirms
  it. [ADR 0037](docs/adr/0037-direction.md) says where Uhlaka is going.
- **Version numbers** (ADR 0145): `MAJOR.MINOR.PATCH`. MAJOR when a release
  breaks what ADR 0141 d1 keeps (the site's data, `/api/v1/`, the MCP tools,
  the extension contract, a style) or takes a database step that cannot be
  undone; MINOR when it adds and breaks nothing; PATCH when it only fixes.
  The phase follows a dash: `-alpha.N`, `-beta.N`, `-rc.N`. Alpha is
  `0.1.0-alpha.N`, beta starts at `1.0.0-beta.1`. A change that would break
  what ADR 0141 d1 keeps, in beta or in `1.x`, needs its own ADR.
- **The site is served by Uhlaka's own server** (ADR 0044); the static export
  is an option for simple sites. Extensions run in a process of their own with
  only what they declared (ADR 0026, ADR 0041).
- **Our extensions live in [`uhlaka-extensions`](https://github.com/uhlaka-devs/uhlaka-extensions)**
  (ADR 0096), signed and listed; only the statistics stay here, in
  `extensions/stats/`. A feature that holds a key to an outside service and only
  talks to it is an extension, not the program's (ADR 0076 d1b, d6): Google
  Search Console left the program for one (ADR 0129). An extension imports nothing of the program, only its
  own folder, the SDK ([`sdk/`](sdk/), MIT, `@uhlaka/sdk`) and packages
  (ADR 0095); `test/gates.test.ts` holds the statistics to that. A change to
  the extension format or the host here is followed by moving the submodule
  in `uhlaka-extensions`. An extension's `find` by a unique field reads one
  row (`extension_unique`); any other is narrowed by the database first to
  the rows whose kept text holds each exact value it asks for (`findPieces`,
  `"field":value` in the compact JSON every row is kept as; `contains` of the
  dialect), then `findRows` decides. Keep every write of `extension_rows.data`
  `JSON.stringify` with no spaces, or a narrowed search misses rows. Each action of an extension is one transaction: its
  own writes are held and kept together when it answers, or dropped
  (`src/site/extension-work.ts`), so two running at once do not see each
  other's: work to be done once claims a name first (`host.claim`, d6); at most four calls of one extension at once,
  256 MB, off after five crashes in ten minutes (ADR 0110). The seccomp filter
  (`src/site/confine.ts`) also refuses ptrace and other processes' memory, and
  a package's signature is checked again at each start (ADR 0117 d8).
- **Backups' copies sent elsewhere** may be sealed with the owner's passphrase
  (`src/site/backup-crypt.ts`, ADR 0117 d2); `uhlaka restore` reads it from
  `UHLAKA_BACKUP_PASSPHRASE`. Never log or show it.
- **Ready-made sites and styles of an extension** (ADR 0123 p3, p4): the
  manifest's `sites` (at most 6, 8 MB in all) and `styles` (at most 6) are
  carried whole in the package (the packer reads the files the folder's
  manifest names), so the signature covers them; `parseExtension` checks the
  `ready` head and the style, and installing reads each site as a content
  file (`readReadySite`). A package is at most `EXTENSION_PACKAGE_MAX_BYTES`
  (14 MB); its code still at most 5 MB. `readySites` lists those of
  extensions that are on after the program's; the state's `siteStylesFrom`
  names the extension of each style it brought. A ready-made site's words
  live in its file (`ready.words`), never in the language packs; a new
  language for the program's six is a test failure until every word has it
  (`test/ready-sites.test.ts`), and the tools that wrote them are in
  `uhlaka-private`'s `drafts/ready-sites/`.
- **A site from its description** (ADR 0157): the question `site.draft`, in
  any format, answered with `{ site }`: choices from the lists the program
  sends (`DRAFT_PARTS`, the styles, palettes, pictures, icons) and plain
  words, never blocks or HTML. `cleanSiteDraft` in `src/core/sitedraft.ts`
  keeps a price, hours, a name or a contact detail only when the owner's own
  words hold it, and takes nothing a client is supposed to have said; never
  loosen that, and never trust the extension to have done it. A new part goes
  in `DRAFT_PARTS` and `draftBlocks`. The draft lives in the store's `meta`
  until `takeDraft` copies it in through `copySite`, as a ready-made site.
- **Ready-made templates of an extension** (ADR 0090 d5): a type in the
  manifest may carry `templates.list` and `templates.entry` (at most four
  each), cleaned by `cleanReadyList` / `cleanReadyEntry` in
  `src/core/ready.ts`; nothing but the choices of ADR 0090 d1 and the
  places of the trait's own parts is kept.
- **A product that renews** (ADR 0112): only an extension's trait marks a
  type's number field `renews` (the months); the shop then sells the line one
  at a time and puts `renews` on the order's line. A renewal is always a new
  order, made by `host.orders.again`, taken by the way that paid when it
  answers `checkout.again`, otherwise sent to the buyer; never a charge
  outside an order. Since ADR 0151 d4 a trait may also mark a choice of
  two options `renewsIn` (months, then weeks: the second makes `renews`
  count weeks, at most 52) and a number `trial` (days free, 1–90); read
  them with `renewalOf`, never the fields yourself. A line with days free
  costs 0 and keeps `trial`; a buyer (address or account) gets them once
  per product (`hadTrial`). A plan changes only through an extension:
  `host.orders.again(id, product, to)` renews into another plan,
  `host.orders.changePlan(id, product, to, { from, until, currency })` makes
  an order at once less what is left of the period (the order's `changes`
  names the earlier one); with `currency` it is in that one, what is left
  converted from the earlier order's at its frozen rate (ADR 0154 d4). A coupon with `renewals` is taken off renewals
  again without taking a use (d5).
- **A booking paid** (ADR 0114): an extension that uses `orders` makes an
  order of one product with `host.orders.make` (its price now, a `detail`
  under the line, no delivery); the buyer chooses how to pay on the order's
  page. With `deposit` (1–99, ADR 0154 d10) the order holds that percent, a
  line for each VAT rate (`depositLines`), the whole in `data.deposit`;
  `host.orders.rest(id, tell?)` makes the rest once it is paid: the whole
  less each deposit line, a line of **quantity -1** at its rate (`restOf`).
  Such a line takes no coupon share (`goodsByRate`, the invoice's discount,
  `discountShares`): anything new that reads order lines must allow it. An extension writes to a visitor's address only when they typed it
  into one of its blocks (`host.mail.send(address, …)`, kept in the
  extension's `~addresses`, at most 10 an hour); a page a route answers may
  carry `posts`, buttons that post back to it; a block's field may be a
  `time`; a view may be placed in `shop`, a screen in the Shop group.
- **Text messages** (ADR 0153 d2): an extension that sends them answers
  `sms.send` (`texting` in `src/site/extensions.ts`, the first that is on),
  with `{ to, text, what, language, from }`, `to` a number in international
  form or `owner` (the owner's number, kept only by that extension). Another
  extension sends one with `host.sms.send(number, text, what)` (`uses:
  ["sms"]`), only to a number typed into one of its blocks with a field of
  kind `texts` ticked (kept in its `~numbers`, `cleanNumber` and
  `numberMayBeTexted` in `extension-addresses.ts`, at most 5 an hour), or to
  `owner`. The box is never required, and `store.extensionBlocks()` leaves
  it out while no text-message extension is on. The shop's texts
  (`ShopSettings.texts`, `textAbout` in `shop.ts`) go only to a buyer whose
  order has `data.texts` (the checkout's box) and to the owner, each off
  until turned on; their words are the site's (`textOrder*`). Never send a
  text that is not about something the visitor did, and never to a list.
- **A newsletter** (ADR 0115): a message to an address a visitor gave may
  name `entry` (`<type>/<slug>` of one of the extension's own types,
  published): the program fills `{title}` and `{text}` with its words as
  plain text, never the extension. `unsubscribe` (a page of the site) fills
  `{unsubscribe}` and adds `List-Unsubscribe` and `List-Unsubscribe-Post`
  (RFC 8058); that route must leave on a plain POST with no other values. A
  view may be placed in `people`, a screen in the People group. No tracker
  in a message, ever.
- **People brought from another service** (ADR 0159): an action
  whose one `ask` is of kind `people` (with `uses: ["mail"]`, run only from a
  form view) takes `{ people, file, at }`, at most 500 at a time, and answers
  `{ added }`. The program keeps each address as `brought`: one message
  ever, no `entry`, with a link to the extension's own page, until a POST
  there carries the secret (`given`) the program put in the link. Forgotten
  before that, only its hash stays. Never add a way around the one message.
- **Stays, people and lists** (ADR 0148): `host.orders.make` takes
  `quantity` (1–366, the nights of a stay) and `coupon` (the shop's own rules
  decide; an error starting `coupon:` makes no order). `host.orders.refund`
  gives back a whole order only by the way that paid, when `orders.get` says
  `refundable: true`; otherwise it throws and the owner refunds. A block's
  `select` may take its options `from` a text field of the entry (one a
  line), and any field may be shown only `when` an entry's field holds one
  of some values. A calendar view may draw a row `until` a date and choose
  `by` a field. A trait gives up to 16 fields (`TRAIT_FIELDS_MAX`).
  `mail.send` with `entry` and `html: true` adds an HTML part the program
  draws (`src/core/mailhtml.ts`, the site's look, inline styles); an
  extension never writes HTML into a message itself.
- **Bookings that repeat, take several services or cost more on some days**
  (ADR 0153 d1): `host.orders.make` takes `lines` (up to `MAKE_LINES_MAX`,
  24, each `{ product, quantity, detail, on }`) for one order of several,
  and `on`, the days a line is for, one of it a day. Such a line is priced
  by the program from the product's rules by day or season: a trait's
  `longtext` field marked `prices` (one per type that sells), read only by
  `parsePriceRules` / `priceOn` in `sdk/prices.ts`, which the shop and the
  extensions import alike, so what an extension shows is what is charged.
  Days of different prices on one line are refused; never let an extension
  send a price. `host.orders.refund(id, reason, { line, quantity })` gives
  back part of one line (one date of a series); `order.refunded` then says
  `refund.partial`. A trait's fields are counted apart from the owner's
  (`MAX_TRAIT_FIELDS`, 16, beside `MAX_TYPE_FIELDS`, 12).
- **Conversations** (ADR 0120): what a visitor does besides a comment posts
  to `/_/topic`, `/_/vote`, `/_/answer`, `/_/report`, `/_/follow`, `/_/react`
  (`src/site/conversations.ts`, reached through the form service, a plain
  form each, no script). Their tables sit beside `comments` (schema 13):
  `conversations` (who started a topic, question, closed, pinned, answer),
  `comment_votes`, `comment_reports`, `reactions`, `follows`, `notices`,
  `notice_settings`; a hidden comment is `approved = 2`, a reply by the site
  has the writer `@site` (`@site:<user id>`, ADR 0149 d9). A page never holds a visitor's account id: a
  writer is shown by `publicId` (`/_/people/<id>`), and the asker's "Mark as
  the answer" is kept between `visitorMarks` that `showWho` passes only for
  that profile. Everything a visitor did is in their data download and goes
  with their account (`forgetVisitorConversations`). Those who follow are
  told from the store's events (`conversationNotices`), the digest goes from
  the runtime's chores through the mail queue, and the count in the header is
  the cookie `uhlaka_notices` the site's script reads. With the AI extension
  (d7) the program asks `comment.check` (`none` says nothing; a reason is kept
  as a report by `@check`), `conversation.similar` before a question is
  posted, and `conversation.summary` once a conversation has 20 comments
  (`conversationSummaries`); a summary is kept in `conversation_summaries`
  and shown only after a moderator approves it. Never let an extension's
  answer publish or remove anything by itself. New replies (d8) are
  server-sent events at `/_/live` (`src/site/live.ts`), on a served site
  only; the site's script then reads the page again.
- **A visitor's picture** (ADR 0130): given in My account
  (`/_/account/picture`, a plain multipart form), made a 256×256 WebP by
  `profilePicture` and kept in `visitor_pictures`, never in `media`. A page
  draws the writer's initial (`initialOf`) and, for a visitor, the picture
  at `pictureHref(publicId)` over it; that address answers an empty SVG when
  there is none, so a built page never says who gave one. The owner removes
  one with `DELETE /api/visitors/picture`. A content file holds no pictures
  of visitors.
- **Ways a visitor signs in** (ADR 0138): `VisitorSettings.ways`
  (`password`, `code`, `passkey`, and the four providers; `normalizeWays`
  keeps a password or a code on). A code by e-mail
  is eight digits, one per attempt: the attempt's secret is the cookie
  `uhlaka_code` (Path `/_/account`), and `Shared` keeps, for ten minutes,
  `visitor-code:<hash of the attempt>` (the address, the hash of attempt and
  code, tries) and `visitor-code-link:<hash of the link's secret>`; never the
  database, never a log. Five wrong tries spend the attempt only; wrong codes
  are not counted with wrong passwords, so no one can lock a visitor out. A
  code goes only to an account, or to someone new while sign-up is open, and
  the page says the same either way. An account made by a code has
  `password` `''`: `hasPassword` decides what My account offers. The code's
  link only shows a button (GET); the POST signs in, so mail scanners sign
  nobody in. Passkeys (`ways.passkey`, d4) reuse `src/site/webauthn.ts`:
  table `visitor_passkeys` (credential, label, public key, count; backed
  up, in "Download my data" by name only, deleted with the account). Their
  forms are plain forms marked `data-passkey="get"` or `"make"` with the
  question in `data-options`, hidden until the site's script shows them; the
  script puts the browser's answer in `answer` and sends the form, so it
  still fetches nothing but `/_/checkout/remind` and, for new replies, the page it is on. Each question is kept five
  minutes in `Shared` (`visitor-passkey-sign:<challenge>`,
  `visitor-passkey-new:<visitor>`) and used once. Google, Apple, Microsoft
  and Facebook (d5, d6) are OpenID Connect written by us with WebCrypto and
  no library (`src/parts/visitors/oidc.ts`, one description per provider;
  `providers.ts` holds only the names and the owner's app, so the settings
  load nothing). `ways.<provider>` is on only while `providers.<provider>`
  has what it needs (`appReady`); the admin is shown each app through
  `shownVisitorSettings`, never its secret, and a secret not sent again is
  kept. The flow: `POST /_/account/with/<p>/start` (or `GET …/try` from the
  admin) keeps `visitor-with:<hash of state>` ten minutes and sets the cookie
  `uhlaka_with` (Path `/_/account/with`); the provider returns to
  `/_/account/with/<p>` (Apple posts there, the only address that takes a
  form from another site). Only `visitor_identities` (provider, subject,
  visitor, when) is kept: no token, no picture. An address that has an
  account, or one the provider does not vouch for (Facebook never; Microsoft
  only with `xms_edov`), is linked only after a code (`sendCode`, the
  attempt carries `pending`). Tests reach the providers through
  `startRuntime`'s `signInFetch`; `test/fake-provider.ts` is the fake.
  `account.made` carries `how`. Any other provider is `openid` (ADR 0138
  a5): the owner's `issuer` (https, normalized by `issuerOf`) and `label`;
  `descriptionOf` reads it by discovery (`describeOther`) at each start and
  finish, and its `subject` is kept as `iss:` + the SHA-256 of issuer and
  `sub`, so a new issuer never matches an old person.
- **A site closed to visitors** (ADR 0139): `store.closed()` /
  `setClosed()` (meta `closed`: `{ how: 'soon' | 'maintenance', until? }`,
  `normalizeClosed` in `src/core/closed.ts`); a change is a publication
  (`touch`). While closed, the build emits `_closed.html` (and
  `<prefix>/_closed.html` per language): the page of the site `closed`
  (`SITE_PAGES`), its own part drawn by `closedOwn`, in a layout without
  header, footer or pop-ups, its head marked `uhlaka-closed`. The runtime
  answers it (`closedAnswer`) before anything but `/_/health`: 200 and
  `noindex` off the home address for `soon`, 503 and `Retry-After` for
  `maintenance`, always `private, no-store`. Let through: the page's own
  files (css, js, fonts, pictures, `/media/`), `robots.txt`, `/_/send`,
  `/_/x/…`, a draft's link; a request the server marks `{ person: true }`
  (anyone signed in to the admin); the cookie `uhlaka_open` holding the
  owner's secret (meta `closed:secret`, given at `/_/open/<secret>`, a new
  one ends the old). Never add a route for visitors without deciding whether
  a closed site keeps it. The clock opens the site at `until` (runtime
  `chores`). A static export of a closed site is `closedExport`: the closed
  page as `index.html` and `404.html`, and only the files it shows. Admin:
  `GET`/`PUT /api/closed`, `POST /api/closed/link`, the owner's only.
- **The trash** (ADR 0155): the admin deletes through `store.putInTrash(kind,
  slug, userId)`; `putBack(id)`, `deleteForGood(id)`, and `forgetOldTrash()`
  from the clock after `TRASH_DAYS`. The row keeps the draft and what is
  published; versions, authors, notes, comments, conversations and reactions stay in
  their tables under the address `~<id>`, so erasing a person's data reaches
  them. A new table that names an entry must be moved in `moveBeside`, and a
  query over all of them must leave out addresses that start with `~`.
  `deletePage`, `deleteSection` and `deleteEntry` still delete for good (a
  moderator's topic, a ready-made site laid over another). Documents go to the
  same trash under their own kind (ADR 0169 d12, below).
- **Proposals** (ADR 0166): `src/site/proposals.ts`. In the editor's server
  `store` is `proposing(siteStore)`: a request with the header
  `x-uhlaka-proposal` reads the site with that proposal laid over it and
  saves into it. A new call of the admin is refused there until
  `partOfProposal` lets it in, and a new write until `proposedStore` keeps
  it; the connection refuses any other write. What must reach the site
  whatever the request says (accounts, the clock) uses `siteStore`. A setting
  joins `PROPOSED_SETTINGS` only if it frames every page. Only the owner
  accepts, in the admin: never a route of `/api/v1`.
- **An entry moved or locked** (ADR 0152 d1, d2): `store.moveEntry(type,
  from, to)` (`POST /api/move` with `kind`) moves everything that names the
  entry and adds a redirect for each language; a type that sells refuses it.
  A new table or key that names an entry by `type/slug` must be moved there
  too. An entry's password is a `page_locks` row keyed `entryLockKey(type,
  slug)`; a locked entry (`Post.locked`, never kept) stays out of the
  sitemap, search, feed, data files, `/api/v1/` and what extensions publish,
  and is named in lists without its excerpt. A new place that shows entries
  to everyone must leave it out.
- **Category pages and template words** (ADR 0152 d4, d5): meta
  `template:<type>@<category>` (and `:published`) beside the type's own;
  `store.entryTemplate(type, categories, published, language)` is the one
  place that picks an entry's page and puts in its words
  (`template:<id>:words`, kept by place). Every place that draws an entry
  goes through it; `mediaUsedBy` reads the category pages too.
- **Redirects** (ADR 0036, ADR 0142): one list, `store.redirects()`, cleaned
  by `normalizeRedirects` (`src/core/redirect.ts`). `from` is a path or a
  section ending in `/*`; `to` a path, an `https://` address, or after a
  section a prefix ending in `*`; `code` 302 or 410 (left out: 301). One
  address that is not gone is a small page in the build (`writtenAsPage`);
  a section and 410 are answered by the runtime through `redirectMatcher`
  and written only in `_redirects` and `.htaccess`. A list is brought with
  `importRedirects` (`POST /api/redirects/import`); never add regular
  expressions or a redirect made without the owner.
- **Invoices made by the site** (ADR 0122): with Settings → Shop → Invoices
  set to "Uhlaka makes them" (`maker: 'uhlaka'`), the shop numbers each
  invoice itself (`shop_invoice_docs`, one row per number, `code` =
  `<series>#<number>` so a number is given once) and keeps its data as made,
  never changed; a refund makes a credit note. The data is built by
  `invoiceDoc` (`src/parts/shop/invoice.ts`): each rate's VAT is the one the
  buyer was shown, and what rounding leaves goes on the discount, the
  delivery or the rate's last line. `ublOf` writes UBL 2.1 for EN 16931 and
  Peppol BIS 3.0; `invoicePdf` draws the PDF with the program's own writer
  (`src/parts/shop/pdf.ts`, no dependency; the typeface is
  `invoice-fonts.ts`, made by `bun tools/invoice-fonts.ts`). Both files are
  kept on the order (extension `''`, seen by the buyer). The site tells
  `invoice.made` / `invoice.cancelled` with the invoice whole, its XML and
  PDF in base64: to webhooks, and to an extension's action that declares
  `uses: ["orders"]` (one that does not is refused). Sending to a tax
  authority (ANAF, Peppol, SdI) is an extension's work, never the program's. An extension that sends one on says where it is with
  `host.invoices.sent(invoice, { place, state, reference, said, link })`
  (`shop_invoice_sent`), shown on the order and in `invoices.csv`;
  Romania's e-Factura is `efactura-ro` in `uhlaka-extensions`.
- **Money given back** (ADR 0135 d1): a refund, whole or a part, is kept on
  the order (`data.refunds`) and worked out only by `refundOf` in
  `src/parts/shop/refund.ts` (each line's share of the coupon by
  `discountShares`, the last piece taking what rounding left, so the parts add
  up to the total). Its credit note is a `shop_invoices` row of kind `refund`
  (id `<order>:refund:<refund id>`), made from `refundedPart`, the part as an
  order of its own; an order given back in parts never gets the whole storno.
  `POST /api/shop/refund` gives one; a payment extension is asked
  `checkout.refund` only when the owner chooses it, and a refusal keeps nothing.
  The order is claimed (its `updated_at`) before the extension is asked, so of
  two people giving money back at once only one asks it; keep any new way
  that moves money behind such a claim.
- **Planned sales, backorders, coupon limits** (ADR 0151 d1–d3): a
  product's `saleFrom` / `saleUntil` (UTC days, the last included) decide
  whether its sale holds: always ask `priceOf(product, variant, now)` or
  `saleOn`, never `product.sale` alone. A page's key carries `saleState`
  so the daily chore (`saleChores`) redraws only the pages whose sale
  started or ended. `backorders: true` (counted, not a gift card) lets the
  stock go below 0 (`take` returns what was owed, kept on the line as
  `backorder`); `inStock` is true for it, `onBackorder` says whether it is
  bought so now. A coupon's `products`, `categories`, `emails`, `free` and
  `renewals` live in `shop_coupon_limits` (code → JSON): read coupons with
  `readCoupons`, write their limits with `keepLimits`, never `asCoupon` on
  `shop_coupons` alone. `couponTakes` decides each line (`off`), and
  `totalsOf` shares the discount and its VAT among the lines taken only;
  `couponFor` is asked at checkout, once the address is known. Since ADR
  0154 d1 a coupon may also leave alone `notProducts`, `notCategories` and
  products on sale (`notSale`; a cart line's `onSale`), limit each buyer
  (`perBuyer`, counted by `usedByBuyer` at checkout and in `orders.make`),
  and be of kind `items` (`buy`, `get`, `once`: the cheapest pieces made
  cheaper by `value` percent, `couponPieces`); every limit is one of
  `COUPON_LIMITS` in `schema.ts`, and a new one goes there. A buyer is told
  apart by account, mailbox (`sameMailbox`) or phone (`samePhone`) through
  `ordersOfBuyer` (ADR 0154 d3). `saleFrom` / `saleUntil` may hold a minute
  (`2026-12-24T18:00Z`, with `saleZone`, ADR 0154 d2): compare them only
  through `saleOn` / `saleNext`, never as strings; `saleChores` looks at the
  next start or end and every five minutes.
- **Gift cards** (ADR 0135 d2): a product with `giftCard: true` (and
  `giftOwn: { min, max }` for the buyer's own value, kept on the cart's line
  as `amount`) is sold VAT-free, takes no coupon and is never delivered; its
  order line carries `gift: true` and `to` (who it is for, the day it goes).
  Cards live in `shop_gift_cards` under the hash of their code (`giftId`),
  never the code: it is kept plain only until the clock sends it on its day.
  `makeCards` makes them once the order is paid (`made_for` makes each
  once). At checkout `withCard` sets `Totals.card`; everything that asks for
  money uses `dueOf(totals)` (`askOf`, `payText`), never `total`. The balance
  is taken in one statement (`takeCard`), each use written to
  `shop_gift_uses`, given back on cancel. `withoutGifts` takes the cards off
  an order before any invoice or credit note (EN 16931 does not let category
  `O` sit with VAT); `invoiceDoc` shows a card as `paid` (BT-113). Between
  currencies, only `cardIn` / `cardTaken`. A content file holds no cards.
- **Carts left behind** (ADR 0135 d3, ADR 0153 d3): only a buyer who ticked
  the box at checkout (`remind=yes`, sent by the site's script to
  `/_/checkout/remind` as soon as it is ticked, or with the form) gets a row
  in `shop_cart_mails`, keyed by the cart's hash. The clock (`remindCarts`)
  sends the series' next `cartLeft` e-mail once the cart has not changed for
  that e-mail's hours (`settings.carts.mails`, 1 to 3, each later, a week at
  most), claiming the row first by its `token`. `token` holds the hash of
  each e-mail's link, space-separated (so every link works and their number
  is how many were sent: `sentCount`); no schema step was needed. The address
  is kept between e-mails and forgotten after the last, or when the series
  ends (`endSeries`: the tick taken away, the cart emptied, the stop link).
  The link (`/_/cart/back/<token>`) copies the lines into a new cart with the
  coupon of the last e-mail sent; an order from that cart marks it `back`
  (`cartOrdered`), counted for that last e-mail. Every row goes after 30
  days. The admin reads the counts, also by e-mail, at `/api/shop/carts`.
  The template's `{more}` says how many may follow.
- **Stock e-mails** (ADR 0135 d4): after checkout takes stock, `lowAfter`
  tells the owner (`stockLow`) once per stock key, the key written to
  `shop_stock_low` first; `stockRose` (called from the stock screen and from
  `giveBack`) deletes it when the stock is back above the number (the
  product's `lowStock`, else `settings.stockMails.under`), and, when the
  stock was 0, sends `stockBack` to each row of `shop_stock_waits` for that
  key and deletes it. `/_/stock` (POST) takes an address only while
  `settings.stockMails.back` is on and the stock is 0. `ShopShown.back` and
  `ShopShown.wishlist` decide what the product page draws; changing either
  setting rebuilds the site.
- **Wishlist** (ADR 0135 d5): the heart (`button[data-wish]`) is drawn
  hidden and handled only by the site's script, which keeps
  `{ items, removed }` in `localStorage` under `uhlaka-wishlist`. The page
  `/_/wishlist` draws a hidden form the script submits: not signed in, the
  POST is drawn at once (`data-wishlist="local"`); signed in, it is joined
  to `shop_wishlists` (account ∪ items − removed) and redirects to
  `?said=synced`, whose `data-wishlist-kept` the script writes back. The
  wishlist is in the visitor's data and deleted with the account
  (`shop.forgetVisitor`). The runtime's CSP has `connect-src 'self'` for the
  checkout's box.
- **Reviews asked for and their pictures** (ADR 0135 d6, d7): `askReviews`
  (the clock) e-mails `reviewAsk` once for an order completed
  `settings.reviewMail.days` ago (within 3 days of it), unless
  `data.noReviewMail`; `data.reviewAsked` is written first, compared with
  the data read. It lists only products the buyer (by e-mail) has not
  reviewed, each linked to `#review-<n>` on the order's page. The review
  form is multipart: the shop's `fetch` reads it only for `/review`;
  `reviewPicture` (media-files) redraws each as a WebP of at most 1600 px,
  which drops EXIF. Bytes are kept with `store.keepShopBytes`, rows in
  `shop_review_pictures` (backed up, their files too); visitors read them at
  `/_/review-picture/<id>` only while the review is shown, the admin at
  `/api/shop/reviews/picture?id=`.
- **A WooCommerce shop imported** (ADR 0136): read from the same WordPress
  export file by `planShop` (`src/import/woo.ts`), only when the file is
  WooCommerce's (variations, coupons, or products with `product_type` or a
  price; another plugin's `product` stays an ordinary kind). PHP's
  `serialize()` is read by `src/import/php.ts`, values only, never an
  object. The plan keeps prices before VAT and the tax class; `runImport`
  writes them through a `ShopImporter` (`src/parts/shop/importer.ts`) that
  the server and the command line give, so the import loads nothing of the
  shop. Imported reviews carry `order_id` `woo:<product>:<comment>`: never
  join them with `shop_orders` expecting a row. Orders and customers are
  never imported. A product's WPML or Polylang translations come as its
  translations (words, gallery, table of attributes; the price and stock are
  the main one's), one only in another language with `only` (ADR 0150 d4).
- **Products from a CSV** (ADR 0158): `planProducts`
  (`src/import/products-csv.ts`) reads Uhlaka's own columns
  (`PRODUCT_COLUMNS`, what `GET /api/shop/products.csv` writes) or
  Shopify's (Wix's and Squarespace's rewritten to them by `shop-csv.ts`)
  into the same `plan.shop`, and `runImport` writes it. A sum that
  can be read two ways is never guessed. Products already here change only
  in price or stock, only with `update=prices,stock`; never their words.
  Read and write any CSV with `src/core/csv.ts`.
- **The WordPress import's types and fields** (ADR 0150): a category or a
  kind goes into a new type or into one of the site's (`categories=news:work`,
  `types=portfolio:work`; `planImport`'s `siteTypes`, the plan's `into`).
  Advanced Custom Fields are read by `src/import/acf.ts` from the meta pair
  `name` / `_name` = `field_…`, with the `acf-field` items when the export
  has them and from the values when not; each becomes one of the type's
  fields (never with a rule), the entry's value in its `fields`. Galleries
  (block editor, `[gallery]`, Jetpack) become gallery blocks, 48 pictures
  each (`content.ts`).
- **A site moved by its address** (ADR 0161): `readOldSite`
  (`src/import/crawl.ts`) reads a public site through `publicFetch` only, no
  redirect followed unchecked; `readPage` (`oldpage.ts`) reads one page and
  `planOldSite` (`oldsite.ts`) makes the `ImportPlan` that `runImport` carries
  out. `POST /api/import/site` reads, `GET /api/import` says `reading` then
  `read`, `POST /api/import/site/run` writes. Products are never read from a
  page. Tests give `fetchSite` with `test/fixtures/old-sites.ts`; when a
  service changes its markup, add what it writes now there first.
- **Products to download and reviews** (ADR 0126): a product's `files`
  name files uploaded to `/api/shop/files` (`Store.addShopFile`), kept beside
  the library's files (never in a public bucket, ADR 0163) and named as they are, but listed only in `shop_files`:
  never add them to `media`, and never serve them but through
  `/_/order/<secret>/download/<id>`, which counts each download in one
  statement (`shop_downloads`). Links are given by `grant` when an order
  becomes paid (`paidFor`: on delivery, only once completed), and again from
  the Orders screen. `delivered: false` takes the delivery and the address
  out of checkout; a cart with files requires the box `digital` (the right
  to withdraw given up), kept as the order's `waived`. A review is one a
  product an order (`shop_reviews`, `id` the hash of both), written only from
  a paid order's page, shown once approved; what a product's page shows of
  them is in `ShopShown.reviews` and in that entry's own build inputs, never
  in every page's.
- **A picture edited** (ADR 0127): cropping, turning and flipping are the
  admin's, drawn on a canvas (`PictureEditor.svelte`, with the geometry in
  `src/core/crop.ts`) and uploaded through the ordinary
  `POST /api/v1/media`, so the server makes its sizes as for any picture.
  Never change a library file in place: its name is its bytes' hash, and
  pages name it. The result is a new picture, "<name> (edited)", with the
  original's `alt`; only the field it was edited from takes it. Its light
  and colour (ADR 0144 d4) go through `toneMatrix` / `applyTone` in
  `src/core/tone.ts` on the canvas's pixels, never the canvas's `filter`.
- **A picture edited by the server** (ADR 0149 d6): `editPicture` in
  `src/site/picture-edit.ts` reads the picture as a PNG through `pngPicture`
  (Bun's library, or the Images binding), turns, flips and crops the pixels
  (`transform`, the same order as `drawPlan`), tones them with
  `toneMatrix` / `applyTone`, and makes a WebP (a PNG stays a PNG) at the
  width asked for through the same library. `Store.editMedia` keeps it as a
  new picture with the original's `alt`; `cleanPictureEdit` cleans what an
  agent sends. The admin still draws on a canvas (`PictureEditor.svelte`);
  an edit's `width` is honoured by `drawPlan` there and `askedWidth` here.
- **Where a photo was taken** (ADR 0149 d2): `withoutPlace`
  (`src/core/placeless.ts`) wipes EXIF GPS fields and XMP that names a place
  in place, without moving a byte (a PNG chunk's CRC is counted again).
  `Store.addMedia` runs it on every picture before naming it; a new way into
  the library must go through `addMedia`.
- **Files dropped on the canvas** (ADR 0149 d1): `frame.ts` posts `files`
  (the `File`s, the place, or `onto` a picture, gallery or list of files,
  which take them in, ADR 0154 d5); the admin's
  `dropFiles` uploads each with `uploadFile` and inserts the blocks as one
  step. **An entry's title** typed on the page is an `h1[data-edit-title]`
  drawn only while that entry is edited, posted as `title`.
- **Links offered by name** (ADR 0149 d3): `linkChoices`
  (`src/core/choices.ts`, which also offers each entry in the site's other
  languages by its own title, ADR 0154 d6) gives the admin's `#popup-links` datalist and the
  canvas's `#cms-links` (sent with each render as `links`). A menu item is
  moved by `moveMenuNode` (`src/core/menu.ts`), which refuses a place inside
  itself, past `MENU_DEPTH` or in a full level.
- **The style's Undo and a style tried** (ADR 0149 d7, d8): the admin keeps
  `stylePast` / `styleFuture` (50 steps, changes under a second apart are
  one) used by the bar while Design is open; a ready-made style is shown on
  the canvas by name (`try` in `/api/render`, `/admin/site.css?try=`), never
  saved until chosen.
- **A reply by the site** is written `@site:<user id>` since ADR 0149 d9
  (`siteWriterFor`; test with `isSiteWriter`, never `=== '@site'`); its
  shown comment carries `face`, that person's picture from Me.
- **A file replaced everywhere** (ADR 0144 d1): `Store.replaceMedia(from,
  to)` (`POST /api/media/replace`, the owner and the editors) rewrites the
  address with `replaceMediaIn` in every copy that `mediaUsedBy` reads, plus
  sections, kept parts and the settings, drafts and published at once, and
  touches the site. A new place that holds a library file must be read by
  both, or deleting and replacing miss it.
- **The library of documents** (ADR 0169): every document of Media (PDF,
  office files, ZIP) is a row of `documents` (name, title, category,
  current file, published, who may open it) with its versions in
  `document_versions` (the last `DOCUMENT_VERSIONS_KEPT`, 10, besides the
  current one), its categories in `document_categories` (a tree) and the
  addresses it had in `document_addresses` (old names, and the
  `<hash>.<ext>` it was served at before schema 25). Its fixed address is
  `/media/documents/<name>` (`documentPath`, `documentNameOf` in
  `src/core/documents.ts`): pages and the files block link to it, never to
  the version's file. The runtime answers it at each ask (`documentAnswer`),
  never from the build, which keeps only a mark: `max-age=0,
  must-revalidate` with the version's file as ETag, 404 when withdrawn,
  `visitors.guard` and `private, no-store` when limited, 301 from an old
  address. The files are kept where files sold are (`this.shop`, ADR 0163),
  never at the public bucket's address. `addMedia` sends a document to
  `addDocument` (a name already taken is numbered: a new version is only
  ever `addDocumentVersion`, after the admin's list of what a drop will do,
  `planDocuments`); `media()` lists documents among the files, `name` the
  current file and `path` the fixed address, with `document`. The admin's
  calls are under `/api/documents`. A static export carries only a document
  anyone may open, and stops on a link to one withdrawn or limited.
  The files block may show a whole category (`category`, `below`, `sort`,
  d9): `fillDocuments` puts its documents (published, open to everyone) in
  `content.listed` wherever blocks are drawn (the build, the editor's
  `filled`, the previews), never in what is saved; a new place that draws
  blocks must fill them too. Every document or category change is in
  `TOUCHING`. Past `DOCUMENT_PAGE` (25) the site's script adds the search,
  order and pages (`data-documents`).
  The WordPress import brings documents (d10): `planImport` lists in
  `plan.documents` those the content links to on the old site and the
  attachments that are documents (`isDocumentAddress`), never a shop's paid
  download (`woocommerce_uploads`, `_downloadable_files`); one belonging to
  an entry that was not public comes unpublished (`hidden`). `runImport`
  fetches them with the same `FetchImage`, given the document limit
  (`MAX_BYTES.document`), keeps them through `addDocument` one at a time,
  and points every text that is a copied address (a link's `href`, a field)
  at the fixed address, its `#…` kept. One not copied is named in the notes
  and keeps the old address. Each copied one's address on the old site's host gets a
  redirect to the fixed address (`documentRedirects`, the path written by
  `strictPath`), never one under `/media/`.
  A deleted document goes to the trash (d12): a `trash` row of kind
  `_document` (`DOCUMENT_TRASH`) named by the document, which stays in
  `documents` withdrawn, so its name and old addresses stay taken
  (`documentAt` still finds it). Every query that lists documents, or picks
  one by its file, leaves those out (`NOT_TRASHED`); one in the trash is not
  changed. `putBack` and `deleteForGood` in `store-documents.ts` handle that
  kind before the pages' own. `planDocuments` takes a file of the other
  office format of the same name (`report.xlsx` for `report.xls`,
  `formatSibling`) as a new version; Media's folder upload makes each folder
  a category with `categoryForFolders` (`documentTree.ts`).
  A documents plugin's library (WP-Filebase today) comes as a package
  (d11, `src/import/filebase.ts`), one format for every plugin: a ZIP with
  `documents.json` (`format: "uhlaka-documents"`, `version: 1`, `source`
  any slug naming the plugin, `site`, `categories`, `files`, each file
  with `addresses`, the paths and `?query` it was downloaded at on the old
  site) and the files under `files/<path>`, read by `unzipFiles`
  (`src/site/zip.ts`: plain relative paths, stored or deflate, limits, CRC
  checked) and recognised by the import screen and `uhlaka import` from its
  first bytes (`isZip`). Nothing here knows one plugin's addresses.
  `runDocumentsPackage` makes the categories and documents (a role limit
  becomes `{ who: 'signed' }`, hidden becomes withdrawn, the date kept as
  the version's), keeps the plugin's ids and old addresses in
  `document_sources` by `source` (schema 26; `documentSource` resolves a
  renamed document), so a second run gives new versions instead of
  doubles, and adds a redirect for each old address that is a path
  (written by `strictPath`, which `redirectMatcher` also tries; a
  redirect's `to` may be a document's fixed address as it is). The
  WordPress import turns a known plugin's shortcodes (`LIBRARY_SHORTCODES`
  in `content.ts`: a list, a tree, a file, a link) into a files block with
  `waiting` (`{ from: <source>, kind, id }`, field kind `waiting`, never
  edited, drawn as nothing) or the old link; `fillWaiting` fills the
  blocks and points every link at a kept old address, run by the package
  import and at the end of `runImport`, whichever comes second. A new
  plugin is a reader in the exporter and, if it has shortcodes, a row of
  `LIBRARY_SHORTCODES`.
  The package is written on the old site by our own WordPress plugin,
  `src/import/uhlaka-documents-export.php` (GPL-2.0-or-later, as WordPress
  plugins are; Tools → Export for Uhlaka, administrators only, reads only),
  which the admin hands out as WordPress installs it at
  `GET /api/import/wordpress-exporter`. `uhlaka_export_readers` lists the
  plugins it reads, each saying whether the site has it and turning its
  rows into the package's (`uhlaka_export_wpfilebase`); the screen offers
  each one found. `uhlaka_export_package` takes a reader's categories and
  files and the folder, so `test/import-filebase.test.ts` runs both with
  PHP's command line where there is one; a file outside the plugin's folder
  is never read. A change to the package changes both sides together.
- **Mail** goes one way for everything the site sends (`siteMailer` in
  `src/site/site-mail.ts`): the environment's server, else Settings →
  E-mail, else the platform's; a form's or a comment's notice goes to
  `UHLAKA_MAIL_TO`, else to each owner (ADR 0124 d4). Never add a second way.
- **A served site is drawn without its home page** (ADR 0124 d1); only the
  static export needs one.
- **Pictures described by an extension** (ADR 0119): an action
  `"on": "media"` (which must declare `"pictures": true`) is given
  `{ pictures: [{ src, name, alt }], language, site }`, at most twelve, and
  answers `{ pictures: [{ src, alt }] }`. Only the program runs it
  (`src/site/describe-media.ts`): in the background after each picture is
  uploaded, and from Media's "Describe every picture without a description";
  it keeps a description only for a picture that still has none.
- **What an extension's route may answer** (ADR 0041, amended 2026-12-22):
  never code a browser runs, from the site's address where the admin is too.
  `routeType` sends a script, SVG, XML or XHTML type as plain text, and every
  answer but `text/html` carries `ROUTE_SANDBOX`; a page gets the site's
  policy. Posts from blocks are counted by address (`BLOCK_POSTS`), a Test is
  marked only from the page that shows it (`RoutePosted.shown`), and
  `host.fetch` reads an answer only up to its limit (`readAtMost`).
- **The site's files on Linux** (ADR 0076, amended 2026-12-22): every
  command that opens a site goes through `closeSiteFiles` first, which takes
  other users' rights off the database, the library, the backups and the
  cache wherever extensions run as users of their own. A new folder the
  program keeps beside a site is added to `siteFiles`.
- **A product's files** are never located in what anyone reads: the open API
  gives their names and sizes, not their ids (`entryOut` in `api-v1.ts`).
- **Files sold and review pictures are never in the public bucket** (ADR
  0163): read and write them only through the store's `addShopFile`,
  `shopFileBlob`, `keepShopBytes`, `shopBytes` and `dropShopBytes`, which use
  the shop's place (`shopPlace`): beside the library's on disk, in memory or
  in R2; with the library in S3, the folder on the server or the owner's
  `privateBucket`. Never `store.files` for them. `keepShopFilesPrivate`
  moves out those an older program left in the public bucket.
- **Pictures and documents fetched by an import** go through `imageFetcher`
  (public addresses only, each redirect checked, at most the size it is
  given), never a plain `fetch`.
- **The store** (`Store`, `src/site/store.ts`) is one class written in
  parts, each in its own file and extending the one before: `store-base.ts`
  (the database, files, events, settings and style), then `store-pages.ts`,
  `store-content.ts`, `store-media.ts`, `store-messages.ts`,
  `store-people.ts`, `store-extensions.ts`, and `Store` itself, with how a
  store is opened and the settings kept beside it. A method goes in the
  part of what it keeps; one that an earlier part calls goes in that part
  (an earlier part never calls a later one). The SQL of the three databases
  is `store-schema.ts`; the rows the program reads, `store-types.ts`;
  `store.ts` re-exports both. Import from `store.ts` only.
- **The core** (`src/core/`) is pure TypeScript: no database, no framework, no
  runtime. `test/gates.test.ts` holds it to that.
- **A visitor's address** is `clientAddress` (`src/site/client-address.ts`):
  `X-Forwarded-For` is believed only from a proxy on this machine, a private
  network or `UHLAKA_TRUSTED_PROXIES`, read from its end. Never read the
  header yourself; a limit counted by address would be the visitor's to pick.
- **Who may make each call of the admin** is one table, `RIGHTS` in
  `src/site/rights.ts`: a row per address (exact, a start, or a pattern),
  for some methods, saying `owner`, `editors` or `everyone`, what an author
  is told when refused, and in `more` what the call's own code checks
  besides (an author's own entries, orders for editors). The first row that
  fits decides; `ownerOnly` and the authors' check (`refusedTo` in
  `server.ts`) read it. A new call of the admin gets its row in the same
  change: `test/rights.test.ts` fails for an `/api/` address the sources
  name without one, and walks every row with every role below it.
- **Signing in, hardened** (ADR 0106 and ADR 0138, amended 2026-12-18): a
  one-time value in `Shared` (a passkey's question, a provider's `state`, a
  code's link) is read with `take`, never `get` then `del`. Wrong tries are
  counted by `throttle` (`src/site/throttle.ts`): per account *and* client
  address, plus a budget per address; never by the account alone. Every
  admin or account route that changes something passes `sameOrigin`
  (`src/site/same-origin.ts`). A code is compared with `timingSafeEqual`
  (`sameText`, `matchBackupCode` in `totp.ts`). The TOTP secret is kept
  sealed (`sealSecret`) under the site's key for signing in, which lives
  outside the database (ADR 0106, amended 2026-12-20; `src/site/auth-key.ts`):
  the file `<site>-auth.key` the program makes, or `UHLAKA_AUTH_KEY`, or on
  a Worker the secret of that name. Never put it in `meta`, a backup or a
  log; read it only through the store's `siteKey`. Keys from before are kept
  sealed in `auth:earlier`, only for backup codes made under them.
  An OpenID provider lists its `algorithms`; `none` and HS* are never taken.
- **What anyone reads through the API** is what the site shows everyone: a
  published page or entry goes out through `forEveryone` in `api-v1.ts`
  (no block with a `who`, no quiz answers), as the export's data does.
- **Notes between colleagues** (ADR 0160): the table `notes`, the rules in
  `src/site/notes.ts` (who may do what, what waits for whom, who is emailed),
  one address for the admin (`/api/notes`), `/api/v1/notes` and the MCP tools
  `list_notes`, `add_note`, `update_note`. A note never reaches the site:
  nothing that draws, exports or publishes may read that table. Whatever
  moves or deletes a page, a section or an entry moves or deletes its notes.
- **The security screen** (ADR 0133) reads its checks in
  `src/site/security.ts` from what the site keeps: values and tags, never
  sentences (the admin's `Security.svelte` says them). A new kind of risk
  the site can tell is a new check there, with its words in the packs. A
  key may have an end (`api_key_ends`); every place that takes a key refuses
  one past it (`keyEnded`), as it refuses a paused one.
- **The update button** (ADR 0167): `src/site/self-update.ts`. The site
  never replaces the program itself: on a server installed by `install.sh`
  it writes `update-requested` in its folder, and `uhlaka-update.path` runs
  `uhlaka update --status=… --restart=uhlaka` as root, which reads nothing
  from that file. Keep it that way: never let the request carry a version,
  an address or a command. The units are written by `install.sh` and by
  `installUpdateUnits` alike (`test/self-update.test.ts` holds the two
  together); the admin's calls are `GET`/`POST /api/security/update`, the
  owner's only.
- **"Ready to publish"** (ADR 0162): `readiness` (`src/site/readiness.ts`)
  joins the checks into findings (values and tags; `SiteCheck.svelte` says
  them), read from `asIfPublished`, the store with its drafts in the published
  copies' place: a new thing the build reads published is answered there too.
  A new check is a finding with its state, places and, when one answer is
  enough, a fix in `applyFix`. A fix goes through `Store.changeKept`, which
  makes one small change in the draft and the published copy alike, so
  nothing else that waits is published with it.
- **Nothing from a third party in a page**: no CDN, no font service, no
  tracker. Fonts and files are served by the site (ADR 0001 d3, ADR 0068).
- **No new dependency** without a decision. There are two at run time: Svelte, and ssh2 for SFTP (ADR 0086).
- **Every input is cleaned** by the core's `normalize*` and `clean*`
  functions; nothing a visitor, an import or an extension sends is trusted.
- **A block type is added in one place** (`BLOCKS` in `src/core/blocks.ts`)
  and drawn in `src/blocks/`; `test/contract.test.ts` checks both, and
  `bun tools/content-schema.ts` brings the schema along (its test fails
  until you do).
- **Words** the admin or the site shows are in the language packs
  (`languages/`), English first, checked by the tests; Romanian ships
  complete.
  Every other language is the community's (ADR 0137): translated on
  uhlaka.org (ADR 0164), kept in `uhlaka-devs/uhlaka-languages`, never added to `languages/` here. A new
  English message is translated only into Romanian in the same change; the
  platform's first pass by AI drafts the others. Packs are downloaded from
  the signed list `languages.json` (`src/site/language-catalog.ts`) into the
  installation's `languages` folder; `bun tools/languages.ts` turns the
  words into that repository's form (i18next v4) and back.
- **A page is kept apart from its frame** (ADR 0113): a served site keeps
  each page's own part and, per layout and language, the frame (header,
  menu, layout sections, footer, pop-ups) in `.frames/`; `SiteBuilder.file`
  joins them (`src/site/frame.ts`), byte for byte the page drawn whole
  (`test/frame.test.ts`). What the frame shows goes in `FRAME_ONLY` and the
  frame's key in `buildSite`; what reaches inside `<main>` stays in the
  page's own inputs. A change to `Shell.svelte` keeps its marks
  (`src/blocks/split.ts`); the export still draws whole pages.
- **The site also runs as a Cloudflare Worker** (ADR 0116): `bun tools/worker.ts`
  builds `src/worker/index.ts` with the same program; `UHLAKA_TEST_WORKER=1 bun test
  test/worker-runtime.test.ts` runs it under `wrangler dev` and uses it (CI does). The store runs on D1
  through `src/site/d1.ts`: a transaction's writes go as one batch (a read
  inside it does not see them), and at most 100 values go in one statement
  (`Database.paramsAtMost`). Every statement on its own is a trip to D1
  (tens of milliseconds from where the Worker runs), and a new isolate opens
  the store before its first answer: add no statement to the store's opening
  or to a page's path that a batch or one read could carry (`test/d1.test.ts`
  counts the trips, `fakeD1().sent.trips`). Inside one request
  (`d1Request`, which the Worker's `fetch` runs in) a setting read from
  `meta` is kept until the request writes anything; reads that do not wait
  for each other go in one `Promise.all`. Code a served site reaches uses no Bun API that
  `src/worker/bun.ts` does not give, no file system and no `import.meta.url`
  at load time; a server-only path stays behind the places that already tell
  a server from a static site. What differs on Cloudflare is given by the
  Worker through a few hooks, never by tests of where the code runs:
  `makePicturesWith` (the Images binding), `connectMailWith`
  (`cloudflare:sockets`), `platformMailer` (Email Service's `send_email`
  binding, used only when no mail server is set, ADR 0124 d3), `d1Shared` (what isolates share), `r2Shelf`
  (backups), `dynamicRunner` (each extension in a Dynamic Worker, with no
  network; the host's methods come from `extension-host.ts`), and a build's
  `budgetMs` (a build that stops keeps what it drew and the queue goes on
  from it). The installer's step is `uhlaka cloudflare` (`src/site/cloudflare.ts`).
  These hooks hold for the whole process, and `bun test` runs every file in one
  process in an order that changes: a test that sets one (or a `mock.module`)
  gives it back in `afterAll`, as `test/worker.test.ts` does.
  A visitor's page is kept in Cloudflare's cache under its address and the
  live generation (`src/worker/edge.ts`, ADR 0117 d9): a response that is
  anyone's own must carry `Set-Cookie`, `Vary` or `private`/`no-store`, or
  `edgeKey` in `runtime.ts` must refuse its address, or it is served to
  everyone. `edgeKey` looks pages up by the generation `builder.ready()`
  gives, so a publish is drawn before a kept page is served (ADR 0147 d3);
  never by the live generation alone.
- **Accessibility is gated** (ADR 0132): `e2e/accessibility.cjs` builds a
  site with everything a visitor can be shown (`e2e/fixtures/everything.ts`)
  and runs axe-core with the rules of WCAG 2.0 and 2.1, A and AA, on every
  page and state, in each ready-made style, light and dark, wide and 320
  pixels wide; any finding fails CI, and there is no list of findings let
  through. It also presses keys: the skip link (`#main`), a visible focus on
  everything Tab reaches, a pop-up, a carousel and the phone menu by keyboard,
  nothing moving with less motion asked for. A new block, a change to a
  style, the shop's or the account's pages, or a new state a visitor reaches
  is added to the fixture or the test. The admin is held to the same rules
  (d6): every screen of its menu, a list's first item open, and the editor
  with its blocks chosen, light and wide, dark and 390 pixels; a field
  without a label there fails CI as on the site. Run it with `npm install --no-save
  --no-package-lock playwright axe-core` then `node e2e/accessibility.cjs`.
  Motion goes under `@media (prefers-reduced-motion:no-preference)`; a
  focus is never hidden without a ring in its place.
- **The admin's main screen in parts** (`src/admin/`): `App.svelte` holds
  the state of the admin and the editor and the calls that change it; each
  part of the screen is a component of its own, handed what it shows and
  bound to what it changes: the side menu (`NavRail.svelte`), the screens it
  opens (`Screens.svelte`), the builder's top bar (`BuilderBar.svelte`), its
  left panel (`AddPanel.svelte`), and its right panel for a block
  (`BlockInspector.svelte`) or the page itself (`PageInspector.svelte`);
  Design, notes and the templates' panels have their own components already.
  Put a new control in the part it belongs to, with its styles, not in
  `App.svelte`; the shapes the parts share (the screen shown, the devices)
  are in `views.ts`. Logic of the screen that needs no component is in
  plain modules beside it, each with its tests: the address bar's place and
  what an asked address may open (`address.ts`), and the upload to a static
  host (`hostUpload.ts`). The admin's build compiles `.svelte` files only,
  so such a module takes the state it changes as getters and setters
  rather than runes.
- **The admin's files as a browser keeps them**: `buildAdmin` minifies
  the admin's scripts (not under `UHLAKA_COVERAGE`, whose maps read the code
  as written, so CI's browser tests run the unminified build: run a browser
  test without it after touching the build). `app.js`, `frame.js`,
  `admin.css` and `fonts.css` go through `keptText` (`src/site/compress.ts`):
  an ETag from their words, `no-cache`, 304 to a browser that has them, gzip
  to one that takes it, never on Cloudflare (`cloudflare: true`), which
  compresses itself. Never mark them `no-store` again: a 2.5 MB download at
  every opening of the admin was the cost. The runtime does the same for the
  site's files the same for everyone (an ETag, text): gzip kept by ETag
  (`gzipKept`), its own tag (`"…-gz"`, either tag answered 304) and
  `Vary: Accept-Encoding`; `startRuntime`'s `compress: false` (the Worker,
  through `cloudflare: true`) turns it off, so a page kept in Cloudflare's
  cache never carries that `Vary`. A page drawn for one visitor is never
  compressed here. `site.css` carries `base.css` without its comments
  (`BASE_CSS`). Code that reads a runtime answer to change it (the admin
  bar) asks without `Accept-Encoding`, or it reads gzip as text. A page's
  gzip is made on its first ask, while the visitor waits, at `GZIP_LEVEL`
  (4); it is not written at publishing, because a page is joined with its
  frame only when asked (ADR 0113), and reading a stored copy would cost
  about what making it does (~25 µs). That cost is why `bench` shows fewer
  pages a second over HTTP than alpha.17, which sent pages 3.3 times bigger.
- **Speed is gated** (ADR 0099 d7, ADR 0111): CI runs `bun bench/publish.ts
  20000 --gate` on every pull request; a change past the limits in
  `bench/publish.ts` fails. A release measures `bun run bench` again and
  updates `bench/figures.json` with the guide.
- **Two at once, where money is:** a change to anything that takes or gives
  money, stock or a limited use (checkout, coupons, gift cards, refunds, an
  extension's action on an order) gets a test that runs it twice together
  with `atOnce` (`test/at-once.ts`): a test that sends one request at a time
  never meets the second.
- **Before you push:** `bun run check` (types, then every test). Development
  setup: [docs/development.md](docs/development.md). Contributions fall under
  [CLA.md](CLA.md).
- **Licence:** the core is AGPL-3.0-or-later; styles, language packs and the
  SDK are MIT (ADR 0020).

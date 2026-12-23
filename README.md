<img src="brand/uhlaka.svg" alt="" width="88">

# Uhlaka

**A website builder you own.** Open source, for any kind of site: a business
card, a portfolio, a blog, a catalogue, a shop, a site for members, bookings or
courses. You build it by arranging blocks on the real page, and change its look
without ever breaking it.

Website and documentation: **[uhlaka.org](https://uhlaka.org)**.

*Uhlaka* is isiZulu for a framework, and for the outline you draw before you
speak: the structure your site stands on, which you and an AI can both read
and neither can break. ([Why the name](#why-the-name))

> Uhlaka is in **beta**: everything planned for the first stable release is
> built, and beta is for testing and fixes, then comes `1.0.0`
> ([ADR 0045](docs/adr/0045-versions.md), [ADR 0131](docs/adr/0131-everything-built-before-beta.md)).
> A real site may run on it, with backups on (they are by default). From
> `1.0.0-beta.1` on, a site's data, the public API, the MCP tools, the
> extension contract and the site's addresses are kept through every beta
> and every `1.x` release; the admin's look and words may still change
> ([what beta promises, ADR 0141](docs/adr/0141-what-beta-promises.md)).
> Report a fault as a [GitHub issue](https://github.com/uhlaka-devs/uhlaka/issues).

## Why Uhlaka

Not another CMS: the CMS done right. It does what other systems do; what sets
it apart is how, and the difference is in the details.

- **No blog built in, no "Article" by default.** Every kind of content is a
  type you define: its name, address, fields and template. A blog, products,
  recipes and events are the same thing, and each type tells search engines
  what its entries are (an article, an event, a product, or nothing at all).
- **You edit the page itself.** No form next to a preview: you click on the
  text and type, drag blocks where you want them, and see the page as it will
  be on a phone, a tablet or a wide screen.
- **Free to change the look, without breaking the style.** A block's content
  and its look are kept apart. A block's look either follows the site's style
  or is your own, and your own can always be reset.
- **A style, not a theme.** A site's look is one style: a document, not code.
  You shape it in Design (colours, typefaces, spacing, how each block looks),
  save it as a file and share it. Nothing to install, nothing to break
  ([Styles, not themes](https://uhlaka.org/docs/styles-not-themes/), ADR 0121).
- **Everything works from the start.** Forms, comments, search and pages behind
  a password are answered by the site itself, with nothing to set up. Pages are
  built again only when something changes, so they load as fast as plain files.
- **Extensions cannot take the site down, and look as if they were always
  there.** Each one says what it needs before you accept it and runs apart
  from the site; its screens are data the admin draws, and what visitors read
  is content, so it stays when the extension goes.
- **Your site is yours.** One program, on your server or your computer, with
  your database. Take its content with you in one open file, let apps read
  its pages as JSON, or download it as static files whenever you like.

## What you can make with it today

**Pages and design**
- Blocks for headings, text, images, galleries, services, prices, testimonials,
  questions and answers, buttons, tables, code, video, sound, documents, and players
  from YouTube, Vimeo, Spotify, SoundCloud, Google Maps and OpenStreetMap,
  made from the address you paste.
- A header, a footer and menus (with sub-menus and wide menus), from the site's
  settings and the style.
- Sections written once and shown on many pages.
- Light and dark: every style Uhlaka ships has both, and a site follows what
  the visitor's phone or computer is set to, with a sun or a moon in the header
  to turn it. That switch is the one small script a site carries, from the site
  itself; it keeps the choice only in the visitor's browser.

**Content**
- Your own kinds of content: a blog, projects, a team, events, each with its
  fields, its address, its list page and its look, designed in the same builder.
- Fields of text, dates, numbers, yes or no, a choice from a list, pictures,
  links and files; and links between entries (a project's client, a recipe's
  ingredients), shown on both sides.
- Categories, tags, paged lists and feeds; a block that lists the latest entries
  anywhere.
- Publish now or at a set hour; the last twenty publications kept, to bring one
  back.
- A trash: what you delete stays 30 days, to be put back as it was.
- A check before publishing: links that lead nowhere, pictures without a
  description.

**Media**
- Images, offered at the size each screen needs; documents (PDF, Word, Excel,
  PowerPoint, OpenDocument), sound and video, in one library.

**Visitors**
- Forms you build yourself (contact, a quote request, a booking): text, email,
  phone, number, date, lists and boxes to tick, with consent; messages by form,
  sent to you by email and downloaded as CSV.
- Comments, held for your approval.
- Search in every word, without minding case or accents.
- Pages behind a password.
- Data for search engines (schema.org), a sitemap, and old addresses kept alive
  with redirects.

**Languages**
- The editor in English and Romanian, and more through language packs.
- The same page in more than one language, with its own menu, a language
  switcher, and the tags search engines need.
- Posts and entries in more than one language too: each type with its own name
  and address in each language, and in each language only what is translated.

**Extensions and AI**
- Extensions as a single signed file, accepted for what they ask, with
  screens, pages, scheduled jobs and events, installed and updated from the
  list of extensions in the admin. Ours are in
  [uhlaka-extensions](https://github.com/uhlaka-devs/uhlaka-extensions). What
  an extension adds goes where the admin already has a place for it
  (Settings, an order's page, Statistics, Add a block), so it looks as if it
  was always there.
- AI writing as an extension, with your own key (Claude or OpenAI): a
  block written or rewritten, a page translated, a description suggested. Each
  comes back as a change for you to accept.
- A whole site written by an AI agent as one file, from a schema made from the
  blocks themselves, and imported with one command: see [AGENTS.md](AGENTS.md).

**Backups**
- The whole site in one file, made by itself every night (or every week), the
  last seven kept on the server and a copy sent to any S3 storage. One click
  downloads one or puts it back, after a backup of what is there now; it also
  moves a site to another server or another database.

**People who write**
- Invite others as owners, editors, authors or contributors. An author writes
  and publishes their own posts; a contributor sends theirs for review, and an
  editor publishes them or sends them back with a note. Each post shows who
  wrote it, with a few words about them and their picture.
- Each person has a page of what they wrote, in each type and across them, and
  each dated type has its years, months and days; an archive block lists the
  months on any page.

**Statistics**
- Who reads the site, which pages, where readers come from and on what device,
  counted by the site's own server: no cookie, no script, no consent banner,
  and nothing kept that names a visitor.

**Selling**
- Off until you turn it on: any content type can sell, with a cart, checkout,
  orders and coupons. Payment, delivery and invoices come from extensions.

**Members**
- Visitor accounts: sign-up, sign-in and a page of their own. Member levels,
  and pages, entries or whole types only members see.

**A static site, if you want one**
- Made on your own computer and sent, as plain files, to a folder, Netlify,
  Cloudflare Pages or GitHub Pages: only what changed, after each publish.

**Moving from another CMS**
- Bring a WordPress site from its export file: pages, posts, images, menu and
  categories, with links rewritten and old addresses still working. You see
  what would come over before anything is written.
- Bring a site from Wix, Squarespace, Shopify or anywhere else by its address
  alone: its public pages become pages you edit, with pictures, menu and old
  addresses.
- Take the content of a Uhlaka site to another in one file, from Export to
  Import: pages, entries, sections, forms, pictures, the style and settings.

Part by part, with what is still missing: [docs/status.md](docs/status.md).

## Install

Without a terminal ([ADR 0087](docs/adr/0087-the-kind-of-site-chosen-at-download.md)),
from the first release after 0.1.0-alpha.17:

- **On your computer**, for a static site: download the app from the
  [releases](https://github.com/uhlaka-devs/uhlaka/releases) and open it.
  `Uhlaka-Setup.exe` for Windows, `Uhlaka.dmg` for macOS, `Uhlaka-x64.AppImage`
  for Linux. The site is kept in `Documents/Uhlaka`.
- **On Render**, for a site with everything working:
  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/uhlaka-devs/uhlaka)

Or with one command. The installer asks, one step at a time, where the site will live: only this
computer, a server of yours, Docker, or a ready platform (Railway, Render,
Fly.io) ([ADR 0048](docs/adr/0048-the-installer-in-steps.md)), and how a new
site starts: with sample pages to put your own words in, or empty.

On Linux or macOS:

```sh
curl -fsSL https://github.com/uhlaka-devs/uhlaka/releases/download/v1.0.0-beta.1/install.sh | sh
```

On Windows, in PowerShell, for this computer:

```powershell
irm https://github.com/uhlaka-devs/uhlaka/releases/download/v1.0.0-beta.1/install.ps1 | iex
```

- **This computer:** in a folder for your site, run `uhlaka`. It asks how the
  new site starts, with sample pages or empty, makes it and opens it, with its
  editor at `/admin/`.
- **A server** (Linux with systemd, as root): it installs the database you
  choose (SQLite, PostgreSQL, MySQL or MariaDB), or connects to one of yours
  after testing it, installs Valkey, and runs the site as a service behind the
  web server that holds the certificate.
- **Docker:** a folder with `compose.yaml`, the database and Valkey beside the
  site.
- **A ready platform:** [docs/install/platforms.md](docs/install/platforms.md).

Then open the link it prints: on that first page you name the site, choose its
language and make your account. Every question also has an option, for
scripts:

```sh
curl -fsSL https://github.com/uhlaka-devs/uhlaka/releases/download/v1.0.0-beta.1/install.sh \
  | sh -s -- --host=server --database=postgres --public=https://cms.example.com
```

`uhlaka update`, or the installer run again, brings the newest release and
leaves the site as it is.

## What comes next

Beta: tests and fixes only, through `1.0.0-beta.N` and release candidates, to
the first stable release, `1.0.0` ([ADR 0145](docs/adr/0145-what-a-version-number-says.md)).
The road here was four stages, each ending with something you can use
([ADR 0037](docs/adr/0037-direction.md#d4-the-order)):

1. **The foundation:** the site served, scheduled publishing, comments, search,
   pages behind a password, media and new blocks. *Done.*
2. **What almost every site needs:** a form builder (*done*), complete SEO (*done*), scheduled
   backups (*done*), relations between entries (*done*), statistics without cookies (*done*), entries in
   more than one language (*done*), authors and contributors (*done*), archives by author and date (*done*), a complete export (*done*). *Done.*
3. **Commerce and members:** visitor accounts (*done*), a shop with products,
   cart, orders and VAT (*done*), payments (*done*),
   couriers (*done*), e-invoicing (*done*), member levels (*done*), subscriptions
   (*done*), bookings (*done*), newsletters (*done*), and the whole site on
   Cloudflare Workers (*done*).
4. **Further:** courses (*done*), conversations across the site instead of a
   forum (*done*), and several sites from one installation.

## For developers

Uhlaka is TypeScript on [Bun](https://bun.sh), with Svelte 5 for the blocks and
the editor. A site lives in SQLite, PostgreSQL or MySQL, chosen by its address,
and the program ships as a single file for each platform.

```sh
bun install
bun run cms init site.db      # a new site with sample pages, in one file (--start=empty: no samples)
bun run cms edit site.db      # the site and its editor; open the address it prints
bun run check                 # types, then tests
```

More: [working from the sources](docs/development.md), the
[decisions behind Uhlaka](docs/adr/README.md), each with its reason, and
[how to contribute](CONTRIBUTING.md).

## Why the name

In isiZulu, *uhlaka* means a framework, and the outline you draw before you
speak. Before a good talk there is a plan: what comes first, what holds the
rest, where each idea goes.

A website needs the same. Visitors see the words and the pictures;
underneath, a frame keeps every page in its place, every heading in its
order, every colour in its style. You fill it, move things around, start
again: the frame holds. Our logo says it: a **U** that holds an **H**.

And because the frame is a plan, not code, anyone can read it. You edit it on
the page itself. An AI reads the same plan and helps you build. Both work on
one structure, and neither can break it.

*Structure first. Built for humans and AI.*

## Licence

The core is [AGPL-3.0-or-later](LICENSE) ([ADR 0020](docs/adr/0020-licence-agpl.md)).
Styles, language packs, the SDK and our own extensions are MIT; your styles, extensions and
the sites you build may carry any licence. Contributions come under a simple
[CLA](CLA.md).

The name Uhlaka and its logo (`brand/`) are not under these licences: they
are a reserved mark. Use them to talk about Uhlaka, not on a fork or a
product that could pass as the official one ([brand/](brand/README.md)).

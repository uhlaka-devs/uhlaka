# ADR 0104 — The admin on the public API, and drafts for an outside front end

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02 (point 2 of the recommendations in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`, section "Headless, and Svelte": "pune. așa facem"). The fourth step of workstream D, after the public API (ADR 0101), webhooks (ADR 0102) and MCP (ADR 0103).
- **Builds on:** ADR 0022 (the served admin and its sessions), ADR 0098 (the revision check and the preview link), ADR 0101 (the public API with keys)

Uhlaka is hybrid, as WordPress and Craft are: it serves its own site and can
feed another front end through `/api/v1/`. The lesson taken from Zveltio is
that the engine must not depend on its own UI: what the admin does with a
site's content, another front end (a phone app, another admin, an agent) must
be able to do through the same calls. So the admin itself becomes a client of
the public API for content, and whatever it needs there, v1 has to offer.
And a site whose pages are drawn by another front end needs to show a draft
there before it is published.

## Decisions

### d1. The admin's own page calls v1 with its session

`/api/v1/` answers the admin's page without a key, as the person signed in:

- on a served site, the session cookie together with `x-uhlaka-request: 1`,
  the header the admin's own calls already send (ADR 0022), and only from the
  site's own origin. A page of another site cannot send that header without
  asking first, and v1 lets other origins send only `authorization`,
  `content-type` and `if-none-match`; a page of another site that sends it
  anyway is refused, even one the owner lets call the API;
- on one's own computer, the token from the address (`x-uhlaka-token`), as
  every call of the local admin.

It acts with every scope (`read`, `write`, `publish`, `media`): the person's
role, which the admin's calls check, is the limit, exactly as in the builder.
`GET /me` shows it as the key `session`. A key, when one is sent, is read
instead. The session cookie alone is never read: without the header, the call
is a program's or another site's, and reads only what is published (ADR 0101
d3 stands for them).

### d2. The admin's content calls go through v1 (in steps)

Opening, saving and publishing a page or an entry, and the media library, go
through `/api/v1/`. Where the admin needs more than v1 offered, v1 grows the
field, documented in its description, so any front end has it too.

For pages (built first), `PUT /api/v1/page` grew:

- `keepTheirs: true` with the newer `revision`: saved over what someone else
  saved, theirs kept among the page's versions first (ADR 0098 d1);
- `create: true`: refused (409) when the address is taken, instead of
  writing over that page;
- a page in another language is written at its own address (`ro/despre`),
  its words kept with the page it is of; `translation: { of, language }`
  names it outright, for a translation whose own address is changing.

Entries (built second) take the same through `PUT /api/v1/types/{type}/entry`:
`keepTheirs`, `create`, and an entry in another language at its own address
(ADR 0054). The media library is listed and added to through
`GET`/`POST /api/v1/media`; renaming, describing, the focal point and
deleting stay on `/api/media`, the editors' work.

What the builder lists beside the canvas (pages, entries, sections) is the
admin's own, so after a save or a publish through v1 it reads them with
`GET /api/lists`. "Take theirs", sections, templates and the other kinds the
builder edits stay on `/api/page`. The
admin's calls under `/api/` that are about the site's set-up (settings,
theme, people, extensions, forms, the shop, backups) stay there for now: they
are the owner's, and promise nothing.

### d3. A draft shown on an outside front end

A site whose pages another front end draws needs to show a draft there
before it is published. The preview link of ADR 0098 d3 already carries a
signed token naming one page or entry, for 7 days, which "Stop every preview
link" closes; it is reused rather than a new kind of secret:

- The owner names the front end's **preview address** under Me → API keys,
  beside the sites let in: `https://` (or `http://` on one's own computer),
  with `{token}` where the token goes and, if it wants them, `{slug}` and
  `{type}` (`page`, or a content type's id). A wrong address is refused with
  why, and nothing is saved.
- With one named, the builder's preview link gives that address, filled, and
  the site's own link stays in the answer (`path`).
- `GET /api/v1/page` and `GET /api/v1/types/{type}/entry` take
  `?preview=<token>`: without a key, the draft of that one page or entry, as
  the builder has it, with `preview: true`, never cached and never indexed.
  A token for another address or type, a token that ran out, or any token
  once every link is stopped, is told 404.

The front end calls this from its server, or from the visitor's browser when
its site is among those let in (ADR 0101 d4). Nothing else of the draft is
opened: lists still show what is published.

## What this does not change

- The rules of ADR 0101 for keys and for other sites' pages.
- `/api/` keeps answering every call the admin makes; only who calls what
  changes.

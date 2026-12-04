# ADR 0101 — A public API with keys: what is published read by anyone, the rest as a person

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02: "decizia o iau eu acum. implementam tot ceea ce este necesar." Point 2 of the recommendations that followed (`uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`), the first step of workstream D in wave 2. Headless as an option, the admin moved onto the same API later: agreed by Liviu the same day ("pune. așa facem").
- **Builds on:** ADR 0022 (accounts), ADR 0055 (authors and contributors, review), ADR 0064 d4 (who sees a page), ADR 0070 (structure for AI, UI for people), ADR 0098 d1 (a save checked against the one opened)

Comparing Uhlaka with WordPress 7.0, Ghost, Payload, Strapi, Craft and
Statamic on 2026-12-01 found Uhlaka the only one of the six with no API
another program could rely on. The admin talks to the server through calls
under `/api/`, but those change with the admin, need a session cookie and a
header only the admin sends, and say nothing of themselves. A front end of
one's own, a script that brings in a catalogue, an app, an AI agent: none
could write to a site, and none could read one except by reading its pages.

## Decisions

### d1. `/api/v1/`, kept apart from the admin's calls

The public API lives under `/api/v1/`. Its calls keep their shape for as long
as `v1` is in the address; a change that would break a program that uses them
is `v2`, beside it. The admin's own calls under `/api/` stay as they are and
promise nothing. The API is served with the admin (`uhlaka serve`, and
`uhlaka edit` on one's own computer), at the admin's address.

The calls, in version 1:

| Call | What it does | Needs |
|---|---|---|
| `GET /site` | name, address, languages, content types and their fields | nothing |
| `GET /pages` | the published pages, in menu order | nothing |
| `GET /page?slug=` | one published page, with its blocks | nothing |
| `GET /types/{type}/entries?limit=&offset=` | a type's published entries, in its list's order | nothing |
| `GET /types/{type}/entry?slug=` | one published entry | nothing |
| the four above with `draft=true` | drafts, with their revision | `read` |
| `PUT /page`, `PUT /types/{type}/entry` | write a draft; a new address makes a new one | `write` |
| `POST /page/publish`, `POST /types/{type}/entry/publish` | publish a draft | `publish` |
| `GET /media` | the media library | `read` |
| `POST /media?label=` | add a file (the body is the file) | `media` |
| `GET /me` | who the key acts as, and what it may do | a key |
| `GET /openapi.json` | the description of all of these | nothing |

Pages and entries are the documents of `docs/content-schema.json`, as an
import takes them (ADR 0057). An open read of a list or a document carries an
ETag and is answered 304 when asked again with it.

**Not in version 1:** deleting, moving a page, writing a translation (done in
the admin for now), settings, the theme, forms and their messages, people.
Each can come as a call of its own when someone needs it.

**Not done:** GraphQL. A second API is a second thing to keep right.

### d2. Keys are a person's, made under Me

Each person with an account makes their own keys under **Me → API keys**: a
name to know it by, what it may do (`read` drafts, `write` drafts, `publish`,
add `media`), and whether it sends everything it writes for review (d3). The
key is shown once, when it is made: `uhk_` and two random parts. Only the
SHA-256 of its secret part is kept, in a table of its own (`api_keys`, schema
version 4); a backup does not carry keys, as it carries no sessions.

A key acts as its person. It can do no more than their role allows (ADR 0055)
and no more than it was given: both are checked on every call, with their role
as it is then, so a person who loses a role, or is removed, takes their keys'
rights with them. A person has at most 20 keys. Each sees and removes their
own; the owner sees everyone's, with whose each is, and may remove any. Each
key says when it was last used, to the minute.

A key is sent as `Authorization: Bearer uhk_…`. The API never reads the
admin's session cookie, so no page anywhere can act as someone signed in.
Keys are for a site served with accounts; on one's own computer the open reads
work, and a key is answered "keys are for a site served with accounts".

### d3. A key that sends for review writes as a contributor

A key marked "send everything it writes for review" acts as a contributor,
whatever its person's role: it writes only its own entries, never a page, and
never publishes. Each entry it writes is sent for review (ADR 0055 d4), and an
owner or an editor reads it and publishes it. This is the key to give an AI
agent or a script whose work a person should see first.

### d4. Other sites' pages are let in by the owner

A program on a server calls the API as it likes. A page of another site,
running in a visitor's browser, is let in only from the addresses the owner
lists under Me → API keys (`https://shop.example.com`, one on each line; `*`
for any site): those are answered with `Access-Control-Allow-Origin` for their
own address, preflights included. A page of any other site is refused (403),
whatever it asks. The site's own address is always let in. No cookie is ever
sent or read cross-site, so letting a site in lets it read what is published
and use a key it was given, nothing more.

### d5. A write is the builder's save

A write through the API is passed to the admin's own call, as the key's
person: it is cleaned by the core's `normalize*` functions, checked against
the person's role and against whose the entry is (ADR 0055), refused at a
reserved address, and checked against the revision it sends (ADR 0098 d1),
exactly as the builder's save is. What the cleaning took away is returned in
`issues`. Publishing is always a call of its own, so a program can write a
draft for a person to look at before anything is public.

What anyone reads is what the site shows to anyone: a page behind a password
(ADR 0043), or a page, an entry or a whole type kept for some visitors
(ADR 0064 d4), is left out of the open reads; a key that may `read` sees them.

### d6. The description is made from the code

Every call is one entry of a table in `src/site/api-v1.ts`; the handler
answers those and nothing else, and the OpenAPI 3.1 description is made from
the same table. Each site serves its own at `/api/v1/openapi.json`, with its
version and address; `docs/openapi.json` holds it without either, written by
`bun tools/content-schema.ts`, and a test fails when the two differ. Once
uhlaka.org runs this version, its own `/api/v1/openapi.json` is the published
description.

## What comes next (workstream D)

1. Webhooks, signed with HMAC as Zveltio's are, retried and listed.
2. MCP: `uhlaka mcp` on one's computer and `/api/mcp` with a key, on these
   same calls, and an "AI agents" screen.
3. The admin moved onto the API, a draft previewed on an outside front end,
   and the guide "Uhlaka headless".

Each is a decision of its own, recorded when it is built.

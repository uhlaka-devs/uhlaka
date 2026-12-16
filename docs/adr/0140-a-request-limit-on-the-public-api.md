# ADR 0140 — A request limit on the public API

- **Status:** Accepted (David, 2026-12-16: "de ce nu am pune varianta b cu
  valorile implicite cele din a?" (why not option B, with option A's numbers
  as the defaults?), on the decision card's choice between fixed numbers and
  numbers the owner may change; taken as his choice of B)
- **Date:** 2026-12-16
- **Asked by:** David, 2026-12-16, project chat ("da", to the coordinator's
  proposal to continue beta 1 with a request limit on the public API).
  Listed among the new ideas for beta 1 in `uhlaka-private`,
  `decisions/beta-readiness-2026-12-11.md`.
- **Builds on:** ADR 0101 (the public API and its keys), ADR 0103 (MCP),
  ADR 0104 d1 (the admin's own page on the public API), ADR 0044 d4 (what
  the processes share: Valkey, or the process itself), ADR 0116 (D1 on
  Cloudflare), ADR 0110 d5 (what an operator sees)

The public API (`/api/v1/`, ADR 0101) answers anyone who reads what is
published, and any key, as often as they ask. Each answer is cheap, but not
free: a list of entries reads the database, a write saves a version and
rebuilds the page, an upload makes a picture's sizes. A script gone wrong in
a loop, an agent that retries without waiting, or someone who simply asks
ten thousand times a minute could keep the server busy for everyone else.
The forms, the sign-in and the page passwords already count tries
(`shared.hit`); the API did not. WordPress has no limit of its own on its
REST API (plugins and the web server add one); Ghost, Strapi and Payload
limit theirs; GitHub, Stripe and Shopify answer `429` with how long to wait.

## Decisions

### d1. Two counts: by address without a key, by key with one

- **No key** (or a key that is not one of the site's): counted by the
  caller's address, as the forms count (`clientAddress`, which believes
  `X-Forwarded-For` only from a trusted proxy). **120 calls a minute.**
  A visitor's browser reading published content never comes near that.
- **A key:** counted by the key, whatever address it comes from. **600 calls
  a minute, of which at most 60 write** (`PUT`, `POST`: a save, a publish, an
  upload). A front end of one's own that renders on its server from one
  address uses a key that may only `read`, and has the larger count.
- MCP over the network (ADR 0103) calls the same API with the key, so its
  tools share the key's count.

The window is one minute, starting at the first call; the counts are kept
where the site's processes share what they count (ADR 0044 d4: Valkey; D1 on
Cloudflare; the process itself otherwise), so two processes of one site count
together.

### d2. Not counted: the admin, and one's own computer

The admin's own page calling the API with its session (ADR 0104 d1) is a
person working, and the admin must never stop because of a limit meant for
programs. `uhlaka mcp` on the computer that holds the site (ADR 0103 d3) is
the owner on their own machine. Neither is counted. `/api/v1/openapi.json`
is not counted either.

### d3. Refused with `429` and how long to wait

A call over the count is answered `429 Too Many Requests`, with
`Retry-After` (seconds until the window ends) and
`{ "error": "too many calls …; wait N seconds", "retryAfter": N }`. Nothing
is done for it. Every counted answer carries the IETF's `RateLimit-Policy`
and `RateLimit` fields (draft-ietf-httpapi-ratelimit-headers), so a program
can slow down before it is refused:

    RateLimit-Policy: "key";q=600;w=60
    RateLimit: "key";r=587;t=42

A refused write carries the write count's (`"writes";q=60;w=60`).

### d4. The owner may change the numbers; d1's are the defaults

The three numbers of d1 are the defaults, and the site's owner may change
them under Me → API keys, beside the other sites' pages let in (ADR 0101 d4),
where a beginner does not go. Each is a whole number of calls a minute,
between 10 and 100,000 (the writes from 1): never so low that the API stops,
never past what a minute can mean. The screen shows the default beside each.
A change reaches every process of the site within ten seconds. The guide and
`openapi.json` give the defaults and say the owner may change them.

### d5. What an operator sees

`/_/metrics` (ADR 0110 d5) counts the refused calls,
`uhlaka_api_limited_total{by="address"|"key"|"writes"}`. Nothing is kept of
who was refused beyond the minute.

## What is not done

- No limit on the site's own pages or the admin's own calls (`/api/…`
  without `v1`): the HTML cache and the sign-in's own counts cover them.
- No numbers for one key alone, no lists of addresses let through or kept out.
- No limit on a static export, which has no API.

## How it is built

- `src/site/api-limits.ts`: `apiLimits(shared)` counts a call and answers
  either the fields of d3 or the `429`.
- `apiV1` takes `limit` and an address; `handle` counts after the key is
  read, before anything else is done, and adds the fields to the answer.
- `server.ts` gives it the shared counts and the caller's address;
  `asOwner` and the admin's session pass the keys `local` and `session`,
  which are not counted.
- The owner's numbers: meta `api:limits`, cleaned by `cleanLimits`, read and
  set with the origins at `/api/keys/origins` (`limits`, `defaults`), the
  owner only; `server.ts` reads them again every ten seconds.
- `METRICS.apiLimited(by)`; `docs/openapi.json` lists `429` on every call.
- The user guide: the API guide's "How often a program may call"
  (`uhlaka-website`, `docs/en/`), with this ADR.

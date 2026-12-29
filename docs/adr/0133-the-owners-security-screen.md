# ADR 0133 — The owner's security screen: how safe the site is, on one page

- **Status:** Accepted (David, 2026-12-15: option A to all three questions). Asked by David on 2026-12-15, from the security review
  of that day ("ce ai mai adauga la proiect?", then "continuam de unde am
  ramas").
- **Date:** 2026-12-15
- **Builds on:** ADR 0106 (people: activity log, second factor required),
  ADR 0108 (sessions, new-browser alerts, paused keys), ADR 0101 (API keys),
  ADR 0096 (signed extensions and trusted keys), ADR 0051 (backups),
  ADR 0110 (health)

What makes a site safe is spread across the admin: Me (second factor,
passkeys, sessions), People (who may do what, the activity log), Me → AI
agents and API keys, Extensions (what each may do), Backups, and the
server's settings, some of which the admin cannot see at all
(`UHLAKA_TRUSTED_PROXIES`, the address's `https`). An owner who is a
beginner does not visit ten screens to learn whether the site is in good
order, and WordPress needs a plugin (Wordfence, Solid Security) for this.

## Decided

David chose A to every question below (2026-12-15): all nine checks, the
site's health degraded by a check that needs doing, and API keys with an end
date in the same work.

- **d1. One screen, "Security", in the owner's menu beside Backups and
  Settings, for the owner only** (a screen of its own rather than a part of
  the long Settings page, so the dot of d3 can point at it). A list
  of checks, each a line: what it looks at, a mark (good, worth a look,
  needs doing), one sentence in plain words, and a button that leads to the
  screen where it is fixed. Nothing is changed from this screen itself.
- **d2. The checks:**
  1. The site is reached over `https` (`UHLAKA_PUBLIC`), and the proxy says so.
  2. A second factor: the owner's own; whether the site requires one of
     everyone who edits; who among the people has none.
  3. People: owners and editors (the roles that change everything), and
     accounts not signed in for 90 days, offered to be turned off.
  4. Sessions: how many browsers are signed in as each owner and editor, and
     the oldest.
  5. API keys: each key, whose, what it may do, when last used; keys unused
     for 90 days and keys that may publish are named.
  6. Extensions: each one on, who signed it, and what it was given (network
     addresses, visitors' data, orders, mail); one from a key the owner
     added by hand is named.
  7. Backups: the last one and whether it was copied elsewhere and sealed.
  8. The visitor's address: whether requests come through a proxy that is
     not trusted, so every visitor would count as one (seen from the
     requests themselves, `src/site/client-address.ts`).
  9. The program's version, and whether a newer one is out (from the same
     place `uhlaka update` reads).
- **d3. The site's health (ADR 0110) says "degraded" when a check is "needs
  doing"**, so a monitor sees it too; the admin's menu shows a dot beside
  Security until the owner has looked.
- **d4. Also asked by the review, small enough to go with it:** an API key
  may be given an end date (none by default; 30, 90 or 365 days offered),
  after which it is refused as a paused one is.

## Questions for David

1. **d2's list:** all nine (A, recommended), or only 2, 5, 6 and 7 for now (B).
2. **d3, health degraded by a check:** yes (A, recommended), or the screen only (B).
3. **d4, keys with an end date:** with this work (A, recommended), or later (B).

## Not done here

- Blocking addresses, a firewall for the site, scanning files for malware:
  Uhlaka keeps no files a visitor can run, and a firewall belongs in front
  of the server; an extension may add one.

## How it was built

- `src/site/security.ts` (`securityReport`) reads each check from the store
  and gives values and short tags, never sentences: the admin
  (`Security.svelte`) says them in its language. `GET /api/security` runs
  them and marks them seen; `GET /api/security/dot` says whether something
  changed since; both are the owner's only.
- The site's clock runs them once an hour (on the served admin), and keeps
  the count in `meta` (`security:state`); `/_/health` reads that count, so a
  monitor sees `security: { ok, needs }` without the checks running on each
  call. Only "needs doing" makes health degraded; "worth a look" does not.
- d2.1: an admin call that reaches the program as plain http, while the
  address is https and the proxy did not send `X-Forwarded-Proto: https`.
  d2.8: `clientAddress` keeps the last proxy that sent `X-Forwarded-For` from
  an address not trusted. Both are kept in the process only.
- d2.9: GitHub's list of releases, asked at most every six hours by the
  clock, and again when the owner opens Security (`GET /api/security` and
  `GET /api/security/update`) if the answer kept is older than five minutes,
  so a release that came out since shows at once (beta 4); five seconds at
  most; unknown is shown as unknown, never as bad.
- d2.6: the statistics the program carries (`isShippedStats`, ADR 0062 d8)
  are tagged `program` ("comes with Uhlaka"), not `unsigned`, and do not
  count among the others worth a look (beta 4).
- d4: `api_key_ends` (schema 16); `days` of 30, 90 or 365 when a key is
  made; a key past its end is answered 401 by the API, MCP and `/_/metrics`.
- Idle means 90 days (`IDLE_DAYS`); many browsers means more than three
  (`SESSIONS_MANY`).

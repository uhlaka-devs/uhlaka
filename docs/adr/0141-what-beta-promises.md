# ADR 0141 — What beta promises: what stays, what may change, how updates come

- **Status:** Accepted (David, 2026-12-16: "Accept așa" (accept it as it
  is), on the decision card in the thread "Decide what beta promises")
- **Date:** 2026-12-16
- **Asked by:** David, 2026-12-16, project chat ("da", to the coordinator's
  proposal to write down what beta promises before beta 1)
- **Builds on:** ADR 0045 (alpha, beta, stable), ADR 0131 (beta only tests
  and fixes), ADR 0098 d5–d7 (database steps, a backup before, rollback),
  ADR 0096 d4 (the versions an extension works with), ADR 0101 d1
  (`/api/v1/`), ADR 0103 (MCP)

ADR 0045 and 0131 say what beta is for: no new features, only tests and
fixes. Nothing says what someone who builds a real site, an extension or a
program on the API during beta can count on. Without that, nobody will try
beta on anything real, and beta's tests would find little.

## Decisions

### d1. Stable from beta 1

From `1.0.0-beta.1` on, through every beta and every `1.x` release:

- **The site's data.** Every update brings a site forward by itself, with a
  backup first (ADR 0098 d5, d6). Nothing a site holds is ever dropped. A
  backup made by any beta is put back by every later beta and by `1.x`.
- **The public API, `/api/v1/`, and the MCP tools.** A call or tool keeps
  its name, what it takes and what it gives back. New calls, new optional
  fields and new fields in an answer may be added; nothing is removed or
  changes meaning.
- **The extension contract** (the manifest, what the program tells, asks
  and lends, the blocks, the limits of ADR 0110). An extension that works
  with `1.0.0-beta.1` works until `2.0.0`; additions only, as for the API.
- **Addresses.** The site's addresses, its feeds and sitemap keep working;
  a setting the owner made keeps its effect.

### d2. What may still change

- How the admin looks and is worded, the order of its screens, the help.
- The command line's output (not its commands and options, which stay).
- Defaults for new sites, speed, the code inside.
- Behaviour that was wrong: a fix wins over keeping a bug.

### d3. When a test finds something d1 cannot keep

Only for safety or a fault that loses data: the change has its own ADR,
the release notes name it first, a site's data is still brought forward by
itself, and an API call or extension feature that goes away is refused with
a message that says what to use instead, never silently.

### d4. Version numbers

Beta is `1.0.0-beta.N`, stable is `1.0.0` (this changes the example of
ADR 0045 d2, where stable was `0.1.0`: in semantic versions a `0.x` promises
nothing, which is the opposite of d1). The last alpha stays `0.1.0-alpha.N`;
`1.0.0-beta.1` orders after it.

### d5. How updates come

- The owner updates, never the program on its own: `uhlaka update`, or the
  button in the admin, which says a new version exists and what it fixes.
- Betas come when fixes are ready, with no fixed calendar. Each says what
  it fixes; a safety fix is released alone, at once.
- Going back is one command (ADR 0098 d7). From the last beta to `1.0.0` is
  an ordinary update, nothing to reinstall.

### d6. Support during beta

- Faults are reported as GitHub issues; there is no promise of a time to
  answer.
- Fixes, safety ones included, go only into the newest beta: the answer to
  a fault in an older one is to update.
- Beta may hold a real site, with backups on (they are on by default); the
  release notes and the README say beta, plainly.

## Consequences

- Someone can build a real site, an extension or an API client on beta 1
  and keep it through stable.
- Every change in beta is checked against d1 in review; one that breaks it
  needs d3's ADR.
- `package.json` goes from `0.1.0-alpha.N` to `1.0.0-beta.1` when beta 1 is
  released; the release workflow and `uhlaka update` already order these
  (ADR 0045 d2, d3).

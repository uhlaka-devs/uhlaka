# ADR 0145 — What a version number says: major, minor, patch, and the phase after a dash

- **Status:** Accepted (David, 2026-12-18: "da", to the coordinator's
  proposal in the project chat)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18, project chat ("pana trecem la beta
  decidem si numerotarea versiunilor. ce reprezinta prima cifra, a doua, a
  treia": before beta, decide the version numbering, what the first, second
  and third numbers stand for)
- **Builds on:** ADR 0045 (alpha, beta, stable; versions written as semantic
  versions), ADR 0141 (what beta promises; beta is `1.0.0-beta.N`), ADR 0096
  d4 (the versions an extension works with), ADR 0098 d5–d7 (database steps,
  a backup before, rollback)

ADR 0045 d2 says versions are written as semantic versions, and ADR 0141 d4
that beta is `1.0.0-beta.N`. Neither says what makes Uhlaka raise each of the
three numbers, which is what someone deciding whether to update needs to
know, and what whoever releases a version needs to decide.

## Decisions

### d1. Three numbers: `MAJOR.MINOR.PATCH`

Uhlaka's versions are [semantic versions](https://semver.org/). From `1.0.0`
on:

- **The first number, MAJOR,** goes up when a release breaks compatibility:
  an extension, a style or a program that uses the public API (`/api/v1/`,
  the MCP tools) must be changed to keep working, or the site's data takes a
  database step that cannot be undone (going back needs the backup made
  before it, ADR 0098 d5, d7). These are exactly the things ADR 0141 d1
  keeps; only a MAJOR may break them, and its release notes say first what
  breaks and what to do.
- **The second number, MINOR,** goes up when a release adds something
  (a feature, an API call, an optional field, a block, a setting) and breaks
  nothing that was there. A database step it takes is one that a rollback
  undoes.
- **The third number, PATCH,** goes up for a release that only fixes errors
  and security faults, with nothing new.

A higher number sets the ones after it back to 0: `1.4.2`, then `1.5.0`,
then `2.0.0`. A release that both adds and fixes is a MINOR; one that breaks
anything is a MAJOR, whatever else it does.

### d2. The phase after a dash

A version not yet released as stable carries its phase after a dash, with a
number after it:

- **`-alpha.N`**: features still arriving; anything may change (ADR 0045 d1).
- **`-beta.N`**: everything is built; only tests and fixes (ADR 0131), with
  ADR 0141's promises.
- **`-rc.N`**, a release candidate: what the stable release will be, if no
  fault that blocks it is found. Only such a fault changes it, and then the
  next one is `-rc.N+1`.
- **No dash**: stable.

They are ordered as semantic versions are, and as `uhlaka update` already
orders them: `1.0.0-alpha.1 < 1.0.0-beta.1 < 1.0.0-beta.2 < 1.0.0-rc.1 <
1.0.0`. Every version with a dash is a pre-release on GitHub (ADR 0045 d3).

### d3. The road to `1.0.0`

- Alpha stays where it is: `0.1.0-alpha.N`. A `0.x` promises nothing, as in
  semantic versions.
- Beta starts at **`1.0.0-beta.1`** (ADR 0141 d4), so that it is plain that
  the first stable release comes next; it orders after the last alpha.
- Then `1.0.0-rc.1`, as many as needed, then **`1.0.0`**, the first stable
  release.

### d4. After `1.0.0`

- A PATCH is released as it is, without a beta: a fix waits for nothing.
- A MINOR or a MAJOR may go through betas and release candidates of its own
  (`1.1.0-beta.1`, `2.0.0-rc.1`) when it is big enough to need testing; a
  MAJOR always does.
- An extension that names no `uhlakaMaxVersion` works up to the next MAJOR
  (the packer writes it, ADR 0096 d4), which is the release allowed to break
  it.

## Consequences

- Whoever releases a version picks the number by d1: does it break anything
  of ADR 0141 d1 (MAJOR), add anything (MINOR), or only fix (PATCH)?
- The releases' notes are written so that this is visible: what breaks
  first, then what is new, then what is fixed.
- Nothing in the program changes: `newer()` in `src/site/update.ts` already
  orders `-rc.N` after `-beta.N` and before the release, and the release
  workflow marks any version with a dash as a pre-release. `package.json`
  stays at `0.1.0-alpha.N` until beta 1, when it becomes `1.0.0-beta.1`
  (ADR 0141).

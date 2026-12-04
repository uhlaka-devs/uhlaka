# ADR 0098 — Nothing lost: two people on one page, and updates as safe as extensions

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02: "decizia o iau eu acum. implementam tot ceea ce este necesar. vreau recomandarile tale pentru fiecare punct. adica ceea ce ai face tu ca uhlaka sa fie un competitor adevarat." Points 5 and 6 of the recommendations that followed (`uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`).
- **Builds on:** ADR 0023 (installing), ADR 0039 (publishing later), ADR 0045 (versions; d4, the program kept beside the new one), ADR 0051 (backups), ADR 0055 (authors and contributors), ADR 0096 (signed extensions)

Comparing Uhlaka with WordPress 7.0, Ghost, Payload, Strapi, Craft and
Statamic on 2026-12-01 found two places where Uhlaka could lose someone's
work, and one where an update was less safe than an extension:

- Two people with the same page open each saved over the other without a
  word. The last save won; the first person's changes were gone, and nobody
  knew. WordPress says "Ana is editing this post" and keeps every save as a
  revision.
- A draft could be shown only to someone with an account.
- `uhlaka update` checked a download against the release's checksums, which
  come from the same place as the download: whoever could change one could
  change both. Extensions have been signed since ADR 0096.
- The database had no version. Every table was made with
  `CREATE TABLE IF NOT EXISTS`, so a new program met an old database without
  knowing it, an older program met a newer database without knowing it, and a
  change to a table that was already there had nowhere to go.
- Going back after an update meant renaming a file by hand, and nothing said
  whether the site could still be read by the program one went back to.

## Decisions

### d1. A save is checked against the one that was opened

When the builder opens a page, a section or an entry, the server tells it when
that was last saved (its revision). Every save sends it back. When someone
else saved in between, the save is refused (409) and the builder is told who
and when; nothing is saved until the person chooses:

- **Take theirs.** Their page is opened. What was written here is kept among
  the page's versions first, so it can still be brought back.
- **Keep mine.** This page is saved. Theirs is kept among the versions first.

Either way, both are kept. Who saved last is kept in a table of its own
(`saved_by`). A translation is saved into its page's row, so the check is the
page's; taking theirs there does not keep the words written in the
translation, because they are not a page of their own, and the builder says
so. A save that sends no revision (an import, an older admin, an extension's
action) is not checked. A type's page and the pages of the site (ADR 0089 d5)
are the owner's alone and are not checked.

**Not done:** editing at the same time, live (WordPress removed it in 7.0;
none of the six has it in its core).

### d2. Who else has the page open, without WebSocket

While a page is open, the builder tells the server so every 20 seconds
(`POST /api/editing`), and is told who else did within the last 45 seconds and
when the page was last saved. The bar over the page says "Also editing: Ana".
Nothing is pushed; a hidden tab stops asking until it is shown again, and a
closed builder says it left. When someone else saved and nothing here waits
to be saved, their page is shown at once, with a word that it was. Kept in a
table (`editing`), so every process of the site sees the same people; rows
not renewed for an hour are removed.

### d3. A link to preview a draft, for 7 days

From the page panel, anyone who may change a page or an entry makes a link to
its draft for someone without an account: `/_/preview/<token>`. The token
names what it opens and until when, signed with HMAC-SHA256 by a key the site
keeps (`preview:secret` in `meta`, never in a backup), so nothing is stored
for a link. It opens for 7 days and shows the draft as it is when it is
opened, in the site's frame under the published theme, with a line saying it
is a draft; search engines are asked not to list it, no cache keeps it and it
sends no referrer. "Stop every preview link" (the owner and the editors) makes
a new key, which closes every link made before.

### d4. Releases signed with Ed25519, by a key of their own

A release's `checksums.sha256` starts with `# uhlaka <tag>`, so the checksums
of one release cannot pass for another's, and is signed in
`checksums.sha256.sig` (the key's name and the signature, in base64). The key
is `uhlaka-release-2026`, apart from `uhlaka-2026` that signs extensions, so
neither can stand for the other. Its private half is made on the owners'
computer with `bun tools/extension-key.ts uhlaka-release-2026`, kept there and
as the secret `UHLAKA_RELEASE_KEY` of the `release` environment, which a
maintainer approves before each run; its public half is in the program
(`RELEASE_KEYS`), `install.sh` and `install.ps1`.

- `uhlaka update` refuses a release that is not signed, is signed by a key it
  does not know, whose signature does not hold, or whose checksums name
  another release, before it downloads the program.
- `install.sh` checks the signature with `openssl` and refuses one that does
  not hold. Where `openssl` cannot check Ed25519 (macOS ships LibreSSL), it
  says so and goes on with the checksums: the script itself comes from the
  release, so the check there adds less than the program's own check of every
  update after.
- `install.ps1` checks the checksums only: Windows has no Ed25519 without a
  library. `uhlaka update` checks the signature on Windows as everywhere.
- The release workflow signs once every file is listed, and the build it
  tries is installed with its signature checked.

### d5. The database has a schema version, and numbered steps between versions

`meta` keeps `schema`, the database's version, and `program`, the version of
the program that last opened it; neither is in a backup.

- The tables in `store.ts` always have the newest shape. A new database is
  made in it and stamped with the newest version; it runs no step.
- A database made by an older program is at the version it says, or at 1 when
  it says none, and is brought forward by the steps in
  `src/site/migrations.ts`, one at a time, each recorded as soon as it is done.
  A step may change a table, the rows or files; it is written so that running
  it again after it was cut short does no harm, because MySQL ends a
  transaction at every change of a table.
- A program that meets a database at a version newer than it knows refuses to
  open it, and says so: update the program, or go back (d7).
- A backup says the version of its rows. Put back into a newer program, the
  same steps bring them forward; a backup from a newer program is refused.

Version 2 adds the tables of d1 and d2.

### d6. A backup before the site changes shape

Before the first step runs on a site that has anything in it, the program
backs it up whole, as `before-update-<date>.uhlaka-backup` in the site's
backups folder, and notes the version it was at, the program that had opened
it and the backup's name. If the backup fails, nothing is changed and the
program says why. Like those made by hand, these backups are never deleted by
the number kept; their owner deletes them.

### d7. `uhlaka rollback`

`uhlaka update` keeps the program it replaces as `<program>.previous`
(ADR 0045 d4). `uhlaka rollback [site]` puts it back in place, and the two
swap places, so running it again goes forward.

When the update had changed the site's shape, the previous program cannot read
it. Then `rollback` first says what it will do and asks for `--yes`; with it,
it backs the site up as it is now (`before-rollback-…`), puts the previous
program in place, removes the site's tables (`meta`, with this server's
settings, stays), and has the previous program put back the backup made before
the update, in its own shape. What was written since the update is in the
`before-rollback` backup, never thrown away, and the command says how to go
forward again.

## Consequences

- Two people on one page see each other, and neither loses what they wrote.
- A draft can be shown to a client without an account.
- An update is as safe as an extension: signed, checked before anything is
  replaced, backed up before the site changes, and reversible with one
  command.
- Every later change to a table is a numbered step. Media on disk (point 7 of
  the recommendations) is the first: step 3.
- The release key was made on 2026-12-02 (fingerprint
  3f2e ddfc 6033 93dc 5a9f ee8b a529 f17b). A release made without its secret
  is not published, so every release from this one on is signed.

# ADR 0092 — An import that replaces a content type's entries, for a site whose entries are written elsewhere

- **Status:** Accepted (David, 2026-11-30, through Elena: "legat de adr0091 si 0092 raspunsul este da"). Asked by Elena on 2026-11-29: "cred ca de fapt ca ar trebui adusa pe uhlaka.org de fiecare data cand se modifica in repo" (the documentation should reach uhlaka.org every time it changes in its repository)
- **d3:** Proposed (2026-12-23), not yet accepted
- **Date:** 2026-11-29
- **Builds on:** ADR 0044 (the site is served by Uhlaka), ADR 0057 (a complete export)
- **Changes:** ADR 0057 d2 (nothing already in the site is replaced), for the command line only and only when asked for by name

uhlaka.org's guides are written as Markdown in the website's repository, built
into a content file, and imported. ADR 0057 d2 makes the import add only what a
site lacks, which is right for an owner bringing a site back in: nothing they
have is lost. For guides written somewhere else it means a changed guide never
reaches the site, and uhlaka.org showed five guides while its repository had
forty-four.

## d1. `--replace=<types>` on `uhlaka import`

`uhlaka import <site> <content.uhlaka.json> --replace=docs` brings the file as
before, and in addition the entries of the named content types that are already
in the site take the file's version: its draft, and what is published when the
file has it published. Nothing else changes: pages, sections, forms, settings,
theme and every other content type keep d2's rule.

- An entry the site keeps as a draft (never published, or taken back) stays
  a draft: its draft takes the file's words, and it is not published. The
  owner publishes it when it is ready.
- An entry the file has as it is in the site is left alone, so the same file
  brought every few minutes writes nothing and adds nothing to History.
- What an entry had published before is kept in its History, as after any
  publish, so a replacement can be undone from the admin.
- An entry in a replaced type that the file no longer has is **not removed**:
  the command names it, and the owner removes it or keeps it.
- Comments come with an entry when it arrives, never again with a new version.

## d2. Only on the command line

The Import screen keeps d2 as it is. Replacing is for a site that is fed by a
script (a server that follows a repository), and a script runs the command.
An owner who wants an entry back as it was has History.

## d3. A replaced type's names in the site's other languages (proposed)

An entry's translations come with it, into the languages the site has (ADR
0057). The type those entries belong to is already there, so what it is
called in a language (its name, its address, its categories' words, ADR 0054
d3) stayed behind: a site given a new language showed its guides at
`/fr/docs/`, in sections named in English, until its owner typed every name.

For a type named in `--replace`, the import also brings those, for each
language the site has, **only where the type says nothing**: a name, an
address or a word written in the admin stays as it is. A language the site
does not have is still left behind.

## Consequences

uhlaka.org can follow its repository: a timer on the server pulls the website's
repository when it changes, builds the guides and runs
`uhlaka import … --replace=docs` (the website's `deploy/`).

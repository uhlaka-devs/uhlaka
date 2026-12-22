# ADR 0096 — Extensions signed, listed and in their own repository

- **Status:** Accepted (David, through Liviu, 2026-12-01: "atunci mergem pe recomandarile tale la toate cele 5 puncte. David este de acord.")
- **Date:** 2026-12-01
- **Asked by:** Liviu, 2026-12-01: "eu propusesem sa avem un repo uhlaka-extensions. hai sa inchidem intai problema de arhitectura a extensiilor si abia apoi testam si restul."
- **Builds on:** ADR 0020 (the licence), ADR 0026 (extensions), ADR 0045 (versions), ADR 0076 (what stays in the program; d7, Bun and the operating system's isolation), ADR 0095 (extensions ready for a repository of their own)
- **Changes:** ADR 0095 d6 (when they move), ADR 0020 (the licence of our own extensions)

ADR 0076 settled where an extension's code runs, and ADR 0095 made the
extensions ready to leave the program's repository. What was still open on
2026-12-01 was how an extension reaches a site:

- An extension was installed, and updated, only from its file. The owner saw
  its SHA-256, but nothing said who made the file: anyone could hand an owner
  a "Stripe" that sends the keys elsewhere.
- No list said which extensions exist, and nothing told an owner that a newer
  version of an installed one is out.
- A manifest said the first version of the program it works with
  (`uhlakaMinVersion`), not the last. A program updated past what an
  extension knows would run it anyway.
- The extensions were under the program's licence, the AGPL, which the authors
  who start from them would have to keep.

Zveltio settled the same questions (its `zveltio-extensions` repository, a
registry, Ed25519 signatures on every package, `zveltioMinVersion` and
`zveltioMaxVersion`, a changelog shown before an update). Uhlaka takes the
same answers, made smaller: a CMS for one site needs no registry of its own.

## Decisions

### d1. The extensions move to `uhlaka-devs/uhlaka-extensions` now

ADR 0095 d6 waited for ADR 0089 step 5. Steps 1 to 6 are done, and the format
has what a large feature needs, so they move now, as ADR 0095 d6 described:

- one folder for each extension at the root, with its manifest, its code, its
  `CHANGELOG.md` and its `test/`; the code the couriers share in `courier/`;
- the program as a git submodule (`uhlaka/`), at a commit of its `main` or a
  release. The extensions are packed with its tool and its manifest reader
  (ADR 0095 d5), and the tests that need the program (its database, its
  runner, the shop) run against its sources;
- the SDK reached by name, `@uhlaka/sdk`, from the submodule's `sdk/`
  (`file:` in `package.json`), until it is published on npm;
- the release workflow, which signs (d2) and lists (d3).

The statistics stay in the program (ADR 0095 d3). The program's own tests keep
the extension fixtures they make themselves, and no longer read another
repository.

### d2. Every package is signed, and an unsigned one is refused

A package carries a signature: `signature: { key, publicKey, value }`, an
Ed25519 signature of its format, manifest and code (the text
`uhlaka.extension.signature/1`, a new line, then
`JSON.stringify({ format, manifest, code })`). `key` names the key, and
`publicKey` is its public half, so that a site that does not know it yet can
show it.

A site trusts:

- **Uhlaka's keys**, carried by the program. Our own extensions are signed with
  one by the release workflow; its private half is a secret of
  `uhlaka-extensions` and nowhere else;
- **the keys its owner trusted**, kept by the site. A package signed by a key
  the site does not know is shown with that key's fingerprint and the words
  "Install it only if you got it from its author". Installing it trusts the
  key; the owner can remove a key in Extensions.

A package with no signature, or one that does not hold, is refused. So is a new
version signed by another key than the installed one, unless the new one is
Uhlaka's: an extension's name cannot be taken over by someone else's file.

Two exceptions, each where nothing is lost by it:

- **the statistics shipped inside the program** (ADR 0062 d8) are the
  program's own bytes, trusted as the program is;
- **the program run from its sources** (`bun src/site/cli.ts`, the program's
  own tests and an extension's author at work) accepts an unsigned package and
  says so. It already runs an extension's code as the developer, with no user
  of its own (ADR 0076 d7, `development`); a released program never does.

An author makes a key with `bun tools/extension-key.ts <name>` and signs with
`bun tools/pack-extension.ts <folder> <out> --key <name>.key.json`, from the
program's sources, which pack every extension (ADR 0095 d5).

### d3. The list on uhlaka.org; the files on GitHub; one click, never by itself

No registry of our own. The release workflow of `uhlaka-extensions` publishes,
for each extension, its signed file as a GitHub release `<name>-v<version>`, and
then the **catalog**: one file, `catalog.json`, in the release `catalog` of the
same repository, replaced each time. For each extension, its newest version:
name, title, description, publisher, version, the versions of the program it
works with (d4), the file's address and SHA-256, and what changed in its last
versions, from its `CHANGELOG.md`.

- **In the admin**, Extensions lists what the catalog offers. "Install" fetches
  the file (only from `uhlaka-extensions`' releases), checks its SHA-256
  against the catalog, and shows the same offer as a file chosen by hand: what
  it asks for, its signature (d2). The owner accepts it, or not.
- **An update** is offered the same way: an installed extension with a newer
  version in the catalog shows "Version x is out", with what changed since the
  installed one, and "Update". Nothing is updated by itself.
- **uhlaka.org** has a page that lists the extensions, drawn from the same
  catalog.
- **A file chosen by hand** still installs, for an extension of one's own.

The catalog is fetched by the site's server, at most once an hour, and the
screen still works, with the file, when it cannot be reached.

### d4. A manifest says the versions of the program it works with

A manifest says `uhlakaMinVersion`, the first version of the program it works
with, and `uhlakaMaxVersion`, the first it does not. The packing tool writes
the second when the author did not: the next minor version while the program
is 0.x (`0.1.0` gives `0.2.0`), the next major one from 1.0. A package made
before this ADR has no upper bound. The program compares its own version
without its pre-release (`0.1.0-alpha.13` is `0.1.0`), as it did for the
minimum.

- An extension outside the range cannot be installed, and says which version
  of the program it needs.
- After the program is updated, an installed extension outside the range is
  **off**, and Extensions says why. Its rows stay, and so does its switch: a
  version that fits, installed later, turns it back on as it was.
- The program keeps its side: within a minor version while it is 0.x, and a
  major one after, the host and the format only gain; nothing an extension
  uses is taken away (the program already reads every earlier format).

### d5. Our own extensions are under the MIT licence

The program stays under the AGPL; the SDK is MIT (ADR 0020). The extensions
in `uhlaka-extensions` are MIT too, as Zveltio's are: they are the examples
authors start from, and an author may then publish theirs under any licence.
The statistics, which stay in the program, stay under its licence.

### d6. Versions and changes

Each extension has its own version (semantic, `1.2.0`) and is released by a
tag `<name>-v<version>`, which must be the manifest's version. A version raised
needs a `## <version>` entry at the top of its `CHANGELOG.md`; the workflow
checks it, and the catalog carries it to the admin.

## How it is built

1. **The program** (`uhlaka`): the signature (reading, checking, trusted keys,
   the offer's words), `uhlakaMaxVersion` and the extension turned off outside
   its range, the catalog in Extensions (install, update, what changed), the
   commands to make a key and to sign; `sdk/package.json` (`@uhlaka/sdk`).
2. **The move**: `uhlaka-extensions` with the folders, their tests, the
   submodule, the workflow that signs and lists; `extensions/` in `uhlaka`
   keeps only the statistics.
3. **The guides** (`uhlaka-website`): installing and updating from the list,
   signatures and keys, the page of extensions on uhlaka.org.

Uhlaka's signing key is made by its owners, on their own computer, and its
private half is put only in `uhlaka-extensions`' secrets.

## Weighed and not chosen

- **A registry of our own** (Zveltio's Worker and storage): a service to run
  and secure, for what a list and GitHub's releases already give.
- **Updates by themselves**: an extension that changes overnight on a shop is
  a risk the owner did not choose; the owner clicks.
- **Unsigned packages allowed after a warning**: a warning is clicked through;
  trusting the author's key once, by its fingerprint, is the same click and
  holds for every later version.
- **AGPL for our own extensions**: it would stop someone from taking one and
  closing it, which for payments and couriers costs us little; it would also
  tie every author who starts from them.

## Amended 2026-12-22: the upper bound across beta 1

*Proposed* (the final check before beta 1, 2026-12-21; to be accepted by
David). d4's rule gave every package made in 0.x `uhlakaMaxVersion: "0.2.0"`
(the built-in statistics and every extension in `uhlaka-extensions`). The
program goes from `0.1.0-alpha.N` straight to `1.0.0-beta.1` (ADR 0141 d4),
which compares as `1.0.0`, so the first beta would have turned every one of
them off. ADR 0141 d1 already promises that what works with beta 1 works
until 2.0.0.

- **a1.** The packing tool writes the next major version of the minimum, and
  **2.0.0 for a minimum in 0.x** (`0.1.0` gives `2.0.0`, `1.4.0` gives
  `2.0.0`, `2.0.0` gives `3.0.0`). The program's comparison is unchanged.
- **a2.** The statistics are packed again as 1.1.2, with `2.0.0`. A test
  holds them to this version, to `1.0.0-beta.1` and to every 1.x.
- **a3.** Every extension in `uhlaka-extensions` gets a patch release with
  `"uhlakaMaxVersion": "2.0.0"` in its manifest, published before beta 1, so
  that the catalog offers it when the program is updated. A site that
  updates before its extensions sees each one off with the reason, and the
  newer version offered, as d4 says; nothing it holds is lost.

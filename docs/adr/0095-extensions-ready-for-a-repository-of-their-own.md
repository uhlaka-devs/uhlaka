# ADR 0095 — Extensions ready for a repository of their own: an SDK, their tests beside them, the program out of reach

- **Status:** Accepted (David's agreement, given through Elena, 2026-11-30: "asa facem. ai acordul lui David"); d6 changed by [ADR 0096](0096-extensions-signed-listed-and-in-their-own-repository.md) d1: they move now
- **Date:** 2026-11-30
- **Asked by:** Elena, 2026-11-30: "ma gandeam sa facem cum am facut pe alt proiect, pe zveltio, si extensiile sa le tinem intr-un repo separat, uhlaka-extensions. ce parere ai?"
- **Builds on:** ADR 0020 (the licence: the SDK is MIT), ADR 0026 (extensions), ADR 0062 (extensions 3), ADR 0076 (what stays in the program), ADR 0089 (a large feature looks native; d9, its steps)

Zveltio keeps its extensions in a repository of their own. Elena asked
whether Uhlaka should do the same, with a repository `uhlaka-extensions`.

What the code showed on 2026-11-30:

- The nine folders of `extensions/` already stand apart from the program in
  most ways. Each has its manifest and its version, and is released on its
  own (`extension-release.yml`: a tag `<name>-v<version>` packs it and
  publishes the file). An owner installs one from a file, and the program
  checks the version it needs (`uhlakaMinVersion`).
- Their code imports nothing of the program to run. Eleven files imported
  one **type** from its sources, `ExtensionHost` from
  `src/site/extension-runner.ts`, which is under the AGPL.
- Their tests were in the program's `test/` and used its database and its
  host (`Store`, `extensionHost`), even where a stand-in host was enough.
- The program carries one of them: the statistics (ADR 0062 d8), whose
  package it ships and whose rows it reads (`src/site/shipped.ts`,
  `src/site/store.ts`).
- The extension format is still changing: ADR 0089 step 1 made
  `uhlaka.extension/5` and moved the screens of every extension we ship in
  the same pull request. Steps 2 to 5 will change the format and the host
  again (pages of the site, sections of My account, traits, blocks that
  depend on the visitor).

In a repository of their own, each of those steps would need a pull request
in the program, one in the extensions and one in the guides, merged in order
and with versions that match. So the extensions stay in `uhlaka` until the
format settles, and are made ready now, so that the move is a matter of
moving folders.

## Decisions

### d1. An SDK, under the MIT licence

`sdk/` in `uhlaka` holds what an extension needs of Uhlaka, under the MIT
licence (its own `LICENSE`), as ADR 0020 already said of the SDK:

- **The host's type**, `ExtensionHost` and `Member` (`sdk/host.ts`). The
  program's runner takes them from there and gives them on, so there is one
  definition.
- **A host kept in memory for tests**, `testHost` (`sdk/test-host.ts`): the
  collections (with unique fields and the searches of ADR 0076 d4.5),
  `later`, files, `fetch` answered by the test, the site, its pictures and
  pages, members and mail, and the orders, each move recorded. It does not
  check what the manifest declared; the program does that when the extension
  is installed.

The SDK imports only itself. When the extensions move, it is published as a
package and they import it by name instead of by path.

### d2. An extension reaches the program only through the SDK

A file under `extensions/` imports only its own folder, another extension's
folder (the couriers share `extensions/courier/`), the SDK and packages.
`test/gates.test.ts` holds every file to that, the tests beside it too.

### d3. The statistics stay in the program

The program carries the statistics' package and reads their rows, so they
belong to it, and they do not move with the others. The program reads no
other extension's files; `test/gates.test.ts` holds it to that too.

### d4. An extension's own tests are beside it

What tests an extension's own code (what it asks a provider, what it does
with the answer, what it writes and moves) is in `extensions/<name>/test/`,
called with the SDK's test host. The answers of a provider and the settings
the tests use are in `test/answers.ts` there, so they are written once.

What tests the extension **with the program** stays in the program's
`test/`: its manifest read as the program reads it, its package installed and
run in its own process, the shop lending it an order. Those tests take the
answers from the extension's `test/answers.ts`.

### d5. Packing stays in the program

`tools/pack-extension.ts` checks the manifest with the program's own reader
(`parseExtension`, in the core) before it writes the package. That reader
stays one, in the program: a copy in the SDK would be a second reader that
could disagree with the first. An extension is packed with the program's
sources, as today.

### d6. When they move

The extensions move to `uhlaka-extensions` after ADR 0089 step 5, when the
format has what large features need, or earlier if someone other than us
publishes an extension. The move is then:

1. The SDK published as a package, imported by name.
2. `extensions/` (without the statistics) moved, with its `test/` folders and
   `extension-release.yml`.
3. The tests with the program moved with them, run against a version of the
   program named in that repository, which also packs them.

The details are checked again then, in the pull request that moves them.

## Weighed and not proposed

- **Moving them now.** The folders are almost ready, but every step of
  ADR 0089 would then be three pull requests that must match.
- **The manifest's reader in the SDK**, so that an extension could be checked
  and packed without the program. It is core code under the AGPL, and a copy
  would drift from the program's; the program's own tool packs it.
- **Every test of an extension beside it**, the installed package included.
  Those tests need the program's database and runner, which an extension must
  not import (d2).

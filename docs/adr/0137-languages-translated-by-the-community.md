# ADR 0137 — The interface in many languages, translated by the community

- **Status:** Accepted (David, 2026-12-16: "da" to the approach, with
  translations **built last**, "iar traducerile le-as lasa ultimele": after
  every other item of ADR 0131 d2, right before the final check, ADR 0131 d4;
  then option A to all three questions: Weblate, the four languages drafted
  by AI before beta 1, a language offered at 90% translated).
- **Date:** 2026-12-16
- **Builds on:** ADR 0021 (language packs: one flat JSON file a language,
  checked against English), ADR 0020 (language packs are MIT), ADR 0096
  (signed extensions, the catalog on GitHub releases), ADR 0131 (everything
  built before beta)
- **Changed by:** ADR 0164 (proposed, 2026-12-23): volunteers translate on
  uhlaka.org, not on Weblate (d2)
- **Revisits:** ADR 0021 d3 (packs only from files) and d5 (every shipped
  pack is complete); ADR 0131 d2 (the order of the list: interface
  translations move to its end)

Uhlaka speaks English, built in, and Romanian, as `languages/ro.json`: about
3,200 messages, 230 KB. ADR 0131 d2 adds French, Spanish, Portuguese (and
Brazil's) and Italian before beta 1 (David, 2026-12-11), and others later, as
packs. Six languages can be kept by the team; the dozens a general CMS needs
cannot. Each new feature adds messages, and a pack that falls behind says the
new ones in English.

How others do it:

| Project | Who translates | Where | How a site gets a language |
| --- | --- | --- | --- |
| WordPress | Volunteers, 200+ locales; each locale has its own editors who approve | translate.wordpress.org (GlotPress) | Downloaded when the owner chooses it; core, themes and plugins alike, packs built once a locale passes 90% |
| Drupal | Volunteers, per-language teams | localize.drupal.org | Downloaded for core and each module |
| Ghost, Strapi, Directus | Volunteers | Files in the repository, through Crowdin or Weblate, or by pull request | Shipped inside the program |
| Shopify, Wix | Paid translators | In-house | Built in, 20–30 languages |

Uhlaka follows WordPress and Drupal: people who speak a language keep it,
on a public platform, and a site downloads only the languages it chooses.
What it adds is a first pass by AI, so volunteers correct rather than start
from nothing.

## Decisions

### d1. English and Romanian are the team's; every other language is the community's

- **English** stays built in, as typed data, and is what every pack is checked
  against (ADR 0021 d2).
- **Romanian** stays in `languages/ro.json`, ships inside the program, and is
  complete on every change: the test of ADR 0021 d5 keeps holding for it. A
  new English message is translated into Romanian in the same pull request,
  as today.
- **Every other language** is kept by volunteers on the translation platform
  (d2), and is not part of the program. ADR 0021 d5 no longer applies to
  them: the program never waits for a translation, and a pack that has not
  caught up says the new messages in English (ADR 0021 d2).

### d2. Volunteers translate on Weblate

Uhlaka's messages are translated on **Hosted Weblate**, under its free plan
for libre projects (the repositories are public and AGPL, ADR 0020; packs are
MIT). Weblate is itself free software (GPL), so the translations and the
tool can be moved to a Weblate of our own at any time, without asking anyone.
Crowdin, also free for open source, was set aside: it is a closed service (David, 2026-12-16).

- **What is translated:** the English messages of `src/admin/messages.ts` and
  `src/blocks/words.ts`, exported by a script as a flat English source file in
  the format of ADR 0021 d1. Plural messages keep their CLDR forms; the
  script turns them into the form Weblate's JSON plurals read, and back.
- **Where translations go:** Weblate commits them to a public repository,
  `uhlaka-devs/uhlaka-languages`, one file a language (`fr.json`,
  `pt-BR.json`, …). Nothing a volunteer writes reaches `uhlaka` itself.
- **Who approves:** each language has its **reviewers**, as WordPress has
  editors for each locale. A suggestion becomes a translation when a reviewer
  of that language approves it. The first reviewers of a language are chosen
  by the team (from people who already translated a good share of it); they
  propose the next ones. Romanian is reviewed by the team, on the platform
  too, so a Romanian volunteer can suggest.
- **Context for translators:** each message carries its key (which says the
  screen), a note where the English is ambiguous, and, for a message with
  places, what each place holds (`{count}` is a number).

### d3. A first pass by AI, which volunteers correct

When a language is opened, and whenever English gains messages, a script
translates what is missing with a model, as **suggestions that need
review**, never as approved translations. It keeps every `{place}`, gives the
plural forms the language needs, follows a glossary (the admin's names for
things: page, entry, section, style…, ADR 0078) and the tone of the
English (plain, short, no jargon).

- The script runs in `uhlaka-languages`' CI with the project's own key, not
  on any site, and only on messages no person has translated.
- A volunteer's correction is always kept; the AI never overwrites one.
- How far a language is reviewed by people is shown beside how far it is
  translated, on the platform and in the admin (d4).

### d4. A site downloads the languages it chooses, as it installs an extension

Packs are published like extensions (ADR 0096 d3), with no server of our
own:

- `uhlaka-languages`' release workflow builds, for each language past the
  threshold (d7), a pack per release of Uhlaka (the messages of that
  version) and signs it with the key that signs extensions. It publishes them
  as GitHub releases, and a **catalog** `languages.json`: each language, its
  name in itself, how much is translated, how much is reviewed by people, its
  SHA-256.
- **In the admin**, the language list (in the installer, in Settings, in Me)
  shows English, Romanian and every language of the catalog. Choosing one
  that is not here downloads its pack, checks its signature and SHA-256, and
  reads it as ADR 0021 d2 says. Nothing is downloaded until a language is
  chosen.
- A pack is kept in the installation's data folder, beside packs from
  `UHLAKA_LANGUAGES` (ADR 0021 d3, which still works and still wins for a
  language it names). It is updated when the catalog has a newer pack for
  the installed version, at most once a day, in the background, like the
  extension catalog.
- A static export (ADR 0086) takes the site's words from the pack at export
  time, so the exported site needs nothing at run time.
- An installation with no network keeps English and Romanian, and any pack
  put in `UHLAKA_LANGUAGES` by hand.

This changes ADR 0021 d3 ("uploading a pack from the admin is not part of
this decision"): the admin now downloads packs, only from the catalog, and
the owner of the installation is the one who can (ADR 0001 d4, as for
extensions).

### d5. Extensions use the same system

- An extension keeps `messages` in its package (ADR 0062), keyed by its
  English words, for the languages its publisher wrote. That still works and
  needs nothing else.
- An extension of `uhlaka-extensions` is also a component on Weblate, with the
  same reviewers per language and the same AI first pass. Its packs are
  published by the same workflow in the same catalog
  (`languages.json` lists, for each language, the core pack and each
  extension's), and a site downloads an extension's pack when that extension
  is installed and the site speaks that language.
- A pack wins over what the package carries for the same message; the
  package wins over English.
- A third-party extension outside `uhlaka-extensions` may join the platform
  later, as WordPress does for every plugin in its directory; not before
  there is a directory of third-party extensions.

### d6. Scheduled last

This is built **after every other item of ADR 0131 d2**, right before the final
check (ADR 0131 d4), so that the English it translates has stopped moving.
Until then, a new English message is translated only into Romanian, as
today. In order:

1. The export script, `uhlaka-languages`, the Weblate project and its
   glossary; Romanian moved onto the platform for review.
2. The AI first pass for French, Spanish, Portuguese (and Brazil's) and
   Italian (d7).
3. The catalog, signed packs, and the download in the admin, the installer
   and for extensions; the user guide (Settings → Languages) and the guide
   for translators, in `uhlaka-website`, in the same work.
4. A right-to-left language (Arabic or Hebrew) is checked once with the
   layout following `dir` (ADR 0021 "Not decided"), before such a pack is
   offered.

### d7. French, Spanish, Portuguese and Italian in beta 1; a language offered at 90% translated

- ADR 0131 d2 promised French, Spanish, Portuguese (Brazil's too) and
  Italian for beta 1 (David, 2026-12-11). They come drafted by AI (d3) before
  beta 1 and are offered as packs marked **"not yet reviewed by people"**;
  volunteers review them from then on. They are not shipped inside the
  program and are not held complete like Romanian.
- A language is offered in the catalog once **90% of its messages are
  translated**, AI drafts counting. The admin shows, beside each language,
  how much people have reviewed, and the mark "not yet reviewed by people"
  until that passes 90% too.

## Not decided here

- Content in several languages (ADR 0024, ADR 0032) and translations of
  content by AI (ADR 0034) are the site's own words, not these.
- The site's ready-made parts (ADR 0123) already carry their words in six
  languages; whether they move onto the platform too is left for later.

## How it is built (2026-12-21)

Built in David's thread "Translate the interface for beta 1" (2026-12-21,
"pai hai sa le facem. cred ca incepem cu traducerile"), within what the
decisions above say:

- **The platform's form** (d2): `bun tools/languages.ts source` writes the
  English messages as Weblate's i18next v4 JSON (flat keys; a plural as
  `<key>_one`, `<key>_other`… in the CLDR forms); `to-platform` turns a pack
  into that form, and `pack` turns it back into a pack, checked as the
  program checks one, with `$reviewed`, how much people reviewed (0 to 1).
  Romanian goes there and comes back unchanged (a test holds it). Places stay
  `{count}`; Weblate's project checks them with the flag
  `placeholders:r"\{\w+\}"`.
- **The list** (d4) is `languages.json` in the release `catalog` of
  `uhlaka-devs/uhlaka-languages`: for each language its `name`,
  `translated`, `reviewed`, `packs` (by Uhlaka version, each in the release
  `uhlaka-v<version>`) and `extensions` (by name, in the release
  `extensions`, as `<language>~<extension>.json`). Each file is given with
  its `url`, `sha256`, and the Ed25519 signature over
  `uhlaka.language.signature/1\n` and the file, by `key`, one of Uhlaka's
  keys (`UHLAKA_KEYS`, the key that signs extensions);
  `bun tools/languages.ts sign` makes it. A file elsewhere, or English and
  Romanian, are never taken from the list (`cleanLanguageCatalog`).
  `UHLAKA_LANGUAGES_CATALOG_URL` names a mirror.
- **Which pack:** the one made for this version, else the newest made for an
  older one (what it says that this version no longer has is left out; what
  it lacks is in English).
- **Where packs are kept:** the folder `languages` beside a site that is a
  file, or in the folder the program runs in, or `UHLAKA_LANGUAGE_DOWNLOADS`.
  Packs there are read after the shipped ones and before
  `UHLAKA_LANGUAGES`, which still wins. `uhlaka run` reads the folder again
  every hour. The list is asked at most once a day, and the downloaded
  packs are brought up to it in the background then.
- **In the admin:** Settings lists the community's languages not downloaded
  yet under "To download, translated by the community", for the site's
  language, its other languages and the admin's; choosing one downloads it
  first (`POST /api/languages`, the owner's only). The first page of a new
  site offers them too, and downloads the one chosen. A language whose
  `$reviewed` is under 0.9 is named with "not yet reviewed by people".
- **Extensions** (d5): a downloaded pack's words for an extension come
  before what its package carries; the package is not changed, so its
  signature still holds.
- **Not yet:** a site on Cloudflare (ADR 0116) has no folder to keep packs
  in, so it is offered only English, Romanian and what its Worker was built
  with. The right-to-left check (d6 step 4) comes before such a pack is
  offered.

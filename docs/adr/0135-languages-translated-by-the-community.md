# ADR 0135 — The interface in many languages, translated by the community

- **Status:** Proposed. The approach was agreed by David on 2026-12-16 ("da"),
  and with it that translations are **built last**: after every other item of
  ADR 0131 d2, right before the final check (ADR 0131 d4). The open questions
  at the end are his to answer before this is accepted.
- **Date:** 2026-12-16
- **Builds on:** ADR 0021 (language packs: one flat JSON file a language,
  checked against English), ADR 0020 (language packs are MIT), ADR 0096
  (signed extensions, the catalog on GitHub releases), ADR 0131 (everything
  built before beta)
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
Crowdin, also free for open source, is the alternative (question 1).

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
  threshold (question 3), a pack per release of Uhlaka (the messages of that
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
2. The AI first pass for the languages of question 2.
3. The catalog, signed packs, and the download in the admin, the installer
   and for extensions; the user guide (Settings → Languages) and the guide
   for translators, in `uhlaka-website`, in the same work.
4. A right-to-left language (Arabic or Hebrew) is checked once with the
   layout following `dir` (ADR 0021 "Not decided"), before such a pack is
   offered.

## Questions for David

1. **The platform.** Weblate (recommended: free for libre projects, itself
   free software we could host ourselves, so nothing is locked in), or
   Crowdin (free for open source after a request, larger volunteer base,
   but a closed service).
2. **French, Spanish, Portuguese and Italian before beta 1.** ADR 0131 d2
   promised them (David, 2026-12-11). (A, recommended) AI drafts them before
   beta 1; they are offered as packs marked "not yet reviewed by people",
   and volunteers review them from then on. (B) Beta 1 ships with English and
   Romanian only, and each of the four comes when its volunteers reach the
   threshold. (C) The team has them reviewed before beta 1 (paid or by
   people we know), shipped complete like Romanian.
3. **When a language is offered.** (A, recommended) Once 90% of its messages
   are translated (AI drafts count), with the admin showing how much people
   reviewed. (B) Only once 90% is reviewed by people, as WordPress does.

## Not decided here

- Content in several languages (ADR 0024, ADR 0032) and translations of
  content by AI (ADR 0034) are the site's own words, not these.
- The site's ready-made parts (ADR 0123) already carry their words in six
  languages; whether they move onto the platform too is left for later.

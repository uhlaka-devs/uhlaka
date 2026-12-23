# ADR 0164 — Volunteers translate on uhlaka.org

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui
  David pentru toate", you have David's agreement for all of them)
- **Date:** 2026-12-23
- **Asked by:** Elena, 2026-12-23 ("as implementa pe uhlaka.org traducerile.
  nu mai depindem de un proiect extern": I would build the translations on
  uhlaka.org; we no longer depend on an outside project)
- **Changes:** ADR 0137 d2 (volunteers translate on Hosted Weblate) and the
  parts of its d3 and d5 that name Weblate. The rest of ADR 0137 stands: who
  keeps which language, the first pass by AI, the signed packs, 90%.
- **Builds on:** ADR 0062 d6 (an extension's routes), ADR 0064 (visitor
  accounts), ADR 0096 (signed extensions), ADR 0137

ADR 0137 d2 chose Hosted Weblate's free plan for libre projects. As found
when the project was about to be registered (2026-12-23), that plan asks for a
project at least three months old, and one refused may be removed. Uhlaka is
one month old. Until it is accepted no volunteer can review
a word, and every language stays "not yet reviewed by people". The other way
the ADR left open, a Weblate of our own, is a second application to keep
running (Python, PostgreSQL, Redis and its workers) on the server that
holds uhlaka.org.

What volunteers need is small: read the English beside the draft, correct it,
and have someone who speaks the language approve it. uhlaka.org has the
accounts, and runs Uhlaka, whose extensions may have pages of their own.

## Decisions

### d1. An extension, Translate, on uhlaka.org

Volunteers translate at `/_/x/translate/languages`, with their visitor
account on uhlaka.org. The pages are the extension **Translate** of
`uhlaka-extensions`, installed there as any extension is. Nothing changes in
the program.

- **Reading is open to all; writing needs an account.** A volunteer corrects
  a text, or ticks that the draft is right. Either is a suggestion.
- **A reviewer of the language approves**, with changes or not, or rejects.
  The owner of the site names reviewers in Settings, by e-mail and language.
  What a reviewer writes is reviewed at once. The first ones are chosen as
  ADR 0137 d2 says.
- **What does not fit is refused as it is sent**, with the reason: a
  `{place}` lost or invented, a missing plural form, a web address or HTML tag
  the English does not have.
- **When the English changes**, a reviewed text is asked about again and is
  not counted as reviewed until it is.
- Beside each text are its key, the forms its number needs, and the words of
  the glossary it uses. There is a search, and a page for each part.

It is listed with the other extensions, and says that it is made for
uhlaka.org.

### d2. GitHub stays the place the translations live

`uhlaka-languages` keeps every file, its history and the release of the signed
packs. The two read each other's public addresses, so **neither holds a key
to the other**:

- uhlaka.org reads the English, the languages and the glossary from the
  repository every six hours, over https.
- The repository's daily `sync` reads what was approved at
  `/_/x/translate/export`, **checks each text again** against the English it
  has, and commits it. A person's words win over a draft; the AI drafts only
  what is missing.
- How much people reviewed is counted there, in `reviewed.json`, and goes in
  the packs as before.

If uhlaka.org were lost, the approved words up to the last day are in the
repository. If the site were broken into, wrong words could reach the
repository's next commit; they reach sites only with a release, whose key is
not on uhlaka.org.

### d3. What is kept of a volunteer

The name and account of who suggested and who approved, on uhlaka.org only;
the export and the repository name nobody. When an account is removed, its
waiting suggestions go, and its approved words stay under no name. A
volunteer downloads what is kept of them from My account. One person may have
1,000 suggestions waiting. By sending a text they agree to the MIT licence of
the packs, as each page says.

### d4. Romanian

Romanian is on the same pages, for the team to review. The program's
`languages/ro.json` stays its source: approved corrections reach
`uhlaka-languages`, and are brought to the program by a pull request.

## What was set aside

- **Waiting for Weblate** until the project is three months old: two months
  with no one reviewing, and the answer may still be no.
- **A Weblate of our own**: what it adds (translation memory, many file
  formats, git merging) is not needed yet, and it needs memory and updates
  of its own.
- **Pull requests on GitHub**: a volunteer would need to know git and JSON.
- **The files kept only on uhlaka.org**: no history, and the release key
  would have to go to the web server.

The files stay in Weblate's form, so moving to a platform later remains
possible.

## Not decided here

- E-mail to reviewers when suggestions wait, and to a volunteer when theirs
  are approved.
- Thanks by name to those who translated: it needs their agreement.
- The pages in other languages than English: a volunteer reads English.
- The documentation and the pages of uhlaka.org, translated the same way.

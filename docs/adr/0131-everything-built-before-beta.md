# ADR 0131 — Everything is built before beta; beta only tests and fixes

- **Status:** Accepted (David, 2026-12-11: "accept adr-ul")
- **Date:** 2026-12-11
- **Asked by:** David, 2026-12-11, thread "Review gaps before beta 1", after
  the review listed items "after beta": "nu prea as lasa dupa beta nimic.
  m-am fript o data cu zveltio cand am decis trecerea in beta ca apoi sa
  constat ca de fapt mai erau multe functionalitati de implementat. as vrea
  totul implementat inainte de alpha iar in beta doar sa verificam si sa
  reparam daca este cazul" (I would not leave anything for after beta. I got
  burnt once with Zveltio, when I moved to beta and then found many features
  still to build. I want everything built before [beta], and in beta only to
  check and fix where needed.)
- **Changes:** ADR 0045 d1 (what alpha holds)
- **Builds on:** ADR 0045, ADR 0124 (the check before beta)

## Decisions

### d1. Nothing is left "for after beta"

ADR 0045 d1 kept in alpha "everything decided". The beta review of
2026-12-11 (`uhlaka-private`, `decisions/beta-readiness-2026-12-11.md`)
still listed features as "after beta". From now on there is no such list:
every feature the reviews found, and every "Not done" or "Not yet" of an
accepted ADR, is built in alpha, each with its own ADR as before. Beta adds
no feature; it tests (real accounts, real hosts, real visitors) and fixes.

### d2. The list to build

From the review of 2026-12-11:

- Conversations with AI and live replies (ADR 0120 d7, d8).
- Ready-made sites for kinds of business (ADR 0123, after David's answers).
- A WooCommerce shop imported (left out by ADR 0065).
- An accessibility check of what the site draws, WCAG 2.1 AA, in CI.
- EU One-Stop Shop VAT by the buyer's country; an e-mail asking for a
  review; pictures in reviews (ADR 0126 "Not done").
- Abandoned carts; low-stock and back-in-stock e-mails; partial refunds;
  shipping by country or zone; more than one currency; gift cards; a
  wishlist.
- More ways for a visitor to sign in (today only an e-mail and a password):
  passkeys and a one-time code by e-mail, as the admin has; Google, Apple,
  Microsoft and Facebook ready-made; any other provider through OpenID
  Connect. Each site uses its owner's own app at each provider, never a
  service of Uhlaka's. Each is an option the owner turns on or leaves off
  (David, 2026-12-11: "le punem ca si optiuni si fiecare isi alege ce
  vrea").
- A "coming soon" and maintenance page.
- Interface translations: French, Spanish, Portuguese (Brazil's too), and
  Italian, beside English and Romanian (David, 2026-12-11: "nu vad
  necesitatea pentru altele … le putem adauga ulterior"). Others later, as
  language packs.
- A picture replaced everywhere it is used; brightness and filters (ADR 0127
  "Not done").

### d3. What stays outside alpha

- **Hosting on David's servers, several sites from one installation, and
  mail limits by plan** (ADR 0037 d4 stage 4; David, 2026-12-08: "gazduirea
  o lasam dupa beta"). Hosting is a service run on top of the program, not a
  feature of it.
- **Tests with real accounts** (ANAF's test environment with a certificate,
  Stripe, NETOPIA, the couriers, Oblio, SmartBill): they are beta's work,
  and any fault they find is fixed in beta.

### d4. Before beta 1 is released

A check like ADR 0124's reads every accepted ADR's "Not yet" against `main`;
beta 1 is released only when it finds none outside d3.

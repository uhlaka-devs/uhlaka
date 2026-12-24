# ADR 0138 — More ways for a visitor to sign in: a passkey, a code by e-mail, and an account at Google, Apple, Microsoft or Facebook

- **Status:** Accepted (David, 2026-12-16: "mergem pe ce recomanzi tu" (we go
  with what you recommend), then "da" to this record)
- **Date:** 2026-12-16
- **Asked by:** David, 2026-12-16, project chat ("da", to the coordinator's
  proposal to continue beta 1 with visitor sign-in: passkey, a code by
  e-mail, and Google, Apple, Microsoft or Facebook accounts). Listed in
  `uhlaka-private`,
  `decisions/beta-readiness-2026-12-11.md` ("sign-in with Google/Apple");
  `decisions/architecture-recommendations-2026-12-02.md` left passkeys for
  visitors for later.
- **Builds on:** ADR 0064 (visitor accounts), ADR 0106 d1 (passkeys for the
  admin, `src/site/webauthn.ts`), ADR 0019 and ADR 0064 d5 (the site's mail
  and its queue), ADR 0060 d3 (off costs nothing), ADR 0086 (the static
  export), ADR 0116 (Cloudflare)

A visitor signs in today with an address and a password only (ADR 0064 d1).
A shop, a membership site or a community loses people at that form: they
have a password to invent, and one more to forget. WordPress gets the other
ways from plugins (Nextend Social Login, WooCommerce's, a passkey plugin);
Shopify offers a code by e-mail and Shop/Google/Facebook; here they come
with the visitor accounts, each off until the owner turns it on.

## Decisions

### d1. Written by us, no new dependency

The program keeps no library for sign-in (ADR 0105, ADR 0106; "no new
dependency", 2026-12-02, point 4). The visitor's ways are built the same:

- **Passkeys** reuse `src/site/webauthn.ts`, which the admin already uses.
- **A code by e-mail** uses the queue of ADR 0064 d5.
- **Google, Apple, Microsoft and Facebook** are OpenID Connect (OAuth 2.0
  with an `id_token`): a redirect, a back-channel request for the token, and
  its signature checked with WebCrypto against the provider's published keys.
  One small module (`src/parts/visitors/oidc.ts`) with one short description
  per provider; it runs the same on Bun and on Cloudflare (ADR 0116).

Better Auth (which Zveltio uses) was considered: it brings its own tables,
database adapters and session model, which would double what the admin and
the visitors already have, and one more dependency to keep safe.

### d2. The owner chooses the ways, in one place

**Settings → Visitor accounts → Ways to sign in** lists:

| Way | On by default | Needs |
| --- | --- | --- |
| E-mail and password | yes (as today) | a mail server |
| A code by e-mail | no | a mail server |
| Passkey | no | a served site over https (or `localhost`) |
| Google, Apple, Microsoft, Facebook | no | the owner's own app at that provider (d5) |

At least one way stays on; the screen refuses to turn off the last. Turning
off a way keeps the accounts: a visitor who used only that way signs in with
a code by e-mail, or a link to set a password if codes are off.

The sign-in page shows the ways turned on, in one column: the provider
buttons on top, then "Send me a code", then the address and password, then
"Sign in with a passkey". Sign-up and sign-in are one page for the providers
and the code: someone new is asked only their name and the consent to the
privacy page (ADR 0064 d1).

### d3. A code by e-mail

The visitor types their address; the site sends an **8-digit code**, which
works for **10 minutes**, once. The same message carries a link that signs
in on the device that opens it, for someone who reads mail on another device
than the one they type on. The link's page shows a button; only pressing it
signs in, so a mail program that opens links to look at them signs nobody in.

- **Each ask is an attempt of its own, tied to the browser that asked** by a
  cookie of its own (`HttpOnly`, only under `/_/account`, ten minutes). A
  code works only with that cookie, and **5 wrong tries spend that attempt
  only**: someone guessing from elsewhere can neither use a code nor keep the
  visitor from signing in. Wrong codes are not counted with wrong passwords,
  for the same reason.
- **Kept ten minutes where the processes share them**, never in the
  database: the code as a hash bound to its attempt, the link as the hash of
  its secret. Someone who read what is kept could not use it without the
  browser's cookie.
- **At most 10 codes an hour for one address** (each is an e-mail its owner
  sees) and 10 messages an hour from one address (IP), as for the other
  account messages. With five tries each, guessing a code would take tens of
  thousands of years of e-mails.
- The answer is the same whether the address has an account or not
  ("If there is an account, a code is on its way"); a new address, where
  sign-up is open (ADR 0064 d2), becomes an account confirmed by the code.
- A new message template, **"A code to sign in"**, in English and Romanian,
  changed by the owner like the others (ADR 0064 d5); `{code}` is written in
  two groups of four.

As built, after reading Pilcrow's guides (the author of Lucia, at
auth.pilcrowonpaper.com, "Email code authentication" and "Email address
verification codes"), which David suggested on 2026-12-16: the code grew
from six digits to eight, and became bound to an attempt and a browser
instead of to the address alone.

### d4. Passkeys for visitors

As for the admin (ADR 0106 d1): discoverable, the person verified, no
attestation, ES256, EdDSA and RS256 (2048 bits or more), the site's host as
its id, and only the public key kept.

- **Added in My account → Passkeys**, by a visitor signed in, with a name of
  their choosing ("My phone"); up to 10.
- **"Sign in with a passkey"** needs no address and no password: the person
  verified is enough. The sign-in page's address field also offers the
  device's passkeys as the visitor starts typing (`autocomplete="username
  webauthn"`, the browser's conditional mediation).
- **Plain forms, sent by the site's script.** The account pages work without
  script (ADR 0064 d1), but a browser asks for a passkey only from script. So
  each passkey form carries the server's question (`data-options`) and is
  hidden; the site's own script (`/assets/site.js`) shows it, asks the
  browser when it is sent, and sends the form with the answer. It fetches
  nothing. The script is put on the account's pages only while passkeys are
  offered; without script, the other ways stay.
- **Each question is used once**, kept five minutes where the processes
  share them: one for each sign-in page drawn, one for each My account page
  that can add a passkey.
- **A passkey is never the only way offered** (d2): it is added from an
  account, so a password or a code stays on beside it.

As built, after reading Pilcrow's guides on passkeys (auth.pilcrowonpaper.com,
"Passkeys", "Passkey registration", "Passkey authentication"): up to 10, each
named; the person verified on every sign-in; the autofill of the address
field.

### d5. Google, Apple, Microsoft and Facebook, with the owner's own keys

Each site signs in through **its own app at the provider**, made by the
owner: Google Cloud, Apple Developer (a paid programme), Microsoft Entra,
Meta for Developers. The settings screen gives each one's **return address
to copy** (`https://<site>/_/account/with/<provider>`), a field for its id
and secret, a "Try it" button, and a link to the guide for that provider in
`uhlaka-website`, step by step with screenshots. The secret is kept as the
site's other secrets are (ADR 0064 d5); Apple's key file (`.p8`) is kept
and the program signs Apple's short-lived secret itself.

No service of Uhlaka's sits between a site and the provider: a central
"Sign in through Uhlaka" app would be simpler for the owner, but every
site's sign-ins would pass through us, the provider would show Uhlaka's name
instead of the site's, and one refusal at Google would stop every site.

How it works: the authorization-code flow with PKCE and a `state` and
`nonce` kept five minutes where the processes share them; only the scopes
`openid email profile` (Facebook: `openid email public_profile`; Apple: `name email`); the `id_token`'s
issuer, audience, expiry and nonce checked. **Nothing of the provider is
kept** except which provider and its id for the person (`sub`): no token,
no picture, no friends.

### d6. One account per address, linked safely

An account is still one address (ADR 0064 d6). When a provider answers:

- **Known (provider + id seen before):** signed in.
- **New, and the address has no account:** an account is made, confirmed,
  if the provider's token says the address is verified (Google and Apple
  say it in `email_verified`; Microsoft only through its `xms_edov` claim;
  for Facebook the code is always asked); otherwise the visitor confirms it
  by a code (d3) first. Sign-up must be open or the
  visitor invited (ADR 0064 d2).
- **New, and the address already has an account:** linked only after a code
  sent to that address (d3), never on the provider's word alone. A provider
  that lets anyone type any address (Microsoft's, in the past) cannot take
  over an account.
- **Apple's "Hide my e-mail"**: the relay address is the account's address;
  mail reaches the visitor through Apple once the owner adds the site's
  sending address in Apple's settings, which the guide says.

**My account → Ways you sign in** lists the password (or "none, set one"),
the passkeys and the linked providers; any can be removed while one other
remains. An account made through a provider has no password until the
visitor sets one.

### d7. Where it is kept

A schema step adds two tables of the visitor accounts, made only where the
accounts were ever on (ADR 0060 d3): `visitor_passkeys` (as the admin's
`passkeys`) and `visitor_identities` (`provider`, `subject`, `visitor_id`,
`added_at`). `visitors.password` may be empty. A code, and the link sent
with it, are kept as d3 says, never in the database. Both tables are in a backup with the accounts
and in "Download my data" (the provider's name and when it was linked; not
the passkey's public key), and are deleted with the account. The complete
export (ADR 0057) leaves them out, as it leaves out the passwords.

### d8. Where it does not work

- **A static export** (ADR 0086) has no accounts at all; nothing changes.
- **Passkeys** need https or `localhost`; the switch says so on an IP
  address.
- **The providers** need a public https address; the "Try it" button says
  what the provider answered when it fails.
- **Cloudflare** (ADR 0116): everything works; WebCrypto does every check.

### d9. For extensions

`account.made` gains `how` (`password`, `code`, `passkey`, `google`,
`apple`, `microsoft`, `facebook`). An extension cannot add a provider in
this ADR: a provider sees every sign-in, which is more than any `uses` grants
today. A later ADR may open it.

### Amended 2026-12-24: confirming it is them

After that day's audit, David chose: adding or removing a passkey, and changing
the address, need the visitor to have proved it is them in the last ten
minutes, in that session. Signing in proves it; so does `/_/account/prove`,
with the password, or with a code sent to the address for one who has no
password (`proveCode`, wrong tries counted as for passwords). A new address,
once confirmed, is told to the old one (`addressChanged`). Both messages can be
changed in Settings → E-mail.

Setting a first password and connecting another provider ask the same, found
in the second look before beta 1: each is a new way to sign in, and a first
password set without it would then prove the visitor itself, so the code for
one without a password could be passed over.

### d10. Off costs nothing

Each way is loaded only when it is on; while the accounts are off, none of
this exists (ADR 0064 d8). A test guards it.

## How it is built

Three pull requests in `uhlaka`, each with its guide in `uhlaka-website`
(`docs/en/`, the visitor accounts guide gains "Ways to sign in", and one page
for each provider):

1. **The code by e-mail** and the settings screen of d2 (with the template).
2. **Passkeys for visitors** (d4).
3. **The four providers** (d5, d6), with a fake provider in the tests and
   in the browser tests, as for the payment providers.

What each provider needed, found while building step 3 (checked against the
Arctic library's provider code and Meta's page on the code flow): Apple takes
no PKCE, answers with a form posted from its own site (`form_post`; the
cookie tying the answer to the browser is `SameSite=None` over https, and
only that address takes a form from another site) and sends the name only on
the first sign-in; Microsoft's `common` tenant answers with an issuer that
names the person's tenant (`tid`), and an app made for one tenant accepts
only it; Facebook's code flow needs `openid` and PKCE, its token is asked
with GET, and its addresses carry no version, so none runs out. "Try it"
(d5) runs the whole flow from the admin before the way is offered, and signs
nobody in. A provider that gives no address (Facebook may) leads to a form
for one, proved by a code (d3) before anything is made or linked.

## What this does not do

- ~~**Other providers** (GitHub, LinkedIn, X, a company's own OpenID server):
  the module can take them later; not now.~~ *Any provider that speaks
  OpenID Connect: built, a5. GitHub and X do not (OAuth 2.0 only), and stay
  out.*
- **A second factor for visitors** (codes from an app): not asked.
- **One sign-in across several Uhlaka sites**: not asked.
- **A central Uhlaka app at the providers** (d5): left out on purpose.

## What David said

- 2026-12-16, on Better Auth: "dar nu folosim better auth? ce folosim in
  proiect?" (don't we use Better Auth? what do we use?), then "mergem pe ce
  recomanzi tu. dar nu as vrea sa avem de intretinut noi prea mult cod. imi
  place totusi ideea de a nu avea dependente mari" (we go with what you
  recommend, but I would not want us to maintain too much code; I like not
  having large dependencies). So d1 keeps the code small: one OpenID Connect
  module for every provider, the admin's passkey code reused, and a fake
  provider in the tests to catch a provider's changes.
- Then "da" to this record as proposed (d5: each site's own app; d6: an
  existing address linked only after a code).

## Amended 2026-12-18: the visitors' sign-in hardened

Asked by David on 2026-12-18, after an audit of the sign-in at `da3e07e`,
with the admin's part in ADR 0106's amendment. Still written by us (d1),
with WebCrypto and node:crypto, and no new dependency.

- **a1. Each answer is used once, even twice at once.** The provider's
  `state` (d5), a passkey's question (d4), a code's link and its attempt
  (d3), and the token that waits for a new person's name are read and
  deleted in one step (`take`, ADR 0106 a3). The same answer sent twice at
  once goes on only once.
- **a2. Wrong passwords count as the admin's do** (ADR 0106 a4): for one
  account from one place (10 in a quarter of an hour) and from one place
  for all (50), an IPv6 address by its /64; the same for a password asked
  in My account. A visitor's right password from another place is never
  stopped. Codes by e-mail keep their own count per attempt (d3).
- **a3. A form comes from the site's own address.** Every POST to the
  account's pages must carry an `Origin` equal to the site's address, or
  the address the request came to with the scheme it really used, exactly;
  without one, its `Referer`'s; without either, only a browser's own
  `Sec-Fetch-Site: same-origin` is believed. Otherwise 403. Apple's answer
  (`/_/account/with/apple`) stays the one exception, checked by its state
  and the browser's cookie (d5).
- **a4. OpenID Connect, stricter and open to more providers** (amends d5):
  - each provider has an **allow-list of algorithms** (the four: RS256);
    `none` and every HS* are refused whatever a list or a document says.
    RS256/384/512, PS256/384/512, ES256 and ES384 can be checked.
  - **`azp`** must equal the app's id when the token has it, and is
    required when `aud` names several audiences (OpenID Connect Core
    3.1.3.7).
  - **Discovery**: a provider can be described from its
    `/.well-known/openid-configuration` (`describeIssuer`): the document's
    issuer must be the one asked, exactly, its addresses https; its keys are
    kept an hour and asked again, at most once a minute, for a key not yet
    seen. A generic provider can be added later without new code in the
    module; offering one in the settings is still a later decision (see
    "What this does not do").
  - **Linking stays as d6 says**: an identity is never linked to an
    existing account by its address alone, even one the provider vouches
    for; a code is always asked first. (An owner's switch to link on a
    verified address was not added: d6's stricter rule holds.)

## Amended 2026-12-22: any other provider through OpenID Connect

ADR 0131 d2 promised "any other provider through OpenID Connect"; this
record had left it for later, and the final check before beta 1 found it
missing (`uhlaka-private`, `decisions/final-check-2026-12-21.md`). Built at
David's word, 2026-12-22 ("continua", to the recommendation to build it
before beta 1).

- **a5. One more provider, `openid`, the owner's own.** In Settings →
  Visitor accounts, **Another provider (OpenID Connect)** takes the
  provider's issuer (an `https://` address), the name on its button, a
  client ID and a client secret. Everything else is read from the issuer's
  `/.well-known/openid-configuration` (`describeIssuer`, a4): the addresses,
  the keys, the algorithms (any asymmetric one it offers, never `none` or
  HS*), PKCE always. The token's issuer must be the issuer exactly; an
  address counts as vouched for only with `email_verified`, and an address
  that already has an account is linked only after a code (d6). One such
  provider per site; a site that needs more asks for it.
- **Who the person is** is kept as `iss:` and the SHA-256 of the issuer and
  `sub`: a `sub` is only unique at its issuer, so changing the issuer never
  signs someone in as a person of the old one, and the subject fits the 255
  characters every database keeps.
- **Not OpenID Connect, so not here:** GitHub and X (OAuth 2.0 without an
  `id_token`), as before.

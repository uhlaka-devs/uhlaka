# ADR 0106 — Account security: passkeys, one's sessions, the activity log, and a second factor the owner can require

- **Status:** Accepted (2026-12-05: "da, da"); the amendment of 2026-12-20 decided by David the same day ("ok. asa facem")
- **Date:** 2026-12-04
- **Asked by:** David, 2026-12-04 (the rest of wave 2, workstream E, of the recommendations in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`: "2FA/passkeys/jurnal"; ADR 0105 left these as next steps)
- **Builds on:** ADR 0022 (the served admin, its accounts and sessions), ADR 0044 d4 (what the site's processes share), ADR 0098 d5 (numbered schema steps), ADR 0101 (keys for the public API), ADR 0103 (MCP), ADR 0104 (the admin on the public API), ADR 0105 (two-factor sign-in)

ADR 0105 gave each person a second factor: a code from an app. It left four
things for later, which every CMS people trust with a business now has, in
the program or through a plugin: passkeys, a log of who did what, a list of
where one is signed in, and a way for the owner to make the second factor
everyone's rule. WordPress gets them from three or four plugins; here they
come with the program, off until used, and need no new dependency.

## Decisions

### d1. Passkeys: sign in with a fingerprint, a face or a PIN

A passkey is a WebAuthn credential (W3C WebAuthn Level 2) kept by the
person's device: the computer's fingerprint reader or face camera, the phone
(also across the room, by its QR code), a password manager or a security
key. The site keeps only its **public key**, which signs nobody in if it
leaks.

- **Added in Me → Passkeys**, by someone already signed in, with a name of
  their choosing ("Work laptop"). Up to 20 per person.
- **Asked of the browser** as a discoverable credential ("resident key"),
  with the person verified (fingerprint, face or PIN), and no attestation:
  the site does not care which maker's device it is, only that the same one
  signs later. Three algorithms, the ones every authenticator offers:
  ES256, EdDSA (Ed25519) and RS256 (2048 bits or more).
- **Checked by the server itself** (`src/site/webauthn.ts`): a small CBOR
  reader of its own, the public key read from COSE into SPKI by
  `node:crypto`, and on each use the challenge (32 random bytes, kept for
  five minutes where the processes share it, used once), the origin (the
  admin's public address), the site's id (its host name), the flags (the
  person was present; verified, when the passkey signs in alone) and the
  signature over the authenticator's data and the hash of what the browser
  sent. An authenticator's count that goes backwards means a copied device,
  and is refused.
- **Signing in with a passkey alone** ("Sign in with a passkey" on the
  sign-in page) needs no address and no password. A passkey with the person
  verified is two factors already: something they have, and their
  fingerprint, face or PIN. No code is asked after it.
- **After a password, a passkey stands as the second factor.** Someone with
  a passkey and no app is asked for the passkey after their password;
  someone with both chooses. A passkey that only proves presence (a touch)
  is enough here, as the password came first.
- **Wrong signatures are counted** with wrong passwords and codes (ADR 0105
  d3), for the same address and quarter of an hour.
- **When the device is lost**, the ways back of ADR 0105 d4 remove the
  person's passkeys with their two-factor: the owner's "Turn off two-factor"
  in People, and `uhlaka reset-link` on the server.
- **Only on a served admin**, as accounts are. A passkey belongs to a domain:
  `localhost` works for trying it, an IP address does not.

### d2. The activity log: who did what, when

Every change made through the admin's calls or the public API is written as
one line once it succeeded: when, who (their name as it was, kept after
they are gone), what (a part of the site and what was done to it: "Page:
published", "Theme: saved", "People: changed"), what it was done to (an
address, a name), from which address, and **with which key**, when a program
or an AI agent made it with one (ADR 0101, ADR 0103). Signing in (and how),
a sign-in that failed for an address that has an account, signing out,
turning two-factor on or off, new backup codes, passkeys added or removed,
sessions ended, and the owner's rule of d4 are written too.

- **Not written:** reads, and the calls that change nothing worth a line
  (the "also editing" heartbeat, previews, tests, an import's plan). An
  address a stranger typed in the sign-in form is not kept.
- **Read by the owner**, in **People → Activity**: newest first, fifty at a
  time, everyone's or one person's.
- **Kept 180 days**; older lines are removed now and then as new ones come.
- **Not in a backup**, as sessions and two-factor are not: it holds the
  addresses people came from. A backup put back starts a new log.
- A log that cannot be written never stops the work it records.

The areas the log names are a closed list the admin has words for
(`AREAS` in `src/site/activity.ts`); a call it does not know is named by its
address, so nothing is left out of the log for lack of a word.

### d3. One's sessions, and "sign out everywhere else"

Each session now keeps how it was started (a password, a code, a passkey, a
link), the browser in a few words ("Firefox · Windows", nothing more of the
user agent), the address it came from, and when it was last used (to the
minute). **Me → Where you are signed in** lists them, this one marked; any
other can be ended, or all of them at once ("Sign out everywhere else"). A
session is listed by the hash of its secret, which signs nobody in.

**The owner can sign someone out everywhere** from People: for a laptop that
was lost, or someone who is leaving. Their password stays as it is.

Sessions started before this version show without a browser or an address
until they end.

**Amended 2026-12-24 (after that day's audit, David's choice).** Adding or
removing a passkey in Me asks for the password again (`password` in the body of
`POST` and `DELETE /api/me/passkeys`, wrong tries counted as at sign-in), so a
computer left signed in gives no lasting way in.

### d4. The owner can require a second factor of everyone

**People → Sign-in security** has one choice: everyone who signs in to the
admin must use two-factor sign-in or a passkey. Off by default.

- **The owner who turns it on has one already**; otherwise it is refused,
  so the owner cannot lock themselves into the same wall.
- **Someone without one is let in, to set one up and nothing else.** After
  their password, the admin shows "One step before the admin" with Me's
  two-factor and passkeys; every other call of the admin, and the public API
  called with their session (ADR 0104), answers 403 until they have one.
  Signing out and their list of sessions stay open.
- **A last second factor cannot be removed** while it is required: turning
  two-factor off asks for a passkey first, and the last passkey asks for
  two-factor first.
- **API keys are not asked** (ADR 0105 d3): a key is a credential of its
  own, made by someone already signed in; the owner sees every key and can
  remove it.
- It is a setting of the site, kept with it in a backup.

An all-or-nothing rule rather than one per role: a site's people are few,
and "everyone" is the rule a beginner understands. A role-by-role rule can
come if a site asks for it.

### d5. Where it is kept

The schema goes to **version 7** (ADR 0098 d5) with three tables, made by the
schema, and a step that changes nothing that was there: `passkeys` (the
credential's id, its person, name, public key in SPKI, algorithm, count,
transports, when added and last used), `session_info` (for each session,
by the same hash: how, browser, address, started, last used) and
`activity`, whose ids begin with the time, so the newest come first by the
key alone. The rule of d4 is a meta value.

None of the three is in a backup. Removing a person removes their passkeys
and sessions; their lines in the log stay, under their name.

### d6. Off by default, and a nudge towards it

The rule of d4 stays off by default (David, 2026-12-04, "da. facem așa":
yes, we do it so). A beginner alone on a first site who loses their phone
would be locked out, and on a one-person site that risk is larger than what
the rule protects; WordPress and Shopify do not require it either. So the
admin leads people to it instead of forcing it:

- **A reminder** at the top of the admin's screens for whoever has no
  second factor: "Protect your account", with **Set it up** (to Me) and
  **Later**, which puts it off for a week on that device. A passkey is the
  easy way: one touch.
- **At an invitation**, once more than one person signs in, the owner is
  offered **Require it of everyone**; an owner without a second factor is
  told to set up their own first.
- **The site check** (ADR 0029) names the owners who sign in with a
  password alone. It is said, not stopped.

## For AI agents and programs

Nothing changes for a key: an agent keeps working with its key (ADR 0101,
ADR 0103) whatever the owner requires of people, and what it writes is in
the log under the key's name, so the owner sees what each agent did. The
calls of this ADR are the admin's own (`/api/me/passkeys`,
`/api/me/sessions`, `/api/users/activity`, `/api/users/sign-out`,
`/api/users/second-factor`), for a person signed in; they are not in the
public API, as a key must not add passkeys or read where people sign in
from.

## What this does not do

- **A role-by-role rule** for the second factor (d4): not now (David,
  2026-12-04).
- **An email when someone signs in from a new browser**, **the log read by
  AI agents with a scope of its own**, and **one screen of what each agent's
  key may do**: agreed with David on 2026-12-04, to be decided in an ADR of
  their own.
- **Codes by email or SMS**: still not offered (ADR 0105).

## Amended 2026-12-18: the admin's sign-in hardened

Asked by David on 2026-12-18, after an audit of the sign-in at `da3e07e`:
seven fixes, each with node:crypto, the Store and what the processes share
(ADR 0044 d4), and no new dependency, as ADR 0105, this ADR and ADR 0138
say. This part also amends ADR 0105 d1 and d5 (how the secret and the
backup codes are kept). The visitors' part is in ADR 0138's amendment.

- **a1. The TOTP secret is sealed at rest.** It is kept as
  `v1.<nonce, sealed secret, tag>` (AES-256-GCM, a 12-byte nonce each time),
  under a key drawn (HKDF-SHA-256) from **the site's key for signing in**:
  32 random bytes in the meta value `auth:key`, made the first time it is
  needed. The person's id is bound to it (AAD), so a sealed secret copied
  to another person's row does not open. It is opened only to check a code.
  `auth:key` belongs to this server, as the two-factor tables do: it is
  never in a backup (ADR 0105 d5 is unchanged: a backup put back elsewhere
  turns two-factor off). **Schema version 19** seals every secret already
  there, widens the column on Postgres and MySQL, and gives each backup code
  its version.
  *Left open on 2026-12-19, decided on 2026-12-20:* the site's key lived
  in the same database as what it seals, so a copy of the whole database
  opened every secret. It is now kept outside the database; see "Amended
  2026-12-20" below.
- **a2. Backup codes carry 64 bits, drawn without bias, kept as an HMAC.**
  Thirteen letters of the 31 easy to read (`xxxxx-xxxx-xxxx`, 64.4 bits),
  each drawn by rejection sampling (a random byte of 248 or more is passed
  over). Each is kept as HMAC-SHA-256 under a second key drawn from the
  site's key, with `version = 2`; a leaked table cannot be searched without
  the key. Codes made before (ten letters, SHA-256, `version = 1`) stay
  valid until used or replaced.
- **a3. A passkey's question is taken in one step.** What the processes
  share gains `take` (read and delete at once: one map operation in a
  process, `GETDEL` in Valkey, `DELETE … RETURNING` on D1). The question
  of d1 is taken with it, so two answers sent at once cannot both sign in;
  a synced passkey reports the count 0 every time, so the count of d1 does
  not stop that alone. The question for a new passkey is taken the same way.
- **a4. Wrong tries count for one account from one place, and from one
  place for all** (amends d1's last points and ADR 0105 d3). The lockout
  counts wrong passwords, codes and passkey signatures for an account's
  address *and* the client's address together: 10 in a quarter of an hour.
  Each client's address also has a budget across every account: 50 wrong
  tries in a quarter of an hour. An IPv6 address counts by its /64. A right
  password from another place is never stopped by someone else's wrong
  ones, so nobody can lock another person out. The price: an attacker with
  many addresses gets 10 tries for each; the password rules and argon2id
  keep that slow.
- **a5. A change comes from the admin's own address.** Every request to the
  admin's calls that is not GET or HEAD, signing in and out included, and
  the admin bar's sign-out form, must carry an `Origin` equal to the
  admin's public address, exactly (scheme, host, port); without one, its
  `Referer`'s origin must be; without either, it is refused with 403. The
  same holds for the public API used with the admin's session. SameSite
  and the admin's own header stay, as the second and third walls. The move
  between installations (ADR 0086) sends the old installation's address as
  its Origin.
- **a6. Codes are compared in constant time.** A TOTP code is compared with
  `crypto.timingSafeEqual` on equal-length buffers, for each of the three
  steps, whichever matches; a backup code is compared with each of the
  person's kept codes the same way, and only then is the one that matched
  deleted.

## Amended 2026-12-20: the key for signing in kept outside the database

Decided by David on 2026-12-20 ("ok. asa facem"), closing the question a1
left open. The key of a1 sealed the TOTP secrets in the same database as
the secrets, so anyone with a copy of the database (a backup of the
database server, an SQL injection) opened them all at once. Nothing new is
asked of whoever installs the program.

- **a7. The key is a file the program makes itself.** The first time it is
  needed, the server writes 32 random bytes (base64url) to a file outside
  the database, readable only by the program's user (mode 600): beside a
  site that is a file, named after it (`site.db` → `site-auth.key`, in the
  same folder as the database and its `site-media` folder); for a database
  on a server, under `auth/` in the folder the program runs in
  (`auth/postgres-uhlaka.key`), as the library's folder is (ADR 0100 d1).
  Two processes that make it at once keep one: the file is linked into
  place whole, never seen half written. A file that holds no key stops
  two-factor sign-in with an error and is never written over.
- **a8. `UHLAKA_AUTH_KEY` may take its place**, for those who keep secrets
  apart (a password manager, a secrets store): at least 32 random bytes in
  base64 (`openssl rand -base64 32`). A value that is not one stops the
  program at start. With the variable set, a key file already there is a
  key from before (a9). Several servers that share one database must be
  given the same variable: each would otherwise make a file of its own.
- **a9. A site from before moves by itself.** Schema version 20 makes the
  key outside the database (or takes the variable's), seals every TOTP
  secret again with it, and deletes the key from `meta`; the same happens
  whenever a key from before is found (the one in `meta`, or the file's
  once the variable is set). Backup codes are an HMAC and cannot be made
  again without the code, so the keys from before are kept in the meta
  value `auth:earlier`, sealed with the key in use, only to check a code
  made under one of them; it opens nothing without the key outside the
  database. A program from before looks for the key in `meta`: it refuses
  the database by its schema version, and `uhlaka rollback` writes the key
  back there before going back past version 20.
- **a10. A key lost turns two-factor off, as a new installation does.**
  A secret that no key opens (the file was lost, or the database came from
  another server without it) cannot be checked: that person's two-factor
  and backup codes are deleted, the log says how many, and they sign in
  with their password and turn it on again (ADR 0105 d5). The guide says
  to copy the key file with the database whenever the database is copied
  by hand.
- **a11. Never in a backup.** The key stays out of Uhlaka's backups, as the
  two-factor tables do (ADR 0105 d5): a backup put back on the same server
  keeps both, and one put back elsewhere turns two-factor off, so carrying
  the key would add nothing and would put it in every copy sent to an S3
  storage or a folder. (Suggested on 2026-12-20 as "the backup includes the
  key file"; left out for this reason, said to David with the change.)
- **a12. On Cloudflare**, `uhlaka cloudflare` makes the key once, keeps it
  in the site's folder on the owner's computer (`site.json`, mode 600) and
  gives it to the Worker as the secret `UHLAKA_AUTH_KEY` with every update,
  so a site already there moves its secrets out of D1 at its next update.
  A Worker given no key keeps it in D1, as before.

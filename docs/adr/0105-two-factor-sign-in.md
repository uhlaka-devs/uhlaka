# ADR 0105 — Two-factor sign-in for the admin: a code from an app, and backup codes

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-03
- **Asked by:** Liviu, 2026-12-02 (wave 2 of the recommendations in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`: "2FA/passkeys/jurnal"), narrowed on 2026-12-03 to two-factor only, in small steps. Workstream E.
- **Builds on:** ADR 0022 (the served admin, its accounts and sessions), ADR 0044 d4 (what the site's processes share), ADR 0098 d5 (numbered schema steps), ADR 0101 (keys for the public API)

A served admin signs people in with an address and a password (ADR 0022). A
password that leaks, or is used on another site that leaks it, is enough to
take a site. WordPress offers a second factor through plugins; most site
owners expect it in the program. This decides the usual one: a six-digit code
from an authenticator app on the person's phone (Google Authenticator,
Microsoft Authenticator, 1Password, Bitwarden, Aegis and the others), with
backup codes for the day the phone is lost.

## Decisions

### d1. TOTP, as every authenticator app reads it

The code is TOTP (RFC 6238): HMAC-SHA-1 over the 30-second step since 1970,
six digits, from a 20-byte secret given to the app in Base32. These are the
defaults every app takes without asking; nothing else is offered. It is
written with `node:crypto` in `src/site/totp.ts`: no new dependency.

A code is taken for its step and the one before and after it, for a phone
whose clock is a little off. A step once used is not taken again for that
person: a code seen over someone's shoulder cannot be used a second time.

### d2. Each person turns it on for themselves, in Me

Two-factor is a person's choice, in **Me → Two-factor**:

1. Asking to turn it on makes a new secret, kept for a quarter of an hour
   where the site's processes share it (ADR 0044 d4), not yet in the
   database. The admin shows it as a QR code to scan, drawn by the admin
   itself, as an `otpauth://` link (which opens the app on a phone), and as
   the secret written out, for typing.
2. The person types the code the app now shows. Only a right code turns it
   on: a secret the app never took cannot lock anyone out.
3. Turning it on gives **ten backup codes**, shown once. The database keeps
   only their hashes. Each works once, in place of a code from the app.
   Asking for new ones (with a code) replaces all ten.
4. Turning it on signs that person out everywhere else.

Turning it off asks for a code too (from the app or a backup code), so a
session left open on a shared computer cannot turn it off.

Whether the owner can require it of everyone is left for later.

### d3. Signing in asks for the code after the password

When the address and password are right and the person has two-factor, the
server does not start a session. It answers with a short-lived ticket (five
minutes, kept where the processes share it, its hash only), and the sign-in
page asks for the code. The ticket and a right code start the session.

- **Wrong codes are counted with wrong passwords**, for the same address and
  in the same quarter of an hour (ten tries, ADR 0022). A ticket does not
  give more tries than the password alone.
- **Every way in asks.** A link for a new password (`reset`, ADR 0022) asks
  for the code once the new password is chosen: a link sent to a mailbox
  someone else reads is not enough. Invitations and the first owner's link
  make an account that has no second factor yet.
- **API keys are not asked.** A key (ADR 0101) is made by someone already
  signed in, is shown once, and can be removed; it is a credential of its
  own, as in every other API. The admin's page calling `/api/v1/` with its
  session (ADR 0104) went through the code when the session started.

### d4. When the phone is lost

- **A backup code** signs the person in; they turn two-factor off or ask
  for new codes from Me.
- **The owner** can turn off two-factor for anyone else, from People. The
  person signs in with their password and turns it on again.
- **Whoever runs the server** gets `uhlaka reset-link <site.db> <email>`: it
  already makes a link for a new password, and now it also turns that
  person's two-factor off, and says so. Someone who can run commands on the
  server can already do anything to the site; this is the way back for an
  owner alone who lost both phone and codes.

### d5. Where it is kept

Two tables, made by the schema at version 6 (ADR 0098 d5):
`two_factor` (the person, the secret, the last step used, when it was turned
on) and `two_factor_codes` (a backup code's hash and whose it is). The secret
is kept as it is: a TOTP secret must be read to check a code, as every
program that offers TOTP keeps it.

*Amended 2026-12-18 (David, after the audit of the sign-in):* the secret is
now kept sealed with the site's key (AES-256-GCM) and opened only to check a
code, and backup codes carry 64 bits and are kept as an HMAC under the
site's key; see ADR 0106, "Amended 2026-12-18", a1 and a2. Since
2026-12-20 that key is kept outside the database, in a file the program
makes or in `UHLAKA_AUTH_KEY` (ADR 0106, "Amended 2026-12-20").

Neither goes into a backup, as sessions and API keys do not. Putting a
backup back on the same site keeps them; on a new installation, everyone
signs in with their password and turns two-factor on again. A backup file
that leaves the server never carries what makes the codes.

Removing a person removes their two-factor and codes with them.

## What this does not do (next steps)

Passkeys, the activity log, one's sessions and requiring a second factor
were decided next, in ADR 0106.

- **Passkeys** (WebAuthn), as a second factor or in place of the password.
- **The activity log**: who signed in, who changed what, when.
- **One's sessions**, listed, with "sign out everywhere else".
- **Requiring two-factor** for everyone, or for owners and editors.
- Codes by email or SMS: not offered. They are weaker than an app and need
  a working mail or SMS service at the very moment someone signs in.

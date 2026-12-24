# Security policy

Thank you for helping keep Uhlaka and the sites built with it safe.

## Supported versions

Uhlaka is in beta (ADR 0045, ADR 0141 d6). Only the newest beta gets
security fixes, and a security fix is released alone, at once; an older
release is fixed by updating to the newest. This will be widened once there
is a stable release.

| Version                          | Security fixes |
| -------------------------------- | -------------- |
| Newest `1.0.0-beta.N` release    | Yes            |
| Any older beta, any `0.x` alpha  | No, update     |

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a
vulnerability.**

Report it privately through GitHub: open the repository's
[**Security** tab](https://github.com/uhlaka-devs/uhlaka/security) and choose
**Report a vulnerability**. Only the maintainers see the report.

Please include, as far as you can:

- the Uhlaka version (`uhlaka --version`) and how it runs (installer, Docker,
  static export);
- what an attacker can do, and what they need first (a visitor, a signed-in
  visitor account, an editor, an extension);
- the steps to reproduce it, ideally on a fresh site;
- any fix or mitigation you have in mind.

## What happens next

- We aim to answer within **5 working days** to say the report was received.
- We confirm the problem, work out a fix and tell you when it ships.
- The fix comes in a new release, with a GitHub security advisory that credits
  you, unless you prefer not to be named.
- Please keep the details private until the fixed release is out, or for 90
  days from your report, whichever comes first.

## Scope

In scope: this repository, meaning the program, its server, the admin, the
installers, the Docker image and the statistics extension in
`extensions/stats/`.

Out of scope here:

- extensions in [`uhlaka-extensions`](https://github.com/uhlaka-devs/uhlaka-extensions)
  or from other authors: report those to their own repository (an extension
  escaping its isolation, ADR 0026 and ADR 0041, *is* in scope here);
- problems that need someone who already holds a site's owner account or its
  server;
- missing hardening headers or best practices with no attack that uses them.

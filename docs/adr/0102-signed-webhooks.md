# ADR 0102 — Webhooks: what happens in the site, sent signed, sent again until taken

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02 (point 2 of the recommendations in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`: "Webhook-urile sunt semnate HMAC (ca la Zveltio), reîncercate și listate"). The second step of workstream D, after the public API (ADR 0101).
- **Builds on:** ADR 0041 (what happens in the site, told to extensions), ADR 0076 d7 (public addresses only), ADR 0101 (the public API)

The public API lets another program ask the site; it cannot tell a program
that something happened. A front end that keeps its own copy of the pages, an
accounting app that wants each paid order, a chat channel told of each
message: each had to ask again and again. Extensions are told (ADR 0041), but
an extension is a package to write, sign and install.

## Decisions

### d1. The owner lists addresses, each told of the events it chooses

Under **Me → Webhooks** (the owner's alone) the owner adds an `https://`
address and ticks what it is told of, from a closed list: `page.published`,
`entry.published`, `comment.created`, `comment.approved`,
`message.received`, `account.made`, `account.removed`, `member.changed`,
`order.made`, `order.paid`, `order.sent`, `order.refunded`. They are the
events extensions hear, with the same data. A page served and a search made
are never sent: they are every visitor's, and the site would call out on each
visit. A site has at most 20 webhooks; each can be turned off, changed or
removed. Messages, comments, accounts and orders carry what visitors wrote
and who they are: the owner decides where they go, as with a form service
(ADR 0086 d6).

### d2. Signed as Zveltio signs

Each call is a `POST` of JSON, `{ id, event, at, site, data }`, with the
headers `X-Uhlaka-Event`, `X-Uhlaka-Delivery` (the `id`) and
`X-Uhlaka-Signature: sha256=<hex>`, the HMAC-SHA256 of the body with the
webhook's secret. The secret (`whsec_…`) is made by the site and shown once,
when the webhook is added; it is kept as it is, since the site must sign with
it. A receiver checks the signature against the body as it came, and may
refuse a call whose `at` is old. A **Send a test** sends `ping` to that
webhook alone.

### d3. Sent at once, again until taken, kept 30 days

Each event a webhook listens to becomes a delivery in the database
(`webhook_deliveries`, schema version 5), so it outlives a restart and any
process of the site may send it; a process takes a delivery before sending it,
so it is sent once. It is sent at once; a 2xx answer takes it. Anything else,
or no answer within 10 seconds, and it is sent again after 1 minute, 5
minutes, 30 minutes, 2 hours and 6 hours, by the site's clock; after the sixth
try it is given up, and the log says so. The owner sees the last 20 of each
webhook, with how many tries, the last answer or error, and **Send again**.
What was sent is forgotten after 30 days.

### d4. Only public addresses, never a redirect

A webhook reaches only a public address, the address that was checked when
its name was resolved, and does not follow a redirect: the same rules as an
extension's `host.fetch` (ADR 0076 d7). An address on the server itself or its
network waits, with the reason, and is given up as any other.

### d5. Not in a backup

Webhooks and their deliveries are not in a backup, as keys and sessions are
not: a backup put back on another server does not start calling the old one's
receivers. They are added again there.

**Not done:** webhooks set through the public API (the owner adds them in
the admin), events for a page or an entry deleted (none is heard today), and
a choice of how often to retry.

# ADR 0170 — An address the owner chooses, for an extension

- **Status:** Accepted (David, 2026-12-30: "da", to the question whether to
  merge this and accept the decision). He chose the direction on 2026-12-29
  (to the question whether the site's owner may name one address an
  extension calls: "atunci alegem da").
- **Date:** 2026-12-30
- **Changes:** ADR 0026 d2 (an extension calls only the hosts its package
  names)
- **Builds on:** ADR 0076 d7 point 6 and its amendment of 2026-12-01 (only
  public addresses, never this machine or its network), ADR 0081 (the shop's
  invoices made by an extension), ADR 0096 d4 (program versions)

## Context

An extension calls only the hosts written in its package. That fits a
service with one address for everyone, such as an invoicing service in the
cloud. It does not fit an app that each owner installs on their own server
(an accounting or invoicing program, a CRM): its address differs from site to
site and cannot be written in the package. Without a way to name it, a shop
that keeps its books in such a program types each order again, or sends it by
a webhook and numbers its invoices in the site instead of in the books.

The owner already decides where the shop's data goes: they type the
addresses of webhooks.

## Decision

**r1. Declared apart from `egress`.** A manifest may say
`"ownerHost": { "collection": "settings", "field": "address" }`: one of its
collections and a field of kind `url` in it. One at most. A package that
names something else is refused.

**r2. The host is the owner's value, exactly.** The host is taken from the
first row of that collection whose field holds an address: `https://` only, a
name (no IP address, no `localhost`, no `*.`), no user or password. The admin
refuses any other value with a reason. The host must match exactly; a port is
allowed. It is read at each call, so a change counts at once.

**r3. Public addresses only, as before.** The check of every call
(`src/site/public-address.ts`, ADR 0076 d7) does not change: a name that
resolves to this machine or its network is refused. An app on the owner's
local network stays out of reach.

**r4. Only the owner writes the field, in the admin.** The extension's code
reads it. `host.collections.insert`, `update` and `add` refuse a row whose
address differs from what it was (a new row starts without one), and
`delete` refuses a row that holds one. Otherwise the code could choose where
the shop's data goes, and the owner's choice would mean nothing.

**r5. A new host clears the secrets of that row.** When the owner saves the
row with another host, its secret fields are emptied, unless they are typed
again in the same save. An old key never goes to a new address. Another path
on the same host keeps them.

**r6. Said plainly.** The install screen and `uhlaka extension install` say
"call an address you choose, typed in <field>". Security lists the host in
use beside the package's own hosts, marked "(owner)".

**r7. Where it counts.** It counts for `host.fetch` and for the link of an
invoice (`invoice.make`, `invoice.storno`). It does not count for links in
e-mails or for sending a buyer to pay (`checkout.payment`): those stay the
package's own hosts.

## Consequences

- An extension for an app people host themselves can be written; the first
  is a connector that has such an accounting program make the shop's
  invoices, in its own series.
- An extension that uses `ownerHost` sets `uhlakaMinVersion` to the first
  program that knows it: an older program would not let it call the address.
- The owner can be talked into typing an address that is not theirs, as with
  a webhook. The install screen and Security show it, and a new address
  clears the key.

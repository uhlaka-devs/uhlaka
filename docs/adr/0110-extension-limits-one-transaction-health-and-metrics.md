# ADR 0110 — Extensions kept in bounds, one transaction for each action, and what an operator sees

- **Status:** Accepted (David, 2026-12-05: "da")
- **Amended:** 2026-12-24 (d6, a name claimed; chosen by David)
- **Date:** 2026-12-05
- **Asked by:** David, 2026-12-04 ("lanseaza cate un fir pe rand ca sa
  implementam tot ce a mai ramas": start one thread after another to build
  everything left); wave 3, workstream G, of the recommendations decided by
  Liviu on 2026-12-02 (`uhlaka-private`,
  `decisions/architecture-recommendations-2026-12-02.md`, points 9 and 10),
  which took up the hardening David asked for on 2026-11-30 after #156
- **Builds on:** ADR 0026 and 0041 (extensions in a process of their own),
  ADR 0044 d4 (Valkey, what the processes share), ADR 0051 (backups), ADR
  0062 d5 (numbers added to), ADR 0076 d4 and d7 (the fourth format, the
  operating system's boundary), ADR 0099 (publishing that scales), ADR 0101
  (keys), ADR 0108 d3 (paused keys)

An extension's code already runs apart, under a user of its own, with no
network and no way into the site's files. What it could still do was use the
server up: hold all its memory, take every call at once, crash in a loop
while the site kept starting it again. And each thing it wrote was kept on
its own, so an action that failed halfway left half its work behind: a
payment noted without its order's line, a seat taken without the booking.

Beside it, whoever runs the server had nothing to point a monitor at. They
could see the site was up by opening it, but not whether its database
answered, its clock still published what was set for later, an extension had
been turned off, or the last backup was made. WordPress has a "Site Health"
screen for the owner and nothing for a monitor; Ghost, Strapi and Directus
each have a health address; none of them limits what a plugin may hold.

## Decisions

### d1. At most four calls at once for each extension

At most **four** of one extension's actions run at once (routes, answers,
events, jobs alike); the next ones wait their turn, in order. At most **100**
wait; one more is refused at once with "is busy, try again shortly", which a
route answers its visitor as an error and a job is tried again later, as any
error of an action. One slow extension can then hold four places, never the
server: the program's own pages, and the other extensions, go on.

### d2. A memory limit, and off after five crashes in ten minutes

**Memory.** An extension's process may hold **256 MB**. On a server installed
with `install.sh --server`, systemd holds it there (`MemoryMax=256M` on the
runner's unit, which was 512M). Elsewhere (Docker, or Linux with the program
switching users) the program looks at the process's resident memory every
second while it runs and stops it above the limit. The recommendation named
`setrlimit`; it was tried and dropped: a Bun process reserves more than 256 MB
of data before it runs a line (it does not start under `RLIMIT_DATA` of
256 MB, measured on Bun 1.4.4), so a limit of the kernel's would have to be
far above what is meant, and `RLIMIT_AS` is worse. Docker's own `--memory`
stays the outer limit of the whole container.

**Crashes.** A crash is: the process ended without being asked to (it threw
outside an action, called `process.exit`, or systemd ended it for its
memory), the program stopped it for its memory, or an action did not answer
within its `timeoutSeconds`. An action that throws an error is not a crash:
it answered. An extension that crashes **five times within ten minutes** is
turned off by the program. The Extensions screen says so on its card, with
when and the last reason; Settings → Performance and `/_/health` count it
(d5). Turning it on again forgets the crashes and the reason. Each process
counts its own crashes: with several processes, one turns it off and the
others see it off at their next look.

### d3. One transaction for each action

What an action writes **to its own data** is kept all together, when it
answers, or not at all:

- its collections' rows (insert, update, delete, numbers added to and taken
  from, with their unique values),
- the work it queues for later (`host.later`),
- the files it keeps for an order (`host.files`).

While the action runs, these writes are held by the program and read back as
written: a row it inserted is in its `list`, `read` and `find`, a number it
took is gone from its next `read`. When the action answers, they are written
in **one transaction of the database**; when it throws, stops, crashes, uses
too much memory or does not answer in time, they are dropped. A number added
to is added again to what the database holds when the transaction is written,
and a number taken is checked again then, under a row lock on PostgreSQL and
MySQL: two actions at once still both count, and never take the last seat
both. A unique value taken meanwhile by another refuses the whole action.

**Why not a transaction open while the action runs.** The action waits on its
process, on the network and on the person's payment provider; a transaction
held across those would hold the database too, and on SQLite (one
connection) every other write of the site would join it and be undone with
it. Holding the writes and writing them at the end keeps the transaction as
short as the writes themselves on all three databases.

**What is not undone.** What an action asks of **other parts of the site**
happens when it is asked, as before: an e-mail sent (`host.mail`), a
member's level given or taken (`host.members`), an order marked paid, sent or
refunded (`host.orders`), a call over the network (`host.fetch`). Those are
the shop's, the accounts' and the mail queue's, each already kept in one step
of its own; an extension that writes its own rows and then marks an order
paid should mark it last; a payment provider usually sends its notice again
until it is answered.

This changes what an extension sees only when an action fails: before, the
rows it wrote before failing stayed. The format of an extension does not
change; one that meant to keep a note of a failure writes it in an action of
its own (or answers, rather than throws). The statistics carried here were
checked; `uhlaka-extensions` is checked when its submodule moves.

### d4. `/_/metrics`, in Prometheus's format, and Settings → Performance

Each process counts, since it started:

- **requests** by kind (pages, visitors' forms and accounts, extensions'
  addresses, the public API, MCP, the admin, monitors) and status class, and
  how long they took, as a histogram;
- **builds** of the published site: how many, how long, the last one, the
  files drawn, the failures;
- the **cache**: files of the published site found in memory or read from the
  database;
- **what waits** in the database: extensions' work queued once, mail not yet
  sent, webhook deliveries to send again;
- for each **extension**: actions run, kept and dropped (d3), crashes (d2),
  calls refused as busy, calls running and waiting (d1);
- the process's **memory** and how long it has been up.

`GET /_/metrics` gives them in Prometheus's text format (0.0.4), to a key of
the **owner's** that may read the server's numbers: a new scope, `metrics`,
offered under Me → API keys to the owner only, as `activity` is (ADR 0108
d2). A paused key is refused. Settings → Performance shows the same numbers,
under the Valkey setting, in words. Nothing counted names a visitor, a person
or an address: only kinds, statuses and the extensions' own names. Each
process gives its own; a monitor adds them up, as Prometheus does with each
target it reads.

### d5. `/_/health`, open to any monitor

`GET /_/health` answers JSON with a `status` and five checks:

- **database**: it answers, and in how many milliseconds;
- **shared**: Valkey answers, or this process keeps what would be shared;
- **clock**: the site's clock (ADR 0039) looked within three of its ticks;
  `null` where no clock runs in that process;
- **extensions**: how many are on, and how many the program turned off after
  crashing (d2) — counted, never named;
- **backup**: the last one went well and is not late (two days for a daily
  backup, eight for a weekly one); `null` where the process keeps none, and
  fine when the owner turned backups off.

`status` is `ok` when every check is, `degraded` when the site is served and
something beside it needs a look, and `down` when the database does not
answer. The answer is `200` for the first two and `503` for `down`, so a
monitor that reads only the status code alerts when visitors would see an
error, and one that reads the body sees the rest. It needs no key and tells
nothing private: no version of the program, no extension's name, no address.

Both addresses are answered **at any host name**, unlike the admin, so a
monitor on the same machine (Docker's health check, a systemd timer, Uptime
Kuma beside it) reaches them at `127.0.0.1`; and by `uhlaka run`, the runtime
alone, as by the editor.

### d6. A name an action holds while it runs (2026-12-24)

What an action writes is seen by the others when it is kept (d3), and up to
four run at once (d1). An action whose work is to be done **once**, however
many ask for it at the same moment, says so:

    await host.claim(`awb:${order.id}`);
    // Look whether it is done; if not, do it.

- The claim is kept in the database **at once**, outside the action's
  transaction. Another action of the extension that claims the same name waits
  until the first has ended and what it wrote is kept or dropped, then goes on
  and reads it. This holds between several processes on one database too.
- It is given back when the action ends, however it ends. If the program itself
  stops, the claim runs out a minute after the action's time would have.
- An action that waits does so for at most 20 seconds, and at most half of its
  own `timeoutSeconds`; then the call throws "try again shortly", so waiting is
  never counted as a crash (d2). While it waits it holds one of the four places.
- An action claims **one** name, so two actions never wait for each other.
  Names are the extension's own, 1 to 120 characters.

Considered and left out: marking an action in the manifest to run alone, which
makes work on different orders wait for each other; and one action at a time
for every extension, which undoes d1.

A claim says nothing of what is outside: a call that was made and whose answer
was lost is for the extension to ask about.

## For AI agents and programs

- Work to be done once (a label, a place in a calendar): `host.claim` first,
  then look, then do it (d6).

- An extension's action is one transaction: write its own rows, queue its
  work and keep its files, and they are kept when it answers. Throw to keep
  none of it. Do what reaches other parts of the site (mail, members, orders,
  the network) last.
- An extension may be refused as busy (d1): a job is tried again; a route
  should tell its visitor to try again.
- `/_/health` is for any monitor; `/_/metrics` needs an owner's key with the
  `metrics` scope, sent as `Authorization: Bearer uhk_…`.

## What this does not do

- No limit of CPU per extension: the four places (d1) and the time limit of
  each action bound it; systemd's `CPUQuota` can be added by an operator.
- ~~No seccomp ban of `ptrace` and the like yet, and no check of a package's
  signature at every start: they stay in the hardening list before beta.~~
  Built: ADR 0117 d8 (`src/site/confine.ts`; the package's signature checked
  at each start).
- The numbers are this process's, kept in memory: they start again from zero
  when it starts. History is the monitor's to keep.
- No benchmark published on uhlaka.org yet (point 9's third part): `bench/`
  exists (ADR 0099) and its numbers are a step of their own.

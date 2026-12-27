# ADR 0167 — The update button in the admin

- **Status:** Accepted (David, 2026-12-27: "unește")
- **Date:** 2026-12-27
- **Asked by:** David, 2026-12-27 ("implementează-l acum"), after finding
  that beta 1 had no such button although ADR 0141 d5 and the beta 1 release
  notes said it did
- **Builds on:** ADR 0098 d4 (releases signed by Uhlaka), ADR 0133 (the
  security screen), ADR 0141 d5 (how updates come)
- **Changes:** the beta 1 release notes, which said the button existed

ADR 0141 d5 promised "`uhlaka update`, or the button in the admin, which
says a new version exists and what it fixes". Beta 1 shipped with the
Security screen saying only "run uhlaka update on the server". A beginner
should not need a terminal for this.

The difficulty is that on a server installed by `install.sh` the site runs
as a user of its own (`uhlaka`), in a service that cannot write
`/usr/local/bin` (`ProtectSystem=strict`) and cannot restart itself. That is
on purpose: a fault in the site must not be able to change the program.

## Decisions

### d1. The site only asks; root updates

- The button writes a file in the site's own folder,
  `/var/lib/uhlaka/update-requested`. That is all the site can do.
- `uhlaka-update.path` (systemd) watches for that file and starts
  `uhlaka-update.service`, which runs as root:
  `uhlaka update --status=/var/lib/uhlaka-update/status.json --restart=uhlaka`.
- The service deletes the file first and never reads it: asking can start
  an update to the newest release that carries Uhlaka's signature
  (ADR 0098 d4), nothing else. It cannot choose a version, a file or a
  command.
- It writes how the update goes (`running`, then `updated`, `newest` or
  `failed` with the reason) in a folder only root writes, which the site may
  read, and restarts the site once the new program is in place. The site's
  database is then brought forward as at any update, with a backup first;
  the program before is kept as `uhlaka.previous` and `uhlaka rollback`
  goes back.

### d2. How a server gets the units

- `install.sh` writes them with the other units.
- A server installed before gets them from the first `sudo uhlaka update`
  made with a program that has this ADR, or at once with
  `sudo uhlaka update --admin-button`. They are written only beside
  `install.sh`'s `uhlaka.service`, with its `WorkingDirectory`.

### d3. What the admin shows

Under "Uhlaka's version" on the Security screen (the owner's only):

- what the newer version brings: the release's notes from GitHub, and a link
  to them;
- on a server with the units, **Update to X**, then a confirmation that says
  the site stops for a few seconds and that a backup is made first; the page
  then waits for the site to come back with the new version, and says to
  reload, or shows why it failed;
- everywhere else, how that installation is updated, with the command: a
  server without the units (`sudo uhlaka update`, once), a container
  (`UHLAKA_VERSION` and `docker compose up -d --build`), Cloudflare
  (`uhlaka update` on the computer that put the site there), the sources
  (`git pull`), a computer (`uhlaka update`, then start it again).

The desktop app keeps its own Update in the tray (ADR 0087 d2).

## Consequences

- The site's user still cannot change the program; the only new power it
  has is to ask for the newest signed release.
- A release whose signature does not hold is refused as by `uhlaka update`,
  and the admin says so.
- The beta 1 release notes are corrected: the button comes with the next
  beta.

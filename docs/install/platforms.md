# Uhlaka on Docker and on a ready platform

The installer asks where the site will live (ADR 0048). This page is for two of
its answers: **Docker** on a machine of yours, and a **ready platform** that runs
a container for you (Render, Railway, Fly.io).

Whichever you choose, the site is set up in the browser: name it, choose its
language and make your account. The first page is opened with the **setup code**
where the platform made one (Render's button, Railway's template), or with the
link the site prints the first time it starts, which works once.

## Docker

```sh
curl -fsSL https://github.com/uhlaka-devs/uhlaka/releases/download/v0.1.0-alpha.17/install.sh | sh -s -- --host=docker
```

It asks which database (SQLite, PostgreSQL, MySQL, MariaDB, or one of yours)
and the address people will open, and writes a folder `uhlaka/` with
`compose.yaml`, the `Dockerfile` and `.env`, which holds the answers and the
database's password. Then:

```sh
cd uhlaka && docker compose up -d --build
docker compose logs uhlaka        # the link for the first page
```

The database and Valkey run beside the site and are reached only from it. The
site listens on `127.0.0.1:4321`; put the web server that holds the certificate
in front of it (Caddy: `cms.example.com { reverse_proxy 127.0.0.1:4321 }`).

To update, run the installer again in the same folder: the files are replaced,
`.env` is kept. Then `docker compose up -d --build`.

### Extensions that run code

The container starts as root only to hand `/site` to the site's own user and
to let the site start each extension's code under a user of its own, with no
network and no way into `/site` (ADR 0076 d7). Keep that default: started with
`--user`, or without the `SETUID` and `SETGID` capabilities, the site still
runs, but refuses extensions that run code, and its log says so
(`uhlaka-start: the container has no CAP_SETUID and CAP_SETGID`). The same
goes for a platform that does not allow them; extensions without code
(content types, blocks, words) work everywhere.

## A ready platform

Each release publishes an image: `ghcr.io/uhlaka-devs/uhlaka:<version>` (and
`:latest`, the newest, pre-releases too). What every platform needs:

| What | Value |
| --- | --- |
| Image | `ghcr.io/uhlaka-devs/uhlaka:latest` |
| Port | `4321` |
| A volume (a disk) | mounted at `/site`; the site lives there as a file |
| `UHLAKA_PUBLIC` | the site's address, `https://...`; on Render and Railway, left out, it is the address the platform gave |
| `UHLAKA_SETUP_CODE` (optional) | a secret of 16 characters or more: while the site has no owner, its address asks for it and opens the first page |
| `UHLAKA_SITE` (optional) | a database's address, `postgres://...` or `mysql://...`, instead of the file |
| `UHLAKA_VALKEY_URL` (optional) | a Valkey or Redis address, when the site runs in more than one copy |
| `UHLAKA_START` (optional) | how a new site starts: `sample` (sample pages as drafts, the default) or `empty` |

Without a setup code, the link for the first page is in the service's logs.
The code is asked only while the site has no owner; afterwards it does nothing.

### Render, with one click

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/uhlaka-devs/uhlaka)

The button reads [`render.yaml`](../../render.yaml): the image, a disk of 1 GB
at `/site` and a setup code Render makes. A disk needs a paid instance; Render
shows the price before anything is made. Then:

1. Open the service's address (`https://….onrender.com`) once it says **Live**.
2. Copy the value of `UHLAKA_SETUP_CODE` from the service's **Environment**, and
   type it on the page.

By hand: **New → Web Service → Existing image**, the image above, a disk at
`/site`, and `UHLAKA_SETUP_CODE` with **Generate**. Without a disk, use Render's
PostgreSQL, with `UHLAKA_SITE` set to its *Internal Database URL*.

### Railway

1. New project → **Deploy a Docker image** → `ghcr.io/uhlaka-devs/uhlaka:latest`.
2. Right-click the service → **Attach volume**, mounted at `/site`.
3. **Variables**: `PORT` = `4321`, and `UHLAKA_SETUP_CODE` = a long secret of yours.
4. **Settings → Networking → Generate domain**, port `4321`. Deploy again, so
   that the site learns its address.
5. Open the address and type the setup code.
6. With Railway's PostgreSQL instead of the file: add it to the project, and set
   `UHLAKA_SITE` = `${{Postgres.DATABASE_URL}}`. Keep the volume, for pictures.

**The template** does these steps by itself. Railway keeps templates in an
account, not in a file of the repository, so a maintainer makes it once, under
**Workspace → Templates → New Template**, with exactly this:

| In the template | Value |
| --- | --- |
| Name | `Uhlaka` |
| Source (Docker image) | `ghcr.io/uhlaka-devs/uhlaka:latest` |
| Volume | mounted at `/site` |
| Public networking | HTTP, port `4321` |
| Healthcheck path | `/_/health` |
| Variable `PORT` | `4321` |
| Variable `UHLAKA_SETUP_CODE` | `${{ secret(32) }}` |

### Fly.io

A `fly.toml` in an empty folder:

```toml
app = "my-site"

[build]
  image = "ghcr.io/uhlaka-devs/uhlaka:latest"

[env]
  UHLAKA_PUBLIC = "https://my-site.fly.dev"

[mounts]
  source = "site"
  destination = "/site"

[http_service]
  internal_port = 4321
  force_https = true
  auto_stop_machines = "off"
```

Then `fly launch --no-deploy`, `fly volumes create site --size 1`, `fly deploy`,
and `fly logs` for the link.

## Not here

DigitalOcean's App Platform keeps no files: it
[does not support volumes](https://docs.digitalocean.com/products/app-platform/details/limits),
and what an app writes is lost at each deployment. The site's pictures and its
key for signing in would be lost with it, so there is no button for it. On a
DigitalOcean Droplet, the installer's "a server of mine" works as on any VPS.

Shared hosting with cPanel runs PHP, not a program that stays running, so
Uhlaka cannot live there.

Cloudflare is not a platform that runs the image: the site runs there as a
Worker, made on your account by `uhlaka cloudflare` (ADR 0116). See the guide
"On Cloudflare" on uhlaka.org.

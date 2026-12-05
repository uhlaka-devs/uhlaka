# ADR 0111 — The speed figures, measured the same way every time and published on uhlaka.org

- **Status:** Accepted (David, 2026-12-05: "da")
- **Date:** 2026-12-05
- **Asked by:** David, 2026-12-04 ("lanseaza cate un fir pe rand ca sa
  implementam tot ce a mai ramas": start one thread after another to build
  everything left); the last part of the recommendations decided by Liviu on
  2026-12-02 (`uhlaka-private`,
  `decisions/architecture-recommendations-2026-12-02.md`, point 9: "`bench/`
  on the model of Zveltio's: build and publish times, p50, p95 and p99 of
  served pages, memory, for 1,000, 20,000 and 100,000 entries; the numbers
  published on uhlaka.org, anyone able to run them again")
- **Builds on:** ADR 0099 d7 and d9 (the benchmark is a gate; a publication
  seen within a second), ADR 0110 (health and metrics)

ADR 0099 made `bench/publish.ts` a gate: every pull request is measured on
20,000 articles and every night on 100,000, and fails past the limits written
in it. What it did not do was give the figures to the people choosing a CMS:
the numbers lived in a JSON file of a CI run and in a short table of the guide
"A large site", with the p95 of a page asked for inside the server's own
process and nothing of many visitors at once. A CMS that says it is fast and
shows nobody how it knows is like every other.

## Decision

### d1. What is measured

For a site of 1,000, 20,000 and 100,000 articles (two paragraphs, a category,
two tags, a date, as `bench/site.ts` makes them), on SQLite:

- the files the site is made of, and the whole site drawn the first time;
- an article changed, and an article added, until visitors see it, and until
  every list it moves is drawn again;
- the whole site drawn again after a change every page shows (the bench
  renames the site; a change of theme costs the same);
- a page and a search served, **p50, p95 and p99**, one at a time, in the
  server's own process: what Uhlaka itself costs;
- pages served **over HTTP, 32 visitors at once**, from another process:
  pages per second, and p50, p95 and p99 of each, a tenth of them the home
  page, a tenth the blog, the rest articles picked across the site;
- **the server started again** on the same site, as after an update, until it
  answers its first page;
- the most memory the process held (Linux's `VmHWM`), the building included;
- and with them the version of Uhlaka, of Bun, the processor, its cores, the
  memory and the system of the machine, and the date.

### d2. How

`bench/publish.ts` measures one size, as before, and now also p50 and p99,
the visitors over HTTP (`bench/load.ts`, started as its own process, so that
asking does not take the server's time; both share the machine's cores) and
the restart. `bun run bench` (`bench/all.ts`) runs it for the three sizes,
each in a fresh process so that one size's memory does not count in the next,
writes `bench/results/all.json` and prints the table the guide shows. Nothing
new is installed; anyone with the source runs the same command and gets the
same table for their own machine.

The gate (ADR 0099 d7) keeps its limits and adds three: no page asked over
HTTP fails, their p99 stays under 100 ms, and the server answers within two
seconds of starting again. The nightly run measures all three sizes, gated,
and keeps `all.json` as an artifact.

### d3. Where they are published

- **On uhlaka.org**, the guide "How fast Uhlaka is" (Server section), with
  the whole table, the machine, the version and the date, what the numbers
  mean, what they leave out (d5), and how to run them again. "A large site"
  keeps a short summary and points to it.
- **In the repository**, `bench/figures.json`: the same run, as JSON, for a
  program or an AI agent that wants the numbers rather than a page. The guide
  links to it.

Both change in one pair of pull requests (the program and the website), as
every guide does, so the page never shows numbers the repository does not
hold.

### d4. When they are measured again

At each release, as one of its steps (`docs/development.md`): `bun run bench`
on the same kind of machine, `bench/results/all.json` copied to
`bench/figures.json`, the table to the guide. A release whose figures got
worse by more than a fifth says why in its notes. Between releases, the
nightly run shows the trend to whoever works on the program.

### d5. What the figures do not claim

- They are one machine's. The guide names it; a faster or slower server
  gives other numbers, in about the same proportions.
- They are SQLite's. Postgres and MySQL serve the same built pages, so pages
  cost the same; building and searching depend on the database server and
  its network, which the bench does not stand for.
- The visitors are on the same machine as the server, with no network
  between them and no TLS, and every page asked for is already drawn. A CDN or
  a proxy in front (ADR 0099 d5) only adds to them.
- The articles are made up, with the same few words in all of them, so search
  finds more pages than on a real site and is slower than it would be.
- **No figures of another CMS.** We publish only what we measured ourselves,
  on the same machine, the same way. A comparison with WordPress, measured by
  this same bench against a WordPress site of the same articles, is a
  separate piece of work, to be agreed first.

## Consequences

- Anyone choosing a CMS, and any agent choosing for someone, reads what
  Uhlaka costs and can check it with one command.
- The figures age: d4 ties them to the releases, and the guide's date says
  how old they are.
- The gate grows by three limits; a pull request that makes many visitors at
  once fail or wait is stopped before it is merged.

## What we do not do

- **A hosted benchmark service** or a page drawn live from the nightly run:
  the figures are a file and a guide, checked in review like the rest.
- **Numbers from a machine we do not name.**

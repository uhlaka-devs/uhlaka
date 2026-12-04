# ADR 0103 — MCP for AI agents: the public API's calls as an agent's tools

- **Status:** Accepted (David, 2026-12-04: "accept")
- **Date:** 2026-12-02
- **Asked by:** Liviu, 2026-12-02 (point 2 of the recommendations in `uhlaka-private`, `decisions/architecture-recommendations-2026-12-02.md`: an API, webhooks and MCP; "continuăm până la 100%"). The third step of workstream D, after the public API (ADR 0101) and webhooks (ADR 0102).
- **Builds on:** ADR 0070 (structure for AI, UI for people), ADR 0057 (the content file and its schema), ADR 0101 (the public API with keys)

WordPress 7.0 carries an MCP server in its core: an AI agent (Claude,
ChatGPT, Cursor, an editor that writes code) is given a site's tools and uses
them as a person would. Uhlaka's public API already lets a program read and
write a site, and the content schema already says what a page is made of, but
an agent had to be told both by hand, and the API's description was written
for programmers. The Model Context Protocol is how agents are given tools;
most of them speak it.

## Decisions

### d1. Every tool is a call of the public API, and nothing more

The tools are the calls of `/api/v1/` (ADR 0101 d1), one each, with names an
agent reads: `site`, `who_am_i`, `list_pages`, `read_page`, `write_page`,
`publish_page`, `list_entries`, `read_entry`, `write_entry`,
`publish_entry`, `list_media`, `add_media` (the file in base64). One more,
`content_schema`, gives a part of `docs/content-schema.json` (a page, an
entry, one block) with the parts it refers to, so an agent writes blocks that
are kept rather than cleaned away.

A tool is answered by passing its call to the API's own handler: the same
keys, the same roles, the same cleaning, the same refusal at a reserved
address, the same 409 when someone saved after the revision sent (ADR 0098
d1). MCP gives no right of its own and is no second way to write. A refusal
is returned to the agent as a tool's error with a line on what to do next (a
409: read it again and redo the change). A test fails when a call of the API
has no tool, so the two cannot drift apart.

An agent is shown only the tools its key may use: one that may only read
sees no `write_page`; one that sends for review (ADR 0101 d3) sees no
`write_page` and nothing that publishes. When it meets the site it is told
in four sentences how the site works: call `site` first, writing saves a
draft, send back the revision, it acts as a person with no more than their
role.

**Not done:** MCP's resources and prompts. Tools are what every agent uses;
the schema is a tool for the same reason. Nothing is pushed to an agent, so no
stream is kept open.

### d2. On a served site, `/api/mcp` with a key

A served site answers MCP at `/api/mcp`, beside the API, over the protocol's
HTTP transport: a POST carries one message (or an older client's list of
them) and is answered with JSON; a notification is answered 202 with nothing.
Nothing else is answered there (405), so no session is kept between calls.

It needs a key, made under Me → API keys or under Me → AI agents (d5), sent
as `Authorization: Bearer uhk_…`; without one it answers 401 with
`WWW-Authenticate: Bearer`. The agent acts as the key's person, exactly as a
program with that key would. A page of another site is refused, whatever
sites the owner let call the API (ADR 0101 d4): an agent runs in an app, not
in a visitor's browser, and refusing other origins keeps a page from reaching
an agent's server on one's own machine through a borrowed name.

The protocol's versions from 2024-11-05 to 2025-11-25 are spoken; an agent
asking for another is answered with the newest.

### d3. On one's own computer, `uhlaka mcp <site.db>`

`uhlaka mcp <site.db>` is the agent's server for a site in a file (or a
database address), on standard input and output, as the protocol's stdio
transport: the agent's app starts it and closes it. Whoever can open the
site's file is its owner, as with `uhlaka edit`, so it acts as the owner, with
every tool; `--allow=read,write` gives it less, and the API refuses the rest.
Nothing but the protocol's messages is written to standard output; what is
said to a person goes to standard error.

It opens the site without listening on a port and runs none of the site's
jobs (scheduled publications, backups): those stay with the editor or the
server that serves the site. What it writes is in the database at once; an
editor open on the same file shows it when its page is opened again.

### d4. `uhlaka mcp --site=https://…`, for an app that can only start a program

Some apps start a program for an agent and cannot reach an address with a
header of their own. For them, `uhlaka mcp --site=https://cms.example.com`
passes each message to that site's `/api/mcp` with the key in
`UHLAKA_API_KEY`, and gives back its answer. It adds nothing: the served
site answers.

### d5. Me → AI agents

Under **Me**, above API keys, **AI agents** says what an agent can do here and
how to give it the site:

- on a served site, the address of `/api/mcp`, and **Make a key for an
  agent**: it may read, write drafts and add files; it may publish only when
  "Send everything it writes for review" is unticked, and that box is ticked
  unless the person unticks it, because an agent's work is best seen by a
  person first. The key is shown once, already placed in what to paste: a
  command for Claude Code, a JSON file for the apps that take one (Claude
  Desktop, Cursor, VS Code), and one that starts `uhlaka mcp --site=…`. The
  key is then listed under API keys with the others and removed there;
- on one's own computer, the same JSON and command for `uhlaka mcp` with this
  site's file, which the editor knows; no key.

The screen is the same for everyone with an account: each person's agent is
their own, as their keys are.

## What comes next (workstream D)

The admin moved onto the API, a draft previewed on an outside front end, and
the guide "Uhlaka headless". Each is a decision of its own, recorded when it
is built.

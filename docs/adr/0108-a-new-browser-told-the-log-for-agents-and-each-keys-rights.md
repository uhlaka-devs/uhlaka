# ADR 0108 — A sign-in from a new browser told by email, the activity log for AI agents, and one screen of what each key may do

- **Status:** Accepted (David, 2026-12-05: "da")
- **Date:** 2026-12-04
- **Asked by:** David, 2026-12-04 ("da. facem așa. mergem pe toate propunerile tale": yes, we do it so, we go with all your proposals). The three extras ADR 0106 left to an ADR of their own ("What this does not do"); its fourth, a second factor required role by role, stays out.
- **Builds on:** ADR 0064 d5 (the site's mail queue), ADR 0098 d5 (numbered schema steps), ADR 0101 (keys for the public API), ADR 0103 (MCP), ADR 0106 (sessions and the activity log)

ADR 0106 gave the admin a log of who did what and a list of where one is
signed in, but both wait to be looked at: nobody is told when someone signs
in as them from somewhere new. And the agents it was written for are still
outside it: an AI agent can write a hundred drafts, but it cannot read the log
to see what it or another agent did, and its person sees its key only as a
line of words under API keys, among the others, with no way to stop it but to
remove it. These three close that.

## Decisions

### d1. An email when someone signs in from a new browser

A browser the admin has seen sign someone in is remembered by a cookie of its
own: `uhlaka_browser`, a random secret, sent only to this site, unreadable by
the page's script, kept for 400 days (the most a browser keeps one). The site
keeps only **its hash, by person**, in a table of its own
(`known_browsers`), with when it was last seen.

- **When someone signs in** (a password, a code after it, a passkey) from a
  browser that is not one of theirs, and they have signed in from **another**
  before, they are sent an email: "A new sign-in to {site}", with the
  browser in a few words ("Firefox · Windows", ADR 0106 d3), the address it
  came from, when, and what to do if it was not them: Me → Where you are
  signed in, "Sign out everywhere else", then a new password. The browser is
  then one of theirs.
- **The first browser is learned without an email**: one's first sign-in
  (from an invitation or the first owner's link), and the first after this
  version, for people who signed in before it. Otherwise everyone would be
  told of themselves once.
- **Through the site's mail queue** (ADR 0064 d5), sent by the site's clock,
  so signing in never waits for a mail server; on a served admin the queue is
  now sent even while visitor accounts and the shop are off. **Without a
  mail server** nothing is queued: a sign-in a week old, sent when a server
  is set at last, would only alarm.
- **In the language of the admin** (Settings → Site), the program's words; it
  is a message to the site's people, not to its visitors, so it is not among
  the messages the owner rewrites in Settings → E-mail.
- **Not for an API key**: a key does not sign in (ADR 0106 d4), and each of
  its uses is in the log under its name.
- At most 20 browsers are remembered for a person; the one seen longest ago
  goes first. Removing a person forgets theirs. Like sessions, they are **not
  in a backup**.

This is what Google, GitHub and Shopify do; WordPress needs a plugin for it.
It is always on: an email the person did not need costs a glance, one they
needed and did not get costs the site.

### d2. The activity log read by an agent, with a scope of its own

A key may now be given a fifth thing to do, **`activity`**: read the activity
log. It is for the **owner's keys only**, as the log is the owner's (ADR 0106
d2): someone else's key is refused it when it is made, and a key whose person
is no longer the owner is refused the call (403). A key that sends for review
(ADR 0101 d3) may still read it, when its person is the owner: review is about
what a key writes, and the log is only read.

- **`GET /api/v1/activity`**, newest first, a page at a time: `limit` (up to
  200, 50 unless said), `before` (a line's id, for the page after), `user`
  (one person's id) and `key` (the lines written with one key, by its name).
  Each line says when, who (their name as it was), what (`page.published`,
  `signed-in`), what it was done to and the key's name, when a key did it.
- **The address a person came from is left out**: it stays in the admin, for
  the owner's eyes, and is not sent on to a model's provider.
- **An MCP tool, `read_activity`**, is the same call (ADR 0103 d1): an agent
  shown it can check what it did, or what another agent did, before it goes
  on. It is shown only to a key that may `activity`.
- In the admin, the scope is offered only to the owner: under Me → API keys
  ("Read the activity log") and when making a key for an agent (unticked).

### d3. One screen of what each agent's key may do, and a way to stop it

**Me → AI agents** now lists the keys under the form that makes one: the
person's own, and for the owner everyone's, with whose each is. For each key,
in sentences rather than scope names:

- what it may do: read drafts, write drafts, publish, add files, read the
  activity log;
- as whom it acts: "As Ana, the owner", or, for a key that sends for review,
  "As a contributor: everything it writes waits for review";
- when it was made and last used;
- **what it did lately**: its last lines in the activity log, written with
  it, read by its person or the owner (`GET /api/keys/activity`);
- **Pause** and **Resume**, and **Remove**.

A **paused** key is refused at once, by the API and by MCP (403, "this key is
paused"), and its last use is not changed; nothing else of it changes, so it
works again as it was when it is resumed. The key's person or the owner pauses
it; both are written in the log (`key.paused`, `key.resumed`, with its name).
Pausing is for "stop now, decide later": an agent that went astray, or one not
needed for a while. API keys show it paused too.

**Each of a person's keys has its own name**, as the log tells keys apart by
it: a second key with a name already used is refused, and Me → AI agents
offers "AI agent 2" when "AI agent" is taken. Keys made before this version
keep theirs.

### d4. Where it is kept

The schema goes to **version 8** (ADR 0098 d5) with two tables, made by the
schema, and a step that changes nothing that was there: `known_browsers` (a
person, a browser's hash, when it was last seen) and `api_key_paused` (a
key's id and when it was paused). Neither is in a backup, as keys and sessions
are not. Removing a key forgets that it was paused; removing a person forgets
their browsers.

## For AI agents and programs

- `GET /api/v1/activity` and the MCP tool `read_activity` need a key that may
  `activity`, made by the owner. `GET /api/v1/me` lists it among the key's
  scopes.
- A paused key is answered 403 with `"this key is paused"` on every call, MCP
  included. Stop and tell the person: they resume it under Me → AI agents.
- Name each agent's key for the agent ("Claude Code", "Cursor"): the log and
  Me → AI agents say what each did by that name.

## What this does not do

- **A second factor required role by role**: still not (ADR 0106 d4).
- **The new-browser email turned off** by a person, or written in the
  owner's words: not now.
- **The log of other people read by a key that is not the owner's**: the log
  stays the owner's.

# ADR 0166 — Changes to several pages, the menu and the style, proposed together and accepted at once

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "David este de
  acord")
- **Date:** 2026-12-23
- **Asked by:** Elena, 2026-12-23, from the list of what no other CMS does
  well: a colleague or an AI agent changes the whole site, and the owner says
  yes or no to it once
- **Builds on:** ADR 0101 (the public API, and keys that send for review),
  ADR 0103 (AI agents), ADR 0155 (the trash)
- **Changes:** nothing in how a page is written, reviewed or published on its
  own

A change to a site is rarely one page. "One page of services instead of
three, a shorter menu, warmer colours" is five pages, the menu and the style.
Today each is a draft of its own, the menu has no draft at all and is on the
site as soon as it is saved, and whoever decides opens each and publishes
each. Halfway through, visitors see a menu that leads to pages not published
yet. With an AI agent, which writes ten pages in a minute, deciding one by
one is the slow part.

## Decisions

### d1. A proposal is kept apart from the site

A **proposal** has a name, a note and the things it changes. It is kept in
two tables of its own. Until it is accepted nothing else has changed: not
what visitors see, and not anyone's draft either, so work in progress on a
page and a proposal about the same page do not touch.

It holds only what differs from the site, each thing whole, with a mark of
how the site was when it was written (d5).

### d2. What it may hold

- **Pages:** changed, new, or taken away, with their translations.
- **The menu, the header, the footer:** the menu, the logo, the button in the
  header, their arrangement, the footer's words and links, and the words of
  these in the site's other languages.
- **The style**, whole.

Everything else is the owner's own and is not in a proposal: the other
settings, people, the shop, extensions, templates. So the list the owner
reads is short and says everything that will change.

### d3. Working in one is the same admin

The owner or an editor starts a proposal on the **Proposals** screen and is
then *in* it: the same Pages, the same builder, the same Design panel, with
the proposal's name at the top. They see the site as the proposal has it.
What a proposal cannot hold is not shown. An editor may change the menu and
the style there, which on the site itself is the owner's: nothing changes
until the owner says so. A picture added while in one goes to the media
library.

Under it, the store answers each request made in a proposal by laying the
proposal over the site, and every write it does not know of is refused at the
connection to the database. A new call of the admin is therefore outside
proposals until someone lets it in, never the other way round.

It is per tab: another tab of the same browser stays on the site.

### d4. One link, one answer

- **See it:** a link opens the whole site as it would be, for 7 days, without
  an account. Links between pages stay in it, a line at the top names the
  pages changed, and search engines are told not to list it. A page behind a
  password or for members that the proposal does not change is not shown
  through it.
- **Accept:** in one click, by the owner only, in the admin only. Every
  change is written in one transaction and published. Visitors never see half
  of it. If the proposal was changed after the owner opened it, they are asked
  to look again.
- **Refuse:** with a reason, which whoever made it reads. They may change it
  and send it again.

Example words left from a ready-made page stop it, as they stop a publish.

### d5. What changed meanwhile, and taking it back

When something the proposal changes is no longer as it was when written, or
has unpublished changes, accepting names it and asks first. The owner may
accept it anyway: a page's earlier words stay among its versions.

An accepted proposal can be **taken back** for 30 days: pages as they were,
drafts included, the pages it took away put back from the trash, the ones it
added sent to the trash, the menu and the style as before. What was changed
after it was accepted is named first, in the same way.

A page it took away and that was then **deleted for good** from the trash
does not come back: the proposal's copy of it is deleted with it, so "delete
for good" keeps its word (ADR 0155 d3). David chose this on 2026-12-24, after
the end-to-end check before beta 1 found the page coming back.

A refused, accepted or taken back proposal is deleted after 30 days. One not
decided stays.

### d6. Programs and AI agents

The API gets `/proposals` (list, start, read, change, propose a page, send)
and MCP six tools for the same. `GET /pages` and `GET /page` take
`proposal=`. A key needs what it needs to write a page; a key that sends for
review (ADR 0101 d3) may make proposals, and sees only its own. **No key accepts,
refuses or takes back**, whatever it may do otherwise: that is a click of the
owner's in the admin. Agents are told to use a proposal for any change to
more than one page.

At most 50 proposals wait at once, each of at most 200 pages, so an agent in a
loop stops there.

## What it does not do

- It is accepted or refused whole. To take only part, open it, remove the
  rest, then accept.
- It does not hold entries (posts, products), sections, forms, templates, or a
  page moved to another address.
- Two proposals about the same page are not merged: accepting the second says
  the page changed since.
- It sends no e-mail. The admin shows how many wait beside **Proposals**.
- Contributors do not make proposals; they send entries for review.

## What was considered

- **A copy of the whole site (staging).** What hosts of WordPress offer: a
  second site, and a merge nobody trusts, since orders and comments arrived on
  the first meanwhile. A proposal holds only what it changes.
- **A mark on each page's own draft.** One page has one draft, so two people
  would write over each other, and the menu and the style have none.

# ADR 0120 — Conversations across the site, instead of a forum

- **Status:** Accepted (David, 2026-12-07, on the eight proposals: "Mie toate
  imi plac. cred ca asta este directia corecta"; on conversations living in
  the program, with only the AI part in the AI extension: "da"; on building
  points 1–6 now: "da")
- **Date:** 2026-12-07
- **Asked by:** David, 2026-12-07: "nu facem ceva lipit. este exact ce nu imi
  place la wordpress. toate astea se vad ca sunt lipite si nu sunt gandite ca
  parte integranta… as vrea sa gandim forumul nu ca pe ceva clasic. ci ca
  ceva modern" (nothing bolted on; not a classic forum, a modern one)
- **Builds on:** ADR 0037 d4 stage 4 (a forum), ADR 0040 (comments), ADR 0064
  (visitor accounts and members), ADR 0089 (a large feature looks native),
  ADR 0107 d6 (who sees a block), ADR 0115 (the newsletter's sending), ADR
  0117 d4 (a count in the header)
- **Changes:** ADR 0076 d3 (no forum extension: conversations are in the
  program; only d7 below is the AI extension's), ADR 0040 "Not yet"
  (replies)

In WordPress a forum is bbPress: a place apart, with its own pages, its own
look and its own admin, bolted on beside the site. Uhlaka has no forum as a
place. The site gains **conversations**: a layer that lives wherever there is
something to talk about, with the site's one account, its theme and the
admin's one moderation screen. A "Community" page is only a view over them.
Nothing has a territory of its own, so ADR 0089's test is passed by
construction.

Conversations grow out of comments, which are in the program (ADR 0040, ADR
0076 d2), and they decide who may see and write what (ADR 0076 d1b (a)), so
they stay in the program, off until the owner turns them on for a type.

## Decisions

### d1. A conversation on anything, written by those the owner chooses

A content type that takes comments (ADR 0040 d1) says **who may write**:

- **anyone** (as today: a name, an e-mail and the consent; held for
  approval until the address has an approved comment);
- **visitors signed in** (ADR 0064): no name or e-mail asked, the account's
  name is shown; held for approval until the visitor has an approved
  comment;
- **members** of chosen levels (ADR 0064 d4).

Those who may not write see who may and a link to sign in; what was written
is shown to everyone who may see the entry. Later steps add "those who
bought it" (a product) and "those enrolled" (a lesson).

**Replies**, one level deep: under each comment a plain "Reply" that opens
(`<details>`, no script) a form of the same kind, which posts with the
comment it answers. Replies are moderated like comments and drawn under
theirs, oldest first. Being told of a reply comes with following (d5).

The form a signed-in visitor sees is drawn for them by the runtime, as the
parts of a page for the visitor signed in already are (ADR 0089 d5 step 5):
the built page keeps a mark, never a visitor's name.

### d2. A topic of its own, and the Community page

A type may also let visitors **start** a conversation that is about no page:
"Visitors may start one" (only with "visitors signed in" or "members"). It is
offered on a type the owner makes and names (a "Community" type, ADR 0089 d1
amendment); the site proposes one, with categories as its topics.

A visitor's new topic is an entry: a title, the text a comment allows, a
category. It waits for approval as a comment does, then is published with
its address, search, data for search engines, its template in Design and
"Who sees it", like any entry. Its replies are its comments.

The **Community** block lists conversations across the site: topics and the
entries with the most recent comments, by category, newest activity first,
with filters "unanswered" and "answered" (d3).

### d3. Questions with an answer

A topic may be marked a **question** by its writer. Replies to a question are
voted up by visitors signed in (one vote each, taken back with a second
press, a plain form); the asker or a moderator marks one reply as **the
answer**, drawn first. A question's page carries schema.org `QAPage` data,
with the accepted answer and the others, so search engines show it as an
answer.

### d4. From a conversation to content

A moderator turns a good reply, in one step from the moderation screen,
into an item of a FAQ block on a chosen page (question: the topic's title
or the comment it answers; answer: the reply's words) or into a new draft
entry of a chosen type, with a line linking back. The site's own content
grows from what people ask.

### d5. One profile, following and notices

A visitor's **profile** is the public part of the one "My account" (ADR 0089
d6): the name they chose, a picture if they give one, what they wrote that is
approved. **Badges** are facts the site already knows: "bought it" (an order
of that product, paid), "finished the course" (ADR 0089), a member level,
"moderator" (an admin account linked to the visitor). No points.

A visitor **follows** a conversation (on by default for what they wrote), a
topic's category or the whole Community. They are told in the site, by a
count in the header (as the cart's, ADR 0117 d4) and a list in My account,
and by e-mail: at once, or a daily or weekly **digest**, sent through the
site's mail queue as the newsletter is (ADR 0115), with an unsubscribe link
in each. Replying to that e-mail comes with the mail server of the hosting
work (ADR 0037 stage 4, later).

### d6. Reactions

A small fixed set of reactions on a comment or a topic (👍 ❤️ 🎉 😄 🤔), one of
each per visitor signed in, counted and drawn beside it, each a plain form.
A "+1" reply is no longer needed.

### d7. With AI, when the AI extension is on (after d1–d6)

Through the AI extension and its declared permissions: before a question is
posted, similar ones already answered are shown; a long conversation gets a
summary at its top; a post that looks like spam or abuse is flagged to the
moderator, who decides. Nothing is published or removed by AI alone. This is
the extension's; the program only asks it (as `comment.check`, ADR 0062 d3).

### d8. Live (after d1–d6)

New replies appear on an open page without reloading, through a small
declared script and server-sent events; without it the page works as plain
forms, as everything above.

### d9. One moderation screen

Comments in the admin becomes **Conversations**: waiting, reported,
answered; approve, hide, delete, reply as the site, close or pin a topic,
mark the answer, turn into content (d4). The first post of a new writer
waits; after one approved, theirs go up at once, as ADR 0040 d3 says; the
owner may raise that to a number of approved posts. A visitor may report a
post; a reported post is shown first in the screen.

The visitor's rights (ADR 0040 d4) cover everything here: what one visitor
wrote, voted and followed is downloaded and erased with their account.

## The order

1. d1: who may write, signed-in writers, replies.
2. d2: topics started by visitors, the Community type and block.
3. d3: questions, votes, the answer, `QAPage`.
4. d9 completed with d4: the moderation screen, reports, into content.
5. d5: profiles, badges, following, notices and the digest.
6. d6: reactions.
7. d7 and d8.

Each step comes with its guide on uhlaka.org ("Conversations and community")
and with `AGENTS.md` and the content schema, in the same work.

## Built

**Step 1 (2026-12-07).** A type's `commentsBy` (`signed`, `members`) and
`commentLevels`, cleaned by `normalizeTypes`; chosen in Content types under
"Who may write" (`src/admin/CommentWriters.svelte`), offered while visitor
accounts are on. The form service takes a comment's `parent` (an approved
comment under the same entry and language that answers none) and the writer
from the runtime's visitor (`startForms`'s `visitor`, `mayComment`); a visitor
signed in writes under their account's name and address, with the consent
"Show my account's name…". Whom a comment answers and which visitor wrote it
are kept beside it in `comment_threads` (schema version 12; no column of
`comments` changes); a comment deleted takes its replies; a reply is shown only
under a comment that is shown. The site's block (`src/blocks/Comments.svelte`)
draws replies under their comment and a `<details>` "Reply" form under each;
for a type of visitors signed in or members the forms are kept between
"who sees it" marks (`whoMarks`) and a line to sign in for guests, decided by
the runtime for each visitor. A content file keeps replies: `id` on a comment
a reply names, `parent` on the reply. Tests: `test/conversations.test.ts`.

## Versions

Alpha (ADR 0045). Each step is in the next alpha after it is merged.

## Not decided here

- Replying by e-mail (needs a mail server that receives; with hosting).
- Private messages between visitors, polls, attachments other than pictures.

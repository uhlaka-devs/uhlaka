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

**Steps 2 to 6 (2026-12-07).**

- *Topics and Community (d2).* A type whose writers are known may set
  `topics` ("Visitors may start a conversation of their own here", under Who
  may write in Content types) and, with categories, `topicCategories`.
  Content types offers "Add a Community type" while no type takes topics: a
  dated type with categories, replies from visitors signed in, topics on, that
  the owner names and saves. A topic posts to `/_/topic`: a title, the words
  a comment allows, a category, "It is a question", the consent. It is saved
  as a draft entry (one text block), its writer kept in `conversations`; it is
  published at once for a writer with enough approved posts, otherwise it
  waits under Conversations. The `community` block lists every entry of the
  types that take comments, pinned first, then by its newest comment, with
  "All", "Unanswered", "Answered" chosen by radio buttons the stylesheet reads
  (no script), and the form to start one between "who sees it" marks.
- *Questions (d3).* Top-level replies to a question are voted by visitors
  signed in (`/_/vote`, one each, again to take it back, never their own);
  the asker marks the answer (`/_/answer`, again to unmark), a moderator from
  the admin. The answer is drawn first, then by votes. The page carries
  `QAPage` with `acceptedAnswer` and `suggestedAnswer` in place of an article.
  The asker's button is kept between marks for their public profile's id
  only (`visitorMarks`), so the page names no account.
- *The moderation screen (d9, d4).* Comments in the admin is Conversations:
  Waiting (topics, then comments), Reported (reported first, with how many
  times and the reasons), All. Approve, hide (`approved = 2`, kept; approved
  again it is shown), delete, keep what was reported, reply as the site
  (writer `@site`, shown under the site's name), close or open, pin or unpin,
  mark the answer, approve or delete a topic; how many approved posts make a
  writer trusted (`conversationTrust`, 1–20). A reply becomes an item of the
  first questions block of a chosen page's draft (or a new one), or a new
  draft entry of a chosen type with a line linking back. Anyone may report a
  comment (`/_/report`, once each, a reason optional). The admin bar's count
  takes topics waiting and comments reported. A closed conversation takes no
  comment.
- *Profiles, badges, following, notices (d5).* `/_/people/<id>`: the
  writer's name, badges and what they wrote that is shown; the id is a hash
  of their account's. Badges are facts: "Bought it" (an order paid with that
  product), "Moderator" (an admin account with the same address), member
  levels by name; they are drawn when the site is built. A visitor follows a
  conversation (on for what they wrote), a category or the whole community
  (`/_/follow`). A reply shown tells those who follow the conversation; a
  visitor's topic, once first published, those who follow its category or
  the community. They are told in the site (My account's Conversations
  section, `/_/notices`, and a bell with a count in the header, shown by the
  site's script from the cookie `uhlaka_notices` only while something is
  new) and by e-mail through the mail queue: at once, a daily or weekly
  digest, or never, each message with a one-press stop link (`List-Unsubscribe`).
- *Reactions (d6).* 👍 ❤️ 🎉 😄 🤔 on a comment or on the entry itself,
  one of each per visitor signed in (`/_/react`, again to take back),
  counted for everyone.
- What a visitor did in conversations is in their data download and is
  erased with their account. Schema version 13 adds the tables beside
  `comments`; nothing of `comments` changes. Tests:
  `test/conversations-topics.test.ts`, `test/conversations-moderation.test.ts`.
- Found on the way: the site's script read the cart's count with `\d` inside
  a template string, which is `d`; the count never showed. It reads `[0-9]`.

**Step 7 (2026-12-17): d7 and d8.**

- *Questions the AI extension answers (d7).* `comment.check` may now be
  answered `none` (nothing to say: the site does what it does), and any
  answer may be `{ answer, reason }`. A post held or taken for spam with a
  reason gets one report from `@check` (`CHECKER`), "<extension>: <reason>",
  so the moderator reads why under Waiting and Reported; approving it takes
  that report away. The owner's e-mail says it too. Two new questions,
  `conversation.similar` and `conversation.summary` (any format that has
  `answers`). Before a visitor posts a question (not another topic), the
  questions of that type already answered (at most 100, newest first: id,
  title, the answer's first 600 characters) are given; the ids named back (at
  most 5, only those given) are shown on a page of the site, "Already
  answered?", with links and a form that posts the same question with
  `seen=yes`. A comment shown in a conversation that has reached 20 comments
  in its language, and then each 10 more, asks for a summary (names and
  words, never addresses; waited for 120 s, in the background); it is kept
  in `conversation_summaries` (schema version 17) as *waiting*, counted in
  the admin bar, and shown under Conversations → Waiting, where the
  moderator edits it and shows it, or drops it; one shown is drawn at the top
  of the conversation ("The conversation so far", with a line saying it was
  written with AI and read by a moderator) until a new one is shown or it is
  taken off (All). The AI extension 1.6.0 answers all three, each of which
  the owner turns off under Settings → AI in conversations; it never answers
  `approve`. Nothing is published or removed by AI alone.
- *Live (d8).* On a site its own server serves, a conversation's list
  carries `data-live` (`/_/live?e=<type>/<entry>&l=<language>&n=<count>`). The
  runtime answers it with server-sent events (`src/site/live.ts`): one look
  every 3 s at the site's version while anyone listens, and, once the pages
  are built, `event: comments` with the number now shown to each page whose
  number grew; a comment line every 8 s keeps the connection; at most 2,000
  pages a process and 20 an address. The site's script (`live`) then fetches
  the same page and puts its list in place, saying so for a moment; while the
  visitor is writing or has a reply open it offers "Show them" instead, and
  keeps what they typed. A static export draws no `data-live`; a Cloudflare
  Worker answers `/_/live` with 204, which tells the browser not to ask again.
- Tests: `test/conversations-ai-live.test.ts`; the extension's in
  `uhlaka-extensions` (`ai/test/ai.test.ts`).

Not done here: a picture on a profile (the account had none; done in ADR 0130), a notice
when a question is answered (done in ADR 0124 d6), and the conversations'
state in a content file.

## Versions

Alpha (ADR 0045). Each step is in the next alpha after it is merged.

## Not decided here

- Replying by e-mail (needs a mail server that receives; with hosting).
- Private messages between visitors, polls, attachments other than pictures.

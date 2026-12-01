# ADR 0089 — A large feature looks like it was always there: the rule for every large extension, with courses as the example

- **Status:** Accepted (David, 2026-11-29: "da", on the two questions put with the proposal: access to a lesson by "those enrolled in this course" (d7), and the order of d9, steps 1 to 3 first, then courses). Asked by David the same day: "cum poate fi implementat ca atunci când uhlaka îl va utiliza să nu pară că este ceva adăugat peste, ci să pară că fiind nativ? asta este cea mai mare problemă din punctul meu de vedere legat de wordpress. magazinul, lms-ul, arată de parcă sunt adăugate peste el"
- **Date:** 2026-11-29
- **Amended:** 2026-11-29, d1: the owner names the types a feature makes before they are made (David: "la instalare oare nu ar fi bine ca utilizatorul sa aleaga numele?", then "da")
- **Builds on:** ADR 0015 (a page for each content type), ADR 0026 (extensions), ADR 0031 (screens as data), ADR 0052 (links between entries), ADR 0062 (extensions 3), ADR 0064 (visitor accounts), ADR 0065 (the shop), ADR 0073 (add a block in groups), ADR 0076 (what stays in the program; d3 puts courses in an extension), ADR 0082 (Design and Settings), ADR 0084 (the admin's design system), ADR 0088 (templates)
- **Changes:** ADR 0031 (a screen names where it shows), ADR 0062 d6 (blocks are listed by what they do), ADR 0073 d1 (no group "from extensions"), ADR 0076 d5 (the order of courses and a forum)
- **Sketches:** [`docs/adr/0089/`](0089/)

In WordPress a shop or a course plugin brings its own menu in the admin, its
own screens drawn its own way, its own editor for a course, its own pages on
the site that fight the theme, its own "My account", its own e-mails and its
own reports. The site works, and every part of it says it was added later.

Uhlaka's extensions already avoid half of this by their shape: an extension
has no code in the browser, its screens are data the admin draws (ADR 0031)
and its blocks are data the site draws with the theme (ADR 0062 d6). The other
half is **where** things appear. Today an extension's screens are reached only
through Tools → Extensions → its name, its blocks sit in a group of their own,
and the shop's own pages are drawn outside the builder. This record makes one
rule for every large feature, our parts and every extension alike (the shop,
bookings, subscriptions, the newsletter, a forum, courses), and shows it on
courses, which ADR 0076 d3 makes an extension and which has not been built.

## The test

A beginner who uses the site for a month, without opening Tools →
Extensions, cannot tell which features came with Uhlaka and which were added.
Every point below is a way to fail that test, closed.

## Decisions

### d1. What visitors see is content

Whatever a feature shows to visitors as a page of its own (a course, a
lesson, a room to book, a plan) is an **entry of a content type**, the
owner's (ADR 0025), not a row of the extension. It gets, at no cost, what
every entry has: the editor on the real page and its blocks (ADR 0003),
its address, categories, translations, versions, "Who sees it" (ADR 0064 d4),
search, data for search engines, the list block, and its template in Design
(ADR 0088).

An extension marks a type with a **trait**, as the shop marks a type that
sells (ADR 0065 d1): turning the feature on makes the type ("Courses",
`/cursuri/`) when the site has none with that trait, and the owner renames or
moves it like any type. The trait adds the extension's fields to the entries
of that type; the extension keeps in its collections only what is not
content (who enrolled, who finished what).

**The owner names them first** (amended 2026-11-29). When turning a feature
on would make types, a short step comes before they are made: one field for
each type, filled with the name the feature proposes ("Courses", "Lessons")
in the admin's language, and its address made from it. The owner keeps the
names or writes their own ("Workshops", "Modules"), then confirms; nothing is
made before that. The rule is the same for every extension that brings types,
ours or another's, and a type with that trait already on the site is used as
it is, without asking. The names can still be changed later, as any type's.

Turned off or removed, the entries stay ordinary entries: nothing a visitor
reads is lost with an extension.

### d2. No territory of its own in the admin

An extension never adds a group to the side menu, and never a screen that is
reached only through Extensions. What it adds goes **into the places the
admin already has**, each of a closed list, named in its manifest:

| Place | What goes there | Today |
| --- | --- | --- |
| **The entry's settings** | the trait's fields, in a section named by the trait ("Course") | only the shop's fields |
| **A list's columns** | a column on the list of a type with its trait ("Learners") | none |
| **Settings** | its settings, as a section of Settings ("Courses"), or of the shop's ("Payments", "Delivery", "Invoices") | under Extensions |
| **People → Visitors** | a section on a visitor's page ("Courses: 2, one finished") | none |
| **Orders** | actions on an order (an AWB, an invoice) and a section on its page | actions only (ADR 0076 d4) |
| **Statistics** | a tab with its report | the statistics alone (ADR 0062 d8) |
| **Settings → E-mail** | its messages | already (ADR 0064, as built) |
| **Add a block** | its blocks, each in the group of what it does (d4) | one group for all extensions |
| **Design → Templates** | the choices its trait adds to a type's template (d5) | none |
| **My account** | a section of the visitor's account (d6) | the shop's orders only |

A **group of the side menu** is kept for a part of a business that is run
every day and has no other home: the Shop (orders, coupons) is one, and
remains the only one. A feature whose content is a type is already in
Content, as every type is (ADR 0088). A feature that truly needs a screen of
its own (a calendar of bookings) gets it inside the group it belongs to,
never at the top.

**Extensions** stays the place to install, turn on and off and remove, and
says for each extension **where it shows**, each place a link to it. Nothing
is used from there.

The admin draws everything with its own design system (ADR 0084): an
extension sends data, never a colour, a class or a layout (ADR 0031 d2). Its
words are named by what they are ("Courses", "Card payments"), never by the
extension's or a provider's brand, except where the owner must recognise the
provider (the Stripe account to connect).

### d3. Paid through the shop, sent through the site's mail, one account

- **Paying** is always the shop's: anything sold (a course, a seat, a plan)
  is a product, bought through the one cart and checkout (ADR 0065). A type
  may be both a course and a product. No extension has a payment form.
- **E-mail** is always the site's: templates in Settings → E-mail, the
  queue, the visitor's language (ADR 0064 d5).
- **The visitor** has one account and one "My account" (d6). No extension
  has a sign-in of its own.

### d4. Blocks by what they do

An extension's block names the group of Add a block (ADR 0073) it belongs to:
Text, Pictures and media, Ready-made sections, Forms and search, Lists,
Layout, and **Learning** (a new group, shown only while a feature with that
trait is on). The group "from extensions" is removed. A block is drawn by the
site with the theme, as every block is, and no extension writes HTML.

### d5. The site draws everything with the theme, and the owner can design every page

Every page a visitor sees is drawn in the site's layout, header and footer,
with the style's colours, typefaces and buttons, and **every one is a page
the owner can design** with the builder:

- an entry of a type with a trait, through its type's page (ADR 0015) and
  template (ADR 0088), with the trait's own **parts of the entry**
  ("Lessons of this course", "Progress", "Previous and next lesson") placed
  like the header or the cover;
- the pages the program draws itself, **the cart, checkout, an order and My
  account**, become pages of the site in Design → Templates → Pages of the
  site, each a page of blocks with one fixed part, the same model as a type's
  page (ADR 0015 d1). The owner can put a heading, a text, a section around
  them; the default page is the part alone, which is what is drawn today.

A part that depends on the visitor (progress, "continue where you left") is
drawn only on pages served to someone signed in, which are never kept built
(ADR 0064 d4). The site draws it from a closed set of shapes (a list with a
mark, a bar, cards); the extension gives only the data, from an action, by
the visitor's id.

### d6. One "My account"

`/_/account` gets sections, in the order they were turned on: the account
itself, **Orders** (the shop), and one for each feature that declares one
("My courses", "Subscriptions", "Bookings"). A section is a title and a list
of rows the site draws (a title, a state or a bar, a link); its data comes
from an action, by the visitor's id. The page is designed as in d5.

### d7. Who may see a lesson

"Who sees it" (ADR 0064 d4) gains choices a trait names: **those enrolled
in this course**. The runtime asks the extension (`access.check`, a question
of ADR 0062 d3, waited for at most a second, kept for a minute) and serves
the page as it serves one for members. A course that is free asks only for
an account; a paid one enrols its buyer at `order.paid`.

### d8. Checked, not hoped for

What the format cannot say, an extension cannot do: the packer and the
install refuse a view without a place of d2, a block without a group of d4,
a section, part or column whose place does not exist. A test holds that the
side menu has no group an extension added.

## Courses, worked through

**Turning it on.** The owner installs "Courses" (or turns it on, if it ships
with the program like the statistics), and is asked the names of its two
types, "Courses" and "Lessons" already written in (d1). The admin gains, and
only gains:

- in **Content**, "Courses" and, under it, "Lessons": two types, made with
  the traits `course` and `lesson`. A lesson has the field "Course" (a link
  to one entry, ADR 0052) and the course has "Lessons" (a link to many, in
  order, with an optional chapter heading between them); each side keeps the
  other in step;
- in the course's settings, the section **Course**: its lessons (add, drag,
  remove), who may enrol (anyone signed in, or buyers), its price (the
  shop's own fields, when the type also sells), a certificate at the end;
- on a lesson's settings, **Lesson**: its course, how long it takes, whether
  a test must be passed to go on;
- in **Add a block → Learning**: **Test** (questions with one or more right
  answers, the mark to pass; the right answers never reach the page), and
  **Courses of this visitor** for any page;
- in **People → Visitors**, on a visitor: their courses and how far they got;
- in **Statistics**, a tab **Courses**: enrolments, finished, where people stop;
- in **Settings**, a section **Courses**: the certificate's text, what a
  learner is told; in **Settings → E-mail**: "enrolled", "finished";
- in **Design → Templates**, the templates of Courses and Lessons, with the
  trait's choices: where the lessons' list sits (left, right, under), the
  progress bar, previous and next, "mark as done";
- in **My account**, the section **My courses**.

**On the site.** A course's page is drawn by its template: its blocks, its
lessons (each with a mark when done), and, when it sells, the Buy part of the
shop. A lesson's page has the course's lessons beside it, its blocks (a
video, a text, a Test), and "Mark as done" and the next lesson under it, all
in the theme. "Mark as done" and a Test are forms posted to the extension's
route, as blocks of ADR 0062 d6 are, and answered with the same page.

**What it keeps.** Lessons and courses are content; the extension keeps
enrolments, progress and test results, by the visitor's id, and gives them
in "download my data" (ADR 0064 d6).

The sketches in [`docs/adr/0089/`](0089/) show these screens.

## Where today's features break the rule

Found in the code on 2026-11-29; each is closed by the step of d9 named.

1. **Every extension's screen is reached only through Tools → Extensions**
   (`src/admin/Extensions.svelte`, the `ext:` screens of `App.svelte`): the
   settings and lists of Stripe, Netopia, Fan Courier, Sameday, Cargus, the
   accounting software and AI. They belong in Settings → Shop (payments,
   delivery, invoices), in Orders (the shipments and payments of an order),
   and in Settings and Statistics (AI's providers and its usage). Only the
   statistics are where they belong. (Step 1.)
2. **Blocks from extensions sit in a group of their own** (ADR 0073 d1).
   (Step 1.)
3. **The cart, checkout, an order and My account are drawn outside the
   builder** (`src/site/framed.ts`, `src/parts/shop/pages.ts`): in the theme,
   but the owner cannot see them in Design or add anything around them.
   (Step 2.)
4. **My account has a section only for the shop's orders**, put there by the
   shop's own gate (`src/parts/visitors/gate.ts`); subscriptions, bookings and
   courses could not add theirs. (Step 3.)
5. **Only the program can give a type a trait** ("sells"); an extension can
   add neither fields to an entry nor parts to a type's page. (Step 4.)
6. **An extension's public blocks are forms only** (ADR 0062 d6), and nothing
   it draws can depend on the visitor. (Step 5.)
7. **The shop's settings are in Settings, while the parts are turned on in
   Extensions** (ADR 0076, as built): two places for one feature. Turning a
   part on stays in Extensions; its settings stay in Settings, linked from
   there, as for any extension. (Step 1, the wording.)
8. **Screens show the extension's name** under their title
   (`ExtensionScreen.svelte`): a screen in its place shows no extension's
   name. (Step 1.)

## The order (d9)

Each step is its own pull request, with its documentation:

1. **Places.** A view names its place (d2); the admin draws it there;
   Extensions lists the places; the extensions we ship move their screens;
   blocks name their group (d4). Uhlaka's extension format becomes
   `uhlaka.extension/5`; the fourth is read, its screens put in Settings.
2. **Pages of the site** for the cart, checkout, an order and My account (d5).

   *As built (2026-11-30):* each page is kept like a type's page, a draft
   and a published copy (`sitepage:<page>`), and edited in the builder as
   `site:<page>`. Its fixed part is a block, **What this page shows**
   (`own`), offered in Layout only on such a page and kept exactly once: a
   page without it gets it at the end, a second one is dropped. The builder
   draws it as an example (two products, an order, Ana's account), framed
   and not typed into; the site draws the page around a mark and puts the
   cart, checkout, the order or the account there. Design → Templates →
   Pages of the site lists the shop's three while the shop is on, and My
   account while visitor accounts are; the sign-in and sign-up forms stay
   the part alone. The pages travel with `design` in a content export.
3. **Sections of My account** (d6), the shop's orders moved to one.

   *As built (2026-11-30):* an extension of the fifth format answers the
   question `account.section`, with the section's `title` (a word of its
   messages, "My courses") and an action that uses `members`. My account
   asks it by the visitor's id and language, waits at most two seconds,
   and leaves out one that fails or is late. The answer is `{ rows, empty }`;
   a row is a `title`, a `state` in words, a `progress` from 0 to 100 drawn
   as a bar, and an `href` on this site only; the rest is dropped, and at
   most 50 rows are drawn. The shop's orders are the first section
   (`shop/orders`), then the extensions' in the order they were installed,
   after the account's details and before the password. Extensions lists
   "My account, on the site" among the places an extension shows.
4. **Traits from an extension**: fields on entries, columns, parts of the
   entry, template choices (d1, d5), and the step that asks the names of the
   types a feature makes (d1).

   *The naming step is built first, on its own (2026-11-30):* a manifest of
   the fifth format lists the types it brings (`types`: a `trait`, the
   `name` and `singular` it proposes, `dated`, `categories`); the owner reads
   them before installing; a new extension that brings types the site lacks
   is installed off, and turning it on shows one field for each type's name,
   filled with the proposed one, before anything is made. The types carry
   the mark `<extension>/<trait>`; a type with it is used as it is. A call to
   the API without names takes the proposed ones, in the site's language.
   The rest of step 4 (fields, columns, parts, template choices) follows.

   *Fields, parts and columns (2026-11-30):* a type in `types` may list
   `fields` (up to eight, of the type's own kinds but pictures and files;
   a link names another of its traits in `to`), `parts` of the entry (up
   to six, from a closed set: `links`, the entries one of its link fields
   leads to, and `siblings`, the previous and the next among the entries
   of the one it links to, in the order that entry keeps them; each with a
   `place`, `before` or `after` the entry's blocks, or `off`) and `columns`
   (up to four, each answered by an action the editor does not offer). Turned
   on, and after the owner saves the types, the extension's fields are put
   on each type with its trait, marked `<extension>/<trait>`, and its parts
   with them; a field the type already has by that key stays the owner's.
   The entry's settings show them in a section named by the type's singular;
   Content types lets the owner rename one, not remove it or change its
   kind, while the extension is on. A part is drawn by the site on the
   default page where Templates places it, or on the type's own page as the
   entry part `trait:<id>`. The list of a type in the admin asks each column
   (`question: "type.column"`, the entries shown), waits three seconds at
   most, and draws a short line of words for each entry; only the owner and
   the editors see columns. Ready-made templates brought by an extension
   (ADR 0090 d5) come with Courses (step 6).

   *The shop too (2026-11-30, Elena):* the rule is the same for every
   feature that makes a type, so turning the shop on, in Settings or in
   Extensions, first asks the name of what it sells ("Products", in the
   site's language, or "Wines", "Books"), when no type sells yet (ADR 0065
   d1). `GET /api/shop` says the names it would propose; `PUT /api/shop`
   takes `products: { name, singular }`, and without it the proposed ones.
5. **Parts and blocks that depend on the visitor**, and access by a trait
   (d5, d7).

   *As built (2026-11-30):* a type's part may show `visitor`, given by an
   action that uses `members`, and an extension's block may be for the
   visitor (`shows: "visitor"` and an `action`, no form). The page is built
   with a mark where it goes (`<!--uhlaka:visitor <extension>/part:<id>
   <type>/<entry>-->`); the runtime fills it only in the answer to a visitor
   signed in, which it marks `private, no-store`, asking the action
   (`question: "visitor.part"`, the visitor's id, the entry, the language),
   waiting at most two seconds, and drawing the answer as a section of My
   account; for anyone else the mark is taken out and the part is not shown.
   In the editor, the place says what will be shown there. "Who sees it" on
   an entry or a type that carries a trait gains the choice the extension
   names by answering `access.check` (`title`, "Those enrolled in this
   course"); the runtime asks it for a visitor signed in and the entry,
   waits at most a second, keeps the answer a minute, and a failure is a
   no. The extension turned off or removed no longer decides: the entry is
   then for those signed in, so nothing a visitor reads is lost (d1).
6. **Courses**, the extension, as above; then the forum, bookings and the
   newsletter on the same rule.

   *The first part, as built (2026-11-30, Elena):* `extensions/courses/`,
   with its tests beside it (ADR 0095). Turned on, it asks the names of its
   two types and makes them: a course has **Lessons** (a link to many, in
   order) and **Only for those who bought it** (yes or no); a lesson has
   **Course** and **Minutes it takes**. Either side may be filled alone: a
   course whose Lessons are empty lists the lessons that name it, and a
   lesson that names no course has the previous and the next of the course
   that lists it, in the site and in the extension alike, so the owner
   writes the order once, on the course. The lessons' type starts with
   "Who sees it" set to **Those enrolled in this course** (a type in the
   manifest may say `guarded`, applied only when the extension makes it).
   A free course enrols a visitor signed in the first time they open one of
   its lessons; one only for buyers enrols the buyer at `order.paid`, by the
   account with the address they bought with, or, with no account yet, when
   they make one (`account.made`). The blocks **Start this course** and
   **Mark as done** are forms posted to its routes, in the new group
   **Learning** of Add a block (d4), shown only while an extension that is
   on has a block there; the route is told the address of the page it was
   sent from (`page`), and an extension's form on an entry now sends the
   entry's own address back, not its list's. Started, the learner goes to
   the first lesson; marked done, to the next; the last finishes the course.
   **Courses of this visitor** is the third block, for the visitor. The
   progress is a part for the visitor on a course (how many lessons done,
   with a bar) and on a lesson (Lesson 2 of 5, or done); **My courses** is
   its section of My account, each course linked to the next lesson to do.
   The courses' list in the admin has the columns **Learners** and
   **Finished**; Statistics has the tab **Courses** (enrolled, finished,
   lessons marked done, by course, and where learners stop); Settings has
   **Courses** (whether to send "enrolled" and "finished", the two messages
   of Settings → E-mail). An account removed is forgotten (`account.removed`).
   To read its content, an action that reads `published` gets
   `host.entries(trait)`: the published entries of its own types, each with
   its address, title and the trait's fields only, those behind "Who sees
   it" too.

   *The second part, as built (2026-12-01):* the rest of step 6.
   **Test** is a block in Learning: a title, a short intro, questions, each
   with its answers one on a line (a right one starts with `*`, one or more
   may be right), and the mark to pass in % (empty: all right). The site
   draws the answers as choices (one right: round buttons; more: boxes)
   and never says which are right: not in the page, its meta and
   og:description, its excerpt, search, the site's data files (ADR 0057)
   or an export. A Test is marked by the site, from the block as
   published, and the extension is told only the score, the mark and
   whether it passed (a block that asks `questions`, fifth format). A
   lesson gains the field **A test must be passed to go on**: then "Mark
   as done" refuses until its Test is passed, and passing it marks the
   lesson done and goes to the next. Once passed, a Test stays passed.
   A course finished gives a **certificate**, a page of the site the
   learner may print, linked from My courses and from the "finished"
   message; its words are set in Settings → Courses, with `{name}`,
   `{course}`, `{date}` and `{site}` filled in. An extension's type may
   bring its **ready-made page** (`page` in the manifest: parts of the
   entry, its own parts as `trait:<id>`, its blocks as `block:<name>`),
   made and published with the type, the owner's to change in Design →
   Templates (ADR 0090 d5): a course comes with Start this course, a
   lesson with Mark as done. **People → Visitors** shows, on a confirmed
   visitor, **What they have**: the sections of My account, their orders
   and their courses. And an extension may answer `account.data`, its rows
   of a visitor for "download my data" (ADR 0064 d6), waited for five
   seconds and at most 256 KB; Courses gives a visitor's enrolments,
   lessons done and test results.

Steps 1 to 3 fix what exists today and are worth doing even without courses.

## Weighed and not proposed

- **Courses inside the program, as a part** (ADR 0076 d6). It would look
  native at once, but the rule of ADR 0076 d1b keeps the program slim, and
  the parts' list is closed. With steps 1 to 5, an extension looks the same.
- **A level of members for each course**, instead of d7. It uses what
  exists, and fills the Visitors screen and "Who sees it" with one level per
  course.
- **Courses as one type, with lessons as blocks of one long page.** Simpler,
  and a long course becomes one page that cannot be linked to by lesson,
  shown in parts, or tracked.
- **Letting an extension style its screens or blocks.** It is exactly how
  WordPress plugins end up looking added; the theme and the design system
  stay the only places a look is decided.

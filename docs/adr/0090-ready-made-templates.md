# ADR 0090 — Ready-made templates: a type's look in one click

- **Status:** Accepted (David, 2026-11-30: "da", to the three questions put with the proposal, settled below). Asked by David, 2026-11-29: "putem avea niste sabloane pe care utilizatorii sa le aplice ca atare. nu ar fi o idee rea"
- **Date:** 2026-11-29
- **Builds on:** ADR 0035 (theme, layout, page, section, site: who decides what), ADR 0085 d7 (the list's looks), ADR 0088 (templates), ADR 0089 (a large feature looks native; d5, the choices a trait adds to a template)
- **Sketches:** [`docs/adr/0090/`](0090/)

ADR 0088 gave every content type a template in Design → Templates: how its
list looks and how each entry looks. A template is a handful of separate
choices (the list's look, what a card shows, the excerpt's length, "Read
more"; where an entry's picture sits and what else it shows). A beginner has
to picture the result of each one and put them together. Most want to point
at a look and have it.

## Decisions

### d1. A ready-made template is a named set of the choices a template already has

A ready-made template sets, in one click, the choices of one tab of a type's
template:

| Tab | What a ready-made template sets | Kept in the type, as today |
| --- | --- | --- |
| **The list** | its look, what a card leaves out, the short excerpt, "Read more" | `list.look`, `list.hide`, `list.excerpt`, `list.more` |
| **The entry** | where its picture sits; reading time, the author's box, previous and next, sharing, contents | `entry.cover` and the extras of ADR 0085 d7 |

It sets nothing else. The layout a type's pages are drawn in, the section
after each entry, the type's own page of blocks (ADR 0015) and the shop's
looks stay as the owner set them: they belong to the site, not to a look.

A ready-made template has no colours, typefaces, sizes or CSS of its own. It
is drawn with the site's style, like everything else (ADR 0035).

### d2. Applying one copies it; nothing follows it afterwards

Applying a ready-made template writes its choices into the type, the same as
if the owner had made them one by one. The type keeps no link to it: a later
version of the program or an extension that changes a ready-made template
changes nothing on a site that applied it.

The panel says which ready-made template the type's choices match
("In use: Magazine"). When the owner changes any choice afterwards, it says
**Yours, started from Magazine** and marks none.

### d3. Where: at the top of each tab of Design → Templates

Each tab starts with **Ready-made** ("Gata făcute"): a picture for each one,
its name and one line. The pictures are drawn live with the site's style,
its colours, corners and typefaces, so a dark site sees dark pictures. One
click applies it and the page in the builder changes at once; a note offers
**Undo**. Below, under **Or set it yourself**, the choices of ADR 0088 stay
as they are.

A type made in Content types starts, as today, with the first ready-made
template of each tab (Classic, Text to read), the look it already had.

### d4. The program's ready-made templates are named by look, never by content

A new site has no content types, only pages (ADR 0025, ADR 0093). A ready-made
template must fit whatever type the owner makes: projects, team, recipes,
news. So the program's are named by how they look:

**The list**

| Name (ro) | Choices |
| --- | --- |
| Classic (Clasic) | one under another, every part shown |
| Magazine (Revistă) | the first entry large, the others in a row of three; short excerpt — **a new look** (`magazine`) |
| Gallery (Galerie) | a grid; picture and title only |
| Boxes (Cutii) | boxes; short excerpt and "Read more" |
| Picture beside (Poza alături) | picture beside; short excerpt |
| Titles only (Doar titluri) | one under another; date and title, no picture or excerpt — **a new look** (`titles`) |

**The entry**

| Name (ro) | Choices |
| --- | --- |
| Text to read (Text de citit) | picture under the title; reading time, contents, the author's box, previous and next |
| Big cover (Copertă mare) | picture behind the title; sharing |
| Showcase (Prezentare) | picture above the title; no author's box; previous and next |
| Plain (Simplu) | no picture; no author's box |

Two list looks are new, written once in the site's base stylesheet like the
other four (ADR 0088 d4) and offered under "Or set it yourself" too:
**Magazine** and **Titles only**. Every other ready-made template is a
combination of choices that exist today.

### d5. An extension may bring ready-made templates for its own types

An extension that brings a type (courses, ADR 0089) may bring ready-made
templates for it, as data in its manifest. They are shown under **From the
Courses extension**, after the program's, only for that extension's types.
They hold the same choices, plus the choices the extension's trait adds to a
template (ADR 0089 d5), and nothing else; they are cleaned like the rest
(`cleanListTemplate`, `cleanEntryExtras`), and an unknown choice is dropped.
The program's ready-made templates are offered for the extension's types too.

*Built (ADR 0117's pull request, 2026-12-07):* a type in the manifest may
carry `templates: { list: [...], entry: [...] }`, at most four of each, each
an `id`, a `name`, a `line` and the tab's choices; an entry's may say where
the trait's parts sit (`parts: { <id>: before | after | off }`). The admin
shows them under "From the … extension" and finds them "In use" like the
program's. Read in the fifth format; an older program ignores them.

### d6. Not part of this

- **A whole site ready-made** (pages, menu, style, types with their content).
  The kind of site is chosen at download (ADR 0087); starting sites are
  another decision.
- **Saving your own** template to apply to another type. It can come later
  as "Save as ready-made" if owners ask for it.
- **Ready-made templates in a theme.** A theme gives the look of the whole
  site; which list a type shows is the owner's choice (ADR 0035). Settled
  below: not for now.

## Settled with the owner

David answered "da" on 2026-11-30 to the three questions put with the
proposal:

1. **New looks:** yes. The two new list looks, Magazine and Titles only, are
   added (d4).
2. **Themes:** no, for now. Only the program and extensions bring ready-made
   templates (d5, d6).
3. **When a type is made:** a link only. Content types shows "How it looks:
   open the template", as ADR 0088 d1 has it; the pictures are only in
   Design → Templates.

## Consequences

- A beginner gets a finished look for a list and an entry in two clicks, and
  still sees every choice underneath to change it.
- Nothing new is stored: a type keeps the same `list` and `entry` it has
  today. Only the two new looks add values to `LIST_LOOKS`.
- The pictures need a small drawing of each look in the admin, in the site's
  colours; the same drawings serve the choices under "Or set it yourself".
- Words in the language packs: the names and lines of each ready-made
  template, "Ready-made", "Or set it yourself", "In use", "Yours, started
  from", "Undo". The user guide for Templates gains a part on them in the same
  pull request as the code.

## Sketches

In [`docs/adr/0090/`](0090/), on the builder's Design panel:

1. `01-ready-made-list.png` — the list tab of a type the owner made
   ("Projects"), with Ready-made at the top.
2. `02-magazine-chosen.png` — after a click on Magazine: the page changes, Undo.
3. `03-your-own.png` — a choice changed afterwards: "Yours, started from Magazine".
4. `04-entry.png` — the entry tab, Big cover applied.
5. `05-studio-style.png` — the same panel under the dark Studio style: the
   pictures follow the style.
6. `06-courses-extension.png` — the Courses type, with the extension's own
   ready-made templates after the program's.

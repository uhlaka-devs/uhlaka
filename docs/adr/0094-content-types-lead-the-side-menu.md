# ADR 0094 — Content types lead the side menu: each type, a gear for its fields, "+ New type"

- **Status:** Accepted (David, 2026-11-29: "content types trebuie sa fie categorie mare si fiecare tip de continut sa apara in acea categorie. la urma urmei, tipurile de continut sunt cele mai importante. cred ca ar trebui sa stea chiar deasupra paginilor." — content types must be a top-level group with every type in it; they are the most important thing and should sit right above Pages. On 2026-11-30 he answered the proposal below with "da".)
- **Date:** 2026-11-30
- **Changes:** ADR 0082 d5 (the navigation in groups)
- **Builds on:** ADR 0010 (content types), ADR 0088 (templates, in Design), ADR 0093 (a new site has no content type)

ADR 0082 d5 put each content type under **Content**, after Pages, and the
screen that makes and changes types under **Tools**, between Search engines
and Import. The owner had to know that a type's fields live in Tools, far
from the type's own entries, and a new site showed no sign that types exist
at all (ADR 0093 took the example blog away).

Content types are what make a site the owner's own (projects, recipes,
courses), so they come first, and everything about a type is reached from
its name.

## Decisions

### d1. Content types is the first group of the side menu

The side menu starts, under the site's name, with the group **Content
types**: each type the site has, in the order the site keeps them, then a
**+ New type** button at the end. Below it come **Content** (Pages,
Sections, Media, Forms), Design, People and messages, Shop and Tools, as
ADR 0082 d5 has them.

On a new site the group holds only **+ New type**: the first thing in the
menu says that the site's types are the owner's to make (ADR 0093).

### d2. A gear beside a type opens its fields

Each type in the group has a **gear** at the end of its line. A click on the
type opens its entries; a click on the gear opens the type itself: its name,
address, choices, fields and its names in other languages, as Content types
showed them before. Save or Cancel goes back to the type's entries. **+ New
type** opens the same form empty; Save goes to the new type's entries.

### d3. The group's name leads to all the types

The group's name, **Content types**, can be pressed: it opens the list of all
the types with their addresses, how many entries each has and the way to
each one's template in Design (ADR 0088), as before. Content types is no
longer in Tools.

### d4. Who sees what

The owner sees the group's name as a button, every type, its gear and
**+ New type**. An editor sees the types, to write in them, under the group's
name, and no gear and no **+ New type**: making and changing types stays the
owner's (ADR 0022). Where the site has no type and the person is not the
owner, the group is not shown.

## Not changed

What a type holds, how it is saved, its address and the API (ADR 0010,
ADR 0052, ADR 0054). Tools keeps everything else ADR 0082 d5 lists.

## Consequences

- Content types are the first thing in the admin, as they are the first
  thing that makes a site the owner's.
- A type's fields are one click from its name, not in Tools.
- The user guides say "the gear beside the type, at the top of the side
  menu" where they said "Tools → Content types".

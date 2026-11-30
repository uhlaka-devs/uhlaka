# ADR 0091 — A new site has no content type: only pages, until the owner makes one

- **Status:** Accepted (David, 2026-11-29: "da, asa mi se pare cel mai corect. … mentionam clar ca implicit nu exista nici un tip de continut si ca fiecare isi creeaz ce tip de continut vrea cu orice nume doreste. uite la wordpress asta mi se pare cel mai neintuitiv lucru. cand zici articol te gandesti la un articol chiar daca acel articol nu se refera la un articol.")
- **Date:** 2026-11-29
- **Replaces:** ADR 0025 d3 (a new site starts with an example blog)
- **Builds on:** ADR 0025 (no built-in blog), ADR 0088 (a template for each type the site has), ADR 0089 (Content lists the site's own types)

ADR 0025 made every content type the owner's, but kept one example: a new
site started with a type "Blog" ("Articole" in Romanian) and two posts, to
show how a type works. The example was still a blog that came with the
product. It sat in the side menu of every new site, in Design → Templates, in
the menu of the site and in the list blocks of the sample pages, and the
owner had to delete it before the site was theirs.

The owner's reason: in WordPress the hardest thing to understand is "post".
The word says article, so whoever reads it thinks of an article, even when
what they publish is a recipe, a project or a job. A name chosen by the
program for something that is not that thing confuses more than it shows.

## Decisions

### d1. A new site has no content type

A new site, however it is made (`uhlaka init`, the installer, Docker, the
first run on one's own computer), has its sample pages and **no content
type**: no blog, no posts, no "Articole". The side menu shows Pages and
nothing under them until the owner makes a type. Design → Templates shows no
type, and the menu of the site has only pages.

### d2. Every type is made by the owner, with the name they choose

The owner makes a type in Content types for each kind of thing they publish,
and names it as they want: News, Recipes, Projects, Journal, or Blog if a blog
is what they keep. The program suggests no name. Content types says so where
the list of types would be, while there is none.

### d3. A list block names one of the site's own types

A block that lists entries (Latest entries, Archive) added in the editor takes
the site's first type (for an archive, its first dated type) and that type's
name as its title, instead of a blog the site may not have.

### d4. What already has a blog keeps it

- A site made before ADR 0025, whose blog was built in and not listed, still
  gets it listed when it is opened: from its `blogTitle`, or, saved without
  one, when it holds posts. Its addresses do not change.
- A site that has a blog type today keeps it: nothing is removed.
- A WordPress import still brings a type for its posts (ADR 0025 d5), "Blog"
  at `/blog/`, because those posts exist and need a place; the owner may
  rename it after.
- A content file brings the types it lists, and only those.

### d5. The tests make the blog they need

Tests and end-to-end runs that drive a blog give the site one themselves
(`e2e/fixtures/blog.ts`); none relies on a new site having it.

## Consequences

- A beginner's first site holds only what they asked for. The first type they
  see is one they made and named.
- Showing how a type works is the guide's job (uhlaka.org/docs, "Content
  types"), not a type in every new site.

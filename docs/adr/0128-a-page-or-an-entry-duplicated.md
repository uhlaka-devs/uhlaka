# ADR 0128 — A page or an entry duplicated whole

- **Status:** Accepted (David, 2026-12-08: "Da, acceptă și unește", to merging it)
- **Date:** 2026-12-08
- **Asked by:** David, 2026-12-08, thread "Check readiness for beta" ("spune-mi
  daca aplicatia este gata de trecere de la alpha la beta", then "acoperim
  acum tot … ce consideri tu ca ar mai trebui adaugat"): one of the features
  the check before beta found missing next to WordPress and its usual plugins
  (ADR 0124)
- **Builds on:** ADR 0007 (posts), ADR 0010 (content types), ADR 0032 and
  ADR 0054 (translations), ADR 0055 (who writes what), ADR 0065 (the shop),
  ADR 0107 d8 (a block copied with new ids)

A block could already be duplicated, but not a whole page or entry. WordPress
does it with a plugin ("Duplicate Page", "Yoast Duplicate Post"), and site
owners use it all the time: a second landing page like the first, a product
like another with a different size, a post that keeps a long layout.

## Decisions

### d1. One button, in two places

**Duplicate** sits on each row of the list of pages and of every content type
(posts, products, any type the owner made), and in the settings of the page or
entry open in the builder, above Delete. It makes the copy and opens it in the
builder at once; there is nothing to fill in first.

### d2. The copy is a draft of its own

The copy is named "<title> (copy)" in the admin's language, at the address made
from that name (`about-copy`), numbered when that is taken (`about-copy-2`).
It is always a draft, whatever the original is, so nothing reaches visitors
until it is published. A copy of the home page is an ordinary page.

### d3. What is copied, and what stays with the original

Copied: every block (with new ids all the way down, as a pasted block gets),
the description, the layout, the header over the hero, the share picture and
"hidden from search engines"; for an entry also its excerpt, cover,
categories, tags, fields, place in an undated list, the one language it is
written in, and the product with its prices, options, weights and VAT.

Not copied, because it belongs to the original alone:

- its **address**, and its **place in the menu** (a copied page is out of the
  menu until the owner puts it in);
- its **translations**: the copy is in the main language, and is translated
  like any new page; copying them would give each a second address to name;
- its **title for search engines**, which would otherwise be the same on two
  pages (the site check warns of that); the copy's own title is used;
- an entry's **date** (the copy is dated the day it is made, as a new entry
  is), its **comments and conversation**, and its **author** (the copy is
  whoever made it);
- a product's **codes (SKU)**, on the product and on each variant, which name
  one product alone, and its **stock**, which the shop counts apart.

### d4. Who may duplicate

Whoever may make one: the owner and the editors duplicate pages and entries;
an author or a contributor duplicates the entries they see, and the copy is
theirs (ADR 0055). It is made in the admin by reading the original and saving
a new one, so the same rules as for a new page or entry apply, and no new
server route is added. An agent does the same through the API: read the page
or entry, then save it under a new address.

## Not done

- Sections, the site's own pages and templates are not duplicated: they are
  few, and each is named for its one place.
- Several pages duplicated at once.

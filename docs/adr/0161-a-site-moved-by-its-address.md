# ADR 0161 — A site moved from Wix, Squarespace or Shopify by its address

- **Status:** Accepted (David, 2026-12-23, through Elena: "ai acordul lui David pentru toate")
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: build what the competition has and we do
  not, and what goes past it. It was a proposal of the comparison
  (`uhlaka-private` #105).
- **Builds on:** ADR 0009 and ADR 0012 (the WordPress import and its screen),
  ADR 0027 (only public addresses are reached), ADR 0117 d7 (translations
  brought), ADR 0125 (players), ADR 0142 (redirects)

WordPress gives its owner a file with everything in it. Wix, Squarespace and
Shopify do not give the pages in any form another program reads: Webflow's own
guide for leaving Wix says there is no automated way, and tells the owner to
copy the words by hand and download the pictures one at a time. Yet every one
of those pages is public, and the owner of a small site has nothing to export
but an address. So the address is what we ask for.

## Decisions

### d1. The owner gives an address and says the site is theirs

Import has a second way in, "From the old site's address": one field, and a
box, "This site is mine, or its owner asked me to move it", without which the
server refuses. We cannot prove who owns a site before its domain moves, so
this is the owner's word, not a check. It is written in the activity log only
when something is imported. On the command line:
`uhlaka import site.db https://old.example --mine`.

It works for any public site that sends its words as HTML; Wix, Squarespace
and Shopify are the ones it knows by name (their pictures at full size, their
kinds of address, their shops).

### d2. What is read, and how politely

The home page, then the addresses in the site's sitemap, then links found on
the pages read, on the same host only: at most 500 pages, 5 MB each, two at a
time, for at most fifteen minutes. The program says who it is (`Uhlaka site
import`), follows `robots.txt`, and waits when the old site asks it to. Only
public addresses are reached, at every redirect, as for extensions (ADR 0027).
A site closed with a password, or one whose `robots.txt` lets no one in, is
refused in words that say what to change.

No script is run. A page that draws itself with scripts alone comes with its
title and is named.

### d3. The plan is shown before anything is written

Reading takes minutes, so it runs on the server and the screen says how many
pages it has read. It ends in the same plan as the WordPress import (pages,
posts, pictures, old addresses, what could not come) and nothing is written
until the owner presses Import. The plan is the one `runImport` already
carries out, so what holds there holds here: nothing in the site is replaced,
and pages come published. One thing is added: on a site that still holds only
the sample pages it was made with, the old site's home page takes the place of
the sample one, and its name and menu are ticked to come.

### d4. A page becomes blocks, not a picture of itself

As ADR 0009: words and meaning come, the look does not. The site's style is
its look here. The page's main heading, with the words, picture and buttons
right after it, is a hero; the rest is text, pictures, galleries, tables,
buttons, questions (from `<details>`) and players (ADR 0125). A contact form
becomes the site's own contact form, since the old one's fields and where it
sent them are not public. What most pages of a kind repeat inside their content
(a sidebar, a call at the end) stays only on the first page that has it, and
the owner is told to make it a section. A home page that is the blog's list
lists the posts here by itself. Columns are kept one under another. Header, menu and
footer are the site's here, so they are left out of the pages.

An article (by its structured data, or its address on these three services)
is a post, with its date, picture, categories and tags. The menu is read from
the home page's header. A page the old site says is a translation of another
(`hreflang`) comes as its translation.

### d5. Old addresses lead to the new ones

Each page whose address changes gets a redirect. A free address
(`…wixsite.com`, `….squarespace.com`, `….myshopify.com`) cannot be pointed
here, so it gets none and the owner is told.

### d6. Products are not read from pages

A price, a stock and a variant read off a page would be guesses, and a shop
must not sell by guesses. All three services export products as a file, and the import reads it (ADR 0158). The
plan says how many product pages it saw and left out.

## What this does not do

- The look, animations, and apps of the old service.
- What only its owner sees: drafts, members, orders, messages, bookings.
- Pictures used only as backgrounds in the old style sheet.
- Comments.
- Keep the two sites in step: it is a move, made once.

## Consequences

- `src/import/crawl.ts` reads the site; `src/import/oldpage.ts` reads one page
  and `src/import/oldsite.ts` makes the plan, both touching neither the network
  nor the database.
- `ContentContext`'s converter takes a tree as well as WordPress's markup.
- The plan is kept in the server's memory between reading and importing. No
  schema step.
- Tried on 2026-12-22 on one real site of each service, about fourteen pages
  each: www.wix.com, www.gentlemanstationer.com (Squarespace) and
  www.allbirds.com (Shopify). Their pages, posts and pictures' addresses were
  read; the pictures themselves were not fetched there.
- These services change their markup without notice. The reader leans on what
  is standard (headings, landmarks, sitemaps, structured data) and uses each
  service's own marks only to do better.

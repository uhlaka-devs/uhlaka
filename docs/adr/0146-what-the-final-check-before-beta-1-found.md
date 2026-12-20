# ADR 0146 — What the final check before beta 1 found: what a WordPress site expects is built, the rest left out with its reason

- **Status:** Accepted (David, 2026-12-18: "da. dar cu precizarea ca mai
  evaluam o data dupa ce implementam astea si decidem daca le facem si pe
  restul inainte de beta 1": yes, on condition that the rest is weighed
  again once these are built, d4)
- **Date:** 2026-12-18
- **Asked by:** David, 2026-12-18, thread "Find what is left to build": the
  final check of ADR 0131 d4 ("ai da de la mine"), then, of its three
  choices, "Ce așteaptă un site WordPress" (what a WordPress site expects)
- **Changes:** ADR 0131 d3 (what stays outside alpha: grows by the list in
  d3 here)
- **Builds on:** ADR 0131 (everything built before beta), ADR 0037 (anything
  WordPress does, with its plugins), ADR 0141 (what beta promises)

ADR 0131 d4 reads every accepted ADR's "Not yet" against `main` before
beta 1. The check (`uhlaka-private`, `decisions/final-check-2026-12-18.md`,
at 973735b) found three kinds of item: built later, with only the old ADR's
words left behind (now struck through); left out on purpose, with a reason
already given; and missing, about 45 pieces. Building all of them would hold
beta back for weeks, often for things nobody asked for and that WordPress
itself does not do. David chose the measure of ADR 0037: what WordPress and
its usual plugins (WooCommerce, WooCommerce Subscriptions and Bookings,
MailPoet, Polylang or WPML, Advanced Custom Fields) do is built before
beta 1; the rest is left out of the program, each with its reason, and may
come back as an extension or a decision of its own when someone asks.

## Decisions

### d1. Built later: the old words struck through

The items section 1 of the check lists are marked done in their ADRs, with
the record that built them. `docs/status.md` drops its stale rows (reviews,
"the site is served").

### d2. Built before beta 1

Each piece gets its own record when it is built, as before, and its guide.

**Content and the site**

1. An entry's address changed, its old one kept as a redirect (ADR 0036).
2. Entries behind a password, as pages are (ADR 0043).
3. The writer told by e-mail when their comment is approved (ADR 0040).
4. A different page for each category of a type, designed in Templates
   (ADR 0015).
5. The words on a type's own page in each language, and the AI's action for
   each language filling a type's text fields (ADR 0034, ADR 0054).
6. Captions for a video (a `.vtt` file in the library), a poster picture
   chosen for a video, and a playlist of videos or sounds (ADR 0046, 0047).
7. Social links as a part of the header; a picture behind a page that is
   not boxed; Japanese and Korean pages drawn with their own Noto (ADR 0085).

**The editor and the admin** (8 to 16: *built by ADR 0149*)

8. A file dropped onto the page uploaded there (ADR 0005).
9. A picture's location data removed by the server, whatever sent it
   (ADR 0005 d3).
10. A list of the site's pages, posts and categories when a link is typed,
    in the text and in the menu, and dragging menu items (ADR 0005, 0008).
11. The logo's size chosen (ADR 0005).
12. Undo for style changes (ADR 0004).
13. A post's or an entry's title typed on the page (ADR 0007).
14. A larger picture of a ready-made style before choosing it (ADR 0082).
15. A picture scaled to exact pixels; a picture edited or replaced through
    the public API and MCP (ADR 0127, 0144; ADR 0070's contract for AI).
16. A picture for the admin's people beside the site's own replies
    (ADR 0130).

**Import**

17. A WordPress category mapped onto a type the site has; the custom fields
    of Advanced Custom Fields turned into the type's fields (ADR 0016).
18. A WordPress gallery brought as a gallery block (ADR 0017).
19. A WooCommerce shop's products in other languages, from WPML or Polylang
    (ADR 0136), as posts already come (ADR 0117 d7).

**The shop and what sells through it**

20. A sale planned for later (from a day, until a day); backorders; a coupon
    limited to products or categories, to e-mail addresses, or giving free
    shipping (ADR 0136). Built: ADR 0151.
21. Subscriptions: a free trial, periods of a week, changing plan with what
    was paid counted, a coupon on renewals, and a screen of every
    subscription in the Shop (ADR 0112). Built: ADR 0151.
22. Bookings: stays by the night, a calendar for each person or room, a
    coupon on a booking, an iCal feed for the owner, and a visitor
    cancelling a paid booking within the owner's limit, refunded
    (ADR 0114).
23. Newsletter: issues in HTML with the site's look, lists a visitor
    chooses, and an issue sent at a chosen time (ADR 0115).
24. A form's sum in the shop's other currencies (ADR 0143). Built: ADR 0151.

**Other**

25. Invoices through SmartBill and FGO, beside Oblio (ADR 0081), unless
    `uhlaka-extensions` already has them. It has: `accounting-ro` 1.2.0
    and 1.2.1 (2026-12-07), an invoice and its storno made on FGO's test
    environment; nothing to build.
26. A Cloudflare column in the speed figures (ADR 0116). The bench:
    ADR 0147.

### d3. Left out of the program, with the reason

*Weighed again 2026-12-20 (d4):* bookings that repeat or take several
services, a price by day or season, text messages, a series of cart e-mails
and sums other than adding are built before beta 1 (ADR 0153); the rest
stays out.

Added to ADR 0131 d3. An extension may bring any of them; each comes back as
a record of its own if a site asks.

- Already left out on purpose by its record, confirmed: statistics that need
  a script or a cookie (ADR 0053); search in a static export (0042); links
  to an old address not rewritten (0036); a post's date as written (0039);
  only the translated places sent to the AI (0034); open and click tracking,
  imported subscribers, a mail service's own API (0115); "always load"
  remembered (0125); sections, the site's pages and templates not
  duplicated (0128); a firewall and malware scans (0133); VAT outside the EU
  (0134); loyalty, boxes, marketplaces, a public wishlist, a registry
  (0135); orders and customers not imported (0136); a form's least total,
  places that run out (0143); the editor's own screens (0068).
- **SVG in the library** (ADR 0005): WordPress refuses it too; an SVG can
  carry script.
- **Dragging blocks on a touch screen** (ADR 0005): the up and down buttons
  and the page's tree do it.
- **A sidebar's pictures sized for the sidebar** (ADR 0005): a browser takes
  a larger copy there, never a blurred one.
- **Renaming a token** (ADR 0004): tokens are the style's own; added and
  removed.
- **Pictures in a wide menu's columns, opening on hover; the width at which
  the menu folds** (ADR 0008): a plugin's in WordPress; hover is no use on a
  phone.
- **A sidebar for one page; the link check naming the layout** (ADR 0035): a
  page takes another layout; the page it names is where the link shows.
- **Search engine settings on the Search engines screen** (ADR 0082): where
  they sit, not what they do.
- **Palettes from an extension or saved for another site** (ADR 0083): the
  style's file carries them.
- **A file outside the library replaced everywhere** (ADR 0144): downloads,
  review and visitor pictures each have one place.
- **Several pages duplicated at once** (ADR 0128): a plugin's in WordPress.
- **A visitor's picture cut by hand; a picture checked by an extension**
  (ADR 0130).
- **Stemming and a search across languages** (ADR 0042): WordPress's own
  search has neither.
- **Merged table cells** (ADR 0047): WordPress's table block has none.
- **A static site exported again by the clock** (ADR 0039): publishing later
  needs the server, and the admin says so for a static site (ADR 0086).
- **A whole section behind a password** (ADR 0043): members' levels do it
  (ADR 0064).
- **The header arranged otherwise on a phone; a Call button on a wide
  screen** (ADR 0118): decided there.
- **Bookings with several services, that repeat, a deposit, SMS** (ADR 0114);
  **A/B tests** (ADR 0115); **a series of e-mails for a cart left behind**
  (ADR 0135); **sums other than adding** (ADR 0143): separate plugins in
  WordPress, an extension's here.

### d4. Weighed again, then beta 1

When d2 is built, the check of ADR 0131 d4 is run again, and the list of d3
is put before David once more: he decides then whether any of it is built
before beta 1 too (David, 2026-12-18). With nothing left that he wants
built, the translations of ADR 0137 come last and
`package.json` goes to `1.0.0-beta.1` (ADR 0141).

## Consequences

- Beta 1 waits for 26 pieces, most of them small; four are large (21, 22,
  23, and 17 with its fields).
- Every item left out has its reason written where the next agent will look,
  so ADR 0131 d1 still holds: nothing is "for after beta" without a reason
  David accepted.

# ADR 0126 — Reviews by those who bought, and products to download

- **Status:** Accepted (David, 2026-12-11: "da", to accepting it and merging)
- **Date:** 2026-12-11
- **Asked by:** David, 2026-12-08, thread "Check readiness for beta"
  ("acoperim acum tot … ce consideri tu ca ar mai trebui adaugat"): two of
  the features the check before beta found missing (ADR 0124), "product
  reviews (stars, 'bought it' only) and digital products (file sent after
  payment, a time-limited link)". The details below were proposed to him on
  2026-12-11 in the thread "Add product reviews and digital products".
- **Builds on:** ADR 0065 (the shop; its first record left "products to
  download, reviews" for later), ADR 0040 (comments, approved by the owner),
  ADR 0061 d3 (products for search engines), ADR 0100 (where files are kept),
  ADR 0051 (backups), ADR 0057 (the content file), ADR 0122 (invoices)

WooCommerce sells files ("downloadable products") and takes reviews, with
stars and a "verified owner" label, in its core. A Uhlaka shop could do
neither: every product was sent by post, and buyers had nowhere to say what
they thought of one. Both are basic to a shop that sells e-books, courses,
templates or music, and to any shop whose buyers decide by what others said.

## Decisions

### d1. Reviews, written only by those who bought and paid

A type that sells may take **reviews** ("Buyers may review its products", in
Content types), off until the owner turns it on, as comments are.

- **Who writes one:** only the buyer of an order that was **paid** (by
  transfer, by an extension's way, or, paid on delivery, once it is
  completed) and is not cancelled or refunded. The order's page, which only
  its buyer has the link to (ADR 0065 d4), offers a form under each of its
  products of such a type; "My account" leads to the same page. No account is
  needed, and nothing a visitor types elsewhere makes one.
- **What it holds:** 1 to 5 stars, words if the buyer wants (at most 3,000
  characters), and the name it is shown under (the buyer's first name to
  start with). One review a product an order: written again, it is the same
  review, changed.
- **The owner approves it** before it is shown, in a **Reviews** screen of
  the Shop group (beside Orders and Coupons, for whoever handles the orders),
  those waiting first: approve and show, hide again, answer once in the
  shop's words, or delete. A review its buyer changes waits again and leaves
  the page until it is approved. The admin bar's count of the shop's work
  includes the reviews waiting.
- **On the product's page:** the average of the stars and how many reviews
  beside the price (leading to them), then the newest fifty, each with its
  stars, words, name, "Bought it", day and the shop's answer. Pages are
  built once (ADR 0044): a review approved, hidden or deleted builds that
  product's page again, and only that one.
- **For search engines:** the product's data says `aggregateRating` and its
  ten newest `review`s, only of what is shown.

No points, no votes on reviews, no pictures in a review, and no e-mail that
asks for one: later, if asked for.

### d2. A product gives files

A product, or one combination of it, may give its buyers **files** (at most
ten): an e-book, a ZIP of templates, an album. They are uploaded in the
product's editor, **to the shop, never to the library**: kept where the
library's files are (a folder, an S3 storage, or R2 on Cloudflare, ADR
0100), named by the hash of their bytes as the library's are, but listed in
the shop's own table, so no page shows them and no address of the site
serves them. The kinds and sizes are the library's (a document up to 25 MB,
sound 50 MB, a video 100 MB); a longer course belongs on a video service.

On an S3 storage with a public address, a file is in the bucket under a name
nobody can guess without having the file; the bucket's listing must stay
off, as it is by default. Files no product names any longer are kept (a
buyer's link may still lead to one): cleaning them is left for later.

### d3. A product that is not sent

A product is marked **"Nothing is sent: it is downloaded or used"**. A cart
of such products only shows no way to deliver; checkout asks no address
(the country and a company's details are still asked, for the invoice) and
offers no payment on delivery; the order has no delivery. A cart that mixes
them with things sent asks everything, as before. An order of products not
sent only is **completed** as soon as it is paid.

### d4. Links that end

When an order becomes paid, its buyer gets **a link to each file** its
products give (each file once), and an e-mail with them ("Files to
download", a template of Settings → E-mail with `{files}`); the order's page
lists them too. Before it is paid, the page says the files come then.

A link works **30 days from payment and 5 downloads of each file**, which the
owner changes in Settings → Shop (1–365 days, 1–100 downloads). Each
download is counted in one statement, so two at once never both take the
last; HEAD is not counted. The file is sent to keep, under the name the
owner gave it, never cached. A link ends with its order when it is cancelled
or refunded. From the order in the Orders screen, the owner **gives new
links**: from the files the products give now, for a new period, sent to the
buyer; the old links stop.

### d5. The right to withdraw

In the European Union a buyer may withdraw from a purchase for 14 days, but
not from digital content they asked to receive at once and agreed to lose
that right for (Directive 2011/83/EU, art. 16(m)). A cart with files asks,
at checkout, a required box: "I ask to get the files now, and I understand
that I lose the right to withdraw from buying them once I can download
them". The order keeps when it was ticked, and the Orders screen shows it.

VAT stays as the shop's rates say (ADR 0065 d5). The EU's One-Stop Shop
(the buyer's country's VAT on digital services sold to consumers in other
member states) is not done: the guide says so; it is for later.

### d6. Kept with the site

The files, the buyers' links and the reviews are tables of the shop
(`shop_files`, `shop_downloads`, `shop_reviews`), made when the shop is
turned on, and in **backups**, the files with their bytes as the library's
are (ADR 0100 d6). Moving the library's files to another place moves them
too. The **content file**'s `shop` part carries the files (in base64) with
the whole site, brought only into a shop that is on; a product's `files`
name them. The reviews stay in the backups only, for now.

## How it was built

One pull request in `uhlaka` with its guide in `uhlaka-website`:
`ProductFile`, `delivered` and the settings' `downloads` in
`src/core/shop.ts`; the type's `reviews`; the three tables in
`src/parts/shop/schema.ts`; `Store.addShopFile` and `shopFileBlob`; the
checkout, the order's page (`/_/order/<secret>/download/<id>`,
`/_/order/<secret>/review`), `grant`, the Reviews and files calls
(`/api/shop/reviews`, `/api/shop/files`, `/api/shop/downloads`) in
`src/parts/shop/shop.ts`; `ProductReviews.svelte` and the stars in
`Buy.svelte`; the admin's `ShopReviews.svelte`, the files in
`ProductForm.svelte`, the links in `Orders.svelte`. Tests:
`test/shop-digital.test.ts`.

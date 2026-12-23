# ADR 0158 — Products from a CSV file, and prices and stock changed for many at once

- **Status:** Accepted (David, 2026-12-23, passed on by Elena: "ai acordul lui David pentru toate")
- **Date:** 2026-12-22
- **Asked by:** Elena, 2026-12-22: build what leaves Uhlaka behind its
  competition (the comparison of 2026-12-22 in `uhlaka-private`, item 6)
- **Builds on:** ADR 0009 (an import shows its plan first and replaces
  nothing), ADR 0012 (the Import screen), ADR 0065 (the shop), ADR 0136 (a
  WooCommerce shop imported), ADR 0151 (planned sales, backorders)
- **Changes:** ADR 0136 d5, only for a CSV and only when the owner ticks it:
  the prices or the stock of products already here

Only WordPress, WooCommerce and Uhlaka's own content file could bring
products. A shop leaving Shopify, or one whose products are in a
spreadsheet, typed them by hand; a price list of 300 products was changed
one product at a time.

## Decisions

### d1. One file, on the Import screen

**Import** takes a `.csv` beside the files it takes now. As with those, it is
read first, nothing is written, and the owner sees how many products are new,
how many the shop has already, and what could not be read, line by line.

Three kinds are read, told by their columns' names:

- **Uhlaka's own**: what "Download the products (CSV)" writes (d4), and what
  a spreadsheet made by hand can look like. Only a **name** column is needed
  for new products; `price`, `sale price`, `code`, `stock`, `weight (kg)`,
  `VAT`, `categories`, `tags`, `pictures`, `option 1` and `value 1` (to 3)
  and the rest are read when they are there.
- **Shopify's export**, with its column names of today and its older ones: a
  row for each variant, the "compare-at" price as the price and the price as
  the sale one, tags, type, pictures, stock, weight, drafts, SEO title and
  description. Its old addresses (`/products/…`) lead to the new ones.
- **Wix's and Squarespace's exports**, by the columns their help pages name:
  Wix's of today and the one before (a variant's price as what it adds, one
  discount for the product), Squarespace's (a sale only when it is on).
  Wix's file does not hold a product's address, so it is made from the name,
  as Wix makes it. Their old addresses (`/product-page/…`, `/<store
  page>/p/…`) lead to the new ones. ADR 0161 (Proposed) moves the rest of
  such a site by its address and leaves the products to this file.

Separators may be commas, semicolons or tabs. Columns not read are named.
WooCommerce's CSV stays unread (ADR 0136 d1): the screen says to use the
WordPress export file, which holds more.

### d2. New products

They are written as ADR 0136 writes WooCommerce's: into the type that sells
(the shop is turned on if it was off), with the same questions (currency,
prices with or without VAT, unit of weight), the same limits on options, and
their pictures copied. A product is published unless the file says draft or
it has no price that can be read; one that breaks a rule of its type stays a
draft. A sum that can be read two ways (`1.299`) is not guessed: the line is
named and the product has no price.

### d3. Products already in the shop

A product is the same one when its **address** is the same, or else its
**code (SKU)**, its own or a combination's. By default it is left as it is
(ADR 0009 d9). The owner may tick, each apart and off at first:

- **Change their prices to the file's**: price, sale price and the sale's
  days. An empty price changes nothing; an empty sale price, in a file that
  has the column, ends the sale.
- **Change their stock to the file's.** The number in the file replaces what
  is left now, so the screen says to download the list just before. An empty
  cell changes nothing. Buyers waiting for a product are told as when the
  owner types the stock.

Names, words, pictures and options of a product already here are never
changed by a file. A product whose draft waits with other changes takes the
new price in the draft only, and is named: publishing it would publish
those changes too. A file with only a code and a price or stock (a
supplier's list) is enough for this; codes the shop does not have are named.

### d4. The list taken out

The list of a type that sells offers **Download the products (CSV)**, for
the owner and the editors: one row for each product, or for each of its
combinations, with the columns of d1. It is the file to change in a
spreadsheet and bring back, and the example to fill for a new shop. A cell
that a spreadsheet could run as a formula is written as text, as in the
orders' file, and read back as it was.

### d5. The command line

`uhlaka import site.db products.csv` does the same, with `--currency=`,
`--prices=without`, `--weight=`, `--no-images`, and `--update=prices,stock`
for d3.

## Left out

- A table in the admin to change many prices at once: the file does it, with
  a spreadsheet's own sums. Later, if asked.
- Choosing by hand which column is which: names that are not known are said.
- Prices in other currencies (ADR 0134), files to download, gift cards:
  set on each product; Shopify's gift cards are named and left out.
- Orders and customers, as ADR 0136 d4.

# ADR 0165 — Products offered to Google Shopping

- **Status:** Proposed (asked for by Elena, 2026-12-23; waits for David's agreement)
- **Date:** 2026-12-23
- **Asked by:** Elena, 2026-12-23, after the competition analysis of 2026-12-22
- **Builds on:** ADR 0065 (the shop), ADR 0134 (currencies, zones), ADR 0151 d1
  and d2 (planned sales, backorders), ADR 0061 d3 (what a page says of a product)

A shop is found on Google Shopping only when Google Merchant Center knows its
products. WordPress shops do it with a plugin that writes a product feed. Google
reads such a feed by itself, at the hours the owner chooses there, from an
address on the site. No key, no account and no service of ours is needed.

## Decisions

### d1. One file for each language, in the program

With **Settings → Shop → Google Shopping** on (off at first), the site has
`/google-products.xml`, and `/<language>/google-products.xml` for each other
language: RSS 2.0 with Google's `g:` attributes. It is a file of the built site,
like the sitemap, so it says exactly what the pages say and is made again when
they are: when a product is published, when one sells out or comes back, when a
planned sale starts or ends.

It is in the program and not an extension: it holds no key and talks to no
service (ADR 0076 d6), and it needs the shop's prices, stock and zones.

Prices are in the currency the page shows a new visitor in that language
(`buyerCurrency`), because Google refuses a product whose page shows another
price. The product data in the page itself (JSON-LD) says that currency too; it
said the main one until now, whatever the page showed.

### d2. What is in it

One item a product, or one a combination of its options, grouped:

- **`id`**: `<type>/<slug>`, with a short code for a combination. Not the SKU,
  which may be missing, repeated or changed: Google forgets what it knows of a
  product whose id changes.
- **title, description, link, pictures** (the cover, then up to ten more from
  its picture fields and galleries). A combination's title ends with its values, and its
  link carries `?variant=`, which the page's script chooses in the Buy part.
- **price, sale price**, with its dates when the sale has both.
- **availability**: in stock, out of stock, or on backorder.
- **delivery**: the shop's own ways that send, for each country its zones list,
  or for the shop's country when there are no zones, at the price this product
  alone would pay. Google asks for it in Romania and most of the EU. A courier's
  price asked at checkout (an extension) is not known beforehand: such a shop
  sets its delivery cost in Merchant Center, and the settings say so.
- **weight, category** (the site's own, as `product_type`), and **size, colour
  and material** when an option is named so in a language Uhlaka knows.

### d3. Three new facts about a product

- **Barcode (GTIN)**, on the product and on each combination: 8, 12, 13 or 14
  digits whose check digit is right; anything else is not kept.
- **Brand**. Left empty, the type's field that means the brand is used.
- **Condition**: new unless the owner says used or refurbished.

All three are said in the page's product data too. A product with neither
barcode nor brand is sent as having no identifiers (`identifier_exists: no`),
which is right for what a shop makes itself. The barcode's hint asks for it when
the package has one.

Barcodes and brands come with the products from a CSV file (Shopify's `Variant
Barcode` and `Vendor` too, ADR 0158) and barcodes from WooCommerce, and are in
the CSV file the shop gives.

### d4. What is left out, and said

Left out: a product without a price or a picture, a gift card, a subscription, one
that is not sent (downloads, services, bookings), one behind a password, for
members or hidden from search engines, and one the owner ticks **Keep out of
Google Shopping**. Settings → Shop lists each with its reason, beside the
addresses to give Google and the steps to take there.

## What this does not do

- It does not make the Merchant Center account, prove the site is the owner's,
  or bring back what Google refused: that is seen in Merchant Center.
- No unit prices (per kilogram or litre), energy labels or Google's own category
  numbers, which Google picks by itself.
- No availability date for backorders, because the shop keeps none; Google may
  warn about it.
- Nothing in a static export, which has no shop.
- No AI shopping protocols and no feed for other services (Facebook, price
  comparison sites). Many read this same format; each would be a later step.

## Sources

Google Merchant Center Help, read 2026-12-23: the
[product data specification](https://support.google.com/merchants/answer/7052112),
the [2026 changes](https://support.google.com/merchants/answer/16989427),
[RSS 2.0](https://support.google.com/merchants/answer/14987622) and
[shipping](https://support.google.com/merchants/answer/6324484).

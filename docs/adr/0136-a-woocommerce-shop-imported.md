# ADR 0136 — A WooCommerce shop imported

- **Status:** Accepted (David, 2026-12-16: option A, reviews and coupons come too). Step 6 of ADR 0131.
- **Date:** 2026-12-16
- **Builds on:** ADR 0009 (importing a WordPress site), ADR 0012 (import from
  the admin), ADR 0065 (the shop), ADR 0126 (reviews, products to
  download), ADR 0131 (everything built before beta), ADR 0134 (currencies)
- **Closes:** what ADR 0065 left out ("importing products from WooCommerce")

Most WordPress sites that sell, sell with WooCommerce. The WordPress import
(ADR 0009) brings their pages and posts but leaves the products behind,
counted among "kinds of entry a plugin added": the part of the site where
moving is hardest is the part left to do by hand.

## Decisions

### d1. The source is the same export file

WooCommerce keeps its products, their variations, coupons and reviews as
WordPress posts and comments, so **Tools → Export → All content** already
carries them: `product` and `product_variation` items with their meta
(`_regular_price`, `_sale_price`, `_sku`, `_manage_stock`, `_stock`,
`_stock_status`, `_weight`, `_tax_class`, `_product_attributes`,
`_product_image_gallery`, `_downloadable`, `_virtual`), the taxonomies
`product_cat`, `product_tag`, `product_type` and the attributes `pa_*`,
`shop_coupon` items, and reviews as comments with a `rating`. One file, no
plugin, no API keys, the pages and the shop together.

WooCommerce's own CSV of products is not read: it holds nothing the export
file lacks, and a second format is a second thing to keep working.

### d2. What comes over

- **Products** into the site's type that sells (ADR 0065 d1): when the shop
  is off it is turned on, and "Products" is made as it is then. Title, text,
  short description (the excerpt), address, the main picture and the gallery
  (a block of pictures at the top of the text), published or a draft as they
  were.
- **Price and sale price, code (SKU), weight, VAT rate, stock** (counted
  when WooCommerce managed it; a product "out of stock" without a count
  becomes counted at 0).
- **Variable products**: their attributes become options (at most three,
  twenty values each, one hundred combinations, ADR 0065 d2); each variation
  its price, sale price, code, weight and stock. A product past those limits
  comes as a draft, with its first three options, and is named in the report.
- **Categories and tags** of products become the type's categories and tags.
- **Virtual and downloadable** products are not delivered (ADR 0126 d3).
  Their files are not copied (WooCommerce keeps them behind its own
  protection, ADR 0009 d5): each product is named, for the owner to add the
  files again.
- **Reviews** (question 1), shown on the product as approved, without an
  order behind them, and marked as brought from the old shop.
- **Coupons**: code, percentage or sum, end date, uses and used, smallest
  order. What a coupon here cannot do (limited to products or e-mails, free
  shipping, excluding sale items) is named in the report; such a coupon is
  still brought, as the old shop had it otherwise.
- **Old addresses** (`/product/<slug>/`, `/product-category/<slug>/`,
  `/shop/`) lead to the new ones (ADR 0009 d7).

### d3. What the file does not say is asked on the screen

The export does not carry WooCommerce's settings, so the import screen asks,
only when the file has products:

- **the currency** the prices are in (the shop's main currency by default);
  a shop with no products yet takes it as its main currency; a shop that
  already sells in another one refuses the products, with that reason;
- **whether the prices were entered with VAT** (WooCommerce lets either;
  Uhlaka keeps them with VAT, ADR 0065 d5): without, each price is raised by
  its product's rate and rounded to the smallest unit;
- **the unit weights were in** (kg, g, lb, oz; kg by default).

WooCommerce's tax classes map to the site's rates: *standard* to the first,
*reduced-rate* to the second, *zero-rate* to 0, any other class to the first,
named in the report. A product "not taxable" gets 0.

### d4. What does not come over, and why (question 1)

- **Orders** and **customers**: with WooCommerce's storage of orders on by
  default since 8.2 they are not in the export file at all, passwords never
  could be, and they are personal data the owner moves by their own choice.
  The report says to keep a CSV of orders from the old shop.
- **Grouped and external (affiliate) products**: no such product here.
  Grouped ones come as an ordinary entry whose text links its products;
  external ones as an entry with a button to the other site, not sold here.
- **Subscriptions, bookings, memberships** from WooCommerce's extensions:
  counted and named.

### d5. An import replaces nothing

As ADR 0009 d9: a product whose address is taken is left as it is and named.
Running the import again brings what is missing and touches no stock.
(ADR 0158, Proposed: from a CSV, and only when the owner ticks it, the prices
or the stock of products already here are changed.)

## Asked of David

1. **What else comes with the products?** David chose A (2026-12-16).
   - **A (recommended):** products, variants, stock, categories and tags,
     pictures, **reviews and coupons**; not orders and customers.
   - B: also customers as visitor accounts (each sets a new password by
     e-mail) and old orders as a read-only history, when the file has them
     (rarely, d4).
   - C: only products, variants, stock, categories and tags.

## How it is built

- `src/import/woo.ts` reads the shop out of the items `wxr.ts` already
  parses (`planShop`), into `plan.shop`: products with their shop data
  before VAT, stock by combination, reviews and coupons, and the notes.
  `src/import/php.ts` reads PHP's `serialize()` (attributes, a grouped
  product's children, a coupon's lists): values only, an object refused.
- A file is WooCommerce's when it has variations, coupons, or products with
  `product_type` or a price; another plugin's `product` stays an ordinary
  kind of entry (ADR 0009 d10). The shop's own kinds are never offered as
  content types.
- WooCommerce's cart, checkout, account and shop pages are not brought:
  their old addresses lead to `/_/cart`, `/_/checkout`, `/_/account` and the
  products' list. `/product/<slug>/`, `/product-category/<slug>/` and
  `/product-tag/<slug>/` lead to the product and the type's lists.
- A variable product's combinations each take the first variation that
  matches, "any" matching every value. A combination no variation sells,
  or one turned off, is counted at 0; when any is, those WooCommerce did not
  count get 999, and the report says so. Stock counted once for the whole
  product gives each combination the whole number, said too.
- `runImport` asks a `ShopImporter` (`src/parts/shop/importer.ts`, given by
  the server and the command line) to turn the shop on with the type that
  sells (`productsTypeFor` in `gate.ts`, the one turning it on makes), then
  writes each product with its VAT rate (*standard* the first of the
  site's rates, *reduced-rate* the second, *zero-rate* and not taxable 0),
  its prices raised by it when they were without VAT, its stock, the
  coupons whose code is free, and the reviews, shown, with `order_id`
  `woo:<product>:<comment>`, so a second import brings none twice. The
  Reviews screen says "Brought from the old shop" for them.
- The import screen offers the shop, ticked, with the three questions; the
  command line takes `--no-shop`, `--currency=`, `--prices=without`,
  `--weight=`. Tests: `test/import-woo.test.ts`, on
  `test/fixtures/woocommerce.xml`.

## Not done here

- Orders and customers (d4), by David's choice.
- ~~Products in another language (WPML, Polylang): only the main language's
  come, and the others are named.~~ Done in ADR 0150 d4.
- ~~A sale planned for later, backorders, and a coupon's limits to products,
  e-mails or free shipping: named, since the shop here has none of them.~~
  Brought since ADR 0151 d8.

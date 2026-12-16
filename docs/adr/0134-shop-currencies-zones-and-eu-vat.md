# ADR 0134 — The shop in more than one currency, shipping by zone, and EU VAT by the buyer's country

- **Status:** Accepted (David, 2026-12-15: option A to all four questions). Step 4 of ADR 0131.
- **Date:** 2026-12-15
- **Builds on:** ADR 0065 (the shop: d5 one currency, prices with VAT;
  d6 delivery), ADR 0122 (invoices made by Uhlaka, EN 16931 and UBL),
  ADR 0131 (everything built before beta)
- **Revisits:** ADR 0065 d5 and d6

A shop today sells in one currency, charges one set of VAT rates (the
site's country's) and delivers by methods with one price. A shop that sells
across the EU must charge the buyer's country's VAT once its sales to other
EU countries pass 10,000 EUR a year (the One-Stop Shop, OSS), and often
wants to show prices in the buyer's currency and to charge delivery by
country.

## Decided

David chose A to every question below (2026-12-15): fixed prices per
currency filled by conversion, ECB rates plus BNR for RON, VIES checked at
checkout, and any ISO 4217 currency.

- **d1. Currencies.** The shop has a main currency and may add others.
  Each product's price is kept in the main currency.
  - **Option A (recommended): fixed prices per currency, filled in by
    conversion.** When a currency is added, every price gets a value in it,
    converted once and rounded the way the owner chooses (to .99, to a whole
    unit, none); the owner may change any of them, and they stay as written.
    Prices never move by themselves; invoices and orders are in the currency
    the buyer paid in.
  - Option B: always converted at today's rate, nothing kept per currency.
    Less to keep, but a price changes daily and a page cached at one rate
    shows another at checkout.
- **d2. Where rates come from:** the European Central Bank's daily rates
  (public, no key), read once a day by the site's clock, used only to fill
  prices (A) or to convert (B). Romania's BNR rate is offered for RON, since
  Romanian invoices in another currency name BNR's rate.
- **d3. Which currency a buyer sees:** the one of their language's country
  if the shop sells in it, otherwise the main one; a switcher beside the
  language switcher, remembered in a cookie (no tracking, no address lookup).
- **d4. Shipping by zone.** A zone is a list of countries (Romania; the EU;
  the rest of the world). Each delivery method has a price per zone and may
  be offered only in some; the cart asks the country first. A country in no
  zone cannot be shipped to, and the cart says so.
- **d5. EU VAT by the buyer's country (OSS).** A setting "I am registered
  for OSS": then a buyer in another EU country is charged that country's
  rate, from a table the program carries (standard and reduced rates, kept
  current with each release), mapped by each product's rate category
  (standard, reduced, super-reduced, zero). A business buyer with a valid
  EU VAT number is charged no VAT (reverse charge), checked once against
  the EU's VIES service at checkout.
- **d6. Invoices (ADR 0122):** an OSS invoice shows the buyer's country's
  rate and the words EN 16931 asks for; a reverse-charge invoice says
  "Reverse charge" and both VAT numbers; one in another currency gives the
  rate and the VAT total in the main currency too, as Romanian law asks.
  `invoiceDoc` and the UBL carry each.

## Questions for David

1. **d1:** fixed prices per currency, filled by conversion (A, recommended), or always converted (B).
2. **d2:** ECB rates, plus BNR for RON (A, recommended), or only ECB (B).
3. **d5:** checking a business buyer's VAT number with VIES at checkout (A, recommended; it is a call to an EU service), or only its form (B).
4. **Which currencies to offer first:** any of ISO 4217 (A, recommended), or a short list (EUR, RON, USD, GBP, HUF, PLN, CZK, BGN, CHF) (B).

## How it is being built

- **d1, currencies.** `ShopSettings.currencies` (at most 10): each a code
  of ISO 4217, a `rate` (how much of it one unit of the main currency,
  `site.business.currency`, is), a `rounding` (`none`, `whole`, `99`) and
  where the rate came from (`ecb`, `bnr`, `typed`, with its day). The rate
  is frozen when the currency is added and changes only when the owner
  presses "Use today's rate" or types one. Products are not rewritten: a
  price in another currency is the owner's own (`product.prices[code]`, and
  a combination's `variants[key].prices[code]`; a combination without a
  price of its own takes the product's) or the main price converted at the
  frozen rate and rounded (`priceIn`, `convert` in `src/core/currency.ts`).
  A currency without minor units (the yen) is always whole. Delivery, a
  coupon's sum and its smallest order are converted to the cent; an
  extension's ways to deliver are asked in the main currency and their
  prices converted. An order keeps its `currency` and `exchange` (the main
  currency and the frozen rate); a renewal stays in its currency while the
  shop sells in it. Payment extensions are told the order's currency.
- **d2, rates.** `src/parts/shop/rates.ts` reads the ECB's
  `eurofxref-daily.xml` and BNR's `nbrfxrates.xml` into `meta`
  (`shop:rates`), from the clock about once a day while the shop sells in
  another currency, and when the owner opens Settings → Shop
  (`GET /api/shop/rates`, which also gives today's rate to each currency).
  A bank that does not answer keeps its last rates; a failure is tried again
  an hour later. `rateBetween` takes BNR's when either currency is the leu
  and BNR lists the other, else the ECB's through the euro.
- **d3, the buyer's currency.** `buyerCurrency`: the cookie `uhlaka_currency`
  while the shop sells in it, else the currency of the language's country
  (`languageCurrency`: a small map, a region in the language's code first;
  Bulgaria in euro; English names none), else the main one. A built page
  draws each price in every currency (`data-currency`, the language's
  shown, the others `hidden`; a combination's words in `data-money`), and
  the site's script shows the cookie's, so the page and the HTML cache stay
  one per language. The switcher (`.site-currencies`, beside the languages)
  links to `/_/currency?c=EUR`, which keeps the cookie and goes back to the
  page. The cart, checkout and the order are drawn in the buyer's currency;
  a change of currency during checkout shows the new total first, as any
  change does.
- **d6, invoices in another currency.** When an order's currency is not the
  seller's (the main one), the invoice keeps `taxCurrency`: the main
  currency, today's rate when it is made (BNR's for the leu, else the
  ECB's; the frozen rate inverted when neither lists it), whose and of which
  day, and the VAT total in it. The PDF says the rate and that VAT; the UBL
  carries `TaxCurrencyCode` and a second `TaxTotal` with only the amount
  (BT-6, BT-111, BR-53). A credit note takes the rate of the invoice it
  cancels.
- **d4, shipping zones.** `ShopSettings.zones` (at most 10), each a name, a
  list of countries and `rest` for every other country (one zone at most).
  A way that sends keeps its prices by zone in `zones`; a zone left out is
  not offered that way, and a way with no zone prices sends everywhere at
  its one price, so a shop that adds zones keeps working. A way picked up
  is offered whatever the country. `methodsTo` and `deliversTo` in
  `src/core/shop.ts` decide; the cart keeps the country with its lines.
  The ways an extension offers are asked as before, without the country.
- **d5, EU VAT.** Two settings, not one: `oss` ("I am registered for
  OSS") and `reverse` (business buyers of other member states pay no VAT),
  since reverse charge applies whether or not the seller uses OSS. The table
  is `EU_VAT` in `src/core/euvat.ts`, checked on the day it names
  (`EU_VAT_AS_OF`). A product's category is read from its rate in the
  seller's country (`rateKind`: standard, the n-th reduced, super-reduced,
  zero) and charged as the same kind there (`rateThere`); delivery takes the
  buyer's standard rate. Under OSS the price with VAT stays as written and
  only the VAT inside it changes, so a cached page and the cart agree.
  Under reverse charge each price loses the VAT it held; the checkout shows
  the new total and the buyer confirms it. VIES is asked only when the order
  is sent (`src/parts/shop/vies.ts`, the number alone, 6 seconds at most,
  an answer kept a day or an hour); one that does not answer leaves the VAT
  charged. The order keeps `tax` (`rule`, `country`, `number`, `checked`).
- **d6, invoices.** OSS: the buyer's rates and a sentence naming OSS.
  Reverse charge: both VAT numbers; category `K` (intra-Community supply,
  `VATEX-EU-IC`, with the delivery's country and day, BR-IC-11 and 12) when
  something is sent, `AE` (`VATEX-EU-AE`) otherwise, each with the article
  of Directive 2006/112/EC on the PDF.

## Not done here

- Gift cards, partial refunds, abandoned carts and the rest of ADR 0131
  step 5: ADR 0135.
- VAT outside the EU (UK, Switzerland, US sales tax): an extension's.

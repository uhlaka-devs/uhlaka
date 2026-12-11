# ADR 0122 — Invoices made by Uhlaka itself, in the European format, sent anywhere

- **Status:** Accepted (David, 2026-12-07: "ai da-ul meu. si referitor la
  pasul mic, facem cum propui tu", to the recommendations below; the
  direction agreed the same day: "referitor la facturare, da, facem cum propui tu acum")
- **Date:** 2026-12-07
- **Changes:** ADR 0081 (its opening, "Uhlaka makes no invoice itself", and
  its "Not decided here": the buyer's country, sending without an app)
- **Builds on:** ADR 0065 (the shop), ADR 0081 (invoices asked by the shop),
  ADR 0102 (signed webhooks), ADR 0112 (subscriptions), ADR 0114 (bookings)

ADR 0081 made invoices depend on the owner's invoicing app, reached through
an extension for the owner's country. Only Romania has one
(`accounting-ro`: Oblio, SmartBill, FGO). A shop anywhere else gets no invoice
at all until someone writes an extension for its country and its app. Uhlaka
is international: that is backwards.

There is no single invoicing API in the world. But there is one invoice
format that most of it is converging on: **EN 16931**, the European standard
for an electronic invoice, written as **UBL 2.1**. It is what Peppol carries
(Peppol BIS Billing 3.0), what Romania's e-Factura takes (as CIUS-RO), what
Belgium has required between companies since 2026, what Germany's XRechnung
is, and what the EU's "VAT in the Digital Age" package makes the base for
invoices between EU companies from 2030. Outside Europe, Peppol is used in
Australia, New Zealand, Singapore and Japan. Countries with a format of their
own (Italy's FatturaPA, Poland's KSeF) take the same data in another shape.

So the program makes the invoice itself, in that format, and the country or
the app becomes an optional last step.

## Decisions

### d1. Three ways an order gets its invoice

Settings → Shop → **Invoices** keeps ADR 0081's "when" (off, by themselves,
only by the button) and adds **who makes them**:

1. **Uhlaka makes them** (new, the default when invoices are turned on):
   the site numbers the invoice, keeps it, gives the buyer its PDF, and makes
   its UBL file.
2. **Your invoicing app makes them**: as today (ADR 0081), through an
   extension that answers `invoice.make`; offered only when one is on.
3. Off.

**Recommendation: as above.** An owner with no app gets correct invoices
on the first day; an owner who already keeps the books in SmartBill or
QuickBooks keeps doing so and does not get two numberings.

### d2. What an invoice made by Uhlaka is

An invoice is made from the order as it was paid, and never changes after:

- **The seller**: the legal name, address and country, the VAT number (or
  "not registered for VAT"), the company's registration number, the bank
  account, and the words the law asks for in the owner's country (one free
  text, printed at the foot). These are new fields in Settings → Shop →
  Invoices, filled once; invoices cannot be turned on while the name, address
  and country are missing.
- **The buyer**: the person, or the company with its VAT number and
  registration number (already asked at checkout), and now **the country**
  (d6).
- **The lines** as bought, delivery as a line, a coupon as a discount, the
  VAT by rate (the subtotals EN 16931 asks for), the totals, the currency, the
  day it was issued, the day it is due, how it was paid and whether it was.
- **Its series and number** (d3).

It is kept as three things, together: the data (a row of `shop_invoices`,
with `maker = 'uhlaka'`), the **PDF** (drawn by the program, in the site's
language, with the site's logo), and the **UBL 2.1 XML** (EN 16931, the
Peppol BIS Billing 3.0 rules). The buyer sees the PDF on the order's page,
as today; the owner downloads either from the order.

**Recommendation:** PDF and UBL, both always. Factur-X / ZUGFeRD (the same
data inside a PDF, asked for in France and Germany) is left to an
extension, since it needs PDF/A-3 and the other XML syntax (CII).

**How the PDF is drawn.** The program draws no PDF today, and adds no
dependency without a decision. Three ways: (a) a small PDF writer of the
program's own, which places text, lines and the logo and embeds one typeface
the program ships (so ă, ș, ł, ß and the rest print right), about the size of
the backup's sealing code; (b) a PDF library as a new dependency; (c) no PDF,
only a page of the invoice that the buyer prints or saves as PDF.
**Recommendation: (a).** An invoice is a simple page, a PDF is what buyers
and accountants expect to receive, and (a) works the same on a server and on
Cloudflare. The UBL file, not the PDF, is the invoice that machines read.

### d3. Numbering: one series, no gaps, never reused

Invoices carry a series (letters, `UH`, set by the owner) and a number that
goes up by one with no gap, given inside the same transaction that writes the
invoice, so two processes never take the same number (the Cloudflare build
included: D1 runs it as one statement). Credit notes take the same series by
default, or one of their own.

The owner sets the series and **the next number** once, before the first
invoice, so a shop that comes from another app goes on from its last number.
After the first invoice, the series can change (a new year, a new series), but
a number is never given twice in a series and never goes back.

**Recommendation:** as above, one series for the site. More than one (for
each shop, each country) waits for someone to ask.

### d4. An invoice is never deleted or changed: a credit note corrects it

An order refunded gets a **credit note** (UBL `CreditNote`, type 381) that
names the invoice it cancels, as ADR 0081's storno does. An invoice stays
when its order, its buyer's account or a product is removed: the law keeps
them for years (ten in Romania). They are in backups, and the export of the
shop adds them, as a CSV and the files.

Partial refunds are not in the shop yet; when they come, a credit note for
part of an invoice comes with them.

### d5. Sending it on: a webhook for anyone, an extension for a country

When Uhlaka makes an invoice or a credit note, the site says so in two ways:

1. **Webhooks** (ADR 0102) get two new events, `invoice.made` and
   `invoice.cancelled`, carrying the invoice's data, a link to its PDF and its
   UBL XML (in the body, base64). An owner points them at Zapier, Make, n8n, a
   Peppol access point, their accountant's system, or a script of their own,
   without any code in Uhlaka. Signed, sent again until taken, as ADR 0102
   says.
2. **Extensions** get the same, as an event they hear (`invoice.made`, ADR
   0041), and may answer with where they sent it and what came back (for
   example, the upload index ANAF gives), shown on the order. This is how a
   country's tax system is reached: an extension for Romania that uploads it
   to e-Factura (SPV), one that sends it over Peppol through an access
   point, one for Italy's SdI.

The program itself sends nothing to any tax authority. Each of them needs a
certificate or an account of the owner, and rules that change: that belongs
in an extension that can be updated on its own.

**Recommendation:** both, in the first piece of work: the webhook events in
the program, and the event for extensions.

### d6. The buyer's country, asked at checkout

The order gains `buyer.country` (two letters), chosen at checkout from a
list that starts with the site's own country (Settings → Business), and the
company's VAT number is checked only for its form. Orders placed before keep
no country; an invoice made for them takes the site's.

**Recommendation:** as above. VAT by the buyer's country (the EU's OSS for
sales to people in other EU countries) is still not decided here: the shop
charges the site's rates, as today. It is the next step once someone sells
across a border.

### d7. What the shop's other parts get

Subscriptions (ADR 0112) get an invoice for each renewal, which is an order;
bookings paid through the shop (ADR 0114) get one too, since they are orders.
Nothing in them changes.

### d8. Romania and the extensions that exist

`accounting-ro` stays as it is: the owner who uses Oblio, SmartBill or FGO
chooses "Your invoicing app makes them" and nothing changes for them. The
owner who lets Uhlaka make the invoice still must send it to e-Factura;
that is a new extension, **e-Factura (Romania)**, which listens to
`invoice.made`, adds what CIUS-RO asks, and uploads it with the owner's
ANAF access. It is written after the program's part, as its own piece of
work.

**Recommendation:** the program's part first (d1–d7), then the e-Factura
extension. Other countries' extensions wait for someone in that country to
ask.

### d9. The owner is told what Uhlaka does not do

The admin says, beside "Uhlaka makes them", in one sentence: the invoice
follows the European standard, and sending it to the country's tax system,
where the law asks for it, is done by an extension or a webhook. The guide
lists which countries ask for that (Romania, Italy, Poland, Belgium, and
France and Germany from 2026–2028), without legal advice.

## The order of the work

1. This ADR, accepted.
2. The program (uhlaka): d1–d7, d9. The seller's details, numbering, the PDF,
   the UBL XML (checked in the tests against the EN 16931 and Peppol rules),
   the credit note, the buyer's country, the webhook and extension events.
   With its guide (uhlaka-website, Shop → Invoices), in the same piece of
   work.
3. The e-Factura (Romania) extension (d8), on its own.

## Not decided here

- VAT by the buyer's country (OSS) and selling in more than one currency.
- Factur-X / ZUGFeRD, and the formats of Italy and Poland (extensions).
- Receiving invoices (purchases): Uhlaka only issues them.
- Proforma invoices and quotes.

## As built (2026-12-07)

Built in the same piece of work as this ADR, with its guide (uhlaka-website,
Shop → Invoices). Zveltio's invoicing (`finance/invoicing`,
`compliance/ro/efactura`) was read first, at David's suggestion: the same
split (a generic invoicing part, a country's tax system as an extension), and
its lessons kept here: the number given only when the invoice is written, the
seller copied onto each invoice, the unit codes of UN/ECE Recommendation 20.

- **Settings** (d1–d3): `maker` (`uhlaka` or `app`) and `seller` join the
  shop's settings. A shop whose invoices were on before keeps `app`; a new
  one starts with `uhlaka`. The seller is saved field by field
  (`PUT /api/shop { seller: {…} }`), and invoices made by Uhlaka cannot be
  turned on while the legal name, street, town, country, e-mail (the
  invoice's electronic address) or, when the shop charges VAT, the VAT number
  are missing: the answer lists them. The numbering: a series (`UH`), the
  next number, the digits (`UH-0001`), the days to pay, and a series of
  credit notes if wanted.
- **Numbering** (d3): `shop_invoice_docs`, one row per number, its key
  `<series>#<number>`: a process that finds the number taken by another tries
  the next, so there is never a gap nor two invoices under one number. The
  next number set by the owner only ever moves the series forward.
- **The data** (d2, d4): built from the order and the seller when the
  invoice is made, and kept as it was. Each rate's VAT is the one the buyer
  saw; the amounts without VAT are found from it, and a cent left over by
  rounding goes on the discount, else the delivery, else the rate's last
  line. Without VAT charged, the invoice says "not subject to VAT" (category
  O) and carries no VAT number. Paid by card or transfer, it is marked paid;
  paid on delivery, it is made when the order is sent and stays to pay.
- **The UBL file** (d2): UBL 2.1, `CustomizationID` of Peppol BIS Billing
  3.0, with the buyer's and the seller's e-mail as their electronic address
  (scheme `EM`), the order's number as the buyer's reference, a coupon as a
  document-level allowance per rate, and a credit note as a `CreditNote`
  (type 381) naming the invoice it cancels. An invoice and a credit note
  were checked against the UBL 2.1 schemas while it was built; the EN 16931
  and Peppol rules on sums (BR-CO-10 to 17, PEPPOL-EN16931-R120) are held by
  the tests. Not yet run through a Peppol validator or ANAF's.
- **The PDF** (d2): drawn by `src/parts/shop/pdf.ts`, the program's own
  writer: text, lines and boxes on A4, Noto Sans regular and bold embedded
  with only the glyphs used, so every letter of Latin, Greek and Cyrillic
  prints and copies right; long orders go on to more pages. About 25 KB an
  invoice. The site's logo heads it since ADR 0124 d5 (made a PNG first;
  an SVG logo is left out).
- **The buyer's country** (d6): a list at checkout, the seller's country (or
  the business's) first; kept as `buyer.country`. The VAT rate of delivery is
  kept on the order too (`shipping.rate`).
- **Sending it on** (d5): `invoice.made` and `invoice.cancelled`, for
  webhooks and for extensions, carry the invoice whole (`invoice`), its XML
  and its PDF in base64. The PDF goes in the body rather than as a link,
  since a link to it would carry the buyer's secret address. An extension
  hears them only from an action that declares `uses: ["orders"]`, since the
  invoice names the buyer. **Not yet:** an extension's answer (where it sent
  the invoice, the index ANAF gave) shown on the order; it comes with the
  e-Factura extension, the first to need it (below).
- **For the accountant** (d4): Orders → **Download the invoices**, a zip
  with `invoices.csv` and each invoice's PDF and XML (`?month=YYYY-MM` for
  one month).

## As built: an extension's answer on the order, and e-Factura (2026-12-11)

d5's last part and d8, built together (thread "Build the e-Factura
extension"), proposed to David in Romanian the same day.

- **The answer** (d5): an action that uses `orders` calls
  `host.invoices.sent(invoice, { place, state, reference?, said?, link? })`,
  `invoice` being the `id` that `invoice.made` and `invoice.cancelled` carry.
  `state` is `sending`, `sent`, `accepted`, `refused` or `failed`; `place`
  is where it went in a few words ("e-Factura (ANAF)"), `reference` what the
  other side numbered it by (ANAF's upload index), `said` its words (a
  refusal's reasons), `link` an `https://` page. Only an invoice the site
  made takes one. Kept in `shop_invoice_sent` (one row an invoice and an
  extension, the newest word replacing the last; made with the shop's
  tables, no schema step; in backups). The order shows it under the
  invoice; the accountant's `invoices.csv` gains the column "sent to".
- **Two small additions extensions needed**: `host.site()` gives the site's
  address (`url`), so an extension can name its own route to a service
  that sends the browser back; and an action may answer a screen with
  `{ say, open }`: words for the owner, and an `https://` page they open
  themselves (never opened by the admin on its own), within
  `uhlaka.view/1`.
- **e-Factura (Romania)** (d8), `efactura-ro` in `uhlaka-extensions`: hears
  both events and writes the invoice again under CIUS-RO 1.0.1 from the
  invoice's data (not from the program's XML): the county by ISO 3166-2,
  Bucharest's sector as the town, a person by a CNP of thirteen zeros, no
  Peppol profile or electronic address. Uploads to `uploadb2c` for a person,
  `upload` for a company, `extern=DA` abroad, `standard=CN` for a credit
  note; asks `stareMesaj` until `ok` or `nok`, then keeps ANAF's ZIP on the
  order for the owner. The owner registers an OAuth application in SPV,
  gives its client id and secret, and signs in once with the certificate
  (the extension's route `anaf` takes the code back, checked against a
  state the owner's button made, used once, 15 minutes); the tokens are
  renewed daily a month before they end. ANAF's test environment can be
  chosen. Tested against ANAF answered as its documentation describes it;
  **not yet tried with a real certificate**.

## Reviewed 2026-12-11: the invoices stay in the shop's part

David asked whether invoices belong in the program at all, since a site with
no shop never needs them ("si e corect sa o avem in nucleu? utilizatorii care
nu vor avea un magazin nu vor avea nevoie de ea"). The cost of moving them
was measured, and David chose to keep them where they are (2026-12-11).

- **What they cost a site with no shop.** Nothing at run time: they live in
  the shop's part (`src/parts/shop/`, ADR 0076 d6), loaded only when the shop
  is on. On disk, about 1,050 lines of code (`invoice.ts`, `invoice-pdf.ts`,
  `pdf.ts`) and the cut-down Noto Sans (`invoice-fonts.ts`, 231 KB): about
  0.3 MB of a program of about 136 MB, 0.2%.
- **The numbering is not the reason.** The number is not given in the
  order's transaction: it is the unique key `<series>#<number>` of
  `shop_invoice_docs`, taken when the invoice is written (d3, as built). An
  extension could hold the same with a unique field and one transaction per
  action (ADR 0076 d4.5, ADR 0110 d3; `extension_unique` has a primary key on
  D1 too). ADR 0129 said otherwise; this corrects it.
- **Why they stay.** Moving them to an extension "Invoices" (as an invoicing
  app, ADR 0081) would take out about 2,900 lines and add to the program: the
  UBL file and the invoice's data in the answer to `invoice.make`, and
  `invoice.made` said by the program for an invoice an extension made (or
  e-Factura would depend on another extension, which ADR 0076 does not
  allow); and it would move the invoices already made. In exchange, a shop
  would need one more extension before its first invoice, which goes against
  a beginner's simplicity, and on Linux where extensions with code are
  refused (ADR 0076 d7) the shop would have no invoices. Invoices hold no key
  and talk to no one (sending them to a tax system already is an
  extension), so ADR 0076 d1b keeps them as part of how the shop's data is
  kept. Moving only the PDF and its typeface was also weighed and dropped:
  two places to keep for 0.2%, and no PDF without the extension.

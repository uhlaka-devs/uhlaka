# ADR 0122 — Invoices made by Uhlaka itself, in the European format, sent anywhere

- **Status:** Proposed (the direction agreed by David, 2026-12-07: "referitor
  la facturare, da, facem cum propui tu acum", to "Uhlaka issues the invoice
  itself, in the European standard format (UBL, the one Peppol and e-Factura
  use), and can send it to any service through a generic webhook; the local
  integrations, such as SmartBill, FGO and Oblio, or Stripe Invoicing and
  QuickBooks for other countries, are extensions". The decisions below, d1–d9,
  wait for his answer.)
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

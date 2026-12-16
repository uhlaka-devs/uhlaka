/**
 * An invoice made by the site, drawn as a PDF (ADR 0122 d2): in the order's
 * language, in Noto Sans, on A4. What the buyer and an accountant read; the
 * UBL file (`ublOf`) is what machines read.
 */
import { countryName, moneyText } from '../../core/index.ts';
import { wordsFor } from '../../blocks/words.ts';
import type { InvoiceDoc } from './invoice.ts';
import { NOTO_SANS_BOLD, NOTO_SANS_REGULAR } from './invoice-fonts.ts';
import { type Face, Pdf, type PdfImage, type PdfPage, readFace, type Rgb } from './pdf.ts';

let faces: [Face, Face] | null = null;
/** The faces, read the first time an invoice is drawn. */
function facesNow(): [Face, Face] {
  if (!faces) {
    faces = [readFace(new Uint8Array(Buffer.from(NOTO_SANS_REGULAR, 'base64')), 'NotoSans-Regular'), readFace(new Uint8Array(Buffer.from(NOTO_SANS_BOLD, 'base64')), 'NotoSans-Bold')];
  }
  return faces;
}

const GREY: Rgb = [0.38, 0.38, 0.38];
const SHADE: Rgb = [0.95, 0.95, 0.95];
const LEFT = 42;
const RIGHT = 553;
const BOTTOM = 770;

const fill = (words: string, values: Record<string, string | number>): string => words.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));

/** The largest the site's logo is drawn at the invoice's head, in points. */
const LOGO_W = 150;
const LOGO_H = 48;

/** The PDF of an invoice or a credit note; with the site's logo at its head when one is given (ADR 0124 d5). */
export function invoicePdf(doc: InvoiceDoc, logo: PdfImage | null = null): Uint8Array {
  const said = wordsFor(doc.language);
  const language = doc.language || 'en';
  const credit = doc.kind === 'credit';
  const sign = credit ? -1 : 1;
  const money = (minor: number): string => moneyText(sign * minor, doc.currency, language);
  const date = (iso: string): string => {
    try {
      return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
    } catch {
      return iso;
    }
  };
  const title = credit ? said.invoiceCredit : said.invoiceTitle;
  const pdf = new Pdf(facesNow(), { title: `${title} ${doc.number}`, author: doc.seller.name });
  const pages: PdfPage[] = [];
  const newPage = (): PdfPage => {
    const page = pdf.page();
    pages.push(page);
    return page;
  };
  let page = newPage();

  // The head: who sells, under the site's logo when there is one, and which invoice this is.
  if (logo) {
    const scale = Math.min(LOGO_W / logo.width, LOGO_H / logo.height);
    const h = logo.height * scale;
    page.image(LEFT, 34, logo.width * scale, h, logo);
    page.text(LEFT, 34 + h + 20, doc.seller.name, { size: 13, bold: true });
  } else page.text(LEFT, 62, doc.seller.name, { size: 15, bold: true });
  page.text(RIGHT, 60, title, { size: 20, bold: true, align: 'right' });
  const facts: [string, string][] = [
    [said.invoiceNumber, doc.number],
    [said.invoiceIssued, date(doc.issued)],
    ...(!credit && doc.totals.due ? ([[said.invoiceDue, date(doc.due)]] as [string, string][]) : []),
  ];
  let y = 82;
  for (const [label, value] of facts) {
    page.text(RIGHT - 120, y, label, { size: 9, color: GREY, align: 'right' });
    page.text(RIGHT, y, value, { size: 9, bold: true, align: 'right' });
    y += 13;
  }
  page.text(RIGHT, y, fill(said.invoiceOrder, { number: doc.order.number }), { size: 9, color: GREY, align: 'right' });

  // The two parties.
  const party = (x: number, top: number, heading: string, lines: string[]): number => {
    page.text(x, top, heading.toUpperCase(), { size: 8, bold: true, color: GREY });
    let at = top + 15;
    lines.forEach((line, i) => {
      for (const part of pdf.wrap(line, i === 0 ? 10.5 : 9, 235, i === 0)) {
        page.text(x, at, part, { size: i === 0 ? 10.5 : 9, bold: i === 0 });
        at += i === 0 ? 14 : 12;
      }
    });
    return at;
  };
  const s = doc.seller;
  const b = doc.buyer;
  const place = (street: string, postcode: string, town: string, region: string, country: string): string[] =>
    [street, [postcode, town].filter(Boolean).join(' '), [region, country ? countryName(country, language) : ''].filter(Boolean).join(', ')].filter(Boolean);
  const sellerLines = [
    s.name,
    ...place(s.street, s.postcode, s.town, s.region, s.country),
    ...(s.vatId ? [`${said.invoiceVatId}: ${s.vatId}`] : []),
    ...(s.registration ? [`${said.invoiceRegistration}: ${s.registration}`] : []),
    ...[s.email, s.phone].filter(Boolean),
  ];
  const buyerLines = [
    b.company?.name || b.name,
    ...(b.company ? [b.name] : []),
    ...place(b.street, b.postcode, b.town, b.county, b.country),
    ...(doc.tax?.number ? [`${said.invoiceVatId}: ${doc.tax.number}`] : b.company?.taxCode ? [`${said.invoiceTaxCode}: ${b.company.taxCode}`] : []),
    ...(b.company?.registration ? [`${said.invoiceRegistration}: ${b.company.registration}`] : []),
    ...[b.email, b.phone].filter(Boolean),
  ];
  y = Math.max(party(LEFT, 150, said.invoiceSeller, sellerLines), party(306, 150, said.invoiceBuyer, buyerLines)) + 8;
  if (doc.of) {
    page.text(LEFT, y, fill(said.invoiceCancels, { number: doc.of.number, date: date(doc.of.issued) }), { size: 9.5, bold: true });
    y += 18;
  }

  // The lines.
  const vatShown = doc.charged;
  const cols = vatShown ? { qty: 345, price: 420, rate: 465, total: RIGHT } : { qty: 380, price: 460, rate: 0, total: RIGHT };
  const nameWidth = cols.qty - 40 - LEFT - 8;
  const header = (): void => {
    page.box(LEFT, y, RIGHT - LEFT, 18, SHADE);
    page.text(LEFT + 6, y + 12.5, said.invoiceItem, { size: 8.5, bold: true });
    page.text(cols.qty, y + 12.5, said.invoiceQuantity, { size: 8.5, bold: true, align: 'right' });
    page.text(cols.price, y + 12.5, said.invoiceUnitPrice, { size: 8.5, bold: true, align: 'right' });
    if (vatShown) page.text(cols.rate, y + 12.5, said.invoiceRate, { size: 8.5, bold: true, align: 'right' });
    page.text(cols.total - 6, y + 12.5, said.invoiceLineTotal, { size: 8.5, bold: true, align: 'right' });
    y += 24;
  };
  header();
  const overflow = (needed: number): void => {
    if (y + needed <= BOTTOM) return;
    page = newPage();
    y = 50;
    header();
  };
  for (const line of doc.lines) {
    const names = pdf.wrap(line.sku ? `${line.name} · ${line.sku}` : line.name, 9, nameWidth);
    overflow(names.length * 12 + 6);
    page.text(LEFT + 6, y + 8, names[0] ?? '', { size: 9 });
    page.text(cols.qty, y + 8, String(line.quantity), { size: 9, align: 'right' });
    page.text(cols.price, y + 8, money(Math.round(line.net / line.quantity)), { size: 9, align: 'right' });
    if (vatShown) page.text(cols.rate, y + 8, `${line.rate}%`, { size: 9, align: 'right' });
    page.text(cols.total - 6, y + 8, money(line.net), { size: 9, align: 'right' });
    for (const [i, more] of names.slice(1).entries()) page.text(LEFT + 6, y + 20 + i * 12, more, { size: 9 });
    y += names.length * 12 + 6;
    page.line(LEFT, y - 2, RIGHT, y - 2);
  }

  // The sums.
  const sums: [string, number, boolean][] = [];
  if (doc.discount) {
    sums.push([said.invoiceSubtotal, doc.totals.net, false]);
    sums.push([fill(said.invoiceDiscount, { code: doc.discount.code }).trim(), -doc.totals.discount, false]);
  }
  sums.push([said.invoiceWithoutVat, doc.totals.taxable, false]);
  if (vatShown) for (const v of doc.vat) sums.push([fill(said.invoiceVatAt, { rate: v.rate }), v.amount, false]);
  sums.push([said.invoiceTotal, doc.totals.total, true]);
  if (!credit && doc.totals.paid) {
    sums.push([said.invoicePaid, doc.totals.paid, false]);
    sums.push([said.invoiceToPay, doc.totals.due, true]);
  }
  const shown = sums;
  overflow(shown.length * 16 + 20);
  y += 8;
  for (const [label, value, strong] of shown) {
    if (strong) page.box(330, y - 11, RIGHT - 330, 17, SHADE);
    page.text(RIGHT - 120, y + 1, label, { size: strong ? 10 : 9, bold: strong, align: 'right' });
    page.text(RIGHT - 6, y + 1, money(value), { size: strong ? 10 : 9, bold: strong, align: 'right' });
    y += strong ? 19 : 15;
  }
  if (!vatShown) {
    page.text(LEFT, y + 4, said.invoiceNoVat, { size: 9, color: GREY });
    y += 16;
  }
  // Why the VAT is not the seller's country's (ADR 0134 d6).
  const taxSaid = doc.tax?.rule === 'reverse' ? (doc.vat.some((v) => v.category === 'K') ? said.invoiceIntraEu : said.invoiceReverse) : doc.tax?.rule === 'oss' ? fill(said.invoiceOss, { country: countryName(doc.tax.country, doc.language) }) : '';
  if (taxSaid) {
    for (const line of pdf.wrap(taxSaid, 9, RIGHT - LEFT, doc.tax?.rule === 'reverse')) {
      overflow(14);
      page.text(LEFT, y + 4, line, { size: 9, bold: doc.tax?.rule === 'reverse' });
      y += 13;
    }
    y += 3;
  }

  // In another currency than the seller's (ADR 0134 d6): the rate and the VAT in the seller's currency.
  const fx = doc.taxCurrency;
  if (fx) {
    const sources = { ecb: 'ECB', bnr: 'BNR', shop: '' } as const;
    const words = fill(fx.source === 'shop' || !fx.day ? said.invoiceExchangeShop : said.invoiceExchange, {
      from: doc.currency,
      to: fx.code,
      rate: String(fx.rate),
      source: sources[fx.source],
      day: fx.day,
      vat: moneyText(sign * fx.vat, fx.code, language),
    });
    for (const line of pdf.wrap(words, 9, RIGHT - LEFT)) {
      overflow(14);
      page.text(LEFT, y + 4, line, { size: 9 });
      y += 13;
    }
    y += 3;
  }

  // How it is paid.
  y += 10;
  const paying = [doc.payment.name ? `${said.invoicePayment}: ${doc.payment.name}` : '', !credit && doc.totals.due && doc.payment.id === 'transfer' && s.iban ? `${said.invoiceBank}: ${s.iban}${s.bank ? ` · ${s.bank}` : ''}` : ''].filter(Boolean);
  for (const line of paying) {
    overflow(14);
    page.text(LEFT, y, line, { size: 9 });
    y += 13;
  }

  // The words the law asks for, at the foot.
  if (doc.footer) {
    const footer = pdf.wrap(doc.footer, 8, RIGHT - LEFT);
    overflow(footer.length * 11 + 12);
    y += 10;
    for (const line of footer) {
      page.text(LEFT, y, line, { size: 8, color: GREY });
      y += 11;
    }
  }
  pages.forEach((p, i) => {
    if (pages.length > 1) p.text(RIGHT, 812, fill(said.invoicePage, { n: i + 1, of: pages.length }), { size: 8, color: GREY, align: 'right' });
    p.text(LEFT, 812, `${title} ${doc.number}`, { size: 8, color: GREY });
  });
  return pdf.bytes();
}

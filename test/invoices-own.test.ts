/**
 * Invoices made by the site itself (ADR 0122): the seller filled once, a
 * series numbered with no gap, the PDF and the file in the European standard
 * (UBL 2.1, EN 16931) kept on the order for the buyer, a credit note when it
 * is refunded, the buyer's country asked at checkout, and each invoice told
 * to webhooks and to extensions that read orders.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COUNTRIES, countriesFor, countryOf, EXTENSION_FORMAT, invoiceNumber, normalizeSeller, normalizeShopSettings, parseExtension, sellerMissing } from '../src/core/index.ts';
import { invoiceDoc, ublOf } from '../src/parts/shop/invoice.ts';
import { invoicePdf } from '../src/parts/shop/invoice-pdf.ts';
import { NOTO_SANS_REGULAR } from '../src/parts/shop/invoice-fonts.ts';
import type { Order } from '../src/parts/shop/pages.ts';
import { pdfImageOf, readFace, subsetFace } from '../src/parts/shop/pdf.ts';
import { deflateSync, inflateSync } from 'node:zlib';
import { openShop, totalsOf } from '../src/parts/shop/shop.ts';
import { importOrders } from '../src/parts/shop/transfer.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { type SiteEvent, Store } from '../src/site/store.ts';
import { WEBHOOK_EVENTS } from '../src/site/webhooks.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-own-invoices-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const SELLER = {
  name: 'Atelier Ceramica SRL',
  street: 'Str. Lungă 12',
  town: 'Brașov',
  region: 'Brașov',
  postcode: '500000',
  country: 'ro',
  vatId: 'ro 1234 5678',
  registration: 'J08/123/2020',
  email: 'Facturi@Atelier.ro',
  iban: 'ro49 aaaa 1b31 0075 9384 0000',
  bank: 'Banca',
  footer: 'Factura circulă fără semnătură.',
};

/** An order of two mugs at 21% and a book at 11%, delivery at 21%, a coupon of 10 lei, as the shop sums it. */
function anOrder(over: { payment?: string; state?: string; vat?: boolean; country?: string } = {}): Order {
  const vat = over.vat ?? true;
  const lines = [
    { product: 'products/mug', variant: '', name: 'Mug, blue glaze', sku: 'M1', price: 5000, quantity: 2, rate: vat ? 21 : 0 },
    { product: 'products/book', variant: '', name: 'Book', sku: '', price: 3000, quantity: 1, rate: vat ? 11 : 0 },
  ];
  const totals = totalsOf(lines, { id: 'm1', name: 'Courier', price: 2000, free: null, pickup: '' }, normalizeShopSettings({ vat, rates: [21, 11] }), { code: 'WINTER', kind: 'amount', value: 1000 });
  return {
    id: 'o1',
    number: 1042,
    secret: 'secret-of-the-order-1042-abcdefghijkl',
    state: (over.state ?? 'paid') as Order['state'],
    email: 'ana@example.com',
    visitorId: '',
    language: 'en',
    total: totals.total,
    createdAt: '2026-12-07T10:00:00Z',
    updatedAt: '2026-12-07T10:00:00Z',
    data: {
      buyer: { name: 'Ana Pop', email: 'ana@example.com', phone: '0722', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', postcode: '400000', ...(over.country === '' ? {} : { country: over.country ?? 'RO' }), company: { name: 'Pop Design SRL', taxCode: 'RO123456', registration: 'J12/1/2021' } },
      lines,
      shipping: { id: 'm1', name: 'Courier', price: 2000, pickup: '', ...(vat ? { rate: 21 } : {}) },
      payment: over.payment ?? 'transfer',
      transfer: null,
      totals,
      vat,
      currency: 'RON',
      note: '',
      tracking: '',
      history: [],
    },
  };
}

const made = (kind: 'invoice' | 'credit' = 'invoice', paid = true) => ({
  kind,
  series: 'UH',
  seq: 7,
  number: invoiceNumber('UH', 7, 4),
  at: new Date('2026-12-07T10:00:00Z'),
  paid,
  paymentName: 'Bank transfer',
  fallbackCountry: 'RO',
  ...(kind === 'credit' ? { of: { number: 'UH-0006', issued: '2026-12-06' } } : {}),
});

const minor = (xml: string, tag: string): number => Math.round(Number(new RegExp(`<cbc:${tag} currencyID="RON">([0-9.]+)<`).exec(xml)?.[1]) * 100);

describe('the seller and the settings', () => {
  test('each field is cleaned; the numbering stays in bounds', () => {
    const s = normalizeSeller({ ...SELLER, series: 'uh 2026!', next: 0, digits: 12, dueDays: -1, creditSeries: '  ', footer: 'a\r\n\r\n\r\n\r\nb' });
    expect(s).toMatchObject({ country: 'RO', vatId: 'RO12345678', email: 'facturi@atelier.ro', iban: 'RO49AAAA1B31007593840000', series: 'UH2026', next: 1, digits: 4, dueDays: 14, creditSeries: '', footer: 'a\n\nb' });
    expect(normalizeSeller({ country: 'XX', email: 'nope', iban: 'bad', series: '!!!' })).toMatchObject({ country: '', email: '', iban: '', series: 'UH' });
    expect(normalizeSeller({ next: 120, digits: 3, dueDays: 30, creditSeries: 'cn' })).toMatchObject({ next: 120, digits: 3, dueDays: 30, creditSeries: 'CN' });
  });

  test('what the seller lacks: the VAT number only while VAT is charged', () => {
    expect(sellerMissing(normalizeSeller({}), true)).toEqual(['name', 'street', 'town', 'country', 'email', 'vatId']);
    expect(sellerMissing(normalizeSeller({ ...SELLER, vatId: '' }), false)).toEqual([]);
    expect(sellerMissing(normalizeSeller(SELLER), true)).toEqual([]);
  });

  test('a new shop lets Uhlaka make them; a shop that had invoices on keeps its app', () => {
    expect(normalizeShopSettings({}).maker).toBe('uhlaka');
    expect(normalizeShopSettings({ invoices: 'auto' }).maker).toBe('app');
    expect(normalizeShopSettings({ invoices: 'auto', maker: 'uhlaka' }).maker).toBe('uhlaka');
    expect(normalizeShopSettings({ maker: 'robot' }).maker).toBe('uhlaka');
  });

  test('countries are ISO codes, named in the page’s language, the site’s own first', () => {
    expect(COUNTRIES).toHaveLength(249);
    expect(countryOf(' de ')).toBe('DE');
    expect(countryOf('EU')).toBe('');
    const ro = countriesFor('ro', 'RO');
    expect(ro[0]).toEqual({ code: 'RO', name: 'România' });
    expect(ro.find((c) => c.code === 'DE')?.name).toBe('Germania');
    expect(invoiceNumber('UH', 42, 4)).toBe('UH-0042');
  });
});

describe('an invoice’s sums', () => {
  test('each rate’s VAT is the one the buyer saw, and the sums without VAT add up to the total', () => {
    const order = anOrder();
    const doc = invoiceDoc(order, normalizeSeller(SELLER), made());
    expect(doc.vat.map((v) => [v.rate, v.category, v.amount])).toEqual(order.data.totals.vat.map(([rate, amount]) => [rate, 'S', amount]));
    expect(doc.totals.net - doc.totals.discount + doc.totals.vat).toBe(order.total);
    expect(doc.totals.total).toBe(order.total);
    for (const v of doc.vat) {
      const lines = doc.lines.filter((l) => l.rate === v.rate).reduce((n, l) => n + l.net, 0);
      const off = doc.discount?.byRate.find((d) => d.rate === v.rate)?.net ?? 0;
      expect(lines - off).toBe(v.taxable);
      // BR-CO-17: the VAT is the taxable amount at the rate, within a cent.
      expect(Math.abs(v.amount - Math.round((v.taxable * v.rate) / 100))).toBeLessThanOrEqual(1);
    }
    expect(doc.lines.map((l) => l.unit)).toEqual(['H87', 'H87', 'C62']);
    expect(doc.totals).toMatchObject({ paid: order.total, due: 0 });
    expect(doc.due).toBe(doc.issued);
    expect(doc.buyer.country).toBe('RO');
  });

  test('not paid yet: due in the seller’s days; an order without a country takes the seller’s', () => {
    const doc = invoiceDoc(anOrder({ state: 'waiting', country: '' }), normalizeSeller({ ...SELLER, dueDays: 10 }), { ...made('invoice', false), fallbackCountry: 'DE' });
    expect(doc.totals.due).toBe(doc.totals.total);
    expect(doc.due).toBe('2026-12-17');
    expect(doc.buyer.country).toBe('DE');
  });

  test('without VAT charged: not subject to VAT, and no VAT number on either side', () => {
    const order = anOrder({ vat: false });
    const doc = invoiceDoc(order, normalizeSeller({ ...SELLER, vatId: '' }), made());
    expect(doc.vat).toEqual([{ rate: 0, category: 'O', taxable: order.total, amount: 0 }]);
    const xml = ublOf(doc);
    expect(xml).not.toContain('<cac:PartyTaxScheme>');
    expect(xml).toContain('<cbc:TaxExemptionReasonCode>VATEX-EU-O</cbc:TaxExemptionReasonCode>');
    expect(xml).not.toContain('<cbc:Percent>');
  });
});

describe('the file in the European standard', () => {
  test('an invoice: Peppol BIS 3.0, its parties, its VAT and its totals', () => {
    const order = anOrder({ state: 'waiting' });
    const doc = invoiceDoc(order, normalizeSeller(SELLER), made('invoice', false));
    const xml = ublOf(doc);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"')).toBe(true);
    expect(xml).toContain('<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>');
    expect(xml).toContain('<cbc:ID>UH-0007</cbc:ID><cbc:IssueDate>2026-12-07</cbc:IssueDate><cbc:DueDate>2026-12-21</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>');
    expect(xml).toContain('<cbc:EndpointID schemeID="EM">facturi@atelier.ro</cbc:EndpointID>');
    expect(xml).toContain('<cbc:CompanyID>RO12345678</cbc:CompanyID>');
    expect(xml).toContain('<cbc:Name>Pop Design SRL</cbc:Name>');
    expect(xml).toContain('<cbc:StreetName>Str. Lungă 12</cbc:StreetName><cbc:CityName>Brașov</cbc:CityName>');
    expect(xml).toContain('<cbc:PaymentMeansCode name="Bank transfer">30</cbc:PaymentMeansCode>');
    expect(xml).toContain('<cac:PayeeFinancialAccount><cbc:ID>RO49AAAA1B31007593840000</cbc:ID>');
    expect(xml).toContain('<cbc:AllowanceChargeReason>Coupon WINTER</cbc:AllowanceChargeReason>');
    expect(xml).toContain('<cbc:BuyerReference>1042</cbc:BuyerReference>');
    // BR-CO-10, 13, 14, 15: the totals hold together.
    const lines = [...xml.matchAll(/<cac:InvoiceLine>.*?<cbc:LineExtensionAmount currencyID="RON">([0-9.]+)</g)].reduce((n, m) => n + Math.round(Number(m[1]) * 100), 0);
    expect(minor(xml, 'LineExtensionAmount')).toBe(lines);
    expect(minor(xml, 'TaxExclusiveAmount')).toBe(minor(xml, 'LineExtensionAmount') - minor(xml, 'AllowanceTotalAmount'));
    expect(minor(xml, 'TaxInclusiveAmount')).toBe(minor(xml, 'TaxExclusiveAmount') + minor(xml, 'TaxAmount'));
    expect(minor(xml, 'PayableAmount')).toBe(order.total);
    // PEPPOL-EN16931-R120: each line's net is its quantity times its price.
    for (const m of xml.matchAll(/<cbc:InvoicedQuantity unitCode="\w+">(\d+)<\/cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="RON">([0-9.]+)<.*?<cbc:PriceAmount currencyID="RON">([0-9.]+)</g)) {
      expect(Math.abs(Number(m[1]) * Number(m[3]) - Number(m[2]))).toBeLessThanOrEqual(0.02);
    }
  });

  test('paid: prepaid, nothing to pay; a credit note names the invoice it cancels', () => {
    const order = anOrder();
    const xml = ublOf(invoiceDoc(order, normalizeSeller(SELLER), made()));
    expect(minor(xml, 'PrepaidAmount')).toBe(order.total);
    expect(xml).toContain('<cbc:PayableAmount currencyID="RON">0.00</cbc:PayableAmount>');
    const credit = ublOf(invoiceDoc({ ...order, state: 'refunded' }, normalizeSeller(SELLER), made('credit')));
    expect(credit).toContain('<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"');
    expect(credit).toContain('<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>');
    expect(credit).toContain('<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>UH-0006</cbc:ID><cbc:IssueDate>2026-12-06</cbc:IssueDate>');
    expect(credit).toContain('<cac:CreditNoteLine>');
    expect(credit).toContain('<cbc:CreditedQuantity unitCode="H87">2</cbc:CreditedQuantity>');
    expect(credit).not.toContain('<cbc:DueDate>');
    expect(minor(credit, 'PayableAmount')).toBe(order.total);
  });

  test('what a buyer typed cannot break the file', () => {
    const order = anOrder();
    order.data.buyer.name = 'Ana <b>&amp; "Co"</b>';
    order.data.buyer.company = null;
    const xml = ublOf(invoiceDoc(order, normalizeSeller(SELLER), made()));
    expect(xml).toContain('Ana &lt;b&gt;&amp;amp; &quot;Co&quot;&lt;/b&gt;');
    expect(xml).not.toContain('<b>');
  });
});

describe('the PDF', () => {
  test('is a PDF of one page, its typeface cut down to the letters it uses', () => {
    const bytes = invoicePdf(invoiceDoc(anOrder(), normalizeSeller(SELLER), made()));
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-1.7')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Count 1');
    expect(text).toContain('/BaseFont /UHLAKA+NotoSans-Regular');
    expect(text).toContain('/ToUnicode');
    expect(bytes.length).toBeLessThan(80_000);
    // The xref points at each object.
    const start = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(start, start + 4)).toBe('xref');
  });

  test('the site’s logo at its head, its transparency kept apart (ADR 0124 d5)', async () => {
    // A PNG of 3 × 4 pixels in RGBA, each row with another of PNG's filters, as a library writes it.
    const pixels = Array.from({ length: 4 }, (_, row) => Array.from({ length: 3 }, (_, x) => [row * 60 + x, 200 - row * 30, x * 90, x === 2 ? 0 : 255]).flat());
    const filtered: number[] = [];
    pixels.forEach((row, r) => {
      const filter = r % 5;
      filtered.push(filter);
      row.forEach((v, i) => {
        const a = i >= 4 ? (row[i - 4] as number) : 0;
        const b = r ? (pixels[r - 1]?.[i] as number) : 0;
        const c = r && i >= 4 ? (pixels[r - 1]?.[i - 4] as number) : 0;
        const p = a + b - c;
        const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
        filtered.push((v - [0, a, b, (a + b) >> 1, paeth][filter]! + 256) & 255);
      });
    });
    const chunk = (kind: string, body: Uint8Array): Buffer => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(body.length);
      head.write(kind, 4, 'latin1');
      return Buffer.concat([head, body, Buffer.alloc(4)]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(3, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(filtered))), chunk('IEND', new Uint8Array(0))]);
    const image = pdfImageOf(new Uint8Array(png));
    expect(image).toMatchObject({ width: 3, height: 4 });
    expect([...inflateSync(image?.rgb as Uint8Array)]).toEqual(pixels.flatMap((row) => row.filter((_, i) => i % 4 !== 3)));
    expect([...inflateSync(image?.alpha as Uint8Array)]).toEqual(pixels.flatMap((row) => row.filter((_, i) => i % 4 === 3)));
    // What a PDF cannot take as it is, or what is not a PNG, leaves the invoice without a logo.
    expect(pdfImageOf(new Uint8Array([1, 2, 3]))).toBeNull();
    const text = new TextDecoder('latin1').decode(invoicePdf(invoiceDoc(anOrder(), normalizeSeller(SELLER), made()), image));
    expect(text).toContain('/XObject << /Im1');
    expect(text).toContain('/SMask');
    expect(text).toContain('/Im1 Do');
    // A PNG Bun writes from it is read the same way.
    const again = pdfImageOf(await new Bun.Image(new Uint8Array(png)).png().bytes());
    expect(again).toMatchObject({ width: 3, height: 4 });
  });

  test('many lines go on to more pages, each numbered', () => {
    const order = anOrder();
    order.data.lines = Array.from({ length: 80 }, (_, i) => ({ product: `products/p${i}`, variant: '', name: `Product number ${i} with a long name that may wrap`, sku: '', price: 1000, quantity: 1, rate: 21 }));
    order.data.totals = totalsOf(order.data.lines, null, normalizeShopSettings({ vat: true, rates: [21] }));
    order.data.shipping = { id: 'm1', name: 'Courier', price: 0, pickup: '' };
    const text = new TextDecoder('latin1').decode(invoicePdf(invoiceDoc(order, normalizeSeller(SELLER), made())));
    expect(Number(/\/Count (\d+)/.exec(text)?.[1])).toBeGreaterThan(1);
  });

  test('the face, cut down, is still a face with every glyph’s width', () => {
    const face = readFace(new Uint8Array(Buffer.from(NOTO_SANS_REGULAR, 'base64')), 'NotoSans-Regular');
    const ă = face.glyphOf.get('ă'.codePointAt(0) as number) as number;
    expect(ă).toBeGreaterThan(0);
    const bytes = subsetFace(face, [ă]);
    expect(bytes.length).toBeLessThan(face.bytes.length / 4);
    const cut = readFace(bytes, 'cut');
    expect(cut.glyphs).toBe(face.glyphs);
    expect(cut.advance[ă]).toBe(face.advance[ă]);
    // No characters: a PDF names glyphs by number.
    expect(cut.glyphOf.size).toBe(0);
    expect(() => readFace(new Uint8Array([1, 2, 3, 4]), 'x')).toThrow('not a TrueType face');
  });
});

describe('an extension that hears of invoices', () => {
  test('reads orders, since it is told the buyer', () => {
    const manifest = (uses: string[]) => ({
      format: EXTENSION_FORMAT,
      code: 'export const actions = { send: async () => {} };',
      manifest: { name: 'efactura-ro', displayName: 'e-Factura', version: '1.0.0', uses: ['orders'], actions: [{ name: 'send', label: 'Send', uses }], events: [{ on: 'invoice.made', action: 'send' }] },
    });
    expect(parseExtension(manifest([])).problems).toContain('listening to invoice.made runs "send", which is told the buyer: it declares that it uses "orders"');
    const ok = parseExtension(manifest(['orders']));
    expect(ok.problems).toEqual([]);
    expect(ok.pkg?.manifest.events).toEqual([{ on: 'invoice.made', action: 'send' }]);
    expect(WEBHOOK_EVENTS).toContain('invoice.made');
    expect(WEBHOOK_EVENTS).toContain('invoice.cancelled');
  });
});

/** A site with the shop on, the seller's details as given, and orders put in. */
async function site(name: string, seller: Record<string, unknown>, orders: Order[], more: Record<string, unknown> = {}) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
  await store.setShopSettings(normalizeShopSettings({ on: true, invoices: 'auto', maker: 'uhlaka', seller, ...more }));
  await importOrders(store, orders.map(({ id: _i, secret: _s, visitorId: _v, ...o }) => o) as unknown as Parameters<typeof importOrders>[1]);
  const id = async (number: number): Promise<string> => String((await store.database().rows<{ id: string }>('SELECT id FROM shop_orders WHERE number = ?', [number]))[0]?.id);
  const heard: SiteEvent[] = [];
  store.onEvent((e) => {
    if (e.name.startsWith('invoice.')) heard.push(e);
  });
  return { store, id, heard };
}
const rows = async (store: Store) => store.database().rows<Record<string, unknown>>('SELECT * FROM shop_invoices ORDER BY created_at, id');
async function settled(store: Store): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const busy = await store.database().rows("SELECT id FROM shop_invoices WHERE state = 'making' OR (state = 'waiting' AND tries = 0)");
    if (!busy.length) return;
    await Bun.sleep(10);
  }
}
const numbered = (n: number, state = 'waiting'): Order => ({ ...anOrder({ state }), number: n });

describe('invoices the shop makes', () => {
  test('paid: numbered from the next number, the PDF and the file on the order for the buyer, told once whole', async () => {
    const { store, id, heard } = await site('made', { ...SELLER, next: 100 }, [numbered(1), numbered(2)]);
    const shop = await openShop(store);
    const one = await id(1);
    await shop.lent.paid(one);
    await settled(store);
    await shop.lent.paid(await id(2));
    await settled(store);
    const [first, second] = await rows(store);
    expect(first).toMatchObject({ order_id: one, kind: 'invoice', state: 'made', extension: '', series: 'UH', number: 'UH-0100' });
    expect(second).toMatchObject({ state: 'made', number: 'UH-0101' });
    const files = await store.orderFiles(one);
    expect(files.map((f) => [f.name, f.type, f.buyer, f.extension])).toEqual([
      ['invoice-UH-0100.pdf', 'application/pdf', true, ''],
      ['invoice-UH-0100.xml', 'application/xml', true, ''],
    ]);
    expect(first?.file).toBe(files[0]?.id);
    expect(heard.map((e) => [e.name, e.data.number])).toEqual([
      ['invoice.made', 'UH-0100'],
      ['invoice.made', 'UH-0101'],
    ]);
    const told = heard[0]?.data as { xml: string; pdf: string; invoice: { buyer: { name: string } }; order: string; total: number };
    expect(Buffer.from(told.xml, 'base64').toString()).toContain('<cbc:ID>UH-0100</cbc:ID>');
    expect(Buffer.from(told.pdf, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    expect(told.invoice.buyer.name).toBe('Ana Pop');
    expect(told.order).toBe(one);
    // A next number lower than the series has come to never takes it back.
    await store.setShopSettings(normalizeShopSettings({ on: true, invoices: 'auto', maker: 'uhlaka', seller: { ...SELLER, next: 5 } }));
    await importOrders(store, [{ ...numbered(3), id: undefined }] as unknown as Parameters<typeof importOrders>[1]);
    await shop.lent.paid(await id(3));
    await settled(store);
    expect((await rows(store)).map((r) => r.number)).toEqual(['UH-0100', 'UH-0101', 'UH-0102']);
  });

  test('refunded: a credit note in its own series, naming the invoice; asked again, the same one', async () => {
    const { store, id, heard } = await site('credit', { ...SELLER, creditSeries: 'CN' }, [numbered(1)]);
    const shop = await openShop(store);
    const one = await id(1);
    await shop.lent.paid(one);
    await settled(store);
    await shop.lent.refunded(one);
    await settled(store);
    const list = await rows(store);
    expect(list.map((r) => [r.kind, r.state, r.number])).toEqual([
      ['invoice', 'made', 'UH-0001'],
      ['storno', 'made', 'CN-0001'],
    ]);
    const docs = await store.database().rows<{ code: string; data: string }>('SELECT code, data FROM shop_invoice_docs ORDER BY code');
    expect(docs.map((d) => d.code)).toEqual(['CN#1', 'UH#1']);
    expect(JSON.parse(docs[0]?.data as string).of.number).toBe('UH-0001');
    expect(heard.map((e) => e.name)).toEqual(['invoice.made', 'invoice.cancelled']);
    expect((await store.orderFiles(one)).map((f) => f.name)).toContain('credit-note-CN-0001.pdf');
  });

  test('a number another process took first: the next one, never two invoices under one number', async () => {
    const { store, id } = await site('race', SELLER, [numbered(1)]);
    await store.database().run('CREATE TABLE IF NOT EXISTS shop_invoice_docs (code TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, series TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, pdf TEXT NOT NULL, xml TEXT NOT NULL, created_at TEXT NOT NULL)');
    await store.database().run("INSERT INTO shop_invoice_docs (code, invoice_id, series, seq, data, pdf, xml, created_at) VALUES ('UH#1', 'elsewhere', 'UH', 1, '{}', 'x', 'x', '2026-12-07')");
    const shop = await openShop(store);
    await shop.lent.paid(await id(1));
    await settled(store);
    expect((await rows(store))[0]).toMatchObject({ state: 'made', number: 'UH-0002' });
  });

  test('without the seller’s details: the button says what is missing, and what was asked waits', async () => {
    const { store, id } = await site('missing', { name: 'Atelier' }, [numbered(1)]);
    const shop = await openShop(store);
    const one = await id(1);
    await shop.lent.paid(one);
    await settled(store);
    const [row] = await rows(store);
    expect(row).toMatchObject({ state: 'waiting', tries: 1 });
    expect(String(row?.said)).toContain("the seller's details lack street, town, country, email, vatId");
  });

  test('paid on delivery: invoiced when sent, still to pay; the app’s way is not asked', async () => {
    let asked = 0;
    const { store, id } = await site('cod', SELLER, [{ ...numbered(1, 'preparing'), data: { ...anOrder().data, payment: 'cod' } }]);
    const shop = await openShop(store, () => ({ who: async () => ({ name: 'x', title: 'X' }), make: async () => { asked++; throw new Error('not me'); } }));
    await shop.lent.sent(await id(1), 'AWB1');
    await settled(store);
    expect((await rows(store))[0]).toMatchObject({ state: 'made', number: 'UH-0001' });
    expect(asked).toBe(0);
    const doc = JSON.parse(String((await store.database().rows<{ data: string }>('SELECT data FROM shop_invoice_docs'))[0]?.data));
    expect(doc.totals.paid).toBe(0);
    expect(doc.payment).toEqual({ id: 'cod', name: 'Cash on delivery' });
  });
});

describe('the admin and checkout', () => {
  test('turning invoices on waits for the seller; the order says Uhlaka makes them; the buyer chooses a country', async () => {
    const store = await Store.open(join(dir, 'admin.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [], business: { country: 'DE' } });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      expect((await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'A', iban: SELLER.iban, bank: 'B' }, shipping: [{ name: 'Courier', price: '20' }] })).status).toBe(200);
      let answer = await call('PUT', '/api/shop', { invoices: 'auto', maker: 'uhlaka' });
      expect(answer.status).toBe(400);
      expect(answer.body.missing).toEqual(['name', 'street', 'town', 'country', 'email', 'vatId']);
      expect((await call('PUT', '/api/shop', { seller: { iban: 'nonsense' } })).status).toBe(400);
      expect((await call('PUT', '/api/shop', { seller: { country: 'Atlantis' } })).status).toBe(400);
      // Field by field: what is not sent stays.
      expect((await call('PUT', '/api/shop', { seller: { name: SELLER.name, street: SELLER.street } })).status).toBe(200);
      answer = await call('PUT', '/api/shop', { seller: { town: SELLER.town, country: 'ro', email: SELLER.email, vatId: SELLER.vatId } });
      expect((answer.body.settings as { seller: { name: string; country: string } }).seller).toMatchObject({ name: SELLER.name, country: 'RO' });
      expect((await call('PUT', '/api/shop', { invoices: 'auto', maker: 'uhlaka' })).status).toBe(200);

      await store.saveEntry('products', { title: 'Mug', product: { price: '50', vat: 21 } });
      await store.publishEntry('products', 'mug');
      const go = (method: string, path: string, fields?: Record<string, string>, cookie = '') =>
        runtime.fetch(new Request(`https://example.com${path}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }));
      const added = await go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      const cookie = (added.headers.getSetCookie()[0] as string).split(';')[0] as string;
      const page = await (await go('GET', '/_/checkout', undefined, cookie)).text();
      // The seller's country first, selected.
      expect(page).toContain('<select id="checkout-country" name="country" autocomplete="country"><option value="RO" selected>Romania</option>');
      const total = /name="total" value="(\d+)"/.exec(page)?.[1] as string;
      const buyer = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Hauptstraße 1', town: 'Berlin', county: 'Berlin', postcode: '10115', shipping: 'm1', payment: 'transfer', terms: 'yes', total };
      expect((await go('POST', '/_/checkout', { ...buyer, country: 'XX' }, cookie)).status).toBe(400);
      expect((await go('POST', '/_/checkout', { ...buyer, country: 'DE' }, cookie)).status).toBe(303);
      const listed = (await call('GET', '/api/shop/orders')).body.orders as { id: string }[];
      const id = listed[0]?.id as string;
      const opened = (await call('GET', `/api/shop/orders?id=${id}`)).body as { order: { data: { buyer: { country: string }; shipping: { rate: number } } }; invoices: { maker: string; by: string } };
      expect(opened.order.data.buyer.country).toBe('DE');
      expect(opened.order.data.shipping.rate).toBe(21);
      expect(opened.invoices).toMatchObject({ maker: 'uhlaka', by: 'Uhlaka' });
      // The button makes it now.
      answer = await call('POST', '/api/shop/invoice', { id });
      expect(answer.body.said).toBe('made');
      const xml = (await store.orderFiles(id)).find((f) => f.name.endsWith('.xml'));
      const file = await store.extensionFile(xml?.id as string);
      expect(new TextDecoder().decode(file?.bytes)).toContain('<cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country>');
      // For the accountant: the list and each invoice's files, of a month or all.
      const zip = await editor.fetch(new Request('http://127.0.0.1:4321/api/shop/invoices.zip', { headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token } }));
      expect(zip.headers.get('content-type')).toBe('application/zip');
      const packed = new TextDecoder('latin1').decode(new Uint8Array(await zip.arrayBuffer()));
      expect(packed).toContain('invoices.csv');
      expect(packed).toContain('UH-0001.pdf');
      expect(packed).toContain('UH-0001.xml');
      const none = await editor.fetch(new Request('http://127.0.0.1:4321/api/shop/invoices.zip?month=2001-01', { headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token } }));
      expect(none.headers.get('content-disposition')).toBe('attachment; filename="invoices-2001-01.zip"');
      expect(new TextDecoder('latin1').decode(new Uint8Array(await none.arrayBuffer()))).not.toContain('UH-0001.pdf');
      expect((await call('POST', '/api/shop/invoices.zip', {})).status).toBe(404);
    } finally {
      await runtime.stop?.();
      await editor.stop?.();
    }
  });
});

describe('tools/invoice-fonts.ts', () => {
  test('the module it writes is the one the program carries, byte for byte', async () => {
    const { invoiceFontsModule } = await import('../tools/invoice-fonts.ts');
    const { NOTO_SANS_REGULAR, NOTO_SANS_BOLD } = await import('../src/parts/shop/invoice-fonts.ts');
    const carried = await Bun.file(new URL('../src/parts/shop/invoice-fonts.ts', import.meta.url)).text();
    expect(invoiceFontsModule(NOTO_SANS_REGULAR, NOTO_SANS_BOLD)).toBe(carried);
  });

  test('fetches the two faces Google Fonts names, cuts each, and refuses any other count', async () => {
    const { makeInvoiceFonts, ttfUrls } = await import('../tools/invoice-fonts.ts');
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const css = 'src: url(https://f.test/a.ttf) format("truetype");\nsrc: url(https://f.test/b.ttf) format("truetype");';
    expect(ttfUrls(css)).toEqual(['https://f.test/a.ttf', 'https://f.test/b.ttf']);
    const asked: string[] = [];
    const fake = async (url: string): Promise<Response> => {
      asked.push(url);
      return new Response(url.includes('css2') ? css : url.endsWith('a.ttf') ? 'AAA' : 'BBB');
    };
    const cuts: string[] = [];
    const dir = await mkdtemp(join(tmpdir(), 'invoice-fonts-test-'));
    try {
      const out = join(dir, 'out.ts');
      const { copyFileSync } = await import('node:fs');
      await makeInvoiceFonts(out, { fetch: fake, subset: (from, to) => { cuts.push(from); copyFileSync(from, to); } });
      expect(cuts).toHaveLength(2);
      const written = await readFile(out, 'utf8');
      expect(written).toContain(`'${Buffer.from('AAA').toString('base64')}'`);
      expect(written).toContain(`'${Buffer.from('BBB').toString('base64')}'`);
      expect(asked.some((u) => u.includes('fonts.googleapis.com'))).toBe(true);
      await expect(makeInvoiceFonts(out, { fetch: async () => new Response('nothing'), subset: () => {} })).rejects.toThrow('gave 0 TrueType files');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('pyftsubset: a failure is an error, with what it said', async () => {
    const { pyftsubset } = await import('../tools/invoice-fonts.ts');
    expect(() => pyftsubset('/nonexistent/font.ttf', '/nonexistent/out.ttf')).toThrow();
  });
});

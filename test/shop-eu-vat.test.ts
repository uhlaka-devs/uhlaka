/**
 * EU VAT by the buyer's country (ADR 0134 d5, d6): the carried table, a rate
 * of the same kind there, VAT numbers, the rule an order is charged by, the
 * cart and checkout under OSS and reverse charge (VIES answered by the test),
 * and what the invoice and its UBL say.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EU_COUNTRIES, EU_VAT, euVatNumber, invoiceNumber, normalizeSeller, rateKind, rateThere, vatRuleOf } from '../src/core/index.ts';
import { invoiceDoc, ublOf } from '../src/parts/shop/invoice.ts';
import { invoicePdf } from '../src/parts/shop/invoice-pdf.ts';
import type { Order } from '../src/parts/shop/pages.ts';
import { viesCheck } from '../src/parts/shop/vies.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-eu-vat-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

async function admin(store: Store, sent: Mail[] = []) {
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; text: string }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    const text = (await response.text()).replace(/ /g, ' ');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // A CSV.
    }
    return { status: response.status, body: parsed, text };
  };
  return { editor, call };
}

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: fields ? new URLSearchParams(fields).toString() : undefined,
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [name, ...value] = (pair as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(name as string);
      else jar.set(name as string, value.join('='));
    }
    return response;
  };
  const read = async (method: string, path: string, fields?: Record<string, string>): Promise<string> => (await (await go(method, path, fields)).text()).replace(/ /g, ' ');
  return { go, read };
}



const buyer = { name: 'Hans Weber', email: 'hans@example.de', phone: '+49 30 1234567', street: 'Hauptstr. 1', town: 'Berlin', county: 'Berlin', payment: 'cod', terms: 'yes', shipping: 'courier' };
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;

describe('the table and the rules', () => {
  test('every member state, a rate of the same kind there, VAT numbers, the rule', () => {
    expect(Object.keys(EU_VAT).sort()).toEqual([...EU_COUNTRIES].sort());
    expect(rateKind(21, 'RO')).toEqual({ kind: 'standard' });
    expect(rateKind(11, 'RO')).toEqual({ kind: 'reduced', nth: 0 });
    expect(rateKind(0, 'RO')).toEqual({ kind: 'zero' });
    expect(rateKind(5.5, 'FR')).toEqual({ kind: 'reduced', nth: 1 });
    expect(rateKind(2.1, 'FR')).toEqual({ kind: 'super' });
    expect(rateThere(21, 'RO', 'DE')).toBe(19);
    expect(rateThere(11, 'RO', 'DE')).toBe(7);
    expect(rateThere(11, 'RO', 'DK')).toBe(25);
    expect(rateThere(5.5, 'FR', 'DE')).toBe(7);
    expect(rateThere(2.1, 'FR', 'IT')).toBe(4);
    expect(rateThere(2.1, 'FR', 'RO')).toBe(11);
    expect(rateThere(0, 'RO', 'FR')).toBe(0);
    expect(rateThere(21, 'RO', 'US')).toBe(21);
    expect(euVatNumber('de 123.456.789', 'DE')).toBe('DE123456789');
    expect(euVatNumber('123456789', 'DE')).toBe('DE123456789');
    expect(euVatNumber('094259216', 'GR')).toBe('EL094259216');
    expect(euVatNumber('FR123', 'DE')).toBe('');
    expect(euVatNumber('123456789', 'US')).toBe('');
    const on = { vat: true, oss: true, reverse: true };
    expect(vatRuleOf(on, 'RO', 'DE', false)).toBe('oss');
    expect(vatRuleOf(on, 'RO', 'DE', true)).toBe('reverse');
    expect(vatRuleOf(on, 'RO', 'RO', true)).toBe('home');
    expect(vatRuleOf(on, 'RO', 'US', true)).toBe('home');
    expect(vatRuleOf({ ...on, oss: false }, 'RO', 'DE', false)).toBe('home');
    expect(vatRuleOf({ ...on, reverse: false }, 'RO', 'DE', true)).toBe('oss');
    expect(vatRuleOf({ ...on, vat: false }, 'RO', 'DE', true)).toBe('home');
  });

  test('VIES: valid, invalid, not answering; only the number is sent', async () => {
    const asked: string[] = [];
    const answer = (said: unknown, status = 200) => (async (url: string | URL | Request) => {
      asked.push(String(url));
      return new Response(JSON.stringify(said), { status });
    }) as typeof fetch;
    expect(await viesCheck('DE111111111', answer({ isValid: true, userError: 'VALID' }))).toBe(true);
    expect(asked).toEqual(['https://ec.europa.eu/taxation_customs/vies/rest-api/ms/DE/vat/111111111']);
    // Kept: not asked again.
    expect(await viesCheck('DE111111111', answer({ isValid: false }))).toBe(true);
    expect(await viesCheck('DE222222222', answer({ isValid: false, userError: 'INVALID' }))).toBe(false);
    expect(await viesCheck('DE333333333', answer({ isValid: false, userError: 'MS_UNAVAILABLE' }))).toBeNull();
    expect(await viesCheck('DE444444444', answer({}, 500))).toBeNull();
    expect(await viesCheck('DE555555555', (async () => { throw new Error('down'); }) as unknown as typeof fetch)).toBeNull();
    expect(await viesCheck('nonsense', answer({ isValid: true }))).toBe(false);
  });
});

describe('the cart and checkout under OSS and reverse charge', () => {
  test('a consumer in Germany pays German VAT on the same price; a German business with a valid number pays none', async () => {
    const store = await site('eu');
    const { editor, call } = await admin(store);
    const checked: string[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, vies: async (n) => (checked.push(n), n === 'DE123456789') });
    try {
      await call('PUT', '/api/shop', { on: true });
      await store.saveEntry('products', { title: 'Mug', product: { price: '121', vat: 21 } });
      await store.publishEntry('products', 'mug');
      await store.saveEntry('products', { title: 'Book', product: { price: '111', vat: 11 } });
      await store.publishEntry('products', 'book');
      const saved = await call('PUT', '/api/shop', { cod: true, terms: '/terms/', rates: [21, 11], oss: true, reverse: true, seller: { country: 'RO', vatId: 'RO12345678' }, shipping: [{ id: 'courier', name: 'Courier', price: '24.20' }] });
      expect(saved.status).toBe(200);

      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      await tab.go('POST', '/_/cart', { product: 'products/book', quantity: '1' });
      // At home: Romanian VAT.
      let page = await tab.read('GET', '/_/cart');
      expect(page).toContain('data-cart-country');
      expect(page).toContain('of which VAT 21%');
      expect(page).not.toContain('data-cart-tax');
      // To Germany: the same prices, German VAT inside them.
      await tab.go('POST', '/_/cart', { country: 'DE', shipping: 'courier' });
      page = await tab.read('GET', '/_/cart');
      expect(page).toContain('of which VAT 19%');
      expect(page).toContain('of which VAT 7%');
      expect(page).toContain('VAT is charged at the rates of Germany.');
      page = await tab.read('GET', '/_/checkout');
      expect(totalIn(page)).toBe('25620');

      // A business with a number VIES does not find valid: OSS, as shown, and the order is placed.
      const company = { ...buyer, country: 'DE', company: 'yes', companyName: 'Weber GmbH', taxCode: 'DE 999 999 999', total: '25620' };
      const placedOss = await tab.go('POST', '/_/checkout', company);
      expect(placedOss.status).toBe(303);
      expect(checked).toEqual(['DE999999999']);

      // A business with a valid number: the prices without Romanian VAT, and nothing charged.
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      await tab.go('POST', '/_/cart', { product: 'products/book', quantity: '1' });
      await tab.go('POST', '/_/cart', { country: 'DE', shipping: 'courier' });
      const reverse = { ...company, taxCode: '123456789' };
      // The total changed from the one shown: shown again, said.
      const again = await tab.go('POST', '/_/checkout', reverse);
      expect(again.status).toBe(409);
      page = (await again.text()).replace(/ /g, ' ');
      expect(page).toContain('Reverse charge: no VAT is charged. VAT number DE123456789 was checked with VIES.');
      // 100 + 100 + 20 without VAT.
      expect(totalIn(page)).toBe('22000');
      expect(page).not.toContain('of which VAT');
      const placed = await tab.go('POST', '/_/checkout', { ...reverse, total: '22000' });
      expect(placed.status).toBe(303);

      const orders = (await call('GET', '/api/shop/orders')).body.orders as { id: string; total: number }[];
      expect(orders.map((o) => o.total)).toEqual([22000, 25620]);
    } finally {
      runtime.stop();
      editor.stop();
    }
  });
});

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


function euOrder(rule: 'oss' | 'reverse', goods = true): Order {
  const reverse = rule === 'reverse';
  const lines = [{ product: 'products/mug', variant: '', name: 'Mug', sku: 'M1', price: reverse ? 10000 : 12100, quantity: 1, rate: reverse ? 0 : 19, ...(goods ? {} : { delivered: false as const }) }];
  const vat: [number, number][] = reverse ? [] : [[19, 1932]];
  return {
    id: 'o2',
    number: 1043,
    secret: 'secret-of-the-order-1043-abcdefghijkl',
    state: 'paid',
    email: 'hans@example.de',
    visitorId: '',
    language: 'en',
    total: lines[0]!.price,
    createdAt: '2026-12-15T10:00:00Z',
    updatedAt: '2026-12-15T10:00:00Z',
    data: {
      buyer: { name: 'Hans Weber', email: 'hans@example.de', phone: '', street: 'Hauptstr. 1', town: 'Berlin', county: '', postcode: '10115', country: 'DE', company: reverse ? { name: 'Weber GmbH', taxCode: '123456789', registration: '' } : null },
      lines,
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: 'transfer',
      transfer: null,
      totals: { subtotal: lines[0]!.price, shipping: 0, total: lines[0]!.price, vat },
      vat: true,
      currency: 'RON',
      note: '',
      tracking: '',
      history: [],
      tax: reverse ? { rule, country: 'DE', number: 'DE123456789', checked: '2026-12-15T10:00:00Z' } : { rule, country: 'DE' },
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

describe('the invoice', () => {
  test('OSS: the buyer’s country’s rate, and said so', () => {
    const doc = invoiceDoc(euOrder('oss'), normalizeSeller(SELLER), made());
    expect(doc.vat).toEqual([{ rate: 19, category: 'S', taxable: 10168, amount: 1932 }]);
    expect(doc.tax).toEqual({ rule: 'oss', country: 'DE', number: '' });
    expect(invoicePdf(doc).length).toBeGreaterThan(1000);
  });

  test('reverse charge: goods are an intra-Community supply, the rest reverse charge, both VAT numbers', () => {
    const goods = invoiceDoc(euOrder('reverse'), normalizeSeller(SELLER), made());
    expect(goods.vat).toEqual([{ rate: 0, category: 'K', taxable: 10000, amount: 0 }]);
    let xml = ublOf(goods);
    expect(xml).toContain('<cbc:ID>K</cbc:ID><cbc:Percent>0</cbc:Percent><cbc:TaxExemptionReasonCode>VATEX-EU-IC</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>Intra-Community supply</cbc:TaxExemptionReason>');
    expect(xml).toContain('<cac:PartyTaxScheme><cbc:CompanyID>DE123456789</cbc:CompanyID>');
    expect(xml).toContain('<cbc:CompanyID>RO12345678</cbc:CompanyID>');
    expect(xml).toContain('<cac:Delivery><cbc:ActualDeliveryDate>2026-12-07</cbc:ActualDeliveryDate><cac:DeliveryLocation><cac:Address><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode>');
    const service = invoiceDoc(euOrder('reverse', false), normalizeSeller(SELLER), made());
    expect(service.vat.map((v) => v.category)).toEqual(['AE']);
    xml = ublOf(service);
    expect(xml).toContain('<cbc:TaxExemptionReasonCode>VATEX-EU-AE</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>Reverse charge</cbc:TaxExemptionReason>');
    expect(xml).not.toContain('<cac:Delivery>');
    expect(invoicePdf(service).length).toBeGreaterThan(1000);
  });
});

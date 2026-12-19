/**
 * The shop in more than one currency (ADR 0134 d1–d3): converting and
 * rounding, the owner's own prices, the banks' files and the rate between two
 * currencies, the buyer's currency, the pages drawn in each, the switcher,
 * the cart and the order in the buyer's currency, and the invoice that also
 * gives the seller's currency.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bnrRatesOf,
  buyerCurrency,
  cleanCurrencies,
  convert,
  convertPrice,
  ecbRatesOf,
  invoiceNumber,
  languageCurrency,
  normalizeProduct,
  normalizeSeller,
  normalizeShopSettings,
  priceIn,
  rateBetween,
} from '../src/core/index.ts';
import { invoiceDoc, ublOf } from '../src/parts/shop/invoice.ts';
import { invoicePdf } from '../src/parts/shop/invoice-pdf.ts';
import type { Order } from '../src/parts/shop/pages.ts';
import { BNR_RATES, ECB_RATES, keepRates } from '../src/parts/shop/rates.ts';
import { SITE_SCRIPT } from '../src/site/site-script.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-currencies-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

const ECB = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<gesmes:subject>Reference rates</gesmes:subject>
<Cube><Cube time='2026-12-15'><Cube currency='USD' rate='1.0500'/><Cube currency='HUF' rate='400.00'/><Cube currency='RON' rate='5.0000'/><Cube currency='JPY' rate='160.00'/></Cube></Cube>
</gesmes:Envelope>`;
const BNR = `<?xml version="1.0" encoding="utf-8"?>
<DataSet xmlns="http://www.bnr.ro/xsd"><Header><Publisher>National Bank of Romania</Publisher><PublishingDate>2026-12-15</PublishingDate><MessageType>DR</MessageType></Header>
<Body><Subject>Reference rates</Subject><OrigCurrency>RON</OrigCurrency>
<Cube date="2026-12-15"><Rate currency="EUR">4.9750</Rate><Rate currency="HUF" multiplier="100">1.2500</Rate><Rate currency="USD">4.7500</Rate></Cube></Body></DataSet>`;

describe('converting, rounding and the owner’s own prices', () => {
  test('each rounding, a currency without minor units, a sale kept only below the price', () => {
    const eur = { code: 'EUR', rate: 0.201, rounding: 'none' as const };
    expect(convert(4999, eur)).toBe(1005);
    expect(convert(4999, { ...eur, rounding: 'whole' })).toBe(1000);
    expect(convert(24600, { ...eur, rounding: '99' })).toBe(4999);
    expect(convert(24876, { ...eur, rounding: '99' })).toBe(4999);
    expect(convert(100, { ...eur, rounding: '99' })).toBe(99);
    expect(convert(1000, { code: 'JPY', rate: 32.1, rounding: 'none' })).toBe(32100);
    expect(convert(1001, { code: 'JPY', rate: 32.1, rounding: 'none' })).toBe(32100);
    expect(convertPrice({ price: 10000, sale: 9990 }, { ...eur, rounding: 'whole' })).toEqual({ price: 2000, sale: null });
  });

  test('the currencies kept: known codes, once each, with a rate; the prices a product keeps', () => {
    expect(cleanCurrencies([{ code: 'eur', rate: '0,2010', rounding: '99', source: 'bnr', day: '2026-12-15' }, { code: 'EUR', rate: 1 }, { code: 'XXQ', rate: 1 }, { code: 'USD', rate: 0 }, { code: 'GBP', rate: 0.17, day: '2026-12-15' }])).toEqual([
      { code: 'EUR', rate: 0.201, rounding: '99', source: 'bnr', day: '2026-12-15' },
      { code: 'GBP', rate: 0.17, rounding: 'none', source: 'typed', day: '' },
    ]);
    expect(normalizeShopSettings({}).currencies).toEqual([]);
    const product = normalizeProduct({
      price: '100',
      sale: '90',
      prices: { eur: { price: '19.99', sale: '25' }, USD: { sale: '' }, nonsense: { price: 1 } },
      options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
      variants: { M: { price: '120' }, L: { prices: { EUR: { price: '29' } } } },
    });
    expect(product.prices).toEqual({ EUR: { price: 1999, sale: null } });
    expect(product.variants.L).toEqual({ price: null, sale: null, sku: '', weight: null, prices: { EUR: { price: 2900, sale: null } } });
    const eur = { code: 'EUR', rate: 0.2, rounding: 'none' as const };
    const usd = { code: 'USD', rate: 0.21, rounding: 'whole' as const };
    // The product's own price there; a combination without a price of its own takes it, one with its own is converted.
    expect(priceIn(product, 'S', eur)).toMatchObject({ price: 1999, sale: null });
    expect(priceIn(product, 'M', eur)).toMatchObject({ price: 2400, sale: null });
    expect(priceIn(product, 'L', eur)).toMatchObject({ price: 2900, sale: null });
    expect(priceIn(product, 'S', usd)).toMatchObject({ price: 2100, sale: 1900 });
    expect(priceIn(product, 'S', null)).toMatchObject({ price: 10000, sale: 9000 });
  });
});

describe('rates and the buyer’s currency', () => {
  test('the banks’ files, BNR for the leu, the ECB crossed through the euro', () => {
    const ecb = ecbRatesOf(ECB);
    const bnr = bnrRatesOf(BNR);
    expect(ecb).toEqual({ day: '2026-12-15', rates: { USD: 1.05, HUF: 400, RON: 5, JPY: 160 } });
    expect(bnr).toEqual({ day: '2026-12-15', rates: { EUR: 4.975, HUF: 0.0125, USD: 4.75 } });
    expect(ecbRatesOf('<html>nothing</html>')).toBeNull();
    const kept = { at: '', tried: '', ecb: ecb ?? undefined, bnr: bnr ?? undefined };
    expect(rateBetween(kept, 'RON', 'EUR')).toEqual({ rate: 0.201005, source: 'bnr', day: '2026-12-15' });
    expect(rateBetween(kept, 'EUR', 'RON')).toEqual({ rate: 4.975, source: 'bnr', day: '2026-12-15' });
    expect(rateBetween(kept, 'EUR', 'USD')).toEqual({ rate: 1.05, source: 'ecb', day: '2026-12-15' });
    expect(rateBetween(kept, 'USD', 'HUF')).toEqual({ rate: 380.952, source: 'ecb', day: '2026-12-15' });
    expect(rateBetween(kept, 'RON', 'JPY')).toEqual({ rate: 32, source: 'ecb', day: '2026-12-15' });
    expect(rateBetween(kept, 'RON', 'MDL')).toBeNull();
  });

  test('the language’s country’s currency when sold in, the one chosen, else the main one', () => {
    expect(languageCurrency('ro')).toBe('RON');
    expect(languageCurrency('bg')).toBe('EUR');
    expect(languageCurrency('de-CH')).toBe('CHF');
    expect(languageCurrency('en')).toBe('');
    const sold = [{ code: 'EUR' }, { code: 'HUF' }];
    expect(buyerCurrency('RON', sold, 'de')).toBe('EUR');
    expect(buyerCurrency('RON', sold, 'hu')).toBe('HUF');
    expect(buyerCurrency('RON', sold, 'pl')).toBe('RON');
    expect(buyerCurrency('RON', sold, 'en')).toBe('RON');
    expect(buyerCurrency('RON', sold, 'de', 'huf')).toBe('HUF');
    expect(buyerCurrency('RON', sold, 'de', 'USD')).toBe('EUR');
    expect(buyerCurrency('RON', sold, 'de', 'RON')).toBe('RON');
  });

  test('read once a day by the clock, a bank that does not answer keeps its last rates', async () => {
    const store = await Store.open(join(dir, 'rates.db'));
    try {
      const asked: string[] = [];
      let bnrUp = true;
      const fetcher = (async (url: string | URL | Request) => {
        asked.push(String(url));
        if (String(url) === BNR_RATES && !bnrUp) return new Response('down', { status: 503 });
        return new Response(String(url) === ECB_RATES ? ECB : BNR);
      }) as typeof fetch;
      const day = new Date('2026-12-15T15:00:00Z');
      const first = await keepRates(store, day, fetcher);
      expect(asked).toEqual([ECB_RATES, BNR_RATES]);
      expect(first.ecb?.rates.USD).toBe(1.05);
      expect(first.bnr?.rates.EUR).toBe(4.975);
      // The same day: kept.
      await keepRates(store, new Date('2026-12-15T20:00:00Z'), fetcher);
      expect(asked.length).toBe(2);
      // The next day, BNR down: the ECB's new, BNR's kept.
      bnrUp = false;
      const next = await keepRates(store, new Date('2026-12-16T15:00:00Z'), fetcher);
      expect(asked.length).toBe(4);
      expect(next.bnr?.rates.EUR).toBe(4.975);
      expect(next.at).toBe('2026-12-16T15:00:00.000Z');
    } finally {
      await store.close();
    }
  });
});

async function admin(store: Store) {
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async () => {}, from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  return { editor, call };
}

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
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
  const read = async (method: string, path: string, fields?: Record<string, string>): Promise<string> => (await (await go(method, path, fields)).text()).replace(/\u00a0/g, ' ');
  return { go, read, jar };
}

describe('the site in two currencies', () => {
  test('pages carry both prices, the switcher keeps the choice, the cart and the order are in euro', async () => {
    const store = await Store.open(join(dir, 'shop.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [], business: { currency: 'RON' }, header: { cart: true } });
    await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
    await store.publish('');
    await store.setShopRates({ at: new Date().toISOString(), tried: new Date().toISOString(), ecb: ecbRatesOf(ECB), bnr: bnrRatesOf(BNR) });
    const { editor, call } = await admin(store);
    let clock = 0;
    const runtime = startRuntime(store, { listen: false, log: () => {}, now: () => clock });
    try {
      await call('PUT', '/api/shop', { on: true });
      const saved = await call('PUT', '/api/shop', { cod: true, terms: '/terms/', shipping: [{ id: 'courier', name: 'Courier', price: '20', free: '500' }], currencies: [{ code: 'EUR', rate: 0.2, rounding: '99', source: 'bnr', day: '2026-12-15' }] });
      expect(saved.status).toBe(200);
      expect((saved.body.settings as { currencies: unknown[] }).currencies).toEqual([{ code: 'EUR', rate: 0.2, rounding: '99', source: 'bnr', day: '2026-12-15' }]);
      // Today's rates, as the owner reads them in Settings → Shop.
      const rates = await call('GET', '/api/shop/rates');
      expect(rates.body.main).toBe('RON');
      expect((rates.body.today as Record<string, unknown>).EUR).toEqual({ rate: 0.201005, source: 'bnr', day: '2026-12-15' });

      await store.saveEntry('products', { title: 'Mug', product: { price: '100' } });
      await store.saveEntry('products', { title: 'Vase', product: { price: '250', prices: { EUR: { price: '45' } } } });
      await store.publishEntry('products', 'mug');
      await store.publishEntry('products', 'vase');
      clock += 2000;

      // Each price drawn in both, the language's shown; the switcher beside the languages.
      const page = (await (await runtime.fetch(new Request('https://example.com/products/mug/'))).text()).replace(/\u00a0/g, ' ');
      expect(page).toContain('<span data-currency="RON">RON 100.00</span>');
      expect(page).toContain('<span data-currency="EUR" hidden="">€19.99</span>');
      expect(page).toContain('<nav class="site-currencies" aria-label="Currencies">');
      expect(page).toContain('href="/_/currency?c=EUR" data-currency-to="EUR"');
      expect(page).toContain('/assets/site.js');
      expect(SITE_SCRIPT).toContain('uhlaka_currency');
      const vase = (await (await runtime.fetch(new Request('https://example.com/products/vase/'))).text()).replace(/\u00a0/g, ' ');
      expect(vase).toContain('<span data-currency="EUR" hidden="">€45.00</span>');

      const tab = browser((r) => runtime.fetch(r));
      // A currency the shop does not sell in is not kept.
      let chose = await tab.go('GET', '/_/currency?c=USD', undefined, { referer: 'https://example.com/products/mug/' });
      expect(chose.status).toBe(303);
      expect(chose.headers.get('set-cookie')).toBeNull();
      chose = await tab.go('GET', '/_/currency?c=EUR', undefined, { referer: 'https://example.com/products/mug/' });
      expect(chose.headers.get('location')).toBe('/products/mug/');
      expect(tab.jar.get('uhlaka_currency')).toBe('EUR');
      // Back to elsewhere: never another site.
      chose = await tab.go('GET', '/_/currency?c=EUR', undefined, { referer: 'https://evil.example/x' });
      expect(chose.headers.get('location')).toBe('/');

      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '2' });
      await tab.go('POST', '/_/cart', { product: 'products/vase', quantity: '1' });
      let cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain('€19.99');
      expect(cart).toContain('€45.00');
      // Delivery at the frozen rate, to the cent: 20 RON is 4 EUR.
      expect(cart).toContain('Courier: €4.00');
      cart = await tab.read('GET', '/_/checkout');
      // 2 × 19.99 + 45 + 4.
      expect(/name="total" value="(\d+)"/.exec(cart)?.[1]).toBe('8898');
      const placed = await tab.go('POST', '/_/checkout', { name: 'Ana Pop', email: 'ana@example.com', phone: '+40 712 345 678', street: 'Str. Mare 1', town: 'Cluj', county: 'Cluj', payment: 'cod', shipping: 'courier', terms: 'yes', total: '8898' });
      expect(placed.status).toBe(303);
      const orders = (await call('GET', '/api/shop/orders')).body.orders as { id: string; total: number; currency: string }[];
      expect(orders.map((o) => [o.total, o.currency])).toEqual([[8898, 'EUR']]);
      const order = (await call('GET', `/api/shop/orders?id=${orders[0]?.id}`)).body.order as Order;
      expect(order.data.exchange).toEqual({ main: 'RON', rate: 0.2 });

      // Back to the main currency: the cart follows the choice.
      await tab.go('GET', '/_/currency?c=RON');
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain("RON 100.00");
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

describe('an invoice in another currency', () => {
  const order: Order = {
    id: 'o3',
    number: 1050,
    secret: 'secret-of-the-order-1050-abcdefghijkl',
    state: 'paid',
    email: 'ana@example.com',
    visitorId: '',
    language: 'en',
    total: 12100,
    createdAt: '2026-12-15T10:00:00Z',
    updatedAt: '2026-12-15T10:00:00Z',
    data: {
      buyer: { name: 'Ana Pop', email: 'ana@example.com', phone: '', street: 'Str. Mare 1', town: 'Cluj', county: 'Cluj', postcode: '', country: 'RO', company: null },
      lines: [{ product: 'products/mug', variant: '', name: 'Mug', sku: 'M1', price: 12100, quantity: 1, rate: 21 }],
      shipping: { id: '', name: '', price: 0, pickup: '' },
      payment: 'transfer',
      transfer: null,
      totals: { subtotal: 12100, shipping: 0, total: 12100, vat: [[21, 2100]] },
      vat: true,
      currency: 'EUR',
      exchange: { main: 'RON', rate: 0.2 },
      note: '',
      tracking: '',
      history: [],
    },
  };
  const seller = normalizeSeller({ name: 'Atelier SRL', street: 'Str. Lungă 12', town: 'Brașov', country: 'RO', vatId: 'RO12345678', email: 'facturi@atelier.ro' });
  const made = { kind: 'invoice' as const, series: 'UH', seq: 9, number: invoiceNumber('UH', 9, 4), at: new Date('2026-12-16T10:00:00Z'), paid: true, paymentName: 'Bank transfer', fallbackCountry: 'RO' };

  test('the rate, whose and of which day, and the VAT in the seller’s currency, in the PDF and the UBL', () => {
    const doc = invoiceDoc(order, seller, { ...made, exchange: { code: 'RON', rate: 4.975, source: 'bnr', day: '2026-12-15' } });
    expect(doc.currency).toBe('EUR');
    expect(doc.taxCurrency).toEqual({ code: 'RON', rate: 4.975, source: 'bnr', day: '2026-12-15', vat: 10448 });
    const xml = ublOf(doc);
    expect(xml).toContain('<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>');
    expect(xml).toContain('<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">21.00</cbc:TaxAmount>');
    expect(xml).toContain('<cac:TaxTotal><cbc:TaxAmount currencyID="RON">104.48</cbc:TaxAmount></cac:TaxTotal>');
    expect(invoicePdf(doc).length).toBeGreaterThan(1000);
    // In the seller's own currency, nothing more.
    const home = invoiceDoc({ ...order, data: { ...order.data, currency: 'RON', exchange: undefined } }, seller, made);
    expect(home.taxCurrency).toBeUndefined();
    expect(ublOf(home)).not.toContain('TaxCurrencyCode');
  });
});

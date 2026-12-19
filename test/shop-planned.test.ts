/**
 * The shop's planned pieces (ADR 0151 d1–d3): a sale planned for some days,
 * products ordered on backorder, and coupons limited to products or
 * categories, to some buyers, or making delivery free.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { couponFor, couponTakes, normalizeCoupon, normalizeProduct, normalizeShopSettings, onBackorder, priceOf, saleOn, saleState, type ShopShown } from '../src/core/index.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { totalsOf } from '../src/parts/shop/shop.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-planned-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: [] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

async function admin(store: Store) {
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async () => {}, from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    const text = await response.text();
    try {
      return { status: response.status, body: JSON.parse(text) as Record<string, unknown> };
    } catch {
      return { status: response.status, body: {} };
    }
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
        headers: { ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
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
  return { go, read };
}

const buyer = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', shipping: 'm1', payment: 'cod', terms: 'yes' };
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;

describe('a sale planned for some days (ADR 0151 d1)', () => {
  test('holds from its first day through its last, by the UTC day', () => {
    const product = normalizeProduct({ price: '50', sale: '40', saleFrom: '2026-12-20', saleUntil: '2026-12-26' });
    expect(product).toMatchObject({ saleFrom: '2026-12-20', saleUntil: '2026-12-26' });
    expect(saleOn(product, new Date('2026-12-19T23:59:59Z'))).toBe(false);
    expect(saleOn(product, new Date('2026-12-20T00:00:00Z'))).toBe(true);
    expect(saleOn(product, new Date('2026-12-26T23:00:00Z'))).toBe(true);
    expect(saleOn(product, new Date('2026-12-27T00:00:00Z'))).toBe(false);
    expect(priceOf(product, '', new Date('2026-12-19T12:00:00Z'))).toEqual({ price: 5000, sale: null, sku: '' });
    expect(priceOf(product, '', new Date('2026-12-21T12:00:00Z'))).toEqual({ price: 5000, sale: 4000, sku: '' });
    expect(saleState(product, new Date('2026-12-21T12:00:00Z'))).toBe('on');
    expect(saleState(product, new Date('2027-01-01T12:00:00Z'))).toBe('off');
    expect(saleState(normalizeProduct({ price: '50', sale: '40' }))).toBe('');
    // Days that are not days are not kept; a last day before the first keeps only the first.
    expect(normalizeProduct({ price: '5', saleFrom: 'soon', saleUntil: '2026-13-01' })).not.toHaveProperty('saleFrom');
    const backwards = normalizeProduct({ price: '5', saleFrom: '2026-12-20', saleUntil: '2026-12-01' });
    expect(backwards.saleFrom).toBe('2026-12-20');
    expect(backwards).not.toHaveProperty('saleUntil');
    // Only from a day, it holds for good after it.
    expect(saleOn(normalizeProduct({ price: '5', sale: '4', saleFrom: '2026-12-20' }), new Date('2030-01-01'))).toBe(true);
  });

  test('a product page and the cart show the sale only in its days', async () => {
    const store = await site('sale');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      await store.saveEntry('products', { title: 'Later', product: { price: '50', sale: '40', saleFrom: day(5), saleUntil: day(9) } });
      await store.publishEntry('products', 'later');
      await store.saveEntry('products', { title: 'Now', product: { price: '50', sale: '40', saleFrom: day(-1), saleUntil: day(1) } });
      await store.publishEntry('products', 'now');
      const tab = browser((r) => runtime.fetch(r));
      const later = await tab.read('GET', '/products/later/');
      expect(later).toContain('RON 50.00');
      expect(later).not.toContain('RON 40.00');
      const now = await tab.read('GET', '/products/now/');
      expect(now).toContain('RON 40.00');
      expect(now).toContain('data-sale-until');
      await tab.go('POST', '/_/cart', { product: 'products/later', quantity: '1' });
      await tab.go('POST', '/_/cart', { product: 'products/now', quantity: '1' });
      const cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain('RON 90.00');
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

describe('backorders (ADR 0151 d2)', () => {
  test('only a counted product that is no gift card is ordered on backorder, and only once none is left', () => {
    expect(normalizeProduct({ price: '5', counted: true, backorders: true }).backorders).toBe(true);
    expect(normalizeProduct({ price: '5', backorders: true })).not.toHaveProperty('backorders');
    expect(normalizeProduct({ price: '5', counted: true, giftCard: true, backorders: true })).not.toHaveProperty('backorders');
    const product = normalizeProduct({ price: '5', counted: true, backorders: true });
    const shown = (left: number) => ({ stock: { 'products/mug': left } }) as unknown as ShopShown;
    expect(onBackorder(shown(2), product, 'products/mug')).toBe(false);
    expect(onBackorder(shown(0), product, 'products/mug')).toBe(true);
    expect(onBackorder(shown(-3), product, 'products/mug')).toBe(true);
  });

  test('bought past the stock, the order says how many wait, and the stock goes below 0', async () => {
    const store = await site('backorders');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      await store.saveEntry('products', { title: 'Mug', product: { price: '50', counted: true, backorders: true } });
      await store.publishEntry('products', 'mug');
      expect((await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': 1 } })).status).toBe(200);
      await call('PUT', '/api/shop', { cod: true, shipping: [{ name: 'Courier', price: '20' }], terms: '/terms/' });
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '3' });
      const cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain('RON 150.00');
      await tab.go('POST', '/_/cart', { shipping: 'm1' });
      const checkout = await tab.read('GET', '/_/checkout');
      expect((await tab.go('POST', '/_/checkout', { ...buyer, total: totalIn(checkout) })).status).toBe(303);
      const [order] = (await call('GET', '/api/shop/orders')).body.orders as { id: string }[];
      const full = (await call('GET', `/api/shop/orders?id=${order?.id}`)).body.order as { data: { lines: { quantity: number; backorder?: number }[] } };
      expect(full.data.lines[0]).toMatchObject({ quantity: 3, backorder: 2 });
      expect((await call('GET', '/api/shop/stock?kind=products&slug=mug')).body.stock).toEqual({ '': -2 });
      // The owner may write a stock below 0 for it, never for a product without backorders: there it is not kept.
      expect((await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': -5 } })).status).toBe(200);
      await store.saveEntry('products', { title: 'Bowl', product: { price: '30', counted: true } });
      await store.publishEntry('products', 'bowl');
      expect((await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'bowl', stock: { '': -1 } })).body.stock).toEqual({});
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

describe('coupons with limits (ADR 0151 d3)', () => {
  test('keeps products, categories, addresses and domains, free delivery and renewals', () => {
    const coupon = normalizeCoupon({ code: 'mugs', value: 10, products: 'products/mug\nnot a product\nproducts/mug', categories: ['Kitchen'], emails: 'Ana@Example.com, @atelier.ro, nope', free: true, renewals: true });
    expect(coupon).toEqual({ code: 'MUGS', kind: 'percent', value: 10, ends: '', uses: null, used: 0, minimum: null, products: ['products/mug'], categories: ['Kitchen'], emails: ['ana@example.com', '@atelier.ro'], free: true, renewals: true });
    // Only free delivery: nothing else taken off.
    expect(normalizeCoupon({ code: 'SHIP', free: true })).toMatchObject({ value: 0, free: true });
    expect(normalizeCoupon({ code: 'NONE' })).toBeNull();
    expect(couponTakes(coupon!, 'products/mug', [])).toBe(true);
    expect(couponTakes(coupon!, 'products/bowl', ['kitchen'])).toBe(true);
    expect(couponTakes(coupon!, 'products/bowl', ['Garden'])).toBe(false);
    expect(couponTakes({}, 'products/bowl', [])).toBe(true);
    expect(couponFor(coupon!, 'ANA@example.com')).toBe(true);
    expect(couponFor(coupon!, 'ion@atelier.ro')).toBe(true);
    expect(couponFor(coupon!, 'ion@example.com')).toBe(false);
    expect(couponFor(coupon!, '')).toBe(false);
    expect(couponFor({}, '')).toBe(true);
  });

  test('takes off only the lines it is for, shares the VAT by them, and makes delivery free', () => {
    const settings = normalizeShopSettings({ on: true, rates: [21, 11] });
    const courier = { id: 'm1', name: 'Courier', price: 2000, free: null, pickup: '' };
    const lines = [
      { price: 10000, quantity: 1, rate: 21, off: true },
      { price: 5000, quantity: 1, rate: 11, off: false },
    ];
    const totals = totalsOf(lines, courier, settings, { code: 'TEN', kind: 'percent', value: 10, free: true });
    expect(totals.discount).toBe(1000);
    expect(totals.shipping).toBe(0);
    expect(totals.freeShipping).toBe(true);
    expect(totals.total).toBe(14000);
    // The 11% line keeps its whole VAT; only the 21% one shares the discount.
    expect(totals.vat.find(([r]) => r === 11)?.[1]).toBe(Math.round((5000 * 11) / 111));
    expect(totalsOf(lines, courier, settings, { code: 'S', kind: 'amount', value: 2000 }).shipping).toBe(2000);
  });

  test('in the cart and at checkout: kept by the admin, for some products and some buyers only', async () => {
    const store = await site('limits');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      await store.saveEntry('products', { title: 'Mug', categories: ['Kitchen'], product: { price: '50' } });
      await store.publishEntry('products', 'mug');
      await store.saveEntry('products', { title: 'Seeds', product: { price: '30' } });
      await store.publishEntry('products', 'seeds');
      await call('PUT', '/api/shop', { cod: true, shipping: [{ name: 'Courier', price: '20' }], terms: '/terms/' });
      const saved = await call('PUT', '/api/shop/coupons', { code: 'KITCHEN', value: 10, categories: ['Kitchen'], emails: ['@example.com'], free: true });
      expect(saved.status).toBe(200);
      expect(saved.body.coupons).toEqual([{ code: 'KITCHEN', kind: 'percent', value: 10, ends: '', uses: null, used: 0, minimum: null, categories: ['Kitchen'], emails: ['@example.com'], free: true }]);
      expect((await call('PUT', '/api/shop/coupons', { code: 'SEEDLESS', kind: 'amount', value: '5', products: ['products/seeds'] })).status).toBe(200);
      // Read back with its limits after the shop is opened again from the database.
      expect(((await call('GET', '/api/shop/coupons')).body.coupons as { code: string; products?: string[] }[]).find((c) => c.code === 'SEEDLESS')?.products).toEqual(['products/seeds']);

      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      await tab.go('POST', '/_/cart', { product: 'products/seeds', quantity: '1' });
      await tab.go('POST', '/_/cart', { coupon: 'kitchen', shipping: 'm1' });
      let cart = await tab.read('GET', '/_/cart');
      expect(cart).toContain('data-coupon-not');
      expect(cart).toContain('−RON 5.00');
      // 80 − 5, and delivery free.
      const checkout = await tab.read('GET', '/_/checkout');
      expect(totalIn(checkout)).toBe('7500');
      // Another address is told the coupon is not for it.
      const refused = await tab.go('POST', '/_/checkout', { ...buyer, email: 'ion@other.org', total: '7500' });
      expect(refused.status).toBe(400);
      expect((await refused.text()).replace(/\u00a0/g, ' ')).toContain('The coupon KITCHEN is not for this e-mail address');
      expect((await tab.go('POST', '/_/checkout', { ...buyer, total: '7500' })).status).toBe(303);
      const [order] = (await call('GET', '/api/shop/orders')).body.orders as { id: string; total: number }[];
      expect(order?.total).toBe(7500);

      // A coupon for nothing in the cart says so.
      const other = browser((r) => runtime.fetch(r));
      await other.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      await other.go('POST', '/_/cart', { coupon: 'SEEDLESS' });
      cart = await other.read('GET', '/_/cart');
      expect(cart).toContain('The coupon SEEDLESS is not for anything in your cart.');

      // Deleted, its limits go with it.
      expect((await call('DELETE', '/api/shop/coupons?code=SEEDLESS')).status).toBe(200);
      expect(await store.database().rows('SELECT code FROM shop_coupon_limits WHERE code = ?', ['SEEDLESS'])).toHaveLength(0);
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

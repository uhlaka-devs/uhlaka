/**
 * The shop's pieces left out by ADR 0151 and built before beta 1 (ADR 0154
 * d1, d2): coupons that leave some products or sales alone, a limit for each
 * buyer, pieces made cheaper ("buy one, get one"), and a sale planned by the
 * hour.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { couponPieces, couponTakes, normalizeCoupon, normalizeProduct, normalizeShopSettings, saleNext, saleOn, sameMailbox, samePhone, shopMinute } from '../src/core/index.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { totalsOf } from '../src/parts/shop/shop.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-postponed-'));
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


describe('coupons that leave things alone, a limit for each buyer, pieces made cheaper (ADR 0154 d1)', () => {
  test('keeps what it never takes, the limit for each buyer, and buy / get / once', () => {
    expect(normalizeCoupon({ code: 'b1g1', kind: 'items', buy: '1', get: '1' })).toEqual({ code: 'B1G1', kind: 'items', value: 100, ends: '', uses: null, used: 0, minimum: null, buy: 1, get: 1 });
    expect(normalizeCoupon({ code: 'HALF', kind: 'items', value: 50, buy: 0, get: 1 })).toMatchObject({ buy: 0, get: 1, once: true, value: 50 });
    expect(normalizeCoupon({ code: 'X', kind: 'items', value: 101 })).toBeNull();
    expect(normalizeCoupon({ code: 'BIG', kind: 'items', buy: 500, get: 0 })).toMatchObject({ buy: 99, get: 1 });
    expect(normalizeCoupon({ code: 'NOT', value: 10, notProducts: ['products/mug', 'bad slug'], notCategories: 'Sale, Outlet', notSale: true, perBuyer: '2' })).toMatchObject({ notProducts: ['products/mug'], notCategories: ['Sale', 'Outlet'], notSale: true, perBuyer: 2 });
    // A percentage or a sum carries none of the pieces' parts.
    expect(normalizeCoupon({ code: 'P', value: 10, buy: 2, get: 1 })).not.toHaveProperty('buy');
  });

  test('what it never takes wins over what it names', () => {
    const coupon = { products: ['products/mug'], categories: ['Kitchen'], notProducts: ['products/pan'], notCategories: ['Outlet'], notSale: true as const };
    expect(couponTakes(coupon, 'products/mug', [])).toBe(true);
    expect(couponTakes(coupon, 'products/mug', [], true)).toBe(false);
    expect(couponTakes(coupon, 'products/pan', ['Kitchen'])).toBe(false);
    expect(couponTakes(coupon, 'products/bowl', ['Kitchen', 'outlet'])).toBe(false);
    expect(couponTakes({ notSale: true }, 'products/any', [])).toBe(true);
  });

  test('the cheapest pieces are made cheaper, for every group or once', () => {
    const lines = [{ price: 5000, quantity: 1 }, { price: 3000, quantity: 2 }, { price: 1000, quantity: 1 }];
    // Buy one, get one free: 4 pieces, 2 free, the two cheapest (10 and 30).
    expect(couponPieces({ value: 100, buy: 1, get: 1 }, lines)).toEqual([0, 3000, 1000]);
    // Three for two: one group of three, the cheapest free.
    expect(couponPieces({ value: 100, buy: 2, get: 1 }, lines)).toEqual([0, 0, 1000]);
    // Once: only one group, whatever the cart holds.
    expect(couponPieces({ value: 100, buy: 1, get: 1, once: true }, lines)).toEqual([0, 0, 1000]);
    // The cheapest at half price.
    expect(couponPieces({ value: 50, buy: 0, get: 1, once: true }, lines)).toEqual([0, 0, 500]);
    expect(couponPieces({ value: 100, buy: 1, get: 1 }, [{ price: 5000, quantity: 1 }])).toEqual([0]);
  });

  test('each VAT rate gives up exactly what its pieces gave', () => {
    const settings = normalizeShopSettings({ vat: true, rates: [21, 11] });
    const lines = [{ price: 6000, quantity: 1, rate: 21 }, { price: 2000, quantity: 1, rate: 11 }];
    const totals = totalsOf(lines, null, settings, { code: 'B1G1', kind: 'items', value: 100, buy: 1, get: 1 });
    expect(totals).toMatchObject({ coupon: 'B1G1', discount: 2000, total: 6000 });
    // The book at 11% was free: its VAT is gone, the 21% line keeps all of its own.
    expect(totals.vat).toEqual([[21, Math.round((6000 * 21) / 121)]]);
  });

  test('in the cart: sales left alone, the cheapest free; at checkout, one use for each buyer', async () => {
    const store = await site('pieces');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      await call('PUT', '/api/shop', { cod: true, shipping: [{ name: 'Courier', price: '20' }], terms: '/terms/' });
      await store.saveEntry('products', { title: 'Mug', product: { price: '50' } });
      await store.publishEntry('products', 'mug');
      await store.saveEntry('products', { title: 'Cup', product: { price: '30' } });
      await store.publishEntry('products', 'cup');
      await store.saveEntry('products', { title: 'Plate', product: { price: '40', sale: '20' } });
      await store.publishEntry('products', 'plate');
      const saved = await call('PUT', '/api/shop/coupons', { code: 'PAIR', kind: 'items', buy: '1', get: '1', notSale: true, perBuyer: '1' });
      expect(saved.status).toBe(200);
      expect((saved.body.coupon as Record<string, unknown>)).toMatchObject({ kind: 'items', value: 100, buy: 1, get: 1, notSale: true, perBuyer: 1 });
      // Read back from the database with its parts.
      expect(((await call('GET', '/api/shop/coupons')).body.coupons as Record<string, unknown>[])[0]).toMatchObject({ buy: 1, get: 1, notSale: true, perBuyer: 1 });

      const tab = browser((r) => runtime.fetch(r));
      for (const product of ['products/mug', 'products/cup', 'products/plate']) await tab.go('POST', '/_/cart', { product, quantity: '1' });
      await tab.go('POST', '/_/cart', { coupon: 'pair', shipping: 'm1' });
      const cart = await tab.read('GET', '/_/cart');
      // The plate on sale is left alone; of the mug and the cup, the cup is free.
      expect(cart).toContain('data-coupon-not');
      expect(cart).toContain('−RON 30.00');
      const checkout = await tab.read('GET', '/_/checkout');
      expect(totalIn(checkout)).toBe(String(5000 + 3000 + 2000 - 3000 + 2000));
      expect((await tab.go('POST', '/_/checkout', { ...buyer, total: totalIn(checkout) })).status).toBe(303);

      // The same buyer again, by another spelling of the address: refused at checkout.
      const again = browser((r) => runtime.fetch(r));
      await again.go('POST', '/_/cart', { product: 'products/mug', quantity: '2' });
      await again.go('POST', '/_/cart', { coupon: 'PAIR', shipping: 'm1' });
      const page = await again.read('GET', '/_/checkout');
      const refused = await again.go('POST', '/_/checkout', { ...buyer, email: 'Ana+2@example.com', total: totalIn(page) });
      expect(refused.status).toBe(400);
      expect((await refused.text()).replace(/\u00a0/g, ' ')).toContain('You have already used the coupon PAIR as often as it may be used by one buyer');
      // Another buyer is not.
      expect((await again.go('POST', '/_/checkout', { ...buyer, email: 'ion@other.org', phone: '0733 111 222', total: totalIn(page) })).status).toBe(303);
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });

  test('a mailbox and a phone told apart as one', () => {
    expect(sameMailbox(' Ana.Pop+shop@GoogleMail.com ')).toBe('anapop@gmail.com');
    expect(sameMailbox('ana.pop+x@example.com')).toBe('ana.pop@example.com');
    expect(samePhone('+40 (722) 000-000')).toBe(samePhone('0722000000'));
    expect(samePhone('12')).toBe('');
  });
});

describe('a sale planned by the hour (ADR 0154 d2)', () => {
  test('a minute is kept in UTC, with the zone it was chosen in; a day still holds all of it', () => {
    expect(shopMinute('2026-12-24T18:00')).toBe('2026-12-24T18:00Z');
    expect(shopMinute('2026-12-24T18:00+02:00')).toBe('2026-12-24T16:00Z');
    expect(shopMinute('soon')).toBe('');
    const product = normalizeProduct({ price: '50', sale: '40', saleFrom: '2026-12-24T16:00Z', saleUntil: '2026-12-26', saleZone: 'Europe/Bucharest' });
    expect(product).toMatchObject({ saleFrom: '2026-12-24T16:00Z', saleUntil: '2026-12-26', saleZone: 'Europe/Bucharest' });
    expect(saleOn(product, new Date('2026-12-24T15:59:00Z'))).toBe(false);
    expect(saleOn(product, new Date('2026-12-24T16:00:00Z'))).toBe(true);
    expect(saleOn(product, new Date('2026-12-26T23:59:00Z'))).toBe(true);
    expect(saleOn(product, new Date('2026-12-27T00:00:00Z'))).toBe(false);
    expect(saleNext(product, new Date('2026-12-24T10:00:00Z'))).toBe(Date.parse('2026-12-24T16:00:00Z'));
    expect(saleNext(product, new Date('2026-12-25T10:00:00Z'))).toBe(Date.parse('2026-12-27T00:00:00Z'));
    // An end at or before the start is dropped; a zone it does not know, and one with days only, are not kept.
    expect(normalizeProduct({ price: '5', sale: '4', saleFrom: '2026-12-24T18:00Z', saleUntil: '2026-12-24T17:00Z' })).not.toHaveProperty('saleUntil');
    expect(normalizeProduct({ price: '5', sale: '4', saleFrom: '2026-12-24T18:00Z', saleZone: 'Mars/Base' })).not.toHaveProperty('saleZone');
    expect(normalizeProduct({ price: '5', sale: '4', saleFrom: '2026-12-24', saleZone: 'Europe/Bucharest' })).not.toHaveProperty('saleZone');
  });

  test('the page shows the sale from its minute and says the hour it ends in the owner\'s zone', async () => {
    const store = await site('hours');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      const minute = (offset: number): string => `${new Date(Date.now() + offset * 60_000).toISOString().slice(0, 16)}Z`;
      await store.saveEntry('products', { title: 'Soon', product: { price: '50', sale: '40', saleFrom: minute(90), saleUntil: minute(240), saleZone: 'Europe/Bucharest' } });
      await store.publishEntry('products', 'soon');
      await store.saveEntry('products', { title: 'Now', product: { price: '50', sale: '40', saleFrom: minute(-30), saleUntil: '2099-01-01T18:00Z', saleZone: 'Europe/Bucharest' } });
      await store.publishEntry('products', 'now');
      const tab = browser((r) => runtime.fetch(r));
      const soon = await tab.read('GET', '/products/soon/');
      expect(soon).not.toContain('RON 40.00');
      const now = await tab.read('GET', '/products/now/');
      expect(now).toContain('RON 40.00');
      // 18:00 UTC is 20:00 in Bucharest in January.
      expect(now).toContain('Sale until January 1 at 08:00 PM');
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

describe('the clock looks at a sale by the hour (ADR 0154 d2)', () => {
  test('the first look draws the site again; then nothing until the minute it starts, then again', async () => {
    const { openShop } = await import('../src/parts/shop/shop.ts');
    const { productsTypeFor } = await import('../src/parts/shop/gate.ts');
    const store = await site('sale-clock');
    await store.setShopSettings({ ...((await store.shopSettings()) as object | null), on: true });
    const type = await productsTypeFor(store);
    const now = await store.site();
    await store.setSite({ ...now, types: [...now.types.filter((t) => t.id !== type.id), type] });
    await store.saveEntry(type.id, { title: 'Scarf', product: { price: '50', sale: '40', saleFrom: '2026-12-24T16:00Z', saleUntil: '2026-12-26', saleZone: 'Europe/Bucharest' } });
    await store.publishEntry(type.id, 'scarf');
    await store.saveEntry(type.id, { title: 'Hat', product: { price: '30' } });
    await store.publishEntry(type.id, 'hat');
    let touched = 0;
    const touch = store.touch.bind(store);
    store.touch = async () => {
      touched++;
      return touch();
    };
    const shop = await openShop(store);
    await shop.chores(new Date('2026-12-24T15:00:00Z'));
    expect(touched).toBe(1);
    // Before the start: not looked at again, and nothing changed.
    await shop.chores(new Date('2026-12-24T15:30:00Z'));
    await shop.chores(new Date('2026-12-24T15:59:00Z'));
    expect(touched).toBe(1);
    // At the minute it starts: drawn again.
    await shop.chores(new Date('2026-12-24T16:00:00Z'));
    expect(touched).toBe(2);
    await shop.chores(new Date('2026-12-24T16:05:00Z'));
    expect(touched).toBe(2);
  });
});

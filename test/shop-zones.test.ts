/**
 * Shipping by zone (ADR 0134 d4): zones and prices by zone as kept, the ways
 * a country is offered, the cart asking the country first, and the checkout
 * refusing a country the shop does not deliver to.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliversTo, EU_COUNTRIES, methodsTo, normalizeShopSettings, zoneOf } from '../src/core/index.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-zones-'));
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


const buyer = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj-Napoca', county: 'Cluj', payment: 'cod', terms: 'yes' };
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;

const ZONED = {
  zones: [
    { id: 'home', name: 'Romania', countries: ['ro'] },
    { id: 'eu', name: 'EU', countries: [...EU_COUNTRIES] },
    { name: 'Nowhere', countries: [] },
  ],
  shipping: [
    { id: 'courier', name: 'Courier', price: '20', zones: { home: '20', eu: '45', gone: '9' } },
    { id: 'post', name: 'Post', price: '15' },
    { id: 'shop', name: 'Our shop', price: '0', pickup: 'Str. Mică 1, Cluj', zones: { home: '5' } },
  ],
};

describe('zones as kept', () => {
  test('cleaned, the first zone that lists a country wins, one rest of the world', () => {
    const s = normalizeShopSettings({ on: true, ...ZONED });
    expect(s.zones).toEqual([
      { id: 'home', name: 'Romania', countries: ['RO'], rest: false },
      { id: 'eu', name: 'EU', countries: [...EU_COUNTRIES], rest: false },
    ]);
    // Prices of zones there are not, and of a way picked up, are not kept.
    expect(s.shipping.map((m) => m.zones)).toEqual([{ home: 2000, eu: 4500 }, undefined, undefined]);
    expect(zoneOf(s.zones, 'RO')?.id).toBe('home');
    expect(zoneOf(s.zones, 'FR')?.id).toBe('eu');
    expect(zoneOf(s.zones, 'US')).toBeNull();
    const rest = normalizeShopSettings({ zones: [{ name: 'World', rest: true }, { name: 'Again', rest: true, countries: ['US'] }] }).zones;
    expect(rest.map((z) => z.rest)).toEqual([true, false]);
    expect(zoneOf(rest, 'JP')?.name).toBe('World');
    expect(zoneOf(rest, 'US')?.name).toBe('Again');
  });

  test('the ways a country is offered, at its price there', () => {
    const s = normalizeShopSettings({ on: true, ...ZONED });
    const offered = (country: string) => methodsTo(s, country).map((m) => `${m.id}:${m.price}`);
    expect(offered('RO')).toEqual(['courier:2000', 'post:1500', 'shop:0']);
    expect(offered('DE')).toEqual(['courier:4500', 'post:1500', 'shop:0']);
    // Outside every zone, only what is picked up; nothing sent.
    expect(offered('US')).toEqual(['shop:0']);
    expect(offered('')).toEqual(['shop:0']);
    expect(deliversTo(s, 'US')).toBe(false);
    expect(deliversTo(s, 'DE')).toBe(true);
    // Without zones, as before.
    const flat = normalizeShopSettings({ shipping: ZONED.shipping });
    expect(methodsTo(flat, 'US').map((m) => m.price)).toEqual([2000, 1500, 0]);
    expect(deliversTo(flat, 'US')).toBe(true);
  });
});

describe('the cart and the checkout by zone', () => {
  test('the country is asked first, the price follows it, a country not delivered to is refused', async () => {
    const store = await site('zones');
    const { editor, call } = await admin(store);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await call('PUT', '/api/shop', { on: true });
      await store.saveEntry('products', { title: 'Mug', product: { price: '50', vat: 21 } });
      await store.publishEntry('products', 'mug');
      expect((await call('PUT', '/api/shop', { cod: true, terms: '/terms/', ...ZONED })).status).toBe(200);
      await call('PUT', '/api/shop', { seller: { country: 'RO' } });

      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      let page = await tab.read('GET', '/_/cart');
      expect(page).toContain('data-cart-country');
      expect(page).toContain('Courier: RON 20.00');

      // To Germany: the EU's price.
      await tab.go('POST', '/_/cart', { country: 'DE', shipping: 'courier' });
      page = await tab.read('GET', '/_/cart');
      expect(page).toContain('Courier: RON 45.00');
      page = await tab.read('GET', '/_/checkout');
      expect(page).toMatch(/<option value="DE" selected>/);
      expect(totalIn(page)).toBe('9500');

      // To the United States: nothing is sent; only picking it up is offered.
      await tab.go('POST', '/_/cart', { country: 'US' });
      page = await tab.read('GET', '/_/cart');
      expect(page).not.toContain('Courier:');
      expect(page).toContain('Our shop');
      // Without a way picked up, the country is said.
      await call('PUT', '/api/shop', { shipping: ZONED.shipping.slice(0, 2) });
      page = await tab.read('GET', '/_/cart');
      expect(page).toContain('We do not deliver to United States. Choose another country.');
      page = await tab.read('GET', '/_/checkout');
      expect(page).toContain('We do not deliver to United States.');
      const refused = await tab.go('POST', '/_/checkout', { ...buyer, country: 'US', shipping: 'courier', total: '9500' });
      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain('We do not deliver to United States.');

      // Back to Germany at checkout: the order is placed at the EU's price.
      const placed = await tab.go('POST', '/_/checkout', { ...buyer, country: 'DE', shipping: 'courier', total: '9500' });
      expect(placed.status).toBe(303);
      const [order] = (await call('GET', '/api/shop/orders')).body.orders as { total: number }[];
      expect(order?.total).toBe(9500);
    } finally {
      runtime.stop();
      editor.stop();
    }
  });
});

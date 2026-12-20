/**
 * Carts left behind and stock e-mails (ADR 0135 d3, d4): a buyer who ticked
 * the box at checkout is reminded once of the cart they left, with a link
 * that fills it again and the owner's coupon, and counted as brought back
 * when they order; one who did not tick it, or emptied the cart, is not. The
 * owner is told once when stock goes down to its number; a buyer who asked
 * is told once when a product sold out is back, and forgotten.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeProduct, normalizeShopSettings } from '../src/core/index.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { needsSiteScript } from '../src/site/site-script.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-remind-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const TRANSFER = { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' };
const BUYER = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', terms: 'yes', payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1' };
const HOUR = 3_600_000;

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
  const read = async (method: string, path: string, fields?: Record<string, string>): Promise<string> => (await (await go(method, path, fields)).text()).replace(/[  ]/g, ' ');
  return { go, read, jar };
}
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;

async function shop(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  const sent: Mail[] = [];
  const keep = async (mail: Mail) => void sent.push({ ...mail, subject: mail.subject.replace(/[  ]/g, ' '), text: mail.text.replace(/[  ]/g, ' ') });
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: keep, from: 'site@example.com' });
  // The runtime asks whether the site changed at most once a second: a clock moved by hand.
  let clock = Date.now();
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: keep, from: 'site@example.com', now: () => clock });
  const later = (): void => {
    clock += 2000;
  };
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };
  await call('PUT', '/api/shop', { on: true, vat: true, rates: [21], transfer: TRANSFER, shipping: [{ name: 'Courier', price: '20' }], notify: 'owner@example.com' });
  await store.saveEntry('products', { title: 'Mug', product: { price: '80', counted: true } });
  await store.saveEntry('products', { title: 'Shirt', product: { price: '100', counted: true, lowStock: 1, options: [{ name: 'Size', values: ['S', 'M'] }] } });
  for (const slug of ['mug', 'shirt']) await store.publishEntry('products', slug);
  await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': 5 } });
  await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'shirt', stock: { S: 2, M: 0 } });
  const stop = async () => {
    runtime.stop();
    editor.stop();
    await store.close();
  };
  return { store, sent, call, runtime, stop, later };
}

describe('settings', () => {
  test('off until turned on, with their numbers kept within limits; a product may have its own low-stock number', () => {
    const s = normalizeShopSettings({});
    expect(s.carts).toEqual({ on: false, mails: [{ hours: 1, coupon: '' }, { hours: 24, coupon: '' }, { hours: 72, coupon: '' }] });
    expect(s.stockMails).toEqual({ low: false, under: 3, back: false });
    expect(s.wishlist).toBe(true);
    expect(s.reviewMail).toEqual({ on: false, days: 7 });
    expect(normalizeShopSettings({ carts: { on: true, hours: 500, coupon: 'back10' }, reviewMail: { on: true, days: 0 } })).toMatchObject({ carts: { on: true, mails: [{ hours: 1, coupon: 'BACK10' }] }, reviewMail: { on: true, days: 7 } });
    // The series (ADR 0153 d3): at most three, each later than the one before, a week at most.
    expect(normalizeShopSettings({ carts: { on: true, mails: [{ hours: 2 }, { hours: 2, coupon: 'x' }, { hours: 500 }, { hours: 48, coupon: 'last' }, { hours: 100 }, { hours: 120 }] } }).carts.mails).toEqual([{ hours: 2, coupon: '' }, { hours: 48, coupon: 'LAST' }, { hours: 100, coupon: '' }]);
    expect(normalizeShopSettings({ carts: { on: true, mails: [] } }).carts.mails).toHaveLength(3);
    expect(normalizeShopSettings({ carts: { on: true } }).carts.mails).toHaveLength(3);
    expect(normalizeShopSettings({ carts: { on: true, mails: [null, { hours: 168 }] } }).carts.mails).toEqual([{ hours: 168, coupon: '' }]);
    expect(normalizeProduct({ price: '1', lowStock: '0' }).lowStock).toBe(0);
    expect(normalizeProduct({ price: '1', lowStock: 'x' })).not.toHaveProperty('lowStock');
    expect(needsSiteScript('<input type="checkbox" data-cart-remind>')).toBe(true);
    expect(needsSiteScript('<button data-wish="products/mug">')).toBe(true);
  });
});

describe('carts left behind', () => {
  test('ticked, the cart is e-mailed once after the hours set, filled again by its link with the coupon, and counted as brought back', async () => {
    const { sent, call, runtime, stop } = await shop('carts');
    try {
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '2' });
      // Off: no box at checkout, and nothing is kept.
      expect(await tab.read('GET', '/_/checkout')).not.toContain('data-cart-remind');
      await call('PUT', '/api/shop/coupons', { code: 'BACK10', kind: 'percent', value: '10' });
      expect((await call('PUT', '/api/shop', { carts: { on: true, hours: 2, coupon: 'BACK10' } })).status).toBe(200);
      const page = await tab.read('GET', '/_/checkout');
      expect(page).toContain('data-cart-remind');
      expect(page).not.toMatch(/name="remind" value="yes" checked/);
      expect(page).toContain('src="/assets/site.js"');
      // The page's script says the box was ticked, with the address typed.
      expect((await tab.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'ana@example.com', name: 'Ana' })).status).toBe(204);
      expect((await call('GET', '/api/shop/carts')).body).toEqual({ left: 1, reminded: 0, back: 0, mails: [{ sent: 0, back: 0 }] });

      // Not yet two hours since the cart was changed: nothing.
      await runtime.chores(new Date(Date.now() + HOUR));
      await runtime.chores(new Date(Date.now() + HOUR));
      expect(sent.filter((m) => m.to === 'ana@example.com')).toHaveLength(0);
      await runtime.chores(new Date(Date.now() + 3 * HOUR));
      await runtime.chores(new Date(Date.now() + 3 * HOUR));
      const mails = sent.filter((m) => m.to === 'ana@example.com');
      expect(mails).toHaveLength(1);
      expect(mails[0]?.subject).toBe('You left something in your cart at Atelier');
      expect(mails[0]?.text).toContain('Hello Ana,');
      expect(mails[0]?.text).toContain('2 × Mug');
      expect(mails[0]?.text).toContain('With the coupon BACK10 you get 10% off.');
      // Once: the clock does not send it again, and the address is forgotten.
      await runtime.chores(new Date(Date.now() + 5 * HOUR));
      expect(sent.filter((m) => m.to === 'ana@example.com')).toHaveLength(1);
      expect((await call('GET', '/api/shop/carts')).body).toEqual({ left: 1, reminded: 1, back: 0, mails: [{ sent: 1, back: 0 }] });

      // Its link, in another browser: the cart filled again, with the coupon.
      const link = /https:\/\/example\.com(\/_\/cart\/back\/[A-Za-z0-9_-]+)/.exec(mails[0]?.text ?? '')?.[1] as string;
      const other = browser((r) => runtime.fetch(r));
      const back = await other.go('GET', link);
      expect(back.status).toBe(303);
      expect(back.headers.get('location')).toBe('/_/cart?said=back');
      const cart = await other.read('GET', '/_/cart?said=back');
      expect(cart).toContain('Your cart is back, as you left it.');
      expect(cart).toContain('Mug');
      expect(cart).toContain('BACK10');
      const checkout = await other.read('GET', '/_/checkout');
      expect((await other.go('POST', '/_/checkout', { ...BUYER, total: totalIn(checkout) })).status).toBe(303);
      expect((await call('GET', '/api/shop/carts')).body).toEqual({ left: 1, reminded: 1, back: 1, mails: [{ sent: 1, back: 1 }] });
      // Used: the cart is gone.
      expect((await other.go('GET', link)).status).toBe(404);
    } finally {
      await stop();
    }
  });

  test('not ticked, emptied, or stopped by its link: nothing more is sent; ordered before it, it is forgotten', async () => {
    const { store, sent, call, runtime, stop } = await shop('carts-no');
    try {
      await call('PUT', '/api/shop', { carts: { on: true, hours: 1 } });
      const later = new Date(Date.now() + 2 * HOUR);
      // The form sent without the tick: nothing kept.
      const a = browser((r) => runtime.fetch(r));
      await a.go('POST', '/_/cart', { product: 'products/mug' });
      await a.go('POST', '/_/checkout', { name: 'A', email: 'a@example.com' });
      // Ticked with the form (no script), then emptied.
      const b = browser((r) => runtime.fetch(r));
      await b.go('POST', '/_/cart', { product: 'products/mug' });
      expect((await b.go('POST', '/_/checkout', { name: 'B', email: 'b@example.com', remind: 'yes' })).status).toBe(400);
      expect((await store.database().rows('SELECT id FROM shop_cart_mails')).length).toBe(1);
      await b.go('POST', '/_/cart', { q0: '0' });
      // Ticked, then the tick taken away.
      const c = browser((r) => runtime.fetch(r));
      await c.go('POST', '/_/cart', { product: 'products/mug' });
      await c.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'c@example.com' });
      await c.go('POST', '/_/checkout/remind', { remind: 'no', email: 'c@example.com' });
      // Ticked, then ordered at once.
      const d = browser((r) => runtime.fetch(r));
      await d.go('POST', '/_/cart', { product: 'products/mug' });
      const page = await d.read('GET', '/_/checkout');
      expect((await d.go('POST', '/_/checkout', { ...BUYER, email: 'd@example.com', remind: 'yes', total: totalIn(page) })).status).toBe(303);
      await runtime.chores(later);
      await runtime.chores(later);
      expect(sent.filter((m) => m.subject.startsWith('You left'))).toHaveLength(0);
      expect((await store.database().rows('SELECT id FROM shop_cart_mails')).length).toBe(0);

      // Stopped by its link: said, and counted as reminded only.
      const e = browser((r) => runtime.fetch(r));
      await e.go('POST', '/_/cart', { product: 'products/mug' });
      await e.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'e@example.com' });
      await runtime.chores(later);
      await runtime.chores(later);
      const stopLink = /https:\/\/example\.com(\/_\/cart\/stop\/[A-Za-z0-9_-]+)/.exec(sent.find((m) => m.to === 'e@example.com')?.text ?? '')?.[1] as string;
      expect(await e.read('GET', stopLink)).toContain('you will get no e-mail about that cart');
      expect((await e.go('GET', stopLink.replace('/stop/', '/back/'))).status).toBe(404);
      expect((await call('GET', '/api/shop/carts')).body).toEqual({ left: 1, reminded: 1, back: 0, mails: [{ sent: 1, back: 0 }] });
      // A month later, forgotten.
      await runtime.chores(new Date(Date.now() + 31 * 24 * HOUR));
      expect((await store.database().rows('SELECT id FROM shop_cart_mails')).length).toBe(0);
    } finally {
      await stop();
    }
  });

  test('a series of three (ADR 0153 d3): each after its own hours, its own coupon, every link working; an order ends it, counted by the last e-mail', async () => {
    const { store, sent, call, runtime, stop } = await shop('carts-series');
    try {
      await call('PUT', '/api/shop/coupons', { code: 'LAST15', kind: 'percent', value: '15' });
      const saved = await call('PUT', '/api/shop', { carts: { on: true, mails: [{ hours: 1 }, { hours: 24 }, { hours: 72, coupon: 'last15' }] } });
      expect((saved.body.settings as { carts: unknown }).carts).toEqual({ on: true, mails: [{ hours: 1, coupon: '' }, { hours: 24, coupon: '' }, { hours: 72, coupon: 'LAST15' }] });
      const at = (hours: number) => new Date(Date.now() + hours * HOUR + 60_000);
      const tick = async (hours: number) => {
        await runtime.chores(at(hours));
        await runtime.chores(at(hours));
      };
      const mailsTo = (to: string) => sent.filter((m) => m.to === to && m.subject.startsWith('You left'));

      // Ana gets all three, then orders from the link of the second.
      const a = browser((r) => runtime.fetch(r));
      await a.go('POST', '/_/cart', { product: 'products/mug' });
      await a.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'ana@example.com', name: 'Ana' });
      await tick(1);
      expect(mailsTo('ana@example.com')).toHaveLength(1);
      expect(mailsTo('ana@example.com')[0]?.text).toContain('We will remind you twice more at most.');
      expect(mailsTo('ana@example.com')[0]?.text).not.toContain('LAST15');
      await tick(2);
      expect(mailsTo('ana@example.com')).toHaveLength(1);
      // The address is kept between the e-mails, and only then.
      expect(String((await store.database().rows('SELECT email FROM shop_cart_mails'))[0]?.email)).toBe('ana@example.com');
      await tick(24);
      expect(mailsTo('ana@example.com')).toHaveLength(2);
      expect(mailsTo('ana@example.com')[1]?.text).toContain('We will remind you once more at most.');
      await tick(72);
      await tick(100);
      const ana = mailsTo('ana@example.com');
      expect(ana).toHaveLength(3);
      expect(ana[2]?.text).toContain('This is the last e-mail we send about it.');
      expect(ana[2]?.text).toContain('With the coupon LAST15 you get 15% off.');
      expect(String((await store.database().rows('SELECT email FROM shop_cart_mails'))[0]?.email)).toBe('');
      const links = ana.map((m) => /https:\/\/example\.com(\/_\/cart\/back\/[A-Za-z0-9_-]+)/.exec(m.text)?.[1] as string);
      expect(new Set(links).size).toBe(3);
      // The second e-mail's link still works; the coupon is the last e-mail's, the one the cart was sent last.
      const other = browser((r) => runtime.fetch(r));
      expect((await other.go('GET', links[1] as string)).status).toBe(303);
      expect(await other.read('GET', '/_/cart?said=back')).toContain('LAST15');
      const checkout = await other.read('GET', '/_/checkout');
      expect((await other.go('POST', '/_/checkout', { ...BUYER, total: totalIn(checkout) })).status).toBe(303);

      // Bogdan gets the first, then orders: the series ends, credited to the first.
      const b = browser((r) => runtime.fetch(r));
      await b.go('POST', '/_/cart', { product: 'products/mug' });
      await b.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'bogdan@example.com', name: 'Bogdan' });
      await tick(1);
      expect(mailsTo('bogdan@example.com')).toHaveLength(1);
      const page = await b.read('GET', '/_/checkout');
      expect((await b.go('POST', '/_/checkout', { ...BUYER, email: 'bogdan@example.com', total: totalIn(page) })).status).toBe(303);
      // Carla gets the first, then stops it: no more.
      const c = browser((r) => runtime.fetch(r));
      await c.go('POST', '/_/cart', { product: 'products/mug' });
      await c.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'carla@example.com', name: 'Carla' });
      await tick(1);
      const stopLink = /https:\/\/example\.com(\/_\/cart\/stop\/[A-Za-z0-9_-]+)/.exec(mailsTo('carla@example.com')[0]?.text ?? '')?.[1] as string;
      expect((await c.go('GET', stopLink)).status).toBe(200);
      // Dan gets the first, then empties the cart: no more.
      const d = browser((r) => runtime.fetch(r));
      await d.go('POST', '/_/cart', { product: 'products/mug' });
      await d.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'dan@example.com', name: 'Dan' });
      await tick(1);
      await d.go('POST', '/_/cart', { q0: '0' });
      // Eva gets the first, then takes the tick away: no more.
      const e = browser((r) => runtime.fetch(r));
      await e.go('POST', '/_/cart', { product: 'products/mug' });
      await e.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'eva@example.com', name: 'Eva' });
      await tick(1);
      await e.go('POST', '/_/checkout/remind', { remind: 'no', email: 'eva@example.com' });
      await tick(30);
      await tick(80);
      for (const to of ['bogdan@example.com', 'carla@example.com', 'dan@example.com', 'eva@example.com']) expect(mailsTo(to)).toHaveLength(1);
      expect((await store.database().rows("SELECT id FROM shop_cart_mails WHERE email <> ''")).length).toBe(0);
      expect((await call('GET', '/api/shop/carts')).body).toEqual({ left: 5, reminded: 5, back: 2, mails: [{ sent: 5, back: 1 }, { sent: 1, back: 0 }, { sent: 1, back: 1 }] });

      // Made shorter: a series begun under three ends after the new last.
      await call('PUT', '/api/shop', { carts: { on: true, mails: [{ hours: 1 }, { hours: 24 }] } });
      const f = browser((r) => runtime.fetch(r));
      await f.go('POST', '/_/cart', { product: 'products/mug' });
      await f.go('POST', '/_/checkout/remind', { remind: 'yes', email: 'filip@example.com', name: 'Filip' });
      await tick(1);
      await call('PUT', '/api/shop', { carts: { on: true, mails: [{ hours: 1 }] } });
      await tick(30);
      expect(mailsTo('filip@example.com')).toHaveLength(1);
      expect((await store.database().rows("SELECT id FROM shop_cart_mails WHERE email <> ''")).length).toBe(0);
    } finally {
      await stop();
    }
  });
});

describe('stock e-mails', () => {
  test('low stock is told to the owner once, at the shop\'s number or the product\'s own, again only after it went back above', async () => {
    const { sent, call, runtime, stop } = await shop('low');
    try {
      await call('PUT', '/api/shop', { stockMails: { low: true, under: 3 } });
      const buy = async (product: string, quantity: string, variant = '') => {
        const tab = browser((r) => runtime.fetch(r));
        await tab.go('POST', '/_/cart', { product, quantity, variant });
        const page = await tab.read('GET', '/_/checkout');
        expect((await tab.go('POST', '/_/checkout', { ...BUYER, total: totalIn(page) })).status).toBe(303);
      };
      const low = () => sent.filter((m) => m.to === 'owner@example.com' && m.subject.startsWith('Low stock'));
      await buy('products/mug', '1');
      await runtime.chores(new Date());
      expect(low()).toHaveLength(0);
      await buy('products/mug', '1');
      await runtime.chores(new Date());
      expect(low().map((m) => m.subject)).toEqual(['Low stock: Mug']);
      expect(low()[0]?.text).toContain('Mug has 3 left on Atelier.');
      expect(low()[0]?.text).toContain('https://example.com/products/mug/');
      await buy('products/mug', '1');
      await runtime.chores(new Date());
      expect(low()).toHaveLength(1);
      // Back above its number, then down again: told again.
      await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': 10 } });
      await buy('products/mug', '8');
      await runtime.chores(new Date());
      expect(low()).toHaveLength(2);
      // The shirt's own number is 1: 2 left of S is not low, 1 is.
      await buy('products/shirt', '1', 'S');
      await runtime.chores(new Date());
      expect(low().at(-1)?.subject).toBe('Low stock: Shirt (S)');
      expect(low().at(-1)?.text).toContain('back above 1');
    } finally {
      await stop();
    }
  });

  test('sold out, a buyer asks to be told; when it is back each is told once, in the order they asked, and forgotten', async () => {
    const { store, sent, call, runtime, stop, later } = await shop('back');
    try {
      const tab = browser((r) => runtime.fetch(r));
      // Off: no form, and none is taken.
      expect(await tab.read('GET', '/products/shirt/')).not.toContain('data-stock-back');
      expect((await tab.go('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'ana@example.com' })).status).toBe(404);
      await call('PUT', '/api/shop', { stockMails: { back: true } });
      later();
      const page = await tab.read('GET', '/products/shirt/');
      expect(page).toContain('data-stock-back');
      expect(page).toMatch(/<select id="[^"]+-back-which" name="variant" required="?"?><option value="M">M<\/option><\/select>/);
      expect(await tab.read('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'nope' })).toContain('That e-mail address is not right.');
      expect(await tab.read('POST', '/_/stock', { product: 'products/shirt', variant: 'S', email: 'ana@example.com' })).toContain('Shirt is in stock now.');
      expect(await tab.read('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'ana@example.com' })).toContain('We will e-mail ana@example.com once when Shirt is back');
      await tab.go('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'ana@example.com' });
      await tab.go('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'ion@example.com' });
      // The owner sees how many wait.
      expect((await call('GET', '/api/shop/stock?kind=products&slug=shirt')).body.waiting).toEqual({ M: 2 });
      // Back: each told once, and forgotten.
      await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'shirt', stock: { S: 2, M: 4 } });
      await runtime.chores(new Date());
      const told = sent.filter((m) => m.subject === 'Shirt (M) is back at Atelier');
      expect(told.map((m) => m.to)).toEqual(['ana@example.com', 'ion@example.com']);
      expect(told[0]?.text).toContain('https://example.com/products/shirt/');
      expect((await store.database().rows('SELECT id FROM shop_stock_waits')).length).toBe(0);
      // Six months on, an address still waiting is forgotten.
      await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'shirt', stock: { S: 2, M: 0 } });
      await tab.go('POST', '/_/stock', { product: 'products/shirt', variant: 'M', email: 'maria@example.com' });
      await runtime.chores(new Date(Date.now() + 184 * 24 * HOUR));
      expect((await store.database().rows('SELECT id FROM shop_stock_waits')).length).toBe(0);
    } finally {
      await stop();
    }
  });
});

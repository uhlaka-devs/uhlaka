/**
 * The wishlist, the e-mail that asks for a review and pictures in reviews
 * (ADR 0135 d5, d6, d7): a heart on each product, the list drawn from what
 * the browser kept and joined to the account once signed in, gone with the
 * account; one e-mail days after an order is completed, unless the buyer
 * said no, for each product not yet reviewed; up to three pictures in a
 * review, made smaller and stripped, shown only once approved, deleted with it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { reviewPicture } from '../src/site/media-files.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { solidPng } from './fixtures/pictures.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-wish-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const TRANSFER = { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' };
const BUYER = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', terms: 'yes', payment: 'transfer', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1' };
const DAY = 86_400_000;

function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string> | FormData): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const form = fields instanceof FormData;
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields && !form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: fields ? (form ? fields : new URLSearchParams(fields).toString()) : undefined,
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
  return { go, read };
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
  let clock = Date.now();
  const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: keep, from: 'site@example.com', now: () => clock });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; response: Response }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.clone().json().catch(() => ({}))) as Record<string, unknown>, response };
  };
  await call('PUT', '/api/shop', { on: true, transfer: TRANSFER, shipping: [{ name: 'Courier', price: '20' }] });
  const site = await store.site();
  await store.setSite({ ...site, types: site.types.map((t) => (t.sells ? { ...t, reviews: true } : t)) });
  await store.saveEntry('products', { title: 'Mug', product: { price: '50' } });
  await store.saveEntry('products', { title: 'Shirt', product: { price: '100', options: [{ name: 'Size', values: ['S', 'M'] }] } });
  await store.saveEntry('products', { title: 'Vase', product: { price: '70', counted: true } });
  for (const slug of ['mug', 'shirt', 'vase']) await store.publishEntry('products', slug);
  const stop = async () => {
    runtime.stop();
    editor.stop();
    await store.close();
  };
  return { store, sent, call, runtime, stop, later: () => (clock += 2000) };
}

describe('the wishlist', () => {
  test('a heart on each product and in the list; the list drawn from what the browser kept, joined to the account once signed in, and gone with it', async () => {
    const { store, sent, call, runtime, stop, later } = await shop('wish');
    try {
      await call('PUT', '/api/shop', { stockMails: { back: true } });
      later();
      const tab = browser((r) => runtime.fetch(r));
      const product = await tab.read('GET', '/products/mug/');
      expect(product).toContain('data-wish="products/mug"');
      expect(product).toContain('src="/assets/site.js"');
      expect(await tab.read('GET', '/products/')).toContain('data-wish="products/shirt"');

      // Not signed in: the page asks the browser for its list, which it sends to be drawn.
      let page = await tab.read('GET', '/_/wishlist');
      expect(page).toContain('data-wishlist="local"');
      expect(page).toContain('data-wishlist-empty');
      expect(page).toContain('src="/assets/site.js"');
      page = await tab.read('POST', '/_/wishlist', { items: 'products/mug products/shirt products/vase products/gone ../x', removed: '' });
      expect(page).toContain('data-wishlist-synced');
      expect(page).toContain('data-wish-row="products/mug"');
      expect(page).toContain('RON 50.00');
      // A product with combinations is chosen on its page; one sold out offers the e-mail when it is back.
      expect(page).toMatch(/data-wish-row="products\/shirt".*?href="\/products\/shirt\/">Choose…/);
      expect(page).toMatch(/data-wish-row="products\/vase".*?Out of stock.*?action="\/_\/stock"/);
      expect(page).toMatch(/data-wish-row="products\/mug".*?<input type="hidden" name="product" value="products\/mug"><button class="button" type="submit">Add to cart/);
      expect(page).not.toContain('products/gone');
      expect((await store.database().rows('SELECT id FROM shop_wishlists')).length).toBe(0);

      // Signed in: what the browser kept joins the account's, less what was taken off.
      await call('PUT', '/api/visitors', { on: true, signup: 'open' });
      await tab.go('POST', '/_/account/signup', { name: 'Ion', email: 'ion@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const k = /k=([A-Za-z0-9_-]+)/.exec(sent.find((m) => m.to === 'ion@example.com')?.text ?? '')?.[1] as string;
      expect((await tab.go('POST', '/_/account/link', { k })).status).toBe(303);
      const synced = await tab.go('POST', '/_/wishlist', { items: 'products/mug products/vase', removed: '' });
      expect(synced.headers.get('location')).toBe('/_/wishlist?said=synced');
      await tab.go('POST', '/_/wishlist', { items: 'products/shirt', removed: 'products/vase' });
      page = await tab.read('GET', '/_/wishlist?said=synced');
      expect(page).toContain('data-wishlist="account"');
      expect(page).toContain('data-wishlist-synced');
      expect(page).toContain('data-wishlist-kept="[&quot;products/mug&quot;,&quot;products/shirt&quot;]"');
      // In their data, and gone with their account.
      const data = await tab.read('GET', '/_/account/data');
      expect(data).toContain('"wishlist"');
      await tab.go('POST', '/_/account/delete', { current: 'long enough pass' });
      expect((await store.database().rows('SELECT id FROM shop_wishlists')).length).toBe(0);
      // Turned off: no page, and the hearts go.
      await call('PUT', '/api/shop', { wishlist: false });
      later();
      expect((await tab.go('GET', '/_/wishlist')).status).toBe(404);
      expect(await tab.read('GET', '/products/mug/')).not.toContain('data-wish=');
    } finally {
      await stop();
    }
  });
});

async function placedAndCompleted(t: Awaited<ReturnType<typeof shop>>, fields: Record<string, string> = {}) {
  const tab = browser((r) => t.runtime.fetch(r));
  await tab.go('POST', '/_/cart', { product: 'products/mug' });
  await t.call('PUT', '/api/shop/stock', { kind: 'products', slug: 'vase', stock: { '': 5 } });
  await tab.go('POST', '/_/cart', { product: 'products/vase' });
  const page = await tab.read('GET', '/_/checkout');
  const placed = await tab.go('POST', '/_/checkout', { ...BUYER, ...fields, total: totalIn(page) });
  const path = (placed.headers.get('location') as string).replace(/\?.*$/, '');
  const { orders } = (await t.call('GET', '/api/shop/orders')).body as { orders: { id: string; number: number }[] };
  const id = orders.sort((a, b) => b.number - a.number)[0]?.id as string;
  await t.call('PUT', '/api/shop/orders', { id, state: 'paid' });
  await t.call('PUT', '/api/shop/orders', { id, state: 'completed' });
  return { tab, path, id, page };
}

describe('the e-mail that asks for a review', () => {
  test('days after an order is completed, once, with each product not yet reviewed; not when the buyer said no', async () => {
    const t = await shop('ask');
    try {
      // Off: no sentence at checkout.
      const first = await placedAndCompleted(t);
      expect(first.page).not.toContain('data-checkout-review-mail');
      await t.call('PUT', '/api/shop', { reviewMail: { on: true, days: 7 } });
      const { tab, path } = await placedAndCompleted(t);
      const said = await placedAndCompleted(t, { noreview: 'yes' });
      expect(said.page).toContain('data-checkout-review-mail');
      // Reviewed already on this order: the mug is not asked again.
      expect((await tab.go('POST', `${path}/review`, { product: 'products/mug', stars: '5', name: 'Ana' })).headers.get('location')).toContain('said=reviewed');
      const asks = () => t.sent.filter((m) => m.subject.startsWith('What did you think'));
      await t.runtime.chores(new Date(Date.now() + 3 * DAY));
      expect(asks()).toHaveLength(0);
      await t.runtime.chores(new Date(Date.now() + 7 * DAY + 3_600_000));
      await t.runtime.chores(new Date(Date.now() + 7 * DAY + 3_600_000));
      // The first order was completed while it was off, within the days: asked too; the one that said no is not.
      // The mug, reviewed on another of her orders, is asked on neither.
      const mine = asks().filter((m) => m.to === 'ana@example.com');
      expect(mine.length).toBe(2);
      for (const m of mine) {
        expect(m.text).toContain('Hello Ana Pop,');
        expect(m.text).toMatch(/Vase: https:\/\/example\.com\/_\/order\/[A-Za-z0-9_-]+#review-2/);
        expect(m.text).not.toContain('Mug:');
      }
      // Never twice.
      await t.runtime.chores(new Date(Date.now() + 8 * DAY));
      expect(asks()).toHaveLength(2);
    } finally {
      await t.stop();
    }
  });
});

describe('pictures in reviews', () => {
  test('made smaller and stripped of what the camera wrote', async () => {
    const big = new Uint8Array(await new Bun.Image(solidPng(40, 30)).resize(2400, 1800).jpeg().bytes());
    // A camera's EXIF: where it was taken, written in the JPEG.
    const exif = new TextEncoder().encode('Exif\0\0GPS 44.4268N 26.1025E Phone');
    const app1 = Uint8Array.from([0xff, 0xe1, ((exif.length + 2) >> 8) & 255, (exif.length + 2) & 255, ...exif]);
    const withExif = Uint8Array.from([...big.subarray(0, 2), ...app1, ...big.subarray(2)]);
    expect(new TextDecoder('latin1').decode(withExif)).toContain('GPS 44.4268N');
    const made = await reviewPicture(withExif);
    expect(made).toMatchObject({ width: 1600, height: 1200 });
    expect(new TextDecoder('latin1').decode(made?.bytes)).not.toContain('GPS');
    expect(new TextDecoder('latin1').decode(made?.bytes.subarray(0, 12))).toContain('WEBP');
    expect(await reviewPicture(new TextEncoder().encode('not a picture at all'))).toBeNull();
    const gif = Uint8Array.from([...new TextEncoder().encode('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(await reviewPicture(gif)).toBeNull();
  });

  test('up to three, kept with the review, shown once it is approved, deleted with it', async () => {
    const t = await shop('pictures');
    try {
      const { tab, path } = await placedAndCompleted(t);
      const order = await tab.read('GET', path);
      expect(order).toContain('enctype="multipart/form-data"');
      expect(order).toContain('name="pictures"');
      const form = (count: number): FormData => {
        const f = new FormData();
        f.set('product', 'products/mug');
        f.set('stars', '5');
        f.set('name', 'Ana');
        f.set('body', 'Lovely.');
        for (let i = 0; i < count; i++) f.append('pictures', new Blob([solidPng(20, 20, i) as Uint8Array<ArrayBuffer>], { type: 'image/png' }), `p${i}.png`);
        return f;
      };
      expect((await tab.go('POST', `${path}/review`, form(4))).headers.get('location')).toContain('said=reviewbad');
      expect((await t.store.database().rows('SELECT id FROM shop_reviews')).length).toBe(0);
      expect((await tab.go('POST', `${path}/review`, form(2))).headers.get('location')).toContain('said=reviewed');
      const rows = await t.store.database().rows<{ id: string; width: number }>('SELECT id, width FROM shop_review_pictures');
      expect(rows.map((r) => Number(r.width))).toEqual([20, 20]);
      expect(await tab.read('GET', path)).toContain('data-review-pictures="2"');
      // Not shown before it is approved, to visitors; the owner sees them.
      expect((await tab.go('GET', `/_/review-picture/${rows[0]?.id}`)).status).toBe(404);
      const list = (await t.call('GET', '/api/shop/reviews')).body.reviews as { id: string; pictures: string[] }[];
      expect(list[0]?.pictures).toHaveLength(2);
      const own = await t.call('GET', list[0]?.pictures[0] as string);
      expect(own.response.headers.get('content-type')).toBe('image/webp');
      await t.call('PUT', '/api/shop/reviews', { id: list[0]?.id, state: 'shown' });
      t.later();
      const shown = await tab.go('GET', `/_/review-picture/${rows[0]?.id}`);
      expect(shown.status).toBe(200);
      expect(shown.headers.get('content-type')).toBe('image/webp');
      const page = await tab.read('GET', '/products/mug/');
      expect(page).toContain(`<img src="/_/review-picture/${rows[0]?.id}"`);
      expect(page).toContain('alt="A picture from the review by Ana"');
      // They go with a backup.
      const tables = new Set<string>();
      for await (const one of t.store.backupRows()) tables.add(one.table);
      expect(tables.has('shop_review_pictures')).toBe(true);
      // Deleted with the review.
      await t.call('DELETE', `/api/shop/reviews?id=${list[0]?.id}`);
      expect((await t.store.database().rows('SELECT id FROM shop_review_pictures')).length).toBe(0);
      expect((await tab.go('GET', `/_/review-picture/${rows[0]?.id}`)).status).toBe(404);
    } finally {
      await t.stop();
    }
  });
});

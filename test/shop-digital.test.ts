/**
 * Products only downloaded, and reviews by those who bought (ADR 0126): a
 * file kept by the shop and never served by the library, a checkout that asks
 * no address and has the buyer give up withdrawing, links given once the
 * order is paid and counted, new links from the Orders screen; and a review
 * written from the order's page, approved by the owner, shown with its stars
 * on the product's page and to search engines.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filesFor, normalizeProduct, normalizeShopSettings } from '../src/core/index.ts';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-digital-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const ID = /^[a-f0-9]{32}\.pdf$/;

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

const clean = (mail: Mail): Mail => ({ ...mail, subject: mail.subject.replace(/ /g, ' '), text: mail.text.replace(/ /g, ' ') });

async function admin(store: Store, sent: Mail[]) {
  const editor = await startEditor(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(clean(mail)), from: 'site@example.com' });
  const call = async (method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, {
        method,
        headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': raw ? 'application/octet-stream' : 'application/json' },
        body: raw ? (raw as Uint8Array<ArrayBuffer>) : body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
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
const totalIn = (page: string): string => /name="total" value="(\d+)"/.exec(page)?.[1] as string;

describe('a product’s files and its delivery, as data', () => {
  test('files are kept by their name, once, at most ten, each for every buyer or one combination', () => {
    const id = `${'a'.repeat(32)}.pdf`;
    const p = normalizeProduct({
      price: '10',
      options: [{ name: 'Format', values: ['PDF', 'EPUB'] }],
      delivered: false,
      files: [
        { id, label: ' Book/../"x".pdf ', size: 12, variant: '' },
        { id, label: 'twice' },
        { id: `${'b'.repeat(32)}.zip`, label: 'Book.epub', size: 3, variant: 'EPUB' },
        { id: `${'c'.repeat(32)}.zip`, label: 'Other', variant: 'MOBI' },
        { id: '../../etc/passwd', label: 'no' },
      ],
    });
    expect(p.delivered).toBe(false);
    expect(p.files).toEqual([
      { id, label: 'Book..x.pdf', size: 12, variant: '' },
      { id: `${'b'.repeat(32)}.zip`, label: 'Book.epub', size: 3, variant: 'EPUB' },
      { id: `${'c'.repeat(32)}.zip`, label: 'Other', size: 0, variant: '' },
    ]);
    expect(filesFor(p, 'PDF').map((f) => f.label)).toEqual(['Book..x.pdf', 'Other']);
    expect(filesFor(p, 'EPUB')).toHaveLength(3);
    // A product kept before this is sent, and gives nothing.
    expect(normalizeProduct({ price: '1' })).toMatchObject({ delivered: true, files: [] });
  });

  test('the links last 30 days and 5 downloads, unless the owner says otherwise, within bounds', () => {
    expect(normalizeShopSettings({}).downloads).toEqual({ days: 30, times: 5 });
    expect(normalizeShopSettings({ downloads: { days: 7, times: 3 } }).downloads).toEqual({ days: 7, times: 3 });
    expect(normalizeShopSettings({ downloads: { days: 0, times: 1000 } }).downloads).toEqual({ days: 30, times: 5 });
  });
});

describe('selling a file', () => {
  test('a book is bought without an address, given after payment, counted, and its links given again', async () => {
    const store = await site('book');
    const sent: Mail[] = [];
    const { editor, call } = await admin(store, sent);
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(clean(mail)), from: 'site@example.com' });
    try {
      // Before the shop is on, there is nowhere to keep a file.
      expect((await call('POST', '/api/shop/files?label=Book.pdf', undefined, PDF)).status).toBe(404);
      await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' }, cod: true, shipping: [{ name: 'Courier', price: '20' }], downloads: { days: 10, times: 2 } });
      // Only a file the shop takes.
      expect((await call('POST', '/api/shop/files?label=x', undefined, new TextEncoder().encode('#!/bin/sh'))).status).toBe(400);
      const upload = await call('POST', '/api/shop/files?label=The%20Book.pdf', undefined, PDF);
      expect(upload.status).toBe(200);
      const file = upload.body.file as { id: string; label: string; size: number };
      expect(file.id).toMatch(ID);
      expect(file.label).toBe('The Book.pdf');
      // It is not in the library, and no address of the site serves it.
      expect((await store.media()).map((m) => m.name)).not.toContain(file.id);
      expect((await runtime.fetch(new Request(`https://example.com/media/${file.id}`))).status).toBe(404);

      await store.saveEntry('products', { title: 'Book', product: { price: '30', delivered: false, files: [{ ...file, variant: '' }] } });
      await store.publishEntry('products', 'book');
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/book', quantity: '1' });
      // No way to deliver in the cart, none at checkout, no address, no paying on delivery: and the box to give up withdrawing.
      expect(await tab.read('GET', '/_/cart')).not.toContain('cart-shipping');
      let page = await tab.read('GET', '/_/checkout');
      expect(page).toContain('data-checkout-nothing-sent');
      expect(page).not.toContain('name="street"');
      expect(page).not.toContain('value="cod"');
      expect(page).toContain('data-checkout-digital');
      const total = totalIn(page);
      expect(total).toBe('3000');
      const fields = { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', payment: 'transfer', terms: 'yes', total };
      // Without giving up withdrawing, it is not placed.
      expect((await tab.go('POST', '/_/checkout', fields)).status).toBe(400);
      const placed = await tab.go('POST', '/_/checkout', { ...fields, digital: 'yes' });
      expect(placed.status).toBe(303);
      const path = (placed.headers.get('location') as string).replace(/\?.*$/, '');
      page = await tab.read('GET', path);
      // Not paid yet: the files come once it is.
      expect(page).toContain('data-order-downloads-later');
      expect(page).not.toContain('/download/');

      const { orders } = (await call('GET', '/api/shop/orders')).body as { orders: { id: string }[] };
      const id = (orders[0] as { id: string }).id;
      let order = (await call('GET', `/api/shop/orders?id=${id}`)).body as { order: { data: { waived?: string; shipping: { id: string } } }; owed: boolean };
      expect(order.order.data.waived).toMatch(/^\d{4}-/);
      expect(order.order.data.shipping.id).toBe('');
      expect(order.owed).toBe(true);

      // Paid: the buyer is sent the links, and an order with nothing to send is completed.
      expect((await call('PUT', '/api/shop/orders', { id, state: 'paid' })).status).toBe(200);
      await runtime.chores(new Date());
      const filesMail = sent.find((m) => m.subject === 'Your files from order 1') as Mail;
      expect(filesMail.to).toBe('ana@example.com');
      const link = /The Book\.pdf: (https:\/\/example\.com\/_\/order\/[A-Za-z0-9_-]+\/download\/[A-Za-z0-9_-]+)/.exec(filesMail.text)?.[1] as string;
      expect(link).toBeTruthy();
      order = (await call('GET', `/api/shop/orders?id=${id}`)).body as typeof order;
      expect((order.order as unknown as { state: string }).state).toBe('completed');
      page = await tab.read('GET', path);
      expect(page).toContain('2 of 2 downloads left');

      // Downloaded twice, as the file it is, under its name; the third time, the link has ended.
      const at = link.replace('https://example.com', '');
      for (let i = 0; i < 2; i++) {
        const got = await runtime.fetch(new Request(`https://example.com${at}`));
        expect(got.status).toBe(200);
        expect(got.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''The%20Book.pdf");
        expect(got.headers.get('cache-control')).toBe('private, no-store');
        expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
      }
      expect((await runtime.fetch(new Request(`https://example.com${at}`))).status).toBe(410);
      // Another order's secret does not open it.
      expect((await runtime.fetch(new Request(`https://example.com/_/order/${'x'.repeat(43)}/download/${at.split('/').pop()}`))).status).toBe(404);

      // New links, from the Orders screen: the old one is gone, the new one works.
      const again = await call('POST', '/api/shop/downloads', { id });
      expect(again.status).toBe(200);
      expect((again.body.downloads as { used: number; most: number; open: boolean }[])[0]).toMatchObject({ used: 0, most: 2, open: true });
      await runtime.chores(new Date());
      expect((await runtime.fetch(new Request(`https://example.com${at}`))).status).toBe(404);
      const second = sent.filter((m) => m.subject === 'Your files from order 1').at(-1) as Mail;
      expect(second.text).not.toContain(link);

      // Refunded, nothing more is downloaded.
      await call('PUT', '/api/shop/orders', { id, state: 'refunded' });
      const fresh = /download\/[A-Za-z0-9_-]+/.exec(second.text)?.[0] as string;
      expect((await runtime.fetch(new Request(`https://example.com${path}/${fresh}`))).status).toBe(404);

      // The file goes with a backup, and comes back with it.
      const rows: { table: string; row: Record<string, unknown> }[] = [];
      for await (const one of store.backupRows()) rows.push(one);
      const kept = rows.find((r) => r.table === 'shop_files');
      expect(kept?.row.bytes).toEqual(PDF);
      expect(rows.some((r) => r.table === 'shop_downloads')).toBe(true);
      await store.restoreRows((async function* () { yield* rows; })());
      expect(new Uint8Array(await ((await store.shopFileBlob(file.id))?.blob.arrayBuffer() ?? new ArrayBuffer(0)))).toEqual(PDF);
    } finally {
      await runtime.stop?.();
      await editor.stop?.();
      await store.close();
    }
  });
});

describe('reviews', () => {
  test('only a buyer of a paid order reviews; the owner approves it, and the product’s page shows it', async () => {
    const store = await site('reviews');
    const sent: Mail[] = [];
    const { editor, call } = await admin(store, sent);
    let clock = Date.now();
    const runtime = startRuntime(store, { listen: false, log: () => {}, now: () => clock });
    try {
      await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' }, shipping: [{ name: 'Courier', price: '20' }] });
      const site = await store.site();
      await store.setSite({ ...site, types: site.types.map((t) => (t.sells ? { ...t, reviews: true } : t)) });
      expect((await store.site()).types.find((t) => t.sells)?.reviews).toBe(true);
      await store.saveEntry('products', { title: 'Mug', product: { price: '50' } });
      await store.publishEntry('products', 'mug');
      const tab = browser((r) => runtime.fetch(r));
      await tab.go('POST', '/_/cart', { product: 'products/mug', quantity: '1' });
      const page = await tab.read('GET', '/_/checkout');
      expect(page).not.toContain('data-checkout-digital');
      const placed = await tab.go('POST', '/_/checkout', { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', shipping: 'm1', payment: 'transfer', terms: 'yes', total: totalIn(page) });
      const path = (placed.headers.get('location') as string).replace(/\?.*$/, '');
      // Not paid: nothing to review, and a review sent anyway is refused.
      expect(await tab.read('GET', path)).not.toContain('data-order-reviews');
      expect((await tab.go('POST', `${path}/review`, { product: 'products/mug', stars: '5', name: 'Ana' })).headers.get('location')).toContain('said=reviewbad');

      const { orders } = (await call('GET', '/api/shop/orders')).body as { orders: { id: string }[] };
      await call('PUT', '/api/shop/orders', { id: (orders[0] as { id: string }).id, state: 'paid' });
      let order = await tab.read('GET', path);
      expect(order).toContain('data-order-reviews');
      expect(order).toContain('value="Ana"');
      // Stars outside 1–5, or a product not in the order, are refused.
      expect((await tab.go('POST', `${path}/review`, { product: 'products/mug', stars: '6', name: 'Ana' })).headers.get('location')).toContain('said=reviewbad');
      expect((await tab.go('POST', `${path}/review`, { product: 'products/other', stars: '4', name: 'Ana' })).headers.get('location')).toContain('said=reviewbad');
      expect((await tab.go('POST', `${path}/review`, { product: 'products/mug', stars: '4', body: 'Holds the tea.', name: 'Ana P.' })).headers.get('location')).toContain('said=reviewed');
      // Written again, it is the same review, changed.
      await tab.go('POST', `${path}/review`, { product: 'products/mug', stars: '5', body: 'Holds the tea well.', name: 'Ana P.' });
      order = await tab.read('GET', path);
      expect(order).toContain('data-review-state="waiting"');

      let list = (await call('GET', '/api/shop/reviews')).body.reviews as { id: string; stars: number; state: string; order: number }[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ stars: 5, state: 'waiting', order: 1 });
      // Not shown before it is approved.
      expect(await (await runtime.fetch(new Request('https://example.com/products/mug/'))).text()).not.toContain('id="reviews"');

      list = (await call('PUT', '/api/shop/reviews', { id: (list[0] as { id: string }).id, state: 'shown', answer: 'Thank you!' })).body.reviews as typeof list;
      expect(list[0]?.state).toBe('shown');
      clock += 2000;
      const product = await (await runtime.fetch(new Request('https://example.com/products/mug/'))).text();
      expect(product).toContain('id="reviews"');
      expect(product).toContain('Holds the tea well.');
      expect(product).toContain('Thank you!');
      expect(product).toContain('"aggregateRating"');
      expect(product).toContain('5 out of 5');

      // Deleted, it leaves the page.
      await call('DELETE', `/api/shop/reviews?id=${(list[0] as { id: string }).id}`);
      expect(((await call('GET', '/api/shop/reviews')).body.reviews as unknown[]).length).toBe(0);
    } finally {
      await runtime.stop?.();
      await editor.stop?.();
      await store.close();
    }
  });
});

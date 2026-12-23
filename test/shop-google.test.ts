/**
 * Products offered to Google Shopping (ADR 0165): the file Google reads in
 * each language, what is in it, what is left out and why, the barcode, and
 * what the product's page says beside it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyEntry, gtinOf, normalizeProduct, normalizeShopSettings } from '../src/core/index.ts';
import { shopGate } from '../src/parts/shop/gate.ts';
import { exportedFiles } from '../src/site/export.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-google-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const cover = { src: 'https://img.example/mug.jpg', alt: 'A mug' };

async function shop(name: string) {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Mugs & more', url: 'https://example.com', language: 'en', languages: ['de'], business: { currency: 'RON', country: 'RO' } });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  const editor = await startEditor(store, { listen: false, log: () => {} });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };
  await call('PUT', '/api/shop', { on: true, shipping: [{ id: 'courier', name: 'Courier', price: '20', free: '100' }, { id: 'here', name: 'Here', price: '0', pickup: 'Str. Mare 1' }] });
  const add = async (entry: Record<string, unknown>): Promise<void> => {
    const { slug } = (await store.saveEntry('products', { cover, ...entry })) as unknown as { slug: string };
    await store.publishEntry('products', slug ?? String(entry.slug));
  };
  let clock = 0;
  const runtime = startRuntime(store, { listen: false, log: () => {}, now: () => clock });
  const get = async (path: string): Promise<Response> => {
    clock += 2000;
    return runtime.fetch(new Request(`https://example.com${path}`));
  };
  const feed = async (path = '/google-products.xml'): Promise<string> => (await get(path)).text();
  const close = async (): Promise<void> => {
    runtime.stop();
    editor.stop();
    await store.close();
  };
  return { store, call, add, get, feed, close };
}

/** The items of a file, by id. */
const items = (xml: string): Map<string, string> => new Map([...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => [/<g:id>([^<]*)</.exec(m[1] as string)?.[1] as string, m[1] as string]));
const said = (item: string | undefined, name: string): string | undefined => new RegExp(`<g:${name}>([^<]*)</g:${name}>`).exec(item ?? '')?.[1];

describe('a barcode', () => {
  test('is kept only when its check digit is right', () => {
    expect(gtinOf('4006381333931')).toBe('4006381333931');
    expect(gtinOf(' 4006381-333931 ')).toBe('4006381333931');
    expect(gtinOf(4006381333931)).toBe('4006381333931');
    expect(gtinOf('036000291452')).toBe('036000291452');
    expect(gtinOf('96385074')).toBe('96385074');
    for (const bad of ['4006381333932', '400638133393', '0000000000000', 'abc', '', null, undefined]) expect(gtinOf(bad)).toBe('');
  });

  test('with the brand and the condition, on the product and its combinations; a copy has none', () => {
    const product = normalizeProduct({ price: '10', gtin: '4006381333931', brand: '  Acme  Co ', condition: 'used', notOnGoogle: true, options: [{ name: 'Size', values: ['S', 'M'] }], variants: { S: { gtin: '96385074' }, M: { gtin: '1' } } });
    expect(product).toMatchObject({ gtin: '4006381333931', brand: 'Acme Co', condition: 'used', notOnGoogle: true });
    expect(product.variants.S?.gtin).toBe('96385074');
    expect(product.variants.M).toBeUndefined();
    const plainOne = normalizeProduct({ price: '10', gtin: '12', condition: 'new' });
    for (const key of ['gtin', 'brand', 'condition', 'notOnGoogle']) expect(key in plainOne).toBe(false);
    const copy = copyEntry({ slug: 'a', title: 'A', blocks: [], product } as never, 'B', []);
    expect(copy.product?.gtin).toBeUndefined();
    expect(copy.product?.variants.S?.gtin).toBeUndefined();
    expect(copy.product?.brand).toBe('Acme Co');
  });
});

describe('the file Google reads', () => {
  test('is there only while it is on, and says what the page says', async () => {
    const { store, call, add, get, feed, close } = await shop('feed');
    try {
      await add({ slug: 'mug', title: 'Mug <blue> & white', excerpt: 'Holds\u0007 coffee.', categories: ['Kitchen'], product: { price: '50', sale: '40', weight: '0,5', gtin: '4006381333931', brand: 'Acme', counted: true } });
      expect((await get('/google-products.xml')).status).toBe(404);
      expect(normalizeShopSettings({}).google).toBe(false);
      await call('PUT', '/api/shop', { google: true });

      const response = await get('/google-products.xml');
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('xml');
      let mug = items(await response.text()).get('products/mug');
      expect(said(mug, 'title')).toBe('Mug &lt;blue&gt; &amp; white');
      expect(said(mug, 'description')).toBe('Holds coffee.');
      expect(said(mug, 'link')).toBe('https://example.com/products/mug/');
      expect(said(mug, 'image_link')).toBe('https://img.example/mug.jpg');
      expect(said(mug, 'price')).toBe('50.00 RON');
      expect(said(mug, 'sale_price')).toBe('40.00 RON');
      expect(said(mug, 'condition')).toBe('new');
      expect(said(mug, 'gtin')).toBe('4006381333931');
      expect(said(mug, 'brand')).toBe('Acme');
      expect(said(mug, 'identifier_exists')).toBeUndefined();
      expect(said(mug, 'product_type')).toBe('Kitchen');
      expect(said(mug, 'shipping_weight')).toBe('500 g');
      // Only what is sent, at this product's own cost.
      expect(mug).toContain('<g:shipping><g:country>RO</g:country><g:service>Courier</g:service><g:price>20.00 RON</g:price></g:shipping>');
      expect(mug).not.toContain('Here');

      // Its stock: made again when it comes, as the page is.
      expect(said(mug, 'availability')).toBe('out_of_stock');
      await call('PUT', '/api/shop/stock', { kind: 'products', slug: 'mug', stock: { '': 3 } });
      mug = items(await feed()).get('products/mug');
      expect(said(mug, 'availability')).toBe('in_stock');

      // What delivery costs is said again when it changes; above the sum, it is free.
      await call('PUT', '/api/shop', { shipping: [{ id: 'courier', name: 'Courier', price: '25', free: '40' }] });
      expect(items(await feed()).get('products/mug')).toContain('<g:price>0.00 RON</g:price></g:shipping>');

      // The page says the barcode and the brand too.
      const page = await (await get('/products/mug/')).text();
      expect(page).toContain('"gtin":"4006381333931"');
      expect(page).toContain('"brand":{"@type":"Brand","name":"Acme"}');

      // Not in a static export, which has no shop; gone when turned off.
      expect((await exportedFiles(store)).has('google-products.xml')).toBe(false);
      await call('PUT', '/api/shop', { google: false });
      expect((await get('/google-products.xml')).status).toBe(404);
    } finally {
      await close();
    }
  });

  test('each combination is an item of a group, and its link chooses it', async () => {
    const { call, add, get, feed, close } = await shop('variants');
    try {
      await call('PUT', '/api/shop', { google: true });
      await add({ slug: 'tee', title: 'Tee', product: { price: '60', counted: true, backorders: true, options: [{ name: 'Mărime', values: ['S', 'M'] }, { name: 'Colour', values: ['Red'] }], variants: { 'M / Red': { price: '70', gtin: '96385074' } } } });
      const all = [...items(await feed()).values()];
      expect(all.length).toBe(2);
      expect(new Set(all.map((i) => said(i, 'id'))).size).toBe(2);
      expect(all.map((i) => said(i, 'item_group_id'))).toEqual(['products_tee', 'products_tee']);
      const m = all.find((i) => said(i, 'size') === 'M');
      expect(said(m, 'color')).toBe('Red');
      expect(said(m, 'title')).toBe('Tee M / Red');
      expect(said(m, 'price')).toBe('70.00 RON');
      expect(said(m, 'gtin')).toBe('96385074');
      expect(said(m, 'link')).toBe('https://example.com/products/tee/?variant=M%20%2F%20Red');
      expect(said(m, 'availability')).toBe('backorder');
      const s = all.find((i) => said(i, 'size') === 'S');
      expect(said(s, 'identifier_exists')).toBe('no');
      // The page Google opens holds the script that chooses it.
      const page = await (await get('/products/tee/?variant=M%20%2F%20Red')).text();
      expect(page).toContain('/assets/site.js');
      expect(page).toContain('value="M / Red"');
    } finally {
      await close();
    }
  });

  test('another language has its own, in the currency its pages show', async () => {
    const { call, add, get, feed, close } = await shop('languages');
    try {
      await call('PUT', '/api/shop', { google: true, currencies: [{ code: 'EUR', rate: 0.2, rounding: 'none' }] });
      await add({ slug: 'mug', title: 'Mug', product: { price: '50' }, translations: { de: { title: 'Tasse', slug: 'tasse' } } });
      await add({ slug: 'bowl', title: 'Bowl', product: { price: '30' } });
      const german = items(await feed('/de/google-products.xml'));
      // The same id in every language, so Google knows it is one product; one not translated is not there.
      expect([...german.keys()]).toEqual(['products/mug']);
      expect(said(german.get('products/mug'), 'title')).toBe('Tasse');
      expect(said(german.get('products/mug'), 'price')).toBe('10.00 EUR');
      expect(german.get('products/mug')).toContain('<g:price>4.00 EUR</g:price></g:shipping>');
      const link = new URL(said(german.get('products/mug'), 'link') as string).pathname;
      const page = await (await get(link)).text();
      expect(page).toContain('"price":10,"priceCurrency":"EUR"');
      expect(said(items(await feed()).get('products/mug'), 'price')).toBe('50.00 RON');
    } finally {
      await close();
    }
  });

  test('a sale planned with both its days is said before it starts; one with a start alone is not', async () => {
    const { call, add, feed, close } = await shop('sales');
    try {
      await call('PUT', '/api/shop', { google: true });
      await add({ slug: 'soon', title: 'Soon', product: { price: '50', sale: '40', saleFrom: '2999-01-01', saleUntil: '2999-01-05' } });
      await add({ slug: 'open', title: 'Open', product: { price: '50', sale: '40', saleFrom: '2999-01-01' } });
      await add({ slug: 'over', title: 'Over', product: { price: '50', sale: '40', saleFrom: '2020-01-01', saleUntil: '2020-01-05' } });
      const all = items(await feed());
      expect(said(all.get('products/soon'), 'sale_price')).toBe('40.00 RON');
      expect(said(all.get('products/soon'), 'sale_price_effective_date')).toBe('2999-01-01T00:00Z/2999-01-05T23:59Z');
      expect(said(all.get('products/open'), 'sale_price')).toBeUndefined();
      expect(said(all.get('products/over'), 'sale_price')).toBeUndefined();
    } finally {
      await close();
    }
  });

  test('an address of any length gives an id Google takes', async () => {
    const { call, add, feed, close } = await shop('ids');
    try {
      await call('PUT', '/api/shop', { google: true });
      const long = 'a-very-long-address-for-a-product-that-goes-on-and-on';
      await add({ slug: `${long}-one`, title: 'One', product: { price: '5', options: [{ name: 'Size', values: ['S', 'M'] }] } });
      await add({ slug: `${long}-two`, title: 'Two', product: { price: '5' } });
      const ids = [...(await feed()).matchAll(/<g:id>([^<]*)</g)].map((m) => m[1] as string);
      expect(new Set(ids).size).toBe(3);
      for (const id of ids) expect(id.length).toBeLessThanOrEqual(50);
    } finally {
      await close();
    }
  });
});

describe('what is left out', () => {
  test('is not in the file, and the settings say each with its reason', async () => {
    const { store, call, add, feed, close } = await shop('out');
    try {
      expect((await call('GET', '/api/shop/google')).body).toMatchObject({ offered: 0, outAll: 0, noDelivery: false, noAddress: false });
      await call('PUT', '/api/shop', { google: true });
      await add({ slug: 'good', title: 'Good', product: { price: '5' } });
      await add({ slug: 'mine', title: 'Mine', product: { price: '5', notOnGoogle: true } });
      await add({ slug: 'unseen', title: 'Unseen', noindex: true, product: { price: '5' } });
      await add({ slug: 'card', title: 'Card', product: { price: '5', giftCard: true } });
      await add({ slug: 'ebook', title: 'E-book', product: { price: '5', delivered: false } });
      await add({ slug: 'priceless', title: 'Priceless', product: {} });
      await add({ slug: 'bare', title: 'Bare', cover: null, product: { price: '5' } });
      await add({ slug: 'drawn', title: 'Drawn', cover: { src: 'https://img.example/a.svg', alt: '' }, product: { price: '5' } });
      await add({ slug: 'locked', title: 'Locked', product: { price: '5' } });
      await store.lockEntry('products', 'locked', 'a password');
      await add({ slug: 'club', title: 'Club', product: { price: '5' } });
      await store.setAudience('entry', 'products/club', { who: 'signed' });

      expect([...items(await feed()).keys()]).toEqual(['products/good']);
      const { body } = await call('GET', '/api/shop/google');
      expect(body.offered).toBe(1);
      expect(body.outAll).toBe(9);
      expect(Object.fromEntries((body.out as { slug: string; why: string }[]).map((o) => [o.slug, o.why]))).toEqual({
        mine: 'owner', unseen: 'hidden', card: 'giftCard', ebook: 'notSent', priceless: 'price', bare: 'picture', drawn: 'picture', locked: 'hidden', club: 'hidden',
      });
      expect(body.feeds).toEqual([
        { language: 'en', currency: 'RON', href: 'https://example.com/google-products.xml' },
        { language: 'de', currency: 'RON', href: 'https://example.com/de/google-products.xml' },
      ]);

      // Without a way of its own that sends, or an address, it says so; only the owner is told.
      await call('PUT', '/api/shop', { shipping: [] });
      await store.setSite({ ...(await store.site()), url: '' });
      expect((await call('GET', '/api/shop/google')).body).toMatchObject({ noDelivery: true, noAddress: true, feeds: [] });
      const other = { id: 'e', email: 'e@example.com', name: 'E', role: 'editor' as const, active: true };
      expect((await shopGate(store).admin(new Request('https://x/api/shop/google'), new URL('https://x/api/shop/google'), other as never, {})).status).toBe(403);
    } finally {
      await close();
    }
  });
});

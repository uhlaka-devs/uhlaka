/**
 * The pages of the site (ADR 0089 d5, step 2): the cart, checkout, an order
 * and My account are pages the owner designs in Design → Templates, each a
 * page of blocks with one fixed part, drawn by the site in their place.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, defaultSitePage, isSitePage, SITE_PAGES, withOwnPart } from '../src/core/index.ts';
import { BLOCK_GROUPS } from '../src/admin/blockGroups.ts';
import { framed } from '../src/site/framed.ts';
import type { Mail } from '../src/site/mail.ts';
import { sitePageFrame } from '../src/site/route-page.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { exportContent } from '../src/site/transfer.ts';
import { ownExample } from '../src/site/site-pages.ts';
import { readContentFile, runContentImport } from '../src/import/uhlaka.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-site-pages-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string): Block => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const own = (): Block => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'own', content: {} });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

async function admin(store: Store) {
  const editor = await startEditor(store, { listen: false, log: () => {} });
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await editor.fetch(
      new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { editor, call };
}

describe('a page of the site, kept', () => {
  test('holds its own part exactly once', () => {
    expect(SITE_PAGES).toEqual(['cart', 'checkout', 'order', 'account', 'closed']);
    expect(isSitePage('cart')).toBe(true);
    expect(isSitePage('blog')).toBe(false);
    expect(defaultSitePage().map((b) => b.type)).toEqual(['own']);
    // Lost, it comes back at the end; twice, the second goes, even inside a group.
    expect(withOwnPart([text('Hello')]).map((b) => b.type)).toEqual(['text', 'own']);
    const nested = withOwnPart([own(), { id: 'g', type: 'group', content: {}, children: [own(), text('x')] }]);
    expect(nested.map((b) => b.type)).toEqual(['own', 'group']);
    expect(nested[1]?.children?.map((b) => b.type)).toEqual(['text']);
  });

  test('its part is offered in Add a block, in Layout', () => {
    expect(BLOCK_GROUPS.find((g) => g.id === 'layout')?.types).toContain('own');
  });

  test('a draft and a published copy, like a type\'s page; any other name is refused', async () => {
    const store = await site('kept');
    expect(await store.sitePage('cart')).toBeNull();
    await store.setSitePage('cart', [text('Free delivery over 200 lei.')]);
    expect((await store.sitePage('cart'))?.map((b) => b.type)).toEqual(['text', 'own']);
    expect(await store.publishedSitePage('cart')).toBeNull();
    const before = await store.siteVersion();
    await store.publishSitePage('cart');
    expect(await store.siteVersion()).not.toBe(before);
    expect((await store.publishedSitePage('cart'))?.map((b) => b.type)).toEqual(['text', 'own']);
    await store.setSitePage('cart', null);
    expect(await store.sitePage('cart')).toBeNull();
    expect(await store.publishedSitePage('cart')).not.toBeNull();
    await expect(store.setSitePage('blog' as never, [])).rejects.toThrow('no such page of the site');
    await store.close();
  });
});

describe('the example the builder shows', () => {
  test('each page\'s part, drawn by the functions the site draws it with, in the site\'s language', async () => {
    const cart = await ownExample('cart', 'en', 'EUR', null);
    expect(cart).toContain('<h1>Your cart</h1>');
    expect(cart).toContain('Go to checkout');
    const checkout = await ownExample('checkout', 'en', 'EUR', { shipping: [{ id: 'm1', name: 'Courier', price: 1500 }] });
    expect(checkout).toContain('<h1>Checkout</h1>');
    expect(checkout).toContain('Courier');
    // Shown, never sent.
    expect(checkout).not.toContain('<form');
    const order = await ownExample('order', 'en', 'EUR', null);
    expect(order).toContain('Order 1001');
    expect(order).toContain('data-order-state="sent"');
    expect(await ownExample('account', 'en', 'EUR', null)).toContain('Hello, Ana Popescu');
    expect(await ownExample('cart', 'ro', 'RON', null)).toContain('Un produs de exemplu');
  });
});

describe('the frame', () => {
  test('the part goes where its block is, the blocks around it stay', async () => {
    const frame = '<!doctype html><html lang="en"><head><title>Not found · Atelier</title></head><body><main id="main"><p>Not found</p></main></body></html>';
    const designed = sitePageFrame(frame, { ...(await (await site('frame')).site()) }, plain as never, [text('Above the cart.'), own(), text('Below the cart.')]);
    expect(designed).toContain('Above the cart.');
    expect(designed).not.toContain('Not found</p>');
    const page = framed(designed, 'Your cart', '<p data-x>lines</p>', undefined, 'shop');
    expect(page).toContain('<title>Your cart · Atelier</title>');
    const [above, part, below] = ['Above the cart.', 'data-x', 'Below the cart.'].map((s) => page.indexOf(s));
    expect(above).toBeGreaterThan(0);
    expect(part).toBeGreaterThan(above as number);
    expect(below).toBeGreaterThan(part as number);
    expect(page).toContain('class="b b-form b-shop"');
    expect(page).not.toContain('uhlaka:own');
    // Without a design, the part is the whole main, as before.
    expect(framed(frame, 'Your cart', '<p data-x>lines</p>', undefined, 'shop')).toMatch(/<main id="main"><section class="b b-form b-shop">/);
  });
});

describe('designed in the builder, drawn by the site', () => {
  test('the owner designs the cart; a visitor sees it around their cart', async () => {
    const store = await site('cart');
    const { editor, call } = await admin(store);
    let clock = 0;
    const runtime = startRuntime(store, { listen: false, log: () => {}, now: () => clock });
    try {
      await call('PUT', '/api/shop', { on: true });
      const state = (await call('GET', '/api/state')).body;
      expect((state.templates as Record<string, { custom: boolean; published: boolean; changed: boolean }>)['site:cart']).toEqual({ custom: false, published: true, changed: false });
      expect(state.visitorAccounts).toBe(false);

      // Opened, it is its part alone, named in the site's language.
      const opened = (await call('GET', '/api/page?kind=site:cart&slug=cart')).body.page as { title: string; blocks: Block[] };
      expect(opened.title).toBe('Your cart');
      expect(opened.blocks.map((b) => b.type)).toEqual(['own']);

      // The builder shows an example of the cart, which cannot be typed into.
      const drawn = (await call('POST', '/api/render', { kind: 'site:cart', page: { ...opened, blocks: [text('Free delivery over 200 lei.'), ...opened.blocks] } })).body;
      expect(String(drawn.body)).toContain('Free delivery over 200 lei.');
      expect(String(drawn.body)).toContain('data-frozen');
      expect(String(drawn.body)).toContain('An example product');
      expect(String(drawn.body)).toContain('class="cart-lines"');

      const saved = await call('PUT', '/api/page', { kind: 'site:cart', page: { ...opened, blocks: [text('Free delivery over 200 lei.'), ...opened.blocks] } });
      expect(saved.status).toBe(200);
      expect((saved.body.templates as Record<string, { custom: boolean; published: boolean; changed: boolean }>)['site:cart']).toEqual({ custom: true, published: false, changed: true });

      // Not published yet: a visitor's cart is as before.
      let cart = await (await runtime.fetch(new Request('https://example.com/_/cart'))).text();
      expect(cart).not.toContain('Free delivery over 200 lei.');
      expect(cart).toContain('data-cart-empty');

      expect((await call('POST', '/api/publish', { kind: 'site:cart', slug: 'cart' })).status).toBe(200);
      clock += 2000;
      cart = await (await runtime.fetch(new Request('https://example.com/_/cart'))).text();
      expect(cart).toContain('Free delivery over 200 lei.');
      expect(cart.indexOf('Free delivery')).toBeLessThan(cart.indexOf('data-cart-empty'));
      expect(cart).toContain('<meta name="robots" content="noindex">');
      // Checkout is not the cart: it keeps its own page.
      const checkout = await (await runtime.fetch(new Request('https://example.com/_/checkout'))).text();
      expect(checkout).not.toContain('Free delivery over 200 lei.');

      // Back to the part alone: visitors keep the published page until it is published.
      await call('DELETE', '/api/page?kind=site:cart&slug=cart');
      clock += 2000;
      expect(await (await runtime.fetch(new Request('https://example.com/_/cart'))).text()).toContain('Free delivery over 200 lei.');
      await call('POST', '/api/publish', { kind: 'site:cart', slug: 'cart' });
      clock += 2000;
      expect(await (await runtime.fetch(new Request('https://example.com/_/cart'))).text()).not.toContain('Free delivery over 200 lei.');

      expect((await call('GET', '/api/page?kind=site:blog&slug=blog')).status).toBe(404);
    } finally {
      editor.stop();
      await store.close();
    }
  });

  test('My account is drawn in the page designed around it', async () => {
    const store = await site('account');
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open' });
    await store.setSitePage('account', [own(), text('Questions? Write to us.')]);
    await store.publishSitePage('account');
    let cookie = '';
    const go = async (method: string, path: string, fields?: Record<string, string>): Promise<Response> => {
      const response = await runtime.fetch(
        new Request(`https://example.com${path}`, { method, headers: { ...(method === 'POST' ? { origin: 'https://example.com' } : {}), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }),
      );
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0] as string;
      return response;
    };
    try {
      // The sign-in form is not My account: it keeps its page.
      expect(await (await go('GET', '/_/account')).text()).not.toContain('Questions? Write to us.');
      await go('POST', '/_/account/signup', { name: 'Ana', email: 'ana@example.com', password: 'long enough pass', consent: 'yes' });
      await runtime.chores(new Date());
      const link = /https:\/\/example\.com(\/_\/account\/link\?k=([A-Za-z0-9_-]+))/.exec(sent[0]?.text ?? '');
      await go('POST', '/_/account/link', { k: link?.[2] as string });
      const mine = await (await go('GET', '/_/account')).text();
      expect(mine).toContain('Hello, Ana');
      expect(mine).toContain('Questions? Write to us.');
      expect(mine.indexOf('Hello, Ana')).toBeLessThan(mine.indexOf('Questions? Write to us.'));
    } finally {
      await store.close();
    }
  });

  test('a content export carries the designed pages into a new site', async () => {
    const from = await site('from');
    await from.setSitePage('checkout', [text('Payment is safe.'), own()]);
    await from.publishSitePage('checkout');
    const file = readContentFile(JSON.stringify(await exportContent(from, ['design'])));
    expect(Object.keys(file.sitePages ?? {})).toEqual(['checkout']);
    const into = await Store.open(join(dir, 'into.db'));
    await runContentImport(into, file, { fresh: true });
    expect((await into.publishedSitePage('checkout'))?.map((b) => b.type)).toEqual(['text', 'own']);
    expect(await into.sitePage('cart')).toBeNull();
    await from.close();
    await into.close();
  });
});

/**
 * Statistics, adverts and a chat from outside services (ADR 0156): only ids
 * of the services on the list are kept; a site with none is as it was; the
 * content policy opens only for those that are on, only on pages anyone may
 * see, and never for someone signed in to the admin; an order is told
 * without its address or its buyer.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanServices, measures, normalizeSite, serviceId, serviceOrigins } from '../src/core/index.ts';
import { runContentImport } from '../src/import/uhlaka.ts';
import { INSIDER_COOKIE, SESSION_COOKIE } from '../src/site/accounts.ts';
import { exportSite } from '../src/site/export.ts';
import { MEASURE_SCRIPT, MEASURE_SCRIPT_PATH, measureLine, servicesOf } from '../src/site/measure-script.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-measure-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const CRISP = '01234567-89ab-cdef-0123-456789abcdef';
const ALL = { analytics: 'G-ABC1234567', ads: 'AW-123456789', adsLabel: 'AbC-D_efGhIj', meta: '123456789012345', crisp: CRISP };

async function site(name: string, services?: unknown): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages: ['ro'], services });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.savePage({ slug: 'secret', title: 'Secret', blocks: [text('Hidden.')] });
  await store.publish('');
  await store.publish('secret');
  return store;
}
const get = (path: string, headers: Record<string, string> = {}): Request => new Request(`https://example.com${path}`, { headers });
const policy = (r: Response): string => r.headers.get('content-security-policy') ?? '';

describe('the ids', () => {
  test('each is taken in its service’s shape, as the service shows it, and nothing else is', () => {
    expect(serviceId('analytics', ' g-abc1234567 ')).toBe('G-ABC1234567');
    expect(serviceId('analytics', 'GTM-ABC123')).toBe('');
    expect(serviceId('ads', 'AW-123456789/AbC-D_efGhIj')).toBe('AW-123456789');
    expect(serviceId('adsLabel', 'AW-123456789/AbC-D_efGhIj')).toBe('AbC-D_efGhIj');
    expect(serviceId('meta', '123456789012345')).toBe('123456789012345');
    expect(serviceId('meta', '<script>')).toBe('');
    expect(serviceId('crisp', CRISP.toUpperCase())).toBe(CRISP);
    expect(serviceId('tawk', 'https://tawk.to/chat/0123456789abcdef01234567/1abcDEF')).toBe('0123456789abcdef01234567/1abcDEF');
    expect(serviceId('tawk', 'https://evil.example/chat/0123456789abcdef01234567/1')).toBe('');
    expect(serviceId('meta', 5)).toBe('');
  });

  test('what is kept: known services only, a label with its Google Ads id, one chat', () => {
    expect(cleanServices({ ...ALL, script: 'alert(1)', tawk: '0123456789abcdef01234567/1' })).toEqual(ALL);
    expect(cleanServices({ adsLabel: 'AbC-D_efGhIj' })).toBeUndefined();
    for (const none of [null, [], 'x', {}, { analytics: '"><script>' }]) expect(cleanServices(none)).toBeUndefined();
    expect(normalizeSite({ name: 'S', services: { meta: 'x' } }).services).toBeUndefined();
    expect(measures({ crisp: CRISP })).toBe(false);
    expect(measures({ meta: ALL.meta })).toBe(true);
  });

  test('each service opens its own addresses and no other’s', () => {
    expect(serviceOrigins({ meta: ALL.meta }).script).toEqual(['https://connect.facebook.net']);
    expect(serviceOrigins({ analytics: ALL.analytics }).script).toEqual(['https://www.googletagmanager.com']);
    expect(serviceOrigins({ crisp: CRISP })).toEqual({ script: [], connect: [], frame: ['https://go.crisp.chat'] });
    expect(serviceOrigins({ tawk: '0123456789abcdef01234567/1' })).toEqual({ script: [], connect: [], frame: [] });
    expect(serviceOrigins({ ads: ALL.ads }).connect).toContain('https://www.google.ro');
  });
});

describe('the pages', () => {
  test('a site with none links nothing, and its policy names no service', async () => {
    const store = await site('none');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const page = await runtime.fetch(get('/'));
    expect(await page.text()).not.toContain('measure');
    expect(policy(page)).toContain("script-src 'self';");
    expect((await runtime.fetch(get(MEASURE_SCRIPT_PATH))).status).toBe(404);
    expect((await runtime.fetch(get('/_/measure'))).status).toBe(404);
    runtime.stop();
  });

  test('a public page asks first, in its language, and its policy allows what is on', async () => {
    const store = await site('on', ALL);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const page = await runtime.fetch(get('/'));
    const html = await page.text();
    expect(html).toContain(`<script src="${MEASURE_SCRIPT_PATH}" defer data-measure="`);
    // Nothing on the page itself comes from a service.
    expect(html).not.toMatch(/(src|href)="https:\/\/(www\.googletagmanager|connect\.facebook|go\.crisp)/);
    expect(servicesOf(html)).toMatchObject(ALL);
    expect(policy(page)).toContain("script-src https://www.googletagmanager.com https://www.googleadservices.com https://www.google.com https://connect.facebook.net 'self';");
    expect(policy(page)).toContain("frame-ancestors 'none'");
    expect(policy(page)).not.toContain("'unsafe-eval'");
    expect(await (await runtime.fetch(get(MEASURE_SCRIPT_PATH))).text()).toBe(MEASURE_SCRIPT);
    // Another language's words.
    expect(measureLine(normalizeSite({ name: 'S', language: 'ro', services: ALL }))).toContain('Setări cookie');
    runtime.stop();
  });

  test('someone signed in to the admin is never sent a page a service may run on', async () => {
    const store = await site('insider', ALL);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const visitor = await runtime.fetch(get('/'));
    const etag = visitor.headers.get('etag') as string;
    expect((await runtime.fetch(get('/', { 'if-none-match': etag }))).status).toBe(304);
    // Arriving by a link from another site, the session stays behind (SameSite=Strict); the marker beside it comes along.
    for (const page of [await runtime.fetch(get('/', { 'if-none-match': etag }), '', { person: true }), await runtime.fetch(get('/', { cookie: `${SESSION_COOKIE}=x`, 'if-none-match': etag })), await runtime.fetch(get('/', { cookie: `${INSIDER_COOKIE}=1`, 'if-none-match': etag }))]) {
      expect(page.status).toBe(200);
      expect(page.headers.get('etag')).toBeNull();
      expect(page.headers.get('cache-control')).toBe('private, no-store');
      expect(policy(page)).toContain("script-src 'self';");
      expect(await page.text()).toContain('data-measure-off="');
    }
    expect((await runtime.fetch(get('/_/measure', { cookie: `${SESSION_COOKIE}=x` }))).status).toBe(404);
    expect((await runtime.fetch(get('/_/measure', { cookie: `${INSIDER_COOKIE}=1` }))).status).toBe(404);
    runtime.stop();
  });

  test('not on a page behind a password, a page not found or a search', async () => {
    const store = await site('closed-pages', ALL);
    await store.lockPage('secret', 'open sesame');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    for (const path of ['/secret/', '/nowhere/', '/_/search?q=welcome']) {
      const page = await runtime.fetch(get(path));
      expect(policy(page)).toContain("script-src 'self';");
      expect(await page.text()).not.toContain(' data-measure="');
    }
    runtime.stop();
  });

  test('what a visitor agreed to does not keep a page out of Cloudflare’s cache', async () => {
    const store = await site('edge', ALL);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    expect(await runtime.edgeKey(get('/about/', { cookie: '_ga=1; _ga_ABC=2; _fbp=3; _gcl_au=4' }))).not.toBeNull();
    expect(await runtime.edgeKey(get('/about/', { cookie: `${SESSION_COOKIE}=x` }))).toBeNull();
    runtime.stop();
  });

  test('a static export asks too', async () => {
    const out = join(dir, 'out');
    await exportSite(await site('static', { meta: ALL.meta }), out);
    expect(await Bun.file(join(out, 'index.html')).text()).toContain(' data-measure="');
    expect(await Bun.file(join(out, MEASURE_SCRIPT_PATH.slice(1))).text()).toBe(MEASURE_SCRIPT);
  });

  test('a content file’s ids are not taken', async () => {
    const store = await Store.open(join(dir, 'imported.db'));
    const done = await runContentImport(store, { format: 'uhlaka.content/1', program: 'x', madeAt: '', parts: ['design'], from: { name: 'A', url: '', language: 'en', languages: [] }, settings: { name: 'A', language: 'en', services: ALL }, types: [], people: [], comments: [], media: [] } as never, { fresh: true });
    expect((await store.site()).name).toBe('A');
    expect((await store.site()).services).toBeUndefined();
    expect(JSON.stringify(done)).toContain('outside services');
  });
});

describe('the shop', () => {
  test('checkout and an order are told by products and amounts, once the buyer did their part', async () => {
    const store = await site('shop', ALL);
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (path: string, body: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method: 'PUT', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    await call('/api/shop', { on: true, cod: true, shipping: [{ name: 'Courier', price: '20' }], terms: '/terms/' });
    await store.saveEntry('products', { title: 'Mug', product: { price: '50' } });
    await store.publishEntry('products', 'mug');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    expect(await (await runtime.fetch(get('/products/mug/'))).text()).toContain('data-worth="{&quot;RON&quot;:5000}"');

    const jar: string[] = [];
    const go = async (path: string, fields?: Record<string, string>): Promise<Response> => {
      const r = await runtime.fetch(new Request(`https://example.com${path}`, { method: fields ? 'POST' : 'GET', headers: { cookie: jar.join('; '), ...(fields ? { origin: 'https://example.com', 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: fields ? new URLSearchParams(fields).toString() : undefined }));
      for (const set of r.headers.getSetCookie()) jar.push(set.split(';')[0] as string);
      return r;
    };
    const event = (html: string): Record<string, unknown> | null => {
      const found = /data-measure-event="([^"]*)"/.exec(html)?.[1];
      return found ? JSON.parse(found.replaceAll('&quot;', '"')) : null;
    };
    await go('/_/cart', { product: 'products/mug', quantity: '2' });
    const checkout = await go('/_/checkout');
    const asked = await checkout.text();
    expect(policy(checkout)).toContain("frame-src 'self' ");
    expect(policy(checkout)).toContain("script-src 'self';");
    expect(event(asked)).toMatchObject({ event: 'begin_checkout', currency: 'RON', items: [{ id: 'products/mug', name: 'Mug', price: 50, quantity: 2 }] });
    const total = /name="total" value="(\d+)"/.exec(asked)?.[1] as string;
    const shipping = /name="shipping" value="([^"]+)"/.exec(asked)?.[1] as string;
    const placed = await go('/_/checkout', { name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', postcode: '400000', shipping, payment: 'cod', terms: 'yes', total });
    expect(placed.status).toBe(303);
    const order = await go(placed.headers.get('location') as string);
    const told = event(await order.text()) as Record<string, unknown>;
    expect(told).toMatchObject({ event: 'purchase', value: 120, currency: 'RON' });
    expect(typeof told.id).toBe('string');
    expect(JSON.stringify(told)).not.toMatch(/Ana|example\.com|0722|Mare/);
    expect(order.headers.get('referrer-policy')).toBe('no-referrer');

    // The page it is told from: nothing in it, and only the site may frame it.
    const frame = await go('/_/measure');
    expect(policy(frame)).toContain("frame-ancestors 'self'");
    expect(policy(frame)).toContain('https://connect.facebook.net');
    expect(await frame.text()).toMatch(/<body><\/body>/);

    // Nothing to tell while no service measures.
    await store.setSite({ ...(await store.site()), services: { crisp: CRISP } });
    expect(event(await (await go(placed.headers.get('location') as string)).text())).toBeNull();
    runtime.stop();
    editor.stop();
  });
});

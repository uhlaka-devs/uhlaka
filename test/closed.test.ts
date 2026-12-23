/**
 * A site closed to visitors (ADR 0139): "coming soon" or "under maintenance".
 * Visitors get the closed page; people signed in to the admin and anyone with
 * the owner's link see the site; the page's own files, forms and the
 * extensions' addresses keep working; the clock opens it at the moment set;
 * a static export holds the closed page alone.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, closedOf, normalizeClosed, retryAfter } from '../src/core/index.ts';
import { closedExport, exportedFiles } from '../src/site/export.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-closed-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string): Block => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string, languages: string[] = []): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en', languages });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome to the workshop.')] });
  await store.publish('');
  await store.savePage({ slug: 'about', title: 'About', blocks: [text('We make chairs.')] });
  await store.publish('about');
  return store;
}

const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://127.0.0.1${path}`, { headers });

describe('what is kept', () => {
  test('a closed site is cleaned, and anything else is open', () => {
    expect(normalizeClosed({ how: 'soon' })).toEqual({ how: 'soon' });
    expect(normalizeClosed({ how: 'maintenance', until: { at: '2030-01-02T09:00:30Z', zone: 'Europe/Bucharest' } })).toEqual({ how: 'maintenance', until: { at: '2030-01-02T09:00:00.000Z', zone: 'Europe/Bucharest' } });
    expect(normalizeClosed({ how: 'shut' })).toBeNull();
    expect(normalizeClosed(null)).toBeNull();
    expect(retryAfter({ how: 'maintenance', until: { at: new Date(Date.now() + 3600_000).toISOString(), zone: 'UTC' } }, Date.now())).toBeGreaterThan(3500);
    expect(retryAfter({ how: 'maintenance', until: { at: new Date(Date.now() - 1000).toISOString(), zone: 'UTC' } }, Date.now())).toBeNull();
    expect(retryAfter({ how: 'maintenance' }, Date.now())).toBeNull();
  });
});

describe('a site closed to visitors', () => {
  test('open, nothing changes and no closed page is built', async () => {
    const store = await site('open');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    expect((await runtime.fetch(get('/about/'))).status).toBe(200);
    expect(await runtime.file('_closed.html')).toBeUndefined();
    runtime.stop();
  });

  test('coming soon: every address is the page, 200, only the home address listed', async () => {
    const store = await site('soon');
    await store.setClosed({ how: 'soon' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    const home = await runtime.fetch(get('/'));
    const html = await home.text();
    expect(home.status).toBe(200);
    expect(html).toContain('Coming soon');
    expect(html).toContain('Atelier');
    expect(html).not.toContain('Welcome to the workshop');
    expect(closedOf(html)).toEqual({ how: 'soon' });
    expect(home.headers.get('cache-control')).toBe('private, no-store');
    expect(home.headers.get('x-robots-tag')).toBeNull();
    const about = await runtime.fetch(get('/about/'));
    expect(about.status).toBe(200);
    expect(await about.text()).not.toContain('We make chairs');
    expect(about.headers.get('x-robots-tag')).toBe('noindex');
    // Neither the page's data, the sitemap, search, nor the cart.
    for (const path of ['/about/index.json', '/sitemap.xml', '/_/search?q=chairs', '/site.json']) expect(await (await runtime.fetch(get(path))).text()).toContain('Coming soon');
    // What the page itself needs still comes.
    const css = (/href="(\/[^"]+\.css)"/.exec(html) as RegExpExecArray)[1] as string;
    expect((await runtime.fetch(get(css))).headers.get('content-type')).toContain('text/css');
    expect((await runtime.fetch(get('/robots.txt'))).status).toBe(200);
    runtime.stop();
  });

  test('under maintenance: 503, with when to come back', async () => {
    const store = await site('maintenance');
    const until = new Date(Date.now() + 2 * 3600_000).toISOString();
    await store.setClosed({ how: 'maintenance', until: { at: until, zone: 'Europe/Bucharest' } });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    const page = await runtime.fetch(get('/about/'));
    expect(page.status).toBe(503);
    expect(Number(page.headers.get('retry-after'))).toBeGreaterThan(7000);
    const html = await page.text();
    expect(html).toContain("We'll be back soon");
    expect(html).toContain('Back on');
    runtime.stop();
  });

  test('people signed in, and whoever holds the owner\'s link, see the site', async () => {
    const store = await site('seen');
    await store.setClosed({ how: 'soon' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    expect(await (await runtime.fetch(get('/about/'), '', { person: true })).text()).toContain('We make chairs');
    // No link made yet: nobody gets in by guessing one.
    const guessed = await runtime.fetch(get('/_/open/abc'));
    expect(guessed.status).toBe(303);
    expect(guessed.headers.get('set-cookie')).toBeNull();
    const secret = await store.newClosedSecret();
    const opened = await runtime.fetch(get(`/_/open/${secret}`));
    expect(opened.status).toBe(303);
    const cookie = (opened.headers.get('set-cookie') ?? '').split(';')[0] as string;
    expect(cookie).toBe(`uhlaka_open=${secret}`);
    expect(await (await runtime.fetch(get('/about/', { cookie }))).text()).toContain('We make chairs');
    // A new link: the old one stops working.
    await store.newClosedSecret();
    expect(await (await runtime.fetch(get('/about/', { cookie }))).text()).toContain('Coming soon');
    runtime.stop();
  });

  test('the closed page is designed like the other pages of the site, in each language', async () => {
    const store = await site('designed', ['ro']);
    await store.setSitePage('closed', [text('Write to us at hello@example.com.'), { id: 'b_own', type: 'own', content: {} }]);
    await store.publishSitePage('closed');
    await store.setClosed({ how: 'soon' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    const english = await (await runtime.fetch(get('/'))).text();
    expect(english).toContain('hello@example.com');
    expect(english.indexOf('hello@example.com')).toBeLessThan(english.indexOf('Coming soon</h1>'));
    // No header and no footer: their links lead to pages nobody can open.
    expect(english).not.toContain('href="/about/"');
    const romanian = await runtime.fetch(get('/about/', { 'accept-language': 'ro-RO,ro;q=0.9' }));
    expect(await romanian.text()).toContain('În curând');
    expect(romanian.headers.get('vary')).toContain('Accept-Language');
    runtime.stop();
  });

  test('the clock opens the site at the moment set', async () => {
    const store = await site('clock');
    await store.setClosed({ how: 'soon', until: { at: new Date(Date.now() - 60_000).toISOString(), zone: 'UTC' } });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    await runtime.build();
    await runtime.chores(new Date());
    expect(await store.closed()).toBeNull();
    // A publication shows within a second (FRESH_MS).
    await Bun.sleep(1100);
    await runtime.build();
    expect(await (await runtime.fetch(get('/about/'))).text()).toContain('We make chairs');
    runtime.stop();
  });

  test('a static export holds the closed page alone', async () => {
    const store = await site('export', ['ro']);
    await store.setClosed({ how: 'soon' });
    const files = await exportedFiles(store);
    expect(String(files.get('index.html'))).toContain('Coming soon');
    expect(String(files.get('404.html'))).toContain('Coming soon');
    expect(String(files.get('ro/index.html'))).toContain('În curând');
    expect(files.has('about/index.html')).toBe(false);
    expect(files.has('sitemap.xml')).toBe(false);
    expect([...files.keys()].some((path) => path.endsWith('.css'))).toBe(true);
    // An open site's files are left as they are.
    const open = new Map<string, string | Uint8Array>([['index.html', 'home']]);
    expect(closedExport(open)).toBe(open);
  });

  test('the owner closes and opens it from the admin, and makes the link', async () => {
    const store = await site('admin');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    expect((await call('GET', '/api/closed')).body).toEqual({ closed: null, link: '' });
    const closed = await call('PUT', '/api/closed', { closed: { how: 'maintenance' } });
    expect(closed.body.closed).toEqual({ how: 'maintenance' });
    const made = await call('POST', '/api/closed/link', {});
    expect(String(made.body.link)).toMatch(/^\/_\/open\/[A-Za-z0-9_-]{40,}$/);
    expect((await call('GET', '/api/closed')).body.link).toBe(made.body.link);
    // The page is a page of the site, edited and drawn like the others.
    const drawn = await call('POST', '/api/render?kind=site:closed', { page: { blocks: [{ id: 'b_own', type: 'own', content: {} }] } });
    expect(JSON.stringify(drawn.body)).toContain("We'll be back soon");
    const check = await call('GET', '/api/check');
    expect((check.body.check as { findings: { id: string; closed?: string }[] }).findings.find((f) => f.id === 'closed')?.closed).toBe('maintenance');
    expect((await call('PUT', '/api/closed', { closed: null })).body.closed).toBeNull();
    editor.stop();
  });
});

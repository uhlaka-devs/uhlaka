/**
 * Redirects in bulk, by section, for a while, to another site and gone, and
 * the page a visitor most likely meant by an address not found (ADR 0142).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { htaccessFile, importRedirects, likelyPage, MAX_REDIRECTS, normalizeRedirects, redirectMatcher, redirectProblems, redirectsCsv, redirectsFile } from '../src/core/index.ts';
import { serverOnly } from '../src/site/check.ts';
import { publishedSite } from '../src/site/export.ts';
import { FRESH_MS, startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-redirects-bulk-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('a redirect of each kind (d2–d4)', () => {
  test('is cleaned: a section ends in /*, never leads into itself, and the whole site is not one', () => {
    expect(
      normalizeRedirects([
        { from: '/blog/*', to: '/news/*' },
        { from: '/shop/*', to: '/products/' },
        { from: '/old/', to: '/new/', code: 302 },
        { from: '/gone/', to: '/anything/', code: '410' },
        { from: '/away/', to: 'https://other.example/page?a=1' },
        { from: 'https://old.example/about-us', to: '/about/' },
        { from: '/docs/*', to: 'https://docs.example/*' },
        // Not kept: a star not after a slash, the whole site, a section into itself, a star target after one address, another site's address with a password.
        { from: '/blog*', to: '/x/' },
        { from: '/*', to: '/x/' },
        { from: '/a/*', to: '/a/b/*' },
        { from: '/one/', to: '/two/*' },
        { from: '/pw/', to: 'https://me:secret@other.example/' },
        { from: '/js/', to: 'javascript:alert(1)' },
      ]),
    ).toEqual([
      { from: '/blog/*', to: '/news/*' },
      { from: '/shop/*', to: '/products/' },
      { from: '/old/', to: '/new/', code: 302 },
      { from: '/gone/', to: '', code: 410 },
      { from: '/away/', to: 'https://other.example/page?a=1' },
      { from: '/about-us/', to: '/about/' },
      { from: '/docs/*', to: 'https://docs.example/*' },
    ]);
  });

  test('is found for an address: its own first, then the longest section', () => {
    const find = redirectMatcher(
      normalizeRedirects([
        { from: '/blog/*', to: '/news/*' },
        { from: '/blog/2020/*', to: '/archive/' },
        { from: '/blog/special/', to: '/special/', code: 302 },
        { from: '/gone/', to: '', code: 410 },
      ]),
    );
    expect(find('/blog/hello/')).toEqual({ status: 301, location: '/news/hello/' });
    expect(find('/blog/')).toEqual({ status: 301, location: '/news/' });
    expect(find('/blog')).toEqual({ status: 301, location: '/news/' });
    expect(find('/blog/2020/a/')).toEqual({ status: 301, location: '/archive/' });
    expect(find('/blog/special/')).toEqual({ status: 302, location: '/special/' });
    expect(find('/gone')).toEqual({ status: 410, location: '' });
    expect(find('/elsewhere/')).toBeNull();
  });

  test('is written for every host, and checked where it can be', () => {
    const list = normalizeRedirects([
      { from: '/a/', to: '/b/' },
      { from: '/t/', to: '/b/', code: 302 },
      { from: '/blog/*', to: '/news/*' },
      { from: '/shop.v1/*', to: '/products/' },
      { from: '/gone/', code: 410 },
      { from: '/old/*', code: 410 },
      { from: '/x/', to: 'https://other.example/' },
    ]);
    expect(redirectsFile(list)).toBe('/a/ /b/ 301\n/t/ /b/ 302\n/blog/* /news/:splat 301\n/shop.v1/* /products/ 301\n/x/ https://other.example/ 301\n');
    expect(htaccessFile(list)).toBe(
      'Redirect 301 /a/ /b/\nRedirect 302 /t/ /b/\nRedirectMatch 301 ^/blog/(.*)$ /news/$1\nRedirectMatch 301 ^/shop\\.v1/ /products/\nRedirect gone /gone/\nRedirectMatch gone ^/old/\nRedirect 301 /x/ https://other.example/\n',
    );
    expect(redirectProblems(list, new Set(['/', '/b/', '/news/', '/gone/'])).map((p) => `${p.from}:${p.problem}`)).toEqual(['/shop.v1/*:missing', '/gone/:shadowed']);
  });
});

describe('a list in bulk (d1)', () => {
  test('is read from CSV of any separator, with or without a heading, and from a host\'s _redirects', () => {
    const csv = 'from;to;code\n/a/;/b/;301\n"/c,d/";/b/\n/t/;/b/;302\n/g/;;410\nnonsense;/b/\n\n# a note\n/a/;/z/\n';
    const read = importRedirects([{ from: '/kept/', to: '/b/' }], csv);
    expect(read.redirects).toEqual([
      { from: '/kept/', to: '/b/' },
      { from: '/a/', to: '/z/' },
      { from: '/t/', to: '/b/', code: 302 },
      { from: '/g/', to: '', code: 410 },
    ]);
    // "/c,d/" is no address a file can be written at; "nonsense" neither.
    expect(read).toMatchObject({ added: 3, replaced: 1 });
    expect(read.refused.map((r) => [r.line, r.why])).toEqual([
      [3, 'address'],
      [6, 'address'],
    ]);
    const host = importRedirects([], '/blog/*  /news/:splat  301\n/old  /new  302\nhttps://old.example/x\thttps://new.example/x\n');
    expect(host.redirects).toEqual([
      { from: '/blog/*', to: '/news/*' },
      { from: '/old/', to: '/new/', code: 302 },
      { from: '/x/', to: 'https://new.example/x' },
    ]);
  });

  test('is written back as CSV that reads the same', () => {
    const list = normalizeRedirects([
      { from: '/a/', to: '/b/#top' },
      { from: '/g/', code: 410 },
      { from: '/x/*', to: 'https://other.example/?a=1,2' },
    ]);
    const csv = redirectsCsv(list);
    expect(csv).toBe('from,to,code\n/a/,/b/#top,301\n/g/,,410\n/x/*,"https://other.example/?a=1,2",301\n');
    expect(importRedirects([], csv).redirects).toEqual(list);
  });

  test(`stops at ${MAX_REDIRECTS}, naming what was left out`, () => {
    const lines = Array.from({ length: MAX_REDIRECTS + 2 }, (_, i) => `/p${i}/,/`).join('\n');
    const read = importRedirects([], lines);
    expect(read.redirects).toHaveLength(MAX_REDIRECTS);
    expect(read.refused.map((r) => r.why)).toEqual(['limit', 'limit']);
  });
});

describe('the page a visitor most likely meant (d6)', () => {
  test('is the one with the same last part, else one a few letters away', () => {
    const pages = ['/', '/about/', '/services/web-design/', '/contact/', '/blog/'];
    expect(likelyPage('/old/web-design/', pages)).toBe('/services/web-design/');
    expect(likelyPage('/abuot/', pages)).toBe('/about/');
    expect(likelyPage('/contact', pages)).toBe('/contact/');
    expect(likelyPage('/something-else-entirely/', pages)).toBeNull();
  });
});

describe('the site, the runtime and the admin', () => {
  test('answer each kind, write them for hosts, and bring a list in', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com' });
    for (const [slug, title] of [
      ['', 'Home'],
      ['news', 'News'],
      ['about', 'About'],
      ['blog', 'Blog'],
    ]) {
      await store.savePage({ slug: slug as string, title: title as string, blocks: [] });
      await store.publish(slug as string);
    }
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(
        new Request(`http://127.0.0.1:4321${path}`, {
          method,
          headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      return (await response.json()) as Record<string, any>;
    };
    let clock = FRESH_MS;
    const runtime = startRuntime(store, { listen: false, log: () => {}, now: () => (clock += FRESH_MS) });
    const get = (path: string) => runtime.fetch(new Request(`http://site.local${path}`, { redirect: 'manual' }), '10.0.0.1');
    try {
      const brought = await call('POST', '/api/redirects/import', { text: 'from,to,code\n/blog/*,/news/*,301\n/team/,/about/,302\n/gone/,,410\n/away/,https://other.example/,301\n/bad,\n' });
      expect(brought).toMatchObject({ added: 4, replaced: 0, refused: [{ line: 6, why: 'address' }] });
      expect(brought.redirects).toHaveLength(4);

      // A page of the section answers itself; the rest of the section moves, keeping its last part.
      expect((await get('/blog/')).status).toBe(200);
      const moved = await get('/blog/2019/hello/');
      expect([moved.status, moved.headers.get('location')]).toEqual([301, '/news/2019/hello/']);
      const awhile = await get('/team/');
      expect([awhile.status, awhile.headers.get('location')]).toEqual([302, '/about/']);
      const away = await get('/away/');
      expect([away.status, away.headers.get('location')]).toEqual([301, 'https://other.example/']);
      const gone = await get('/gone/');
      expect(gone.status).toBe(410);
      expect(await gone.text()).toContain('<html');
      // Neither is noted as not found.
      await get('/missing-page/');
      await Bun.sleep(20);
      expect((await store.notFound()).map((n) => n.path)).toEqual(['/missing-page/']);

      // For a static host: the lists, and a word that only some hosts read them.
      const files = await publishedSite(store);
      expect(files.get('_redirects')).toBe('/blog/* /news/:splat 301\n/team/ /about/ 302\n/away/ https://other.example/ 301\n');
      expect(String(files.get('team/index.html'))).toContain('<meta name="uhlaka-moved" content="302">');
      expect(files.has('gone/index.html')).toBe(false);
      expect(serverOnly(files)).toContain('redirects');

      // The admin's list says what each address not found most likely meant.
      await store.addNotFound('/abuot/', '');
      const missing = (await call('GET', '/api/not-found')).notFound as { path: string; likely?: string }[];
      expect(missing.find((n) => n.path === '/abuot/')?.likely).toBe('/about/');
      expect(missing.find((n) => n.path === '/missing-page/')?.likely).toBeUndefined();
    } finally {
      runtime.stop();
      editor.stop();
      await store.close();
    }
  });
});

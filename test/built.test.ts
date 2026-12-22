/**
 * Publishing that scales (ADR 0099): the served site kept in the database a
 * file at a time, drawn again only where a publication changed something,
 * made live in one step, found by the database's own search, and sent with
 * an ETag. On each database the store runs on.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType, type Site } from '../src/core/index.ts';
import { sitemapFiles } from '../src/site/export.ts';
import { SiteBuilder, WAIT_MS } from '../src/site/built.ts';
import { BuiltStore, foldWord } from '../src/site/built-store.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-built-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const databases: [string, string][] = [['SQLite', join(dir, 'site.db')]];
if (process.env.UHLAKA_TEST_POSTGRES) databases.push(['Postgres', process.env.UHLAKA_TEST_POSTGRES]);
if (process.env.UHLAKA_TEST_MYSQL) databases.push(['MySQL', process.env.UHLAKA_TEST_MYSQL]);

const TABLES = ['meta', 'pages', 'sections', 'entries', 'versions', 'built_files', 'built_state', 'search_docs'];

const text = (words: string) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } });

/** A site with a home page that lists the latest three posts, an About page and twelve posts. */
async function site(address: string): Promise<Store> {
  const old = await Store.open(address);
  for (const table of TABLES) await old.rawForTests(`DROP TABLE IF EXISTS ${table}`);
  await old.close();
  const store = await Store.open(address);
  await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.savePage({ slug: '', title: 'Home', blocks: [{ type: 'entries', content: { title: 'Latest', source: 'posts', count: 3, more: 'All' } }] });
  await store.publish('');
  await store.savePage({ slug: 'about', title: 'About', blocks: [text('We make tables out of oak.')] });
  await store.publish('about');
  for (let i = 1; i <= 12; i++) {
    await store.savePost({ slug: `post-${i}`, title: `Post ${i}`, date: `2026-01-${String(i).padStart(2, '0')}`, blocks: [text(i === 5 ? 'Păduri de stejar lângă râu.' : `Words of post ${i}.`)] });
    await store.publishPost(`post-${i}`);
  }
  return store;
}

const read = async (builder: SiteBuilder, path: string): Promise<string> => new TextDecoder().decode((await builder.file(path))?.body ?? new Uint8Array());

for (const [name, address] of databases) {
  describe(`the built site on ${name}`, () => {
    test('a change draws only the files it touches, and a removed page is gone (d1, d3)', async () => {
      const store = await site(address);
      const builder = new SiteBuilder(store, { freshMs: 0 });
      try {
        const first = await builder.build();
        expect(first?.drawn).toBe(first?.files);
        // Nothing changed: nothing is built.
        expect(await builder.build()).toBeNull();

        // The words of an old post: its page and its data, the type's data and the sitemap, not the home page.
        const before = await read(builder, 'index.html');
        await store.savePost({ slug: 'post-2', title: 'Post 2', date: '2026-01-02', blocks: [text('New words.')] });
        await store.publishPost('post-2');
        const edit = await builder.build();
        expect(edit?.drawn).toBeLessThan(12);
        expect(await read(builder, 'blog/post-2/index.html')).toContain('New words.');
        expect(await read(builder, 'index.html')).toBe(before);

        // The latest post changes what the home page lists.
        await store.savePost({ slug: 'post-12', title: 'Post twelve', date: '2026-01-12', blocks: [text('Words.')] });
        await store.publishPost('post-12');
        await builder.build();
        expect(await read(builder, 'index.html')).toContain('Post twelve');

        // A page deleted is gone from the site and from search.
        expect(await read(builder, 'about/index.html')).toContain('oak');
        expect((await builder.search('oak', 'en', 5)).map((hit) => hit.path)).toEqual(['/about/']);
        await store.deletePage('about');
        const removed = await builder.build();
        expect(removed?.gone).toBeGreaterThan(0);
        expect(await builder.file('about/index.html')).toBeNull();
        expect(await builder.search('oak', 'en', 5)).toEqual([]);

        // A new program draws everything again; the rows replaced are forgotten.
        const kept = new BuiltStore(store.database());
        const live = await kept.live();
        await kept.vacuum(0, live.gen);
        expect(await read(builder, 'blog/post-2/index.html')).toContain('New words.');
        expect(await builder.file('about/index.html')).toBeNull();
      } finally {
        await store.close();
      }
    });

    test('what was just published is live before the lists it moves (d9)', async () => {
      const store = await site(address);
      const builder = new SiteBuilder(store, { freshMs: 0 });
      try {
        await builder.build();
        // A new post: its own page first, in a generation of its own; then the home page and the lists it moves.
        await store.savePost({ slug: 'post-13', title: 'Post 13', date: '2026-01-13', blocks: [text('The newest.')] });
        await store.publishPost('post-13');
        const added = (await builder.build()) as NonNullable<Awaited<ReturnType<SiteBuilder['build']>>>;
        expect(added.shownMs).toBeLessThanOrEqual(added.ms);
        const paths = async (gen: number) => (await store.database().rows<{ path: string }>('SELECT path FROM built_files WHERE gen = ?', [gen])).map((row) => row.path);
        const shown = await paths(added.gen - 1);
        expect(shown).toContain('blog/post-13/index.html');
        expect(shown).not.toContain('blog/index.html');
        expect(await paths(added.gen)).toContain('blog/index.html');
        expect(await read(builder, 'blog/post-13/index.html')).toContain('The newest.');
        expect(await read(builder, 'index.html')).toContain('Post 13');
        // A server started again knows nothing it read before: it draws as it always did, in one generation.
        const again = new SiteBuilder(store, { freshMs: 0 });
        await store.savePost({ slug: 'post-1', title: 'Post 1', date: '2026-01-01', blocks: [text('Changed after a restart.')] });
        await store.publishPost('post-1');
        const restarted = (await again.build()) as NonNullable<Awaited<ReturnType<SiteBuilder['build']>>>;
        expect(restarted.gen).toBe(added.gen + 1);
        expect(restarted.shownMs).toBe(restarted.ms);
        expect(await read(again, 'blog/post-1/index.html')).toContain('Changed after a restart.');
        // Then it knows: the next one is drawn first.
        await store.savePost({ slug: 'post-1', title: 'Post 1', date: '2026-01-01', blocks: [text('Changed again.')] });
        await store.publishPost('post-1');
        expect((await again.build())?.gen).toBe(restarted.gen + 2);
        expect(await read(again, 'blog/post-1/index.html')).toContain('Changed again.');
        // A new name with it: the frames and the post are made live in one step, never half before the rest.
        const before = (await new BuiltStore(store.database()).live()).gen;
        await store.setSite({ ...(await store.site()), name: 'Atelier Oak' });
        await store.savePost({ slug: 'post-1', title: 'Post 1', date: '2026-01-01', blocks: [text('With the new name.')] });
        await store.publishPost('post-1');
        expect((await again.build())?.gen).toBe(before + 1);
        expect(await read(again, 'blog/post-1/index.html')).toContain('Atelier Oak');
        expect(await read(again, 'blog/post-1/index.html')).toContain('With the new name.');
        // A new name alone: only the frames show it (ADR 0113 d7), so they are live first; the build then finds nothing else.
        const named = (await new BuiltStore(store.database()).live()).gen;
        await store.setSite({ ...(await store.site()), name: 'Atelier Elm' });
        expect((await again.build())?.gen).toBe(named + 2);
        expect(await read(again, 'blog/post-1/index.html')).toContain('Atelier Elm');
        // With a change every page holds (a width of the style), it is never half before the rest: one generation.
        const then = (await new BuiltStore(store.database()).live()).gen;
        await store.setSite({ ...(await store.site()), name: 'Atelier Pine' });
        await store.setSiteStyle({ ...plain, tokens: { ...plain.tokens, width: { ...plain.tokens.width, [Object.keys(plain.tokens.width)[0] as string]: '61rem' } } });
        await store.publishSiteStyle();
        expect((await again.build())?.gen).toBe(then + 1);
        expect(await read(again, 'blog/post-1/index.html')).toContain('Atelier Pine');
      } finally {
        await store.close();
      }
    });

    test('search finds words without their accents, in the title first (d4)', async () => {
      const store = await site(address);
      const builder = new SiteBuilder(store, { freshMs: 0 });
      try {
        await builder.build();
        expect((await builder.search('paduri stejar', 'en', 5)).map((hit) => hit.path)).toEqual(['/blog/post-5/']);
        expect((await builder.search('PĂDURI', 'en', 5)).map((hit) => hit.path)).toEqual(['/blog/post-5/']);
        // A word finds the longer words it begins.
        expect((await builder.search('stej', 'en', 5)).map((hit) => hit.path)).toEqual(['/blog/post-5/']);
        // A title with the words comes before a page that only says them.
        const hits = (await builder.search('post 7', 'en', 3)).map((hit) => hit.path);
        expect(hits[0]).toBe('/blog/post-7/');
        // What a visitor types is never read as the search's own syntax.
        expect(await builder.search('" OR * -( NEAR', 'en', 5)).toEqual([]);
        expect(await builder.search('', 'en', 5)).toEqual([]);
        expect(await builder.search('paduri', 'ro', 5)).toEqual([]);
      } finally {
        await store.close();
      }
    });
  });
}

describe('the runtime (ADR 0099)', () => {
  test('a page is sent with its ETag, and asked again with it, nothing (d5)', async () => {
    const store = await site(join(dir, 'etag.db'));
    const runtime = startRuntime(store, { listen: false, log: () => {}, cdnSeconds: 60 });
    try {
      const first = await runtime.fetch(new Request('http://site.local/blog/post-3/'));
      const etag = first.headers.get('etag') as string;
      expect(etag).toMatch(/^"[\w-]+"$/);
      expect(first.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate, s-maxage=60');
      const again = await runtime.fetch(new Request('http://site.local/blog/post-3/', { headers: { 'if-none-match': etag } }));
      expect(again.status).toBe(304);
      expect(await again.text()).toBe('');
      const other = await runtime.fetch(new Request('http://site.local/blog/post-4/', { headers: { 'if-none-match': etag } }));
      expect(other.status).toBe(200);
      // The search page answers from the index.
      const found = await (await runtime.fetch(new Request('http://site.local/_/search?q=stejar'))).text();
      expect(found).toContain('href="/blog/post-5/"');
      expect(found).toContain('<mark>stejar</mark>');
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('a page and the stylesheet go as gzip to a browser that takes it, under a tag of their own; not where compressing is left to Cloudflare', async () => {
    const store = await site(join(dir, 'gzip.db'));
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    const edge = startRuntime(store, { listen: false, log: () => {}, compress: false });
    try {
      const gzip = { 'accept-encoding': 'gzip, deflate, br' };
      for (const path of ['/blog/post-3/', '/assets/site.css']) {
        const plainOne = await runtime.fetch(new Request(`http://site.local${path}`));
        const words = await plainOne.text();
        expect(plainOne.headers.get('content-encoding')).toBeNull();
        expect(plainOne.headers.get('vary')).toBe('Accept-Encoding');
        const zipped = await runtime.fetch(new Request(`http://site.local${path}`, { headers: gzip }));
        expect(zipped.headers.get('content-encoding')).toBe('gzip');
        const bytes = new Uint8Array(await zipped.arrayBuffer());
        expect(new TextDecoder().decode(Bun.gunzipSync(bytes))).toBe(words);
        expect(bytes.length).toBeLessThan(words.length / 2);
        const tag = zipped.headers.get('etag') as string;
        expect(tag).toBe(`${(plainOne.headers.get('etag') as string).slice(0, -1)}-gz"`);
        // Either tag tells the server the browser has it.
        for (const kept of [tag, plainOne.headers.get('etag') as string]) {
          const again = await runtime.fetch(new Request(`http://site.local${path}`, { headers: { ...gzip, 'if-none-match': kept } }));
          expect(again.status).toBe(304);
          expect(again.headers.get('vary')).toBe('Accept-Encoding');
        }
        const there = await edge.fetch(new Request(`http://site.local${path}`, { headers: gzip }));
        expect(there.headers.get('content-encoding')).toBeNull();
        expect(there.headers.get('vary')).toBeNull();
      }
      // The stylesheet carries no comment of the source.
      expect(await (await runtime.fetch(new Request('http://site.local/assets/site.css'))).text()).not.toContain('/*');
      // A file too short to gain from it goes as it is.
      const robots = await runtime.fetch(new Request('http://site.local/robots.txt', { headers: gzip }));
      expect(robots.headers.get('content-encoding')).toBeNull();
    } finally {
      runtime.stop();
      edge.stop();
      await store.close();
    }
  });

  test('while another process builds, visitors get the site as it was (d2)', async () => {
    const store = await site(join(dir, 'old.db'));
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      expect(await (await runtime.fetch(new Request('http://site.local/about/'))).text()).toContain('oak');
      // Another process has the right to build, and is slow.
      const kept = new BuiltStore(store.database());
      expect(await kept.claim('another', 60_000)).toBe(true);
      await store.savePage({ slug: 'about', title: 'About', blocks: [text('Now walnut.')] });
      await store.publish('about');
      await Bun.sleep(1000);
      const started = performance.now();
      expect(await (await runtime.fetch(new Request('http://site.local/about/'))).text()).toContain('oak');
      expect(performance.now() - started).toBeLessThan(WAIT_MS + 500);
      // Once it lets go, the next request builds the new one.
      await kept.release('another');
      await Bun.sleep(1000);
      expect(await (await runtime.fetch(new Request('http://site.local/about/'))).text()).toContain('walnut');
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});

test('a sitemap of more addresses than one may list is split, and names its parts (d10)', () => {
  const about = new Map<string, { at?: string; images: string[] }>([['/b/', { at: '2026-01-02T10:00:00Z', images: [] }]]);
  const files = sitemapFiles({ ...({} as Site), url: 'https://example.com' }, ['/', '/a/', '/b/'], about, 2);
  expect(files.map(([path]) => path)).toEqual(['sitemap.xml', 'sitemap-1.xml', 'sitemap-2.xml']);
  expect(files[0]?.[1]).toContain('<sitemapindex');
  expect(files[0]?.[1]).toContain('<sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap>');
  expect(files[2]?.[1]).toContain('<loc>https://example.com/b/</loc><lastmod>2026-01-02</lastmod>');
  expect(sitemapFiles({ ...({} as Site), url: 'https://example.com' }, ['/'], about, 2).map(([path]) => path)).toEqual(['sitemap.xml']);
});

test('a word is folded as search keeps it', () => {
  expect(foldWord('Ștefan Mărul')).toBe('stefan marul');
});

test('a served site is drawn without its home page: the other pages stay on it', async () => {
  const store = await Store.open(join(dir, 'no-home.db'));
  await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Not yet.')] });
  await store.savePage({ slug: 'about', title: 'About', blocks: [text('We make tables out of oak.')] });
  await store.publish('about');
  const builder = new SiteBuilder(store, { freshMs: 0 });
  try {
    await builder.build();
    expect(await read(builder, 'about/index.html')).toContain('oak');
    expect(await builder.file('index.html')).toBeNull();
    expect(await builder.file('404.html')).not.toBeNull();
  } finally {
    await store.close();
  }
});

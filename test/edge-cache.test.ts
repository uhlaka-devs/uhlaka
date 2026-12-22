/** Pages kept in Cloudflare's cache by the site's live generation (ADR 0117 d9), run in Bun with a cache of the test's own. */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paragraphs } from '../src/core/index.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { type EdgeCache, throughEdge } from '../src/worker/edge.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-edge-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

function memoryCache(): EdgeCache & { kept: Map<string, Response> } {
  const kept = new Map<string, Response>();
  return {
    kept,
    match: async (request) => kept.get(request.url)?.clone(),
    put: async (request, response) => void kept.set(request.url, response),
  };
}

describe('pages in Cloudflare\'s cache (ADR 0117 d9)', () => {
  test('kept by the live generation; a publish is seen at once; a page of someone signed in, the API or a query is never kept', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', language: 'en' });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.savePage({ slug: 'about', title: 'About', blocks: [{ id: 't1', type: 'text', content: { body: paragraphs('First words.') } }] });
    await store.publish('');
    await store.publish('about');
    // As on Cloudflare: nothing compressed by the site, which Cloudflare does itself.
    const server = await startEditor(store, { listen: false, public: 'https://example.com', log: () => {}, cloudflare: true });
    const cache = memoryCache();
    const ask = (path: string, headers: Record<string, string> = {}) => throughEdge(new Request(`https://example.com${path}`, { headers }), server, '1.2.3.4', cache);
    try {
      // The first visit of a site that was never drawn draws it; nothing is kept before there is a live generation.
      while (await server.draw());
      const first = await ask('/about/');
      expect(first.status).toBe(200);
      expect(await first.text()).toContain('First words.');
      expect(first.headers.get('x-uhlaka-edge')).toBeNull();
      await server.settle();
      expect(cache.kept.size).toBe(1);
      const [key] = [...cache.kept.keys()];
      expect(key).toMatch(/^https:\/\/example\.com\/about\/\?uhlaka-generation=g\d+$/);

      const again = await ask('/about/');
      expect(again.headers.get('x-uhlaka-edge')).toBe('hit');
      expect(await again.text()).toContain('First words.');
      // What browsers are told is what the site said, not the cache's year.
      expect(again.headers.get('cache-control')).toBe(first.headers.get('cache-control') ?? 'public, max-age=0, must-revalidate');
      expect((await ask('/about/', { 'if-none-match': first.headers.get('etag') as string })).status).toBe(304);

      // Published again: a new generation, a new key, the new words.
      await store.savePage({ slug: 'about', title: 'About', blocks: [{ id: 't1', type: 'text', content: { body: paragraphs('Second words.') } }] });
      await store.publish('about');
      while (await server.draw());
      const changed = await ask('/about/');
      expect(changed.headers.get('x-uhlaka-edge')).toBeNull();
      expect(await changed.text()).toContain('Second words.');

      // Never kept: the home page (it greets by language), a query, the API, the admin, a visitor signed in.
      const before = cache.kept.size;
      for (const [path, headers] of [['/', {}], ['/about/?q=1', {}], ['/api/v1/pages', {}], ['/admin/', {}], ['/about/', { cookie: 'uhlaka_session=abc' }]] as const) await ask(path, headers);
      expect(cache.kept.size).toBe(before);
      // The cart's cookies change nothing of a page.
      expect((await ask('/about/', { cookie: 'uhlaka_items=2; uhlaka_cart=x' })).headers.get('x-uhlaka-edge')).toBe('hit');

      // Published with nothing drawing it yet, as on Cloudflare: the next visitor's page is drawn, never the one kept before.
      await store.savePage({ slug: 'about', title: 'About', blocks: [{ id: 't1', type: 'text', content: { body: paragraphs('Third words.') } }] });
      await store.publish('about');
      await Bun.sleep(1100);
      expect(await (await ask('/about/')).text()).toContain('Third words.');
    } finally {
      server.stop();
      await store.close();
    }
  });
});

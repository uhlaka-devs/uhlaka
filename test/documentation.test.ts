/** ADR 0097: a type read as documentation, its entries in an order the owner chooses, in sections beside each one. */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanEntryExtras, cleanListTemplate, listed, normalizePost, normalizeTypes, type Post, sectionsOf } from '../src/core/index.ts';
import { publishedSite } from '../src/site/export.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-documentation-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const [guides] = normalizeTypes([{ id: 'docs', name: 'Documentation', path: 'docs', categories: true }]);
const entry = (slug: string, order: number | undefined, categories: string[] = []): Post =>
  normalizePost({ slug, title: slug.toUpperCase(), order, categories, blocks: [] }, '2026-12-01', guides).post;

describe('an order the owner chooses (d1)', () => {
  test('an undated entry keeps a whole order from 0 to 9999; anything else, and a dated entry, keeps none', () => {
    expect(entry('a', 3).order).toBe(3);
    for (const odd of [-1, 1.5, 10000, '2' as unknown as number]) expect(entry('a', odd)).not.toContainKey('order');
    const [news] = normalizeTypes([{ id: 'news', name: 'News', dated: true }]);
    expect(normalizePost({ title: 'N', order: 2 }, '2026-12-01', news).post).not.toContainKey('order');
  });

  test('entries are listed by their order, those without one after them by title', () => {
    const posts = [entry('zeta', undefined), entry('beta', 20), entry('alpha', undefined), entry('gamma', 10)];
    expect(listed(guides!, posts).map((p) => p.slug)).toEqual(['gamma', 'beta', 'alpha', 'zeta']);
  });
});

describe('in sections (d2, d3)', () => {
  test('each category stands where its first entry stands; entries without one come first, under no name', () => {
    const posts = listed(guides!, [entry('install', 1, ['Start']), entry('loose', 0), entry('pages', 5, ['Content']), entry('first', 2, ['Start'])]);
    expect(sectionsOf(posts).map((g) => [g.name, g.posts.map((p) => p.slug)])).toEqual([
      ['', ['loose']],
      ['Start', ['install', 'first']],
      ['Content', ['pages']],
    ]);
  });

  test('a type keeps the look and the extra, and the base stylesheet draws them', async () => {
    expect(cleanListTemplate({ look: 'sections' }).list).toEqual({ look: 'sections' });
    expect(cleanEntryExtras({ nav: true, contents: true }).entry).toEqual({ nav: true, contents: true });
    const base = await Bun.file(new URL('../src/blocks/base.css', import.meta.url)).text();
    for (const rule of ['.entry-nav-wrap{display:grid', '.entry-nav a[aria-current=page]{', '.entry-nav-wrap[data-toc] .post-contents{display:none}', '.blog-section-list{']) expect(base).toContain(rule);
  });

  test('the published site: the list on one page in sections, each entry with the others beside it and its contents', async () => {
    const one = await Store.open(join(dir, 'docs.db'));
    try {
      await one.setSiteStyle(plain);
      await one.publishSiteStyle();
      await one.setSite({ name: 'Manual', types: [{ id: 'docs', name: 'Documentation', singular: 'Guide', path: 'docs', categories: true, list: { look: 'sections' }, entry: { nav: true, contents: true, nextPrev: true } }] });
      await one.savePage({ slug: '', title: 'Home', blocks: [] });
      await one.publish('');
      const heading = (text: string) => ({ type: 'heading', level: 2, children: [{ text }] });
      const body = [heading('One'), { type: 'paragraph', children: [{ text: 'a' }] }, heading('Two'), heading('Three')];
      for (let i = 0; i < 12; i++) {
        const slug = `guide-${i}`;
        await one.saveEntry('docs', { slug, title: `Guide ${String.fromCharCode(90 - i)}`, order: i, categories: [i < 6 ? 'Start' : 'Server'], blocks: [{ type: 'text', content: { body } }] });
        await one.publishEntry('docs', slug);
      }
      const files = await publishedSite(one, true);
      const list = String(files.get('docs/index.html'));
      expect(files.has('docs/page/2/index.html')).toBe(false);
      expect(list.indexOf('<h2>Start</h2>')).toBeLessThan(list.indexOf('<h2>Server</h2>'));
      expect(list.indexOf('Guide Z')).toBeLessThan(list.indexOf('Guide Y'));
      const page = String(files.get('docs/guide-1/index.html'));
      expect(page).toContain('class="entry-nav-wrap" data-toc=""');
      expect(page).toContain('<a href="/docs/guide-1/" aria-current="page">Guide Y</a>');
      expect(page).toContain('<a href="/docs/guide-7/">Guide S</a>');
      expect(page).toContain('class="entry-toc"');
      expect(page).toContain('action="/_/search"');
      expect(page).toMatch(/rel="prev" href="\/docs\/guide-0\/"/);
      expect(page).toMatch(/rel="next" href="\/docs\/guide-2\/"/);
      // A static host answers no search: no field there.
      expect(String((await publishedSite(one)).get('docs/guide-1/index.html'))).not.toContain('action="/_/search"');
    } finally {
      one.close();
    }
  });
});

/** ADR 0085 d7: the blog, an entry, the footer in columns and the pages of their own. */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanEntryExtras, type ContentType, entryContents, neighbours, normalizePage, normalizeSite, normalizeTypes, parseSiteStyle, type Post, readingMinutes, type SiteStyle, siteStyleCss, withAreas } from '../src/core/index.ts';
import { renderBlogList, renderParts, renderPost } from '../src/site/document.ts';
import { publishedSite } from '../src/site/export.ts';
import { resultsPage } from '../src/site/search.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const withLayout = (layout: Record<string, unknown>) => parseSiteStyle({ ...plain, layout });
const css = (layout: Record<string, unknown>): string => siteStyleCss(withLayout(layout).siteStyle as SiteStyle);
const dir = await mkdtemp(join(tmpdir(), 'uhlaka-blog-look-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("a type's template (ADR 0088)", () => {
  test('a type keeps its list and its picture, the first of each list kept as an absence, anything else dropped', () => {
    const [kind] = normalizeTypes([{ id: 'work', name: 'Work', list: { look: 'cards', hide: ['meta', 'picture', 'title'], excerpt: 'short', more: true }, entry: { cover: 'behind' } }]);
    expect(kind?.list).toEqual({ look: 'cards', hide: ['picture', 'meta'], excerpt: 'short', more: true });
    expect(kind?.entry).toEqual({ cover: 'behind' });
    const [plainType] = normalizeTypes([{ id: 'work', name: 'Work', list: { look: 'stack', hide: [], excerpt: 'long', more: false }, entry: { cover: 'below' } }]);
    expect(plainType).not.toContainKeys(['list', 'entry']);
    const [odd] = normalizeTypes([{ id: 'work', name: 'Work', list: { look: 'masonry', hide: 'picture', more: 'yes' }, entry: { cover: 'left' } }]);
    expect(odd).not.toContainKeys(['list', 'entry']);
  });

  test('a style no longer holds them: it is told they are not a part of it', () => {
    for (const part of ['list', 'entry']) expect(withLayout({ [part]: {} }).issues.map((i) => i.path)).toContain(`layout.${part}`);
    expect(css({})).not.toContain('.post-card{');
  });

  test('the list and the entry carry their type\'s choices, which the base stylesheet draws', async () => {
    const site = normalizeSite({ name: 'S' });
    const posts = [{ slug: 'one', title: 'One', date: '2026-11-01', blocks: [], categories: [], tags: [], cover: { src: '/media/a.jpg', alt: '' } }] as unknown as Post[];
    const [kind] = normalizeTypes([{ id: 'work', name: 'Work', path: 'work', list: { look: 'grid', hide: ['meta', 'excerpt'], excerpt: 'short', more: true }, entry: { cover: 'above' } }]);
    const html = renderBlogList(site, { heading: 'Work', path: '/work/', posts }, [], kind);
    expect(html).toContain('class="b blog" data-look="grid" data-hide="meta excerpt" data-excerpt="short" data-more=""');
    expect(renderBlogList(site, { heading: 'Blog', path: '/blog/', posts }, [])).toContain('<section class="b blog">');
    const entry = renderPost(site, parseSiteStyle(plain).siteStyle as SiteStyle, posts[0] as Post, [], kind);
    expect(entry).toContain('<article class="post" data-cover="above">');
    const base = await Bun.file(new URL('../src/blocks/base.css', import.meta.url)).text();
    for (const rule of ['.blog:is([data-look=grid],[data-look=cards]) .posts{grid-template-columns', '.blog[data-look=side] .post-card.has-picture>.post-picture{grid-column:1', '.blog[data-look=cards] .post-card{', '.blog[data-hide~=picture] .post-card>.post-picture', '.blog[data-excerpt=short] .post-excerpt{', '.blog[data-more] .post-more{display:block}', '.post[data-cover=above] .post-head .post-cover{order:-1', '.post[data-cover=none] .post-head .post-cover{display:none}', '.post[data-cover=behind] .post-head:has(.post-cover)::before']) expect(base).toContain(rule);
  });

  test('a list is numbered, with the pages around this one and the first and the last', () => {
    const site = normalizeSite({ name: 'S' });
    const posts = [{ slug: 'one', title: 'One', date: '2026-11-01', blocks: [], categories: [], tags: [], cover: { src: '/media/a.jpg', alt: '' } }] as unknown as Post[];
    const numbers = Array.from({ length: 9 }, (_, i) => (i === 0 ? '/blog/' : `/blog/page/${i + 1}/`));
    const html = renderBlogList(site, { heading: 'Blog', path: '/blog/page/5/', posts, newer: '/blog/page/4/', older: '/blog/page/6/', numbers, at: 5 }, []);
    const pager = /<ol class="pager-numbers">([\s\S]*?)<\/ol>/.exec(html)?.[1] ?? '';
    expect([...pager.matchAll(/>(\d|…)</g)].map((m) => m[1])).toEqual(['1', '…', '3', '4', '5', '6', '7', '…', '9']);
    expect(pager).toContain('<span aria-current="page" aria-label="Page 5">5</span>');
    expect(html).toContain('class="post-card has-picture"');
    expect(html).toContain('class="post-excerpt"');
    expect(html).toContain('class="post-more" href="/blog/one/"');
    expect(renderBlogList(site, { heading: 'Blog', path: '/blog/', posts }, [])).not.toContain('pager-numbers');
  });
});

describe('the footer in columns and "Back to top"', () => {
  test('read from the site, drawn above the footer line, and left out while not chosen', () => {
    const site = normalizeSite({ name: 'S', footerSection: 'Footer Cols', backToTop: true, notFound: 'gone', searchSection: 'more' });
    expect(site).toMatchObject({ footerSection: 'footer-cols', backToTop: true, notFound: 'gone', searchSection: 'more' });
    expect(normalizeSite({ name: 'S', backToTop: 'yes', footerSection: '' })).not.toContainKeys(['backToTop', 'footerSection']);
    const cols = normalizePage({ slug: 'footer-cols', title: 'Footer', blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Open every day' }] }] } }] }).page;
    const page = normalizePage({ title: 'T', blocks: [] }).page;
    const { body } = renderParts(withAreas(site, [cols], 'en'), parseSiteStyle(plain).siteStyle as SiteStyle, page, []);
    const footer = /<footer[\s\S]*<\/footer>/.exec(body)?.[0] ?? '';
    expect(footer).toContain('class="footer-area"');
    expect(footer.indexOf('Open every day')).toBeLessThan(footer.indexOf('class="site-in"'));
    expect(footer).toContain('<a class="to-top" href="#top"><span class="to-top-words">Back to top</span>');
    const before = renderParts(normalizeSite({ name: 'S' }), parseSiteStyle(plain).siteStyle as SiteStyle, page, []).body;
    expect(before).not.toContain('footer-area');
    expect(before).not.toContain('to-top');
  });
});

describe('"Back to top" floating in the corner (ADR 0085 d8)', () => {
  const withFooter = (footer: Record<string, unknown>) => parseSiteStyle({ ...plain, layout: { footer } });
  test('a choice of the style, kept only when floating, anything else reported', () => {
    expect(withFooter({ arrangement: 'inline', toTop: 'floating' }).siteStyle?.layout.footer.toTop).toBe('floating');
    expect(withFooter({ arrangement: 'inline', toTop: 'line' }).siteStyle?.layout.footer).not.toContainKey('toTop');
    expect(withFooter({ arrangement: 'inline', toTop: 'corner' }).issues.map((i) => i.path)).toContain('layout.footer.toTop');
  });
  test('drawn as a round button in the corner, shown once the page is scrolled where the browser can', () => {
    const css = siteStyleCss(withFooter({ arrangement: 'inline', toTop: 'floating' }).siteStyle as SiteStyle);
    expect(css).toContain('.site-footer .to-top{position:fixed');
    expect(css).toContain('@supports (animation-timeline:scroll()){@media (prefers-reduced-motion:no-preference){.site-footer .to-top{animation:uh-to-top');
    expect(css).toContain('.to-top-words{position:absolute');
    expect(siteStyleCss(parseSiteStyle(plain).siteStyle as SiteStyle)).not.toContain('uh-to-top');
  });
});

describe('less room between bands on a phone', () => {
  test('the two largest spaces at three fifths under the phone width, the others as they are', () => {
    const css = siteStyleCss(parseSiteStyle(plain).siteStyle as SiteStyle);
    expect(css).toMatch(/@media \(max-width:48rem\)\{:root\{--t-space-lg:calc\([^)]+ \* \.6\);--t-space-xl:calc\([^)]+ \* \.6\)\}\}/);
    expect(css).not.toContain('--t-space-md:calc(');
  });
});

describe('the page for a missing address and the search results (ADR 0085 d7)', () => {
  async function store(name: string, settings: Record<string, unknown>): Promise<Store> {
    const one = await Store.open(join(dir, `${name}.db`));
    await one.setSiteStyle(plain);
    await one.publishSiteStyle();
    await one.setSite({ name: 'Atelier', ...settings });
    await one.savePage({ slug: '', title: 'Home', blocks: [] });
    await one.publish('');
    for (const [slug, words] of [['gone', 'Try our menu'], ['more', 'Ask us instead']] as const) {
      await one.saveSection({ slug, title: slug, blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } }] });
      await one.publishSection(slug);
    }
    return one;
  }

  test('served: a heading and a search field, then the chosen section; the results carry theirs', async () => {
    const one = await store('served', { notFound: 'gone', searchSection: 'more' });
    try {
      const frame = String((await publishedSite(one, true)).get('404.html'));
      const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(frame)?.[1] ?? '';
      expect(main).toContain('Page not found');
      expect(main).toContain('action="/_/search"');
      expect(main).toContain('Try our menu');
      expect(main).toContain('<template data-search-after>');
      const results = resultsPage(frame, 'en', 'menu', []);
      const shown = /<main[^>]*>([\s\S]*?)<\/main>/.exec(results)?.[1] ?? '';
      expect(shown).toContain('Ask us instead');
      expect(shown).not.toContain('Try our menu');
      expect(shown.indexOf('Ask us instead')).toBeGreaterThan(shown.indexOf('search-form'));
    } finally {
      one.close();
    }
  });

  test('on a static host the heading leads home; with nothing chosen there is nothing more', async () => {
    const one = await store('static', {});
    try {
      const frame = String((await publishedSite(one)).get('404.html'));
      expect(frame).toContain('Page not found');
      expect(frame).not.toContain('action="/_/search"');
      expect(frame).toContain('href="/"');
      expect(frame).not.toContain('Try our menu');
      expect(frame).not.toContain('data-search-after');
      expect(resultsPage(frame, 'en', 'x', [])).not.toContain('Ask us instead');
    } finally {
      one.close();
    }
  });
});

describe("what an entry shows besides its words, as its type says (ADR 0085 d7)", () => {
  const heading = (text: string, level = 2) => ({ type: 'heading', level, children: [{ text }] });
  const words = (n: number) => ({ type: 'paragraph', children: [{ text: Array.from({ length: n }, () => 'word').join(' ') }] });
  const body = [heading('Wood'), words(500), heading('Oil', 3), heading('Wood'), heading('Care'), words(100)];
  const post = (slug: string, title: string) => ({ slug, title, date: '2026-11-01', blocks: [{ id: `b_${slug}`, type: 'text', content: { body } }], categories: [], tags: [], author: { name: 'Ana', bio: 'Makes tables.' } }) as unknown as Post;
  const entries = [post('first', 'First'), post('middle', 'Middle'), post('last', 'Last')];
  const typeWith = (entry: Record<string, unknown> | undefined) => normalizeTypes([{ id: 'posts', name: 'Blog', singular: 'Post', path: 'blog', dated: true, entry }])[0] as ContentType;
  const draw = (entry: Record<string, unknown> | undefined, url = 'https://example.com', slug = 'middle') => {
    const type = typeWith(entry);
    return renderPost(normalizeSite({ name: 'S', url }), parseSiteStyle(plain).siteStyle as SiteStyle, entries.find((e) => e.slug === slug) as Post, [], type, { posts: { type, entries } });
  };

  test('read from the type: only what differs from before is kept', () => {
    expect(typeWith({ readingTime: true, nextPrev: true, share: true, contents: true, author: false }).entry).toEqual({ readingTime: true, nextPrev: true, share: true, contents: true, author: false });
    expect(typeWith({ readingTime: 'yes', author: true }).entry).toBeUndefined();
    expect(cleanEntryExtras('no')).toEqual({});
  });

  test('before: the author only; nothing else, and no anchors on headings', () => {
    const html = draw(undefined);
    expect(html).toContain('data-author');
    for (const absent of ['post-reading', 'post-contents', 'post-share', 'post-around', 'id="h-']) expect(html).not.toContain(absent);
  });

  test('all of them on: reading time, contents linked to anchors, sharing, previous and next; the author off', () => {
    const html = draw({ readingTime: true, nextPrev: true, share: true, contents: true, author: false });
    expect(html).toContain('<p class="post-reading">3 min read</p>');
    const contents = /<nav class="b post-contents"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
    expect([...contents.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])).toEqual(['h-wood', 'h-oil', 'h-care']);
    expect(contents).toContain('<li class="sub"><a href="#h-oil">Oil</a></li>');
    expect(html).toContain('<h2 id="h-wood">');
    expect(html).toContain('<h3 id="h-oil">');
    expect(html).toContain('https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fexample.com%2Fblog%2Fmiddle%2F');
    expect(html).toContain('mailto:?subject=Middle&amp;body=');
    expect(html).toContain('<a rel="prev" href="/blog/first/"><small>Previous</small>First</a>');
    expect(html).toContain('<a rel="next" href="/blog/last/"><small>Next</small>Last</a>');
    expect(html).not.toContain('data-author');
  });

  test('no sharing without the site\'s address, no previous before the first, no contents under three headings', () => {
    expect(draw({ share: true }, '')).not.toContain('post-share');
    const first = draw({ nextPrev: true }, 'https://example.com', 'first');
    expect(first).not.toContain('rel="prev" href="/blog/');
    expect(first).toContain('rel="next" href="/blog/middle/"');
    expect(entryContents([{ id: 'b', type: 'text', content: { body: [heading('One'), heading('Two')] } }] as never)).toEqual([]);
    expect(neighbours(entries, 'gone')).toEqual({ previous: null, next: null });
    expect(readingMinutes({ blocks: [] } as unknown as Post)).toBe(1);
  });
});

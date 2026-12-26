import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { locations, readOldSite, readRobots, siteImages, siteRoot } from '../src/import/crawl.ts';
import { readPage } from '../src/import/oldpage.ts';
import { fullPicture, planOldSite } from '../src/import/oldsite.ts';
import { runImport } from '../src/import/run.ts';
import { publicFetch } from '../src/site/public-address.ts';
import { type EditorServer, type ImportProgress, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { postsType } from '../src/core/index.ts';
import plain from '../styles/plain.json';
import { type Answer, fakeSite, SHOPIFY, SQUARESPACE, WIX } from './fixtures/old-sites.ts';

const sleep = async (): Promise<void> => {};
const planOf = async (address: string, answers: Record<string, Answer>) => planOldSite(await readOldSite(address, { fetch: fakeSite(answers).fetch, sleep }), '2026-12-22');
const O = 'https://old.example';
const page = (body: string, head = ''): string => `<html lang="en"><head><title>T</title>${head}</head><body>${body}</body></html>`;

describe('a Wix site by its address (ADR 0161)', () => {
  test('its pages, menu, post, translation and pictures become a plan', async () => {
    const fake = fakeSite(WIX);
    const site = await readOldSite('florile-anei.example', { fetch: fake.fetch, sleep });
    expect(site).toMatchObject({ platform: 'wix', root: 'https://www.florile-anei.example/', products: 2, closed: 0, failed: [], cut: false });
    expect([...fake.agents]).toEqual(['Uhlaka site import']);
    expect(fake.asked.some((u) => u.includes('/product-page/'))).toBe(false);
    const plan = planOldSite(site, '2026-12-22');
    expect(plan.site).toEqual({ name: 'Florile Anei', language: 'ro', url: 'https://www.florile-anei.example', languages: ['en'] });
    expect(plan.pages.map((p) => [p.slug, p.title])).toEqual([
      ['', 'Florile Anei'],
      ['servicii', 'Servicii'],
      ['nunti', 'Nunți'],
      ['contact', 'Contact'],
      ['confidentialitate', 'Confidențialitate'],
    ]);
    const home = plan.pages[0]?.blocks ?? [];
    expect(home.map((b) => b.type)).toEqual(['hero', 'text', 'gallery', 'embed']);
    const fit = (id: string): string => `https://static.wixstatic.com/media/${id}~mv2.jpg/v1/fit/w_2560,h_2560/file.jpg`;
    expect(home[0]?.content).toEqual({
      title: 'Flori pentru zilele care contează',
      subtitle: 'Buchete făcute în ziua livrării, în tot Clujul.',
      image: { src: fit('hero'), alt: '' },
      action: { label: 'Scrie-ne', href: '/contact/' },
    });
    expect(JSON.stringify(home[1])).toContain('"href":"/servicii/"');
    expect((home[2]?.content.images as unknown[]).length).toBe(3);
    expect(JSON.stringify(plan.pages)).not.toMatch(/not a heading|©|Skip to|More/);
    expect(plan.pages[1]?.translations?.en).toMatchObject({ slug: 'services', title: 'Services' });
    expect(plan.pages[3]?.blocks.map((b) => b.type)).toEqual(['hero', 'form']);
    expect(plan.posts).toHaveLength(1);
    expect(plan.posts[0]).toMatchObject({ slug: 'cum-tii-florile', date: '2025-03-08', tags: ['îngrijire', 'buchete'], cover: { src: fit('post') } });
    expect(plan.menu?.map((m) => [m.label, m.target, m.children.length])).toEqual([
      ['Acasă', { kind: 'page', slug: '' }, 0],
      ['Servicii', { kind: 'page', slug: 'servicii' }, 1],
      ['Blog', { kind: 'type', id: 'posts' }, 0],
    ]);
    // Pages at the same address need no redirect.
    expect(plan.redirects).toEqual([{ from: '/post/cum-tii-florile/', to: '/blog/cum-tii-florile/' }]);
    expect(plan.notes.join('\n')).toContain('2 product pages left out');
  });

  test('it is written as any import, with its pictures', async () => {
    const store = await Store.open(':memory:');
    await store.setSiteStyle(plain);
    const fake = fakeSite(WIX);
    const report = await runImport(store, planOldSite(await readOldSite('https://florile-anei.example', { fetch: fake.fetch, sleep }), '2026-12-22'), { fetchImage: siteImages(fake.fetch), fresh: true });
    expect(report).toMatchObject({ pages: 5, posts: 1, drafts: 0, menu: true, redirects: 1 });
    expect(report.images).toBeGreaterThan(3);
    expect(await store.site()).toMatchObject({ name: 'Florile Anei', language: 'ro', languages: ['en'] });
    const hero = (await store.draft(''))?.blocks[0];
    expect((hero?.content.image as { src: string }).src).toStartWith('/media/');
    expect((await store.locate('en/services'))?.title).toBe('Services');
    await store.close();
  });
});

test('a Squarespace site: folders, late pictures, players, questions, and robots.txt kept', async () => {
  const site = await readOldSite('https://www.atelier-lut.example/about?x=1', { fetch: fakeSite(SQUARESPACE).fetch, sleep });
  expect(site).toMatchObject({ platform: 'squarespace', products: 1, closed: 1 });
  const plan = planOldSite(site, '2026-12-22');
  expect(plan.pages.map((p) => [p.slug, p.title])).toEqual([['', 'Atelier Lut'], ['about', 'About'], ['bowls', 'Bowls']]);
  const home = plan.pages[0]?.blocks ?? [];
  expect(home.map((b) => b.type)).toEqual(['hero', 'embed', 'faq']);
  expect(home[0]?.content).toMatchObject({ action: { label: 'About us', href: '/about/' }, image: { alt: 'The kiln', src: 'https://images.squarespace-cdn.com/content/v1/abc/kiln.jpg?format=2500w' } });
  expect(home[2]?.content.items).toEqual([{ question: 'Do you ship?', answer: 'Yes, across Europe.' }, { question: 'Do you teach?', answer: 'On Saturdays.' }]);
  expect(plan.menu?.map((m) => [m.label, m.children.map((c) => c.label)])).toEqual([['Work', ['Bowls']], ['About', []]]);
  expect(plan.notes.join('\n')).toContain('1 address not read');
  expect(JSON.stringify(plan.pages)).not.toContain('Footer words');
});

test('a Shopify site at a lent address: pages and posts, no products, no redirects', async () => {
  const plan = await planOf('ceai.myshopify.com', SHOPIFY);
  expect(plan.site).toEqual({ name: 'Ceai', language: 'en', url: '' });
  expect(plan.pages.map((p) => p.slug)).toEqual(['', 'our-story']);
  expect(plan.posts.map((p) => [p.slug, p.date])).toEqual([['first-flush', '2026-04-02']]);
  expect(plan.redirects).toEqual([]);
  expect(plan.images).toEqual([`https://ceai.myshopify.com/cdn/shop/files/garden.jpg?v=1&width=2048`]);
  expect(plan.menu?.map((m) => [m.label, m.target.kind, m.children.length])).toEqual([['Home', 'page', 0], ['More', 'none', 1], ['News', 'type', 0]]);
  const notes = plan.notes.join('\n');
  expect(notes).toContain('2 product pages left out');
  expect(notes).toContain('ceai.myshopify.com stays with Shopify');
});

describe('any other site', () => {
  test('is read by its links, with moved, repeated and missing pages told apart', async () => {
    const plan = await planOf('http://old.example', {
      'http://old.example/': { to: `${O}/` },
      [`${O}/`]: page('<nav><a href="/">Home</a><a href="/a/team.html">Team</a><a href="/old-team">Old</a><a href="https://other.example/">Partner</a></nav><p>Hello</p><a href="/gone">x</a><a href="/file.pdf">pdf</a><a href="/copy">c</a>'),
      [`${O}/a/team.html`]: page('<header><h1>The team</h1></header><p>Us.</p><img src="/me.svg"><script>x</script>'),
      [`${O}/old-team`]: { to: '/a/team.html' },
      [`${O}/copy`]: page('<h1>The team</h1>', '<link rel="canonical" href="/a/team.html">'),
      [`${O}/latin`]: 'x',
    });
    expect(plan.pages.map((p) => p.slug)).toEqual(['', 'team']);
    expect(plan.pages[1]?.blocks[0]?.content).toEqual({ title: 'The team', subtitle: 'Us.' });
    expect(plan.redirects).toEqual([
      { from: '/a/team.html', to: '/team/' },
      { from: '/copy/', to: '/team/' },
      { from: '/old-team/', to: '/team/' },
    ]);
    expect(plan.menu?.map((m) => m.target)).toEqual([{ kind: 'page', slug: '' }, { kind: 'page', slug: 'team' }, { kind: 'page', slug: 'team' }, { kind: 'url', href: 'https://other.example/' }]);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('/gone (answered 404)');
    expect(notes).toContain('drawings in SVG');
  });

  test('what every post repeats is kept once, a home page that lists the posts lists them here, and long titles are told apart', async () => {
    const side = '<aside><p>Write to us for anything you want to know about pens.</p><img src="/ad.png"></aside>';
    const post = (n: number): string => page(`<h1>Post ${n}</h1><time datetime="2026-01-0${n}">January ${n}</time><p>Words of post ${n}.</p>${side}`, '<meta property="og:type" content="article">');
    const plan = await planOf(O, {
      [`${O}/`]: page([1, 2, 3, 4, 5].map((n) => `<a href="/blog/2026/01/0${n}/post-${n}">Post ${n}</a>`).join('') + '<a href="/a/site">A</a><a href="/b/site">B</a><a href="/blog">Blog</a>', '<meta property="og:site_name" content="Pens">'),
      [`${O}/blog`]: page('<p>The list</p>', `<link rel="canonical" href="${O}/">`),
      ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`${O}/blog/2026/01/0${n}/post-${n}`, post(n)])),
      [`${O}/a/site`]: page('<ul><li><h3>One</h3><p>1</p><a class="btn" href="/b/site">Go</a></li></ul>').replace('<title>T', '<title>Pens for you | Cheap pens online | Pens'),
      [`${O}/b/site`]: page(['a', 'b', 'c', 'c'].map((n) => `<figure><img src="/${n}.png"><figcaption>${n}</figcaption></figure><p></p>`).join('')),
    });
    expect(plan.posts.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05']);
    expect(plan.posts.filter((p) => JSON.stringify(p.blocks).includes('Write to us'))).toHaveLength(1);
    expect(JSON.stringify(plan.posts)).not.toContain('January');
    expect(plan.pages.map((p) => p.slug)).toEqual(['', 'site', 'b-site']);
    expect(plan.pages[0]?.blocks.map((b) => b.type)).toEqual(['hero', 'entries']);
    expect(plan.pages[1]).toMatchObject({ title: 'Pens for you', seoTitle: 'Pens for you | Cheap pens online' });
    expect(plan.pages[1]?.blocks.map((b) => b.type)).toEqual(['hero', 'text', 'buttons']);
    expect(plan.pages[2]?.blocks[1]?.content.images as unknown[]).toHaveLength(3);
    expect(plan.notes.join('\n')).toContain('Parts repeated on most pages');
  });

  test('pages too large, in old letters, or that lead outside the web are told apart', async () => {
    const endless = (): Response => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1024 * 1024)) }), { headers: { 'content-type': 'text/html' } });
    const pages: Record<string, () => Response> = {
      [`${O}/`]: () => new Response(page(['/said', '/endless', '/latin', '/odd', '/ftp', '/away', 'http://[bad'].map((h) => `<a href="${h}">x</a>`).join('')), { headers: { 'content-type': 'text/html' } }),
      [`${O}/said`]: () => new Response('x', { headers: { 'content-type': 'text/html', 'content-length': '99999999' } }),
      [`${O}/endless`]: endless,
      [`${O}/latin`]: () => new Response(Uint8Array.from([...'<meta charset="iso-8859-1"><h1>Caf', 0xe9, ...'</h1>'].map((c) => (typeof c === 'number' ? c : c.charCodeAt(0)))), { headers: { 'content-type': 'text/html' } }),
      [`${O}/odd`]: () => new Response('<h1>Odd</h1>', { headers: { 'content-type': 'text/html; charset=nonsense' } }),
      [`${O}/ftp`]: () => new Response(null, { status: 302, headers: { location: 'ftp://old.example/x' } }),
      [`${O}/away`]: () => new Response(null, { status: 302, headers: { location: 'https://other.example/' } }),
      'https://other.example/': () => new Response('<h1>Other</h1>', { headers: { 'content-type': 'text/html' } }),
    };
    const fetch = async (url: string): Promise<Response> => pages[url]?.() ?? new Response('', { status: 404 });
    const site = await readOldSite(O, { fetch, sleep });
    expect(site.pages.map((p) => p.heading).sort()).toEqual(['', 'Café', 'Odd']);
    expect(site.failed.map((f) => `${new URL(f.url).pathname} ${f.reason}`).sort()).toEqual(['/endless larger than 5 MB', '/ftp it leads to an address that is not a web page', '/said larger than 5 MB']);
    expect(siteImages(fetch)(`${O}/none.png`)).rejects.toThrow('answered 404');
    expect(siteImages(fetch)(`${O}/endless`)).rejects.toThrow('larger than 10 MB');
  });

  test('a site drawn by scripts says so, and more pages than the limit are said to be left', async () => {
    const site = await readOldSite(O, { sleep, most: 3, fetch: fakeSite({ [`${O}/`]: page('<div id="root"></div>' + [1, 2, 3, 4].map((n) => `<a href="/p${n}"></a>`).join('')), ...Object.fromEntries([1, 2, 3, 4].map((n) => [`${O}/p${n}`, page('<div></div>')])) }).fetch });
    expect(site.pages).toHaveLength(3);
    expect(site.cut).toBe(true);
    const notes = planOldSite(site, '2026-12-22').notes.join('\n');
    expect(notes).toContain('No words could be read on these pages');
    expect(notes).toContain('more pages than are read at once');
  });

  test('is refused in words when it cannot be read', async () => {
    const refused = (answers: Record<string, Answer>, address = O): Promise<unknown> => readOldSite(address, { fetch: fakeSite(answers).fetch, sleep });
    expect(refused({}, 'not an address')).rejects.toThrow('write the old site');
    expect(refused({}, 'ftp://old.example')).rejects.toThrow('write the old site');
    expect(refused({})).rejects.toThrow('answered 404');
    expect(refused({ [`${O}/`]: { status: 403 } })).rejects.toThrow('did not let the import in');
    expect(refused({ [`${O}/`]: { to: '/password' }, [`${O}/password`]: page('x') })).rejects.toThrow('closed with a password');
    expect(refused({ [`${O}/`]: { type: 'application/pdf', body: 'x' } })).rejects.toThrow('not a web page');
    expect(refused({ [`${O}/`]: { to: '/' } })).rejects.toThrow('without end');
    expect(refused({ [`${O}/`]: page('x'), [`${O}/robots.txt`]: { type: 'text/plain', body: 'User-agent: *\nDisallow: /' } })).rejects.toThrow('robots.txt');
  });

  test('is waited for when it asks, a few times', async () => {
    let times = 0;
    const waits: number[] = [];
    const site = await readOldSite(O, {
      sleep: async (ms) => void waits.push(ms),
      fetch: async (url) => (url !== `${O}/` ? new Response('', { status: 404 }) : ++times < 3 ? new Response('', { status: 429, headers: { 'retry-after': '900' } }) : new Response(page('<p>Hi</p>'), { headers: { 'content-type': 'text/html' } })),
    });
    expect(site.pages).toHaveLength(1);
    expect(waits).toEqual([30_000, 30_000]);
  });

  test('an address inside the network is never reached, not even through a redirect', async () => {
    const reached: string[] = [];
    const guarded = publicFetch({
      who: 'the import',
      env: {},
      resolve: async (name) => [name === 'old.example' ? '93.184.216.34' : '10.0.0.7'],
      fetch: async (url) => (reached.push(url), new Response(null, { status: 302, headers: { location: 'http://inside.example/admin' } })),
    });
    expect(readOldSite(O, { fetch: guarded, sleep })).rejects.toThrow('the import calls only public addresses');
    expect(siteImages(guarded)(`${O}/a.png`)).rejects.toThrow('the import calls only public addresses');
    await Bun.sleep(5);
    expect(reached.every((u) => u.includes('93.184.216.34'))).toBe(true);
  });
});

test('robots.txt: the longest rule decides, `*` and `$` are understood, a group of our own comes first', () => {
  const { allows, sitemaps } = readRobots('Sitemap: https://a.example/s.xml\nUser-agent: a\nUser-agent: *\nDisallow: /shop\nAllow: /shop/open\nDisallow: /*.pdf$\nDisallow: # nothing');
  expect(sitemaps).toEqual(['https://a.example/s.xml']);
  expect(['/', '/shop', '/shop/open/x', '/a/b.pdf', '/a.pdf.html'].map(allows)).toEqual([true, false, true, false, true]);
  expect(readRobots('User-agent: *\nDisallow: /\n\nUser-agent: Uhlaka\nAllow: /').allows('/x')).toBe(true);
});

test('a free Wix site starts in its folder; any other at its start', () => {
  expect(siteRoot('ana.wixsite.com/florarie/contact')).toBe('https://ana.wixsite.com/florarie/');
  expect(siteRoot(' www.example.com/about ')).toBe('https://www.example.com/');
});

test('a free Wix site: only what is under its folder is its own', async () => {
  const F = 'https://ana.wixsite.com/florarie';
  const plan = await planOf('ana.wixsite.com/florarie', {
    [`${F}/`]: page(`<nav><a href="${F}">Home</a><a href="${F}/contact">Contact</a><a href="https://ana.wixsite.com/other">Other</a></nav><main><p>Hi</p></main>`, '<meta name="generator" content="Wix.com Website Builder">'),
    [`${F}/contact`]: page('<main><h1>Contact</h1></main>'),
  });
  expect(plan.pages.map((p) => p.slug)).toEqual(['', 'contact']);
  expect(plan.menu?.map((m) => m.target.kind)).toEqual(['page', 'page', 'url']);
  expect(plan.redirects).toEqual([]);
});

test('pictures are asked for at the size worth keeping', () => {
  const full = (u: string): string => fullPicture(new URL(u));
  expect(full('https://static.wixstatic.com/media/a~mv2.gif/v1/fill/w_1,h_1/a.gif')).toBe('https://static.wixstatic.com/media/a~mv2.gif');
  expect(full('https://cdn.shopify.com/s/files/1/a_600x600_crop_center.png?v=2&height=10')).toBe('https://cdn.shopify.com/s/files/1/a.png?v=2&width=2048');
  expect(full('https://old.example/a_300x300.png')).toBe('https://old.example/a_300x300.png');
});

test('a sitemap\'s addresses, plain or in CDATA, and one never closed read in one pass', () => {
  expect(locations('<url><loc> https://a.example/one/ </loc></url><url><loc><![CDATA[https://a.example/two/?a=1&b=2]]></loc></url><loc>https://a.example/t&amp;h/</loc><loc>  </loc>')).toEqual(['https://a.example/one/', 'https://a.example/two/?a=1&b=2', 'https://a.example/t&h/']);
  const started = performance.now();
  expect(locations(`<loc>https://a.example/${' '.repeat(20_000)}`.repeat(20))).toEqual([]);
  expect(performance.now() - started).toBeLessThan(500);
});

test('a page made to break the reader is read as nothing, quickly', () => {
  const started = performance.now();
  expect(readPage('<div>'.repeat(200_000), `${O}/`).main).toEqual([]);
  expect(readPage(`<body><h1>A</h1>${'<script>'.repeat(50_000)}`, `${O}/`).heading).toBe('A');
  expect(performance.now() - started).toBeLessThan(5000);
});

describe('from the admin', () => {
  let store: Store;
  let editor: EditorServer;
  beforeEach(async () => {
    store = await Store.open(':memory:');
    await store.setSite({ ...(await store.site()), types: [postsType()] });
    await store.savePage({ slug: '', title: 'Home', inMenu: true, blocks: [] });
    editor = await startEditor(store, { listen: false, fetchSite: fakeSite(WIX).fetch });
  });
  afterEach(async () => await store.close());
  const call = (path: string, method = 'GET', body?: unknown): Promise<Response> =>
    editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token }, body: body === undefined ? undefined : JSON.stringify(body) }));
  const until = async (...status: string[]): Promise<ImportProgress> => {
    for (let i = 0; i < 400; i++) {
      const progress = (await (await call('/api/import')).json()) as ImportProgress;
      if (status.includes(progress.status)) return progress;
      await Bun.sleep(5);
    }
    throw new Error(`never ${status.join(' or ')}`);
  };
  const address = 'florile-anei.example';

  test('it asks whose site it is, shows the plan, writes nothing, then writes what was shown', async () => {
    expect((await call('/api/import/site', 'POST', { address })).status).toBe(400);
    expect((await call('/api/import/site', 'POST', { address: '', mine: true })).status).toBe(400);
    expect((await call('/api/import/site/run', 'POST', {})).status).toBe(409);
    expect((await call('/api/import/site', 'POST', { address, mine: true })).status).toBe(202);
    expect((await call('/api/import/site', 'POST', { address, mine: true })).status).toBe(409);
    expect(await until('read')).toMatchObject({ preview: { kind: 'address', pages: 5, posts: 1, menu: true } });
    expect(await store.pages()).toHaveLength(1);
    expect((await store.draft(''))?.blocks).toEqual([]);
    expect((await call('/api/import/site/run', 'POST', { images: false, settings: true })).status).toBe(202);
    expect(await until('done', 'failed')).toMatchObject({ status: 'done', report: { pages: 5, posts: 1, images: 0 } });
    expect((await store.site()).name).toBe('Florile Anei');
    // The empty home page a new site starts with gave way to the old one's.
    expect((await store.draft(''))?.blocks[0]?.type).toBe('hero');
    expect((await call('/api/import/site/run', 'POST', {})).status).toBe(409);
  });

  test('reading is stopped, and a site that cannot be read says why', async () => {
    await call('/api/import/site', 'POST', { address, mine: true });
    expect(await (await call('/api/import', 'DELETE')).json()).toEqual({ status: 'idle' });
    await Bun.sleep(30);
    expect(await (await call('/api/import')).json()).toEqual({ status: 'idle' });
    await call('/api/import/site', 'POST', { address: 'nowhere.example', mine: true });
    expect(await until('failed')).toMatchObject({ error: expect.stringContaining('answered 404') });
  });
});

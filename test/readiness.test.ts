/**
 * "Ready to publish" (ADR 0162): the checks the program already makes as one
 * list, read as if every draft were published, and each fix made from it.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, describeIn, postsType, readableIn, relinkIn, type SiteStyle } from '../src/core/index.ts';
import { describe as activityOf } from '../src/site/activity.ts';
import { applyFix, type Finding, type Readiness, readiness } from '../src/site/readiness.ts';
import type { SecurityReport } from '../src/site/security.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-readiness-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
let n = 0;

const link = (words: string, href: string): Block => ({ id: `b_${words.replace(/\W/g, '')}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'See ' }, { text: words, href }] }] } });
const image = (alt: string, id = 'b_image'): Block => ({ id, type: 'image', content: { image: { src: 'https://example.com/a.jpg', alt } } });

async function site(settings: Record<string, unknown> = {}): Promise<Store> {
  const store = await Store.open(join(dir, `site-${++n}.db`));
  await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()], ...settings });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  return store;
}
const read = (store: Store, security: SecurityReport | null = null, examples: string[] = []): Promise<Readiness> => readiness({ store, examples: async () => examples, security: security ? async () => security : null });
const of = (report: Readiness, id: Finding['id']): Finding[] => report.findings.filter((f) => f.id === id);

describe('one small change, wherever it is', () => {
  test('a link led elsewhere, with what followed it, and no other', () => {
    const page = { blocks: [{ content: { action: { label: 'A', href: '/old/?x=1#y' }, body: [{ children: [{ text: 'b', href: '/old/' }, { text: '/old/', href: '/older/' }] }] } }] };
    expect(relinkIn(page, '/old/', '/new/')).toEqual({ count: 2, value: { blocks: [{ content: { action: { label: 'A', href: '/new/' }, body: [{ children: [{ text: 'b', href: '/new/' }, { text: '/old/', href: '/older/' }] }] } }] } });
    expect(relinkIn(page, '/none/', '/new/')).toEqual({ count: 0, value: page });
  });

  test('a picture described only where it has no words', () => {
    const page = { a: { src: '/media/a.webp', alt: ' ' }, b: { src: '/media/a.webp', alt: 'Mine' }, c: { src: '/media/b.webp', alt: '' } };
    expect(describeIn(page, '/media/a.webp', 'A chair').value).toEqual({ ...page, a: { src: '/media/a.webp', alt: 'A chair' } });
  });

  test('colours that read poorly given back, the block\'s other choices kept', () => {
    const style = { color: { value: '#cccccc' }, background: { value: '#ffffff' }, buttonColor: { value: '#000000' }, buttonBackground: { value: '#ffffff' }, textAlign: { value: 'center' } };
    const fixed = readableIn({ blocks: [{ style, children: [{ style: { color: { value: '#000000' }, background: { value: '#ffffff' } } }] }] }, plain as unknown as SiteStyle);
    expect(fixed.count).toBe(1);
    const { color: _c, background: _b, ...kept } = style;
    expect(fixed.value).toEqual({ blocks: [{ style: kept, children: [{ style: { color: { value: '#000000' }, background: { value: '#ffffff' } } }] }] });
  });
});

describe('the list', () => {
  test('a new site, all drafts, is read as it would be published', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [link('our chairs', '/chairs/'), image('')] });
    await store.savePage({ slug: 'about', title: 'About', blocks: [link('home', '/'), link('here', '/')] });
    const report = await read(store);
    expect(of(report, 'home')).toMatchObject([{ state: 'do', fix: 'publish', places: [{ kind: 'page', slug: '', draft: true }] }]);
    expect(of(report, 'broken')).toMatchObject([{ state: 'do', text: '/chairs/', fix: 'link', count: 1, places: [{ path: '/', title: 'Home', kind: 'page', slug: '' }] }]);
    expect(of(report, 'unnamed')).toMatchObject([{ state: 'look', text: 'https://example.com/a.jpg', fix: 'describe', suggest: '' }]);
    // The block it is about is named, so the editor opens on it.
    expect(of(report, 'vague')[0]?.places).toMatchObject([{ path: '/about/', block: 'b_here' }]);
    expect(report.waiting.map((w) => [w.kind, w.slug, w.changed])).toEqual([['page', '', false], ['page', 'about', false]]);
    expect(report.findings[0]?.state).toBe('do');
    expect(report.needs).toBe(report.findings.filter((f) => f.state === 'do').length);
    // Nothing was published by looking.
    expect(await store.published()).toEqual([]);
  });

  test('without a home page the rest is still read', async () => {
    const store = await site();
    await store.savePage({ slug: 'about', title: 'About', blocks: [link('chairs', '/chairs/')] });
    const report = await read(store);
    expect(of(report, 'home')).toMatchObject([{ state: 'do', places: [], count: 0 }]);
    expect(of(report, 'home')[0]?.fix).toBeUndefined();
    expect(of(report, 'broken')).toHaveLength(1);
  });

  test('a published page that leads to a draft: publish it, not another address', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [link('our chairs', '/chairs/')] });
    await store.publish('');
    await store.savePage({ slug: 'chairs', title: 'Chairs', blocks: [] });
    const report = await read(store);
    expect(of(report, 'broken')).toEqual([]);
    expect(of(report, 'unpublished')).toMatchObject([{ state: 'do', text: '/chairs/', to: 'Chairs', fix: 'publish', target: { kind: 'page', slug: 'chairs' }, places: [{ path: '/' }] }]);
    await store.publish('chairs');
    const after = await read(store);
    expect([after.findings, after.waiting, after.needs, after.looks]).toEqual([[], [], 0, 0]);
  });

  test('example words, a page set to publish later, a page changed since', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.savePage({ slug: '', title: 'Home again', blocks: [link('Words of the example', '/')] });
    await store.savePage({ slug: 'later', title: 'Later', blocks: [] });
    await store.schedule('page', 'later', new Date(Date.now() + 3_600_000).toISOString());
    const report = await read(store, null, ['See Words of the example']);
    expect(of(report, 'examples')).toMatchObject([{ state: 'do', text: 'See Words of the example', places: [{ slug: '', block: 'b_Wordsoftheexample' }] }]);
    expect(report.waiting).toEqual([{ kind: 'page', slug: '', title: 'Home again', changed: true }]);
  });

  test('a footer still as the ready-made site wrote it, in each language', async () => {
    const store = await site({ language: 'en', languages: ['ro'], footer: 'Clay & Ash · Handmade', translations: { ro: { footer: 'Clay & Ash · Lucrate manual' } } });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const report = await read(store, null, ['Clay & Ash · Handmade', 'Clay & Ash · Lucrate manual']);
    expect(of(report, 'footer')).toMatchObject([{ state: 'do', group: 'visitors', text: 'Clay & Ash · Handmade' }, { state: 'do', text: 'Clay & Ash · Lucrate manual', language: 'ro' }]);
    await store.setSite({ ...(await store.site()), footer: 'Atelier Ioana · Sibiu', translations: { ro: { footer: 'Atelier Ioana · Sibiu' } } });
    expect(of(await read(store, null, ['Clay & Ash · Handmade', 'Clay & Ash · Lucrate manual']), 'footer')).toEqual([]);
  });

  test('entries are places too, in each language', async () => {
    const store = await site({ language: 'en', languages: ['ro'] });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.savePost({ slug: 'first', title: 'First', date: '2026-01-01', blocks: [link('chairs', '/chairs/')] });
    await store.publishPost('first');
    const report = await read(store);
    expect(of(report, 'broken')[0]?.places[0]).toMatchObject({ kind: postsType().id, slug: 'first', title: 'First', main: true });
  });

  test('only the security checks that are not good, counted with the rest', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const check = (id: 'https' | 'backups' | 'people', state: 'good' | 'look' | 'do') => ({ id, state, facts: {}, items: [] });
    const report = await read(store, { at: '', needs: 1, looks: 1, checks: [check('https', 'do'), check('people', 'good'), check('backups', 'look')] });
    expect(report.security.map((c) => c.id)).toEqual(['https', 'backups']);
    expect([report.needs, report.looks]).toEqual([1, 1]);
  });

  test('a long list is cut, and says how many are left out', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: Array.from({ length: 60 }, (_, i) => link(`chair ${i}`, `/chair-${i}/`)) });
    const report = await read(store);
    expect(of(report, 'broken')).toHaveLength(50);
    expect(report.more).toBe(10);
    expect(report.needs).toBe(61);
  });
});

describe('the fixes', () => {
  test('a link, in the draft and in what visitors see; a draft\'s other changes stay a draft', async () => {
    const store = await site({ menu: [{ label: 'Chairs', target: { kind: 'url', href: '/chairs/' } }] });
    await store.savePage({ slug: '', title: 'Home', blocks: [link('our chairs', '/chairs/')] });
    await store.publish('');
    await store.savePage({ slug: '', title: 'Not yet', blocks: [link('our chairs', '/chairs/')] });
    await store.savePage({ slug: 'seats', title: 'Seats', blocks: [link('chairs', '/chairs/')] });
    await store.publish('seats');
    // An editor's fix leaves the settings, the owner's, as they are.
    expect(await applyFix(store, { fix: 'link', from: '/chairs/', to: '/seats/' }, false)).toEqual({ places: 2 });
    expect(JSON.stringify((await store.site()).menu)).toContain('/chairs/');
    const live = (await store.published()).find((p) => p.slug === '');
    expect(live?.title).toBe('Home');
    expect(JSON.stringify(live?.blocks)).toContain('"/seats/"');
    expect((await store.pages()).map((p) => [p.slug, p.changed])).toEqual([['', true], ['seats', false]]);
    expect(await applyFix(store, { fix: 'link', from: '/chairs/', to: '/seats/' }, true)).toEqual({ places: 1 });
    expect(of(await read(store), 'broken')).toEqual([]);
    for (const to of ['', '/chairs/', 'javascript:alert(1)']) expect(applyFix(store, { fix: 'link', from: '/chairs/', to }, true)).rejects.toThrow('say where the link leads');
    expect(applyFix(store, { fix: 'link', from: '/none/', to: '/' }, true)).rejects.toThrow('nothing was changed');
  });

  test('a picture\'s words, colours, a title and the home page shown again', async () => {
    const store = await site();
    const pale = { ...link('chairs', '/'), style: { color: { value: '#cccccc' }, background: { value: '#ffffff' } } };
    await store.savePage({ slug: '', title: 'Home', noindex: true, blocks: [image(''), pale] });
    await store.publish('');
    await store.savePage({ slug: 'long', title: 'A title that goes on and on, well past what any search engine shows of it', description: 'Kept', blocks: [] });
    await store.publish('long');
    const report = await read(store);
    expect(report.findings.map((f) => f.id).sort()).toEqual(['contrast', 'hidden', 'long', 'unnamed']);
    expect(of(report, 'contrast')).toMatchObject([{ fix: 'colours', places: [{ slug: '', block: pale.id }] }]);
    await applyFix(store, { fix: 'describe', src: 'https://example.com/a.jpg', alt: 'A chair' }, false);
    await applyFix(store, { fix: 'colours', kind: 'page', slug: '' }, false);
    await applyFix(store, { fix: 'show', kind: 'page', slug: '' }, false);
    await applyFix(store, { fix: 'title', kind: 'page', slug: 'long', title: 'Short' }, false);
    const after = await read(store);
    expect([after.findings, after.waiting]).toEqual([[], []]);
    expect((await store.published()).find((p) => p.slug === 'long')).toMatchObject({ seoTitle: 'Short', description: 'Kept' });
    for (const [body, why] of [
      [{ fix: 'describe', src: 'x', alt: ' ' }, 'say what the picture shows'],
      [{ fix: 'colours', slug: 'none' }, 'there is no page'],
      [{ fix: 'title', kind: 'page', slug: 'none', title: 'x' }, 'there is no page'],
      [{ fix: 'title', kind: 'page', slug: 'long', title: '' }, 'write a title'],
      [{ fix: 'other' }, 'no such fix'],
    ] as const) expect(applyFix(store, body, true)).rejects.toThrow(why);
  });

  test('a redirect led straight, elsewhere, or removed, by the owner alone', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.setRedirects([{ from: '/a/', to: '/b/' }, { from: '/b/', to: '/' }, { from: '/c/', to: '/nowhere/' }]);
    const report = await read(store);
    expect(of(report, 'redirect').map((f) => [f.text, f.redirect, f.state, f.suggest])).toEqual([['/c/', 'missing', 'do', undefined], ['/a/', 'chain', 'look', '/']]);
    expect(applyFix(store, { fix: 'redirect', from: '/a/', to: '/' }, false)).rejects.toThrow('only the owner');
    await applyFix(store, { fix: 'redirect', from: '/a/', to: '/' }, true);
    expect(applyFix(store, { fix: 'redirect', from: '/c/', to: 'nowhere' }, true)).rejects.toThrow('a redirect leads to');
    expect(await store.redirects()).toHaveLength(3);
    await applyFix(store, { fix: 'redirect', from: '/c/' }, true);
    expect(applyFix(store, { fix: 'redirect', from: '/c/' }, true)).rejects.toThrow('no such redirect');
    expect(await store.redirects()).toEqual([{ from: '/a/', to: '/' }, { from: '/b/', to: '/' }]);
  });

  test('over the admin\'s calls, written in the activity log as what was changed', async () => {
    const store = await site();
    await store.savePage({ slug: '', title: 'Home', blocks: [link('chairs', '/chairs/')] });
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (method: string, path: string, body?: unknown) => editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
    const { check } = (await (await call('GET', '/api/check')).json()) as { check: Readiness };
    expect(of(check, 'broken')).toHaveLength(1);
    expect(check.security).toEqual([]);
    expect((await call('POST', '/api/check/fix', { fix: 'link', from: '/chairs/', to: '/' })).status).toBe(200);
    const refused = await call('POST', '/api/check/fix', { fix: 'link', from: '/chairs/', to: '/' });
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'nothing was changed here: open the page and change it there' }]);
    editor.stop();
    const said = (body: Record<string, unknown>) => activityOf('POST', new URL('http://x/api/check/fix'), body);
    expect(said({ fix: 'link', from: '/chairs/' })).toEqual({ action: 'page.done', target: '/chairs/' });
    expect(said({ fix: 'redirect', from: '/a/' })?.action).toBe('redirects.done');
    expect(said({ fix: 'describe', src: '/media/a.webp' })?.action).toBe('media.done');
    expect(said({ fix: 'title', slug: 'about' })).toEqual({ action: 'seo.done', target: 'about' });
  });
});

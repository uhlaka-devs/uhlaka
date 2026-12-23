/**
 * ADR 0157: a site written from its description by an extension that answers
 * `site.draft`: cleaned, its facts kept to what the owner said, looked at,
 * and taken as a ready-made site is.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanSiteDraft, DRAFT_LIMITS, DRAFT_PALETTES, type DraftChoices, draftBlocks, draftNotes, EXTENSION_FORMAT, PALETTES, parseExtension, type SiteDraft } from '../src/core/index.ts';
import { ownerOnly } from '../src/site/accounts.ts';
import { SHIPPED_STYLES } from '../src/site/shipped.ts';
import { bundledSiteStyles, startEditor } from '../src/site/server.ts';
import { askDraft, type Drafter, keptDraft, STYLE_SAYS, takeDraft } from '../src/site/site-draft.ts';
import { fill, startAs } from '../src/site/start.ts';
import { Store } from '../src/site/store.ts';
import { packExtension } from '../tools/pack-extension.ts';
import { actions } from './fixtures/drafter/index.ts';

const WORDS = 'We are a family bakery in Cluj: sourdough bread, pies and birthday cakes to order. Open Monday to Saturday, 7:00 to 19:00. Phone 0722 123 456.';
const styles = bundledSiteStyles();
const choices: DraftChoices = { styles: styles.map((s) => ({ id: s.name, says: '' })), pictures: [{ id: 'restaurant-table', shows: 'A table' }] };
const answered = async (more: Partial<Parameters<typeof actions.site>[0]> = {}) => (await actions.site({ description: WORDS, name: 'Ana', styles: [], pictures: [], ...more })).site;
const cleaned = async (raw?: unknown, words = WORDS): Promise<SiteDraft> => cleanSiteDraft(raw ?? (await answered()), words, choices) as SiteDraft;
const newSite = async (): Promise<Store> => {
  const store = await Store.open(':memory:');
  await fill(store, 'served', 'sample');
  return store;
};
const fake: Drafter = { who: async () => 'Fake', draft: async (input) => actions.site(input as unknown as Parameters<typeof actions.site>[0]) };

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-draft-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('what an extension proposes', () => {
  test('is kept to the choices it was given; a button leads to a page of the site', async () => {
    const draft = await cleaned();
    expect(draft.pages.map((p) => p.slug)).toEqual(['', 'baking', 'contact']);
    expect(draft.style).toBe('Studio');
    expect(draft.to).toBe('contact');
    const [home, baking] = draft.pages;
    expect(home?.sections[0]).toMatchObject({ part: 'hero', to: 'baking', picture: 'restaurant-table' });
    expect(home?.sections[1]?.items.map((i) => i.icon)).toEqual(['clock', '']);
    // It named no page there is: where the business is written to.
    expect(baking?.sections.at(-1)?.to).toBe('contact');
    expect((await cleaned({ ...(await answered()), style: 'Neon', palette: 'x' })).style).toBe('');
  });

  test('says no fact the owner did not: what is missing is theirs to fill in', async () => {
    const draft = await cleaned();
    expect(draft.phone).toBe('0722 123 456');
    expect(draft.email).toBe('');
    expect(draft.street).toBe('');
    expect(draft.city).toBe('Cluj');
    const parts = draft.pages.flatMap((p) => p.sections);
    expect(parts.find((s) => s.part === 'hours')?.items.map((i) => i.title)).toEqual(['Monday to Saturday']);
    expect(parts.find((s) => s.part === 'prices')?.items).toEqual([]);
    expect(parts.find((s) => s.part === 'testimonials')).toMatchObject({ title: '', items: [] });
    const notes = draftNotes(draft, WORDS);
    expect(notes.fill).toEqual([{ page: 'Home', part: 'testimonials' }, { page: 'What we bake', part: 'prices' }]);
    expect(notes.check).toEqual([{ page: 'Home', text: 'More than 500 loaves a day.' }]);
  });

  test('a price, a name and an address the owner said are kept, however they wrote the number', async () => {
    const words = `${WORDS} A cake is 1.250,50 lei, from 9.30. Ștefan Pop bakes. We are at Strada Lungă 12.`;
    const one = (part: string, title: string, text: string) => ({ pages: [{ title: 'Home', sections: [{ part, title: 'T', items: [{ title, text }] }] }], street: 'strada lunga 12' });
    const items = async (part: string, title: string, text: string) => (await cleaned(one(part, title, text), words)).pages[0]?.sections[0]?.items.length;
    expect(await items('prices', 'Cake', '1250,50 lei')).toBe(1);
    expect(await items('prices', 'Cake', '1300 lei')).toBe(0);
    expect(await items('prices', 'Cake', 'cheap')).toBe(0);
    expect(await items('hours', 'Every day', '09:30')).toBe(1);
    expect(await items('team', 'Stefan Pop', 'Baker')).toBe(1);
    expect(await items('team', 'Dan Pop', 'Baker')).toBe(0);
    expect((await cleaned(one('team', 'x', 'y'), words)).street).toBe('strada lunga 12');
  });

  test('cleaned again it is the same; without a page it is nothing; it always has a way to be written to', async () => {
    const draft = await cleaned();
    expect(cleanSiteDraft(draft, WORDS, choices)).toEqual(draft);
    for (const nothing of [null, 'x', {}, { pages: [] }, { pages: [{ title: 'Home', sections: [{ part: 'marquee' }] }] }]) expect(cleanSiteDraft(nothing, WORDS, choices)).toBeNull();
    const many = await cleaned({ pages: Array.from({ length: 9 }, () => ({ title: 'Same', sections: [{ part: 'text', title: 'A', text: 'B' }, { part: 'hero', title: 'Late' }] })) });
    expect(many.pages).toHaveLength(DRAFT_LIMITS.pages);
    expect(new Set(many.pages.map((p) => p.slug)).size).toBe(DRAFT_LIMITS.pages);
    expect(many.pages[0]?.sections.map((s) => s.part)).toEqual(['text', 'contact']);
    expect(cleanSiteDraft(many, WORDS, choices)).toEqual(many);
  });

  test('becomes blocks a person can edit, and every part there is becomes some', async () => {
    const parts = ['hero', 'about', 'text', 'services', 'features', 'steps', 'prices', 'hours', 'team', 'questions', 'testimonials', 'gallery', 'action', 'contact'];
    const draft = await cleaned({ button: 'Go', pages: [{ title: 'Home', sections: [parts[0]] .map((part) => ({ part, title: 'T', text: 'One.\n\nTwo.', button: 'Go', items: [{ title: 'Cluj', text: '7:00' }] })) }, ...[parts.slice(1, 8), parts.slice(8)].map((some, i) => ({ title: `P${i}`, sections: some.map((part) => ({ part, title: 'T', text: 'One.\n\nTwo.', button: 'Go', items: [{ title: 'Cluj', text: '7:00' }] })) }))] });
    expect(draft.pages.flatMap((p) => p.sections.map((s) => s.part))).toEqual(parts as never);
    for (const page of draft.pages) {
      for (const section of page.sections) {
        const blocks = draftBlocks(draft, { ...page, sections: [section] }, {}, new Map());
        expect({ part: section.part, some: blocks.length > 0 }).toEqual({ part: section.part, some: true });
        expect(JSON.stringify(blocks)).not.toContain('"href":""');
      }
    }
  });

  test('every palette is described to the one that chooses', () => {
    expect(DRAFT_PALETTES.map((p) => p.id)).toEqual(PALETTES.map((p) => p.id));
  });
});

describe('asking for one', () => {
  test('the question is one an extension may answer, in any format that has answers', () => {
    const { pkg, problems } = parseExtension({ format: EXTENSION_FORMAT, code: 'export const actions = {}', manifest: { name: 'writer', displayName: 'Writer', version: '1.0.0', actions: [{ name: 'site', label: 'S' }], answers: [{ question: 'site.draft', action: 'site' }] } });
    expect(problems).toEqual([]);
    expect(pkg?.manifest.answers[0]?.question).toBe('site.draft');
    for (const method of ['GET', 'POST', 'DELETE']) expect(ownerOnly(method, '/api/site-draft')).toBe(true);
  });

  test('is kept while it is written, changed with the same description, and nobody\'s once thrown away', async () => {
    const store = await newSite();
    await expect(askDraft(store, fake, styles, { description: 'Bread', change: '' })).rejects.toThrow('say a little more');
    const first = await askDraft(store, fake, styles, { description: WORDS, change: '' });
    expect((await keptDraft(store))?.status).toBe('running');
    await expect(askDraft(store, fake, styles, { description: WORDS, change: '' })).rejects.toThrow('already');
    await first.written;
    expect(await keptDraft(store)).toMatchObject({ status: 'done', draft: { palette: 'honey' } });
    // What was asked to be different counts as said by the owner.
    await (await askDraft(store, fake, styles, { description: '', change: 'Say 500 loaves' })).written;
    const changed = await keptDraft(store);
    expect(changed).toMatchObject({ status: 'done', description: WORDS, changes: ['Say 500 loaves'], draft: { palette: 'forest' } });
    expect(draftNotes(changed?.draft as SiteDraft, [WORDS, ...(changed?.changes ?? [])].join('\n')).check).toEqual([]);
    const late = await askDraft(store, fake, styles, { description: '', change: 'Another' });
    await store.setSiteDraft(null);
    await late.written;
    expect(await keptDraft(store)).toBeNull();
  });

  test('a failure says why and keeps the draft before it; one lost with its process is not waited for forever', async () => {
    const store = await newSite();
    await (await askDraft(store, fake, styles, { description: `refuse ${WORDS}`, change: '' })).written;
    expect(await keptDraft(store)).toMatchObject({ status: 'failed', error: 'Add a provider first', draft: null });
    await (await askDraft(store, { ...fake, draft: async () => null }, styles, { description: WORDS, change: '' })).written;
    expect((await keptDraft(store))?.error).toContain('No site came back');
    await (await askDraft(store, fake, styles, { description: WORDS, change: '' })).written;
    await (await askDraft(store, { ...fake, draft: async () => Promise.reject(new Error('busy')) }, styles, { description: '', change: 'Shorter' })).written;
    expect(await keptDraft(store)).toMatchObject({ status: 'failed', draft: { palette: 'honey' } });
    const { kept, written } = await askDraft(store, fake, styles, { description: WORDS, change: '' });
    expect((await keptDraft(store, Date.parse(kept.at) + 7 * 60_000))?.status).toBe('failed');
    await written;
  });
});

describe('taking it', () => {
  test('a new site takes it whole, as drafts, with its style, its button and what the owner said of the business', async () => {
    const store = await newSite();
    await store.setSite({ ...(await store.site()), name: 'Brutăria Ana', language: 'ro' });
    await (await askDraft(store, fake, styles, { description: WORDS, change: '' })).written;
    const report = await takeDraft(store, styles, 'new', async () => null);
    expect(report.pages).toBe(3);
    const pages = await store.pages();
    expect(pages.map((p) => p.slug).sort()).toEqual(['', 'baking', 'contact']);
    expect(pages.every((p) => !p.published)).toBe(true);
    const site = await store.site();
    expect(site).toMatchObject({ name: 'Brutăria Ana', language: 'ro', action: { label: 'Order a cake', href: '/contact/' }, business: { phone: '0722 123 456', city: 'Cluj' } });
    expect(site.business?.email).toBeUndefined();
    expect((await store.publishedSiteStyle())?.name).toBe('Studio');
    // The picture it chose is in the library, described in the site's language.
    const [picture] = await store.media();
    expect(picture?.alt).toBeTruthy();
    expect(picture?.alt).not.toBe('Herbs, spices and a wooden board on the kitchen table');
    expect(JSON.stringify((await store.draft(''))?.blocks)).toContain(picture?.path as string);
    expect(await keptDraft(store)).toBeNull();
    await expect(takeDraft(store, styles, 'pages', async () => null)).rejects.toThrow('no written site');
  });

  test('beside pages of its own, nothing of the site\'s is replaced and a backup comes first; only its style keeps the pages for later', async () => {
    const store = await newSite();
    await store.savePage({ slug: 'baking', title: 'Our own', inMenu: true, blocks: [] });
    await store.publish('baking');
    await (await askDraft(store, fake, styles, { description: WORDS, change: '' })).written;
    await expect(takeDraft(store, styles, 'new', async () => null)).rejects.toThrow('pages of its own');
    const before = await store.site();
    await takeDraft(store, styles, 'style', async () => null);
    expect(await store.siteStyleChanged()).toBe(true);
    expect((await keptDraft(store))?.status).toBe('done');
    const report = await takeDraft(store, styles, 'pages', async () => 'before-1');
    expect(report.backup).toBe('before-1');
    expect((await store.draft('baking'))?.title).toBe('Our own');
    expect((await store.draft('baking-2'))?.title).toBe('What we bake');
    expect(await store.site()).toEqual(before);
  });

  test('the first page\'s "Describe it" starts from an empty site, which may take one whole', async () => {
    const store = await newSite();
    await startAs(store, 'describe');
    expect((await store.pages()).map((p) => p.slug)).toEqual(['']);
    await (await askDraft(store, fake, styles, { description: WORDS, change: '' })).written;
    expect((await takeDraft(store, styles, 'new', async () => null)).pages).toBe(3);
  });
});

describe('in the editor', () => {
  test('asked through an extension in its own process, looked at, and not published while it holds example words', async () => {
    const { file } = await packExtension(join(import.meta.dir, 'fixtures', 'drafter'), dir);
    const store = await newSite();
    const editor = await startEditor(store, { listen: false });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      expect((await call('GET', '/api/site-draft')).data).toEqual({ by: null, draft: null, blank: true });
      expect((await call('POST', '/api/site-draft', { description: WORDS })).status).toBe(409);
      expect((await call('GET', '/api/site-draft/page?slug=')).status).toBe(404);
      const pkg = await Bun.file(file).text();
      const { parsed, sha256 } = { parsed: JSON.parse(pkg), sha256: new Bun.CryptoHasher('sha256').update(pkg).digest('hex') };
      await store.installExtension(parsed, sha256);
      await store.enableExtension('drafter', true);
      expect((await call('POST', '/api/site-draft', { description: WORDS })).status).toBe(202);
      let state = await call('GET', '/api/site-draft');
      for (let n = 0; n < 100 && state.data.draft.status === 'running'; n++) {
        await Bun.sleep(50);
        state = await call('GET', '/api/site-draft');
      }
      expect(state.data).toMatchObject({ by: 'Drafter', draft: { status: 'done', site: { pages: [{ slug: '' }, { slug: 'baking' }, { slug: 'contact' }] } } });
      const { html } = (await call('GET', '/api/site-draft/page?slug=')).data as { html: string };
      expect(html).toContain('Bread worth waking up for');
      expect(html).toContain('What we bake');
      expect(html).toContain('data:image/webp;base64,');
      expect(html).not.toContain('src="/media/');
      expect(html).not.toContain('rel="stylesheet"');
      expect((await store.media())).toEqual([]);
      expect((await call('GET', '/api/site-draft/page?slug=none')).status).toBe(404);
      expect((await call('POST', '/api/site-draft/take', { how: 'x' })).status).toBe(400);
      const taken = await call('POST', '/api/site-draft/take', { how: 'new' });
      expect(taken.data).toMatchObject({ report: { pages: 3 }, draft: null });
      expect((await call('POST', '/api/publish', { slug: '' })).status).toBe(409);
      expect((await call('POST', '/api/publish', { slug: 'contact' })).status).toBe(200);
      expect((await call('DELETE', '/api/site-draft')).data.draft).toBeNull();
      expect((await call('PUT', '/api/site-draft', {})).status).toBe(404);
    } finally {
      editor.stop();
    }
  });
});

test('every style the program carries is told apart in words', () => {
  const names = Object.values(SHIPPED_STYLES).map((s) => (s as { name: string }).name);
  expect(Object.keys(STYLE_SAYS).sort()).toEqual(names.sort());
});

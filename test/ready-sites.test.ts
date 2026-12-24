import { describe, expect, test } from 'bun:test';
import { cleanReadyHead, EXTENSION_FORMAT, moveLinks, parseExtension, readyWordsIn, roomFor, tellReady } from '../src/core/index.ts';
import { applyReadySite, hasNothingOwn, readReadySite, readyExamples, NeedsExtension, readyCards, readyPicture, shippedReadySites } from '../src/site/ready-sites.ts';
import { fill } from '../src/site/start.ts';
import { Store } from '../src/site/store.ts';
import { SHIPPED_SITES } from '../src/site/shipped.ts';
import { readdir } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LANGUAGES = ['ro', 'fr', 'es', 'pt', 'it', 'de'];
const newSite = async (language = 'en'): Promise<Store> => {
  const store = await Store.open(':memory:');
  await fill(store, 'served', 'sample');
  if (language !== 'en') await store.setSite({ ...(await store.site()), language });
  return store;
};

describe('the ready-made sites the program carries (ADR 0123)', () => {
  test('six, each a content file with its card, in the order they are offered', async () => {
    expect(Object.keys(SHIPPED_SITES).sort()).toEqual((await readdir(join(import.meta.dir, '..', 'sites'))).filter((f) => f.endsWith('.uhlaka.json')).sort());
    expect(shippedReadySites().map((s) => s.head.id)).toEqual(['restaurant', 'clinic', 'office', 'shop', 'salon', 'portfolio']);
    for (const { head, file } of shippedReadySites()) {
      expect(head.line.length).toBeGreaterThan(20);
      expect(file.pages?.length).toBeGreaterThanOrEqual(3);
      expect(file.pages?.every((p) => p.published === null)).toBe(true);
      expect(file.style?.published).toBeTruthy();
    }
  });

  test('every picture is in the file, small, and says what it shows; at most 400 KB a site (q4)', () => {
    for (const { head, file } of shippedReadySites()) {
      const named = new Set(file.media.map((m) => m.name));
      const bytes = file.media.reduce((sum, m) => sum + Buffer.from(m.data, 'base64').length, 0);
      expect(bytes).toBeLessThanOrEqual(400 * 1024);
      if (head.picture) expect(named.has(head.picture)).toBe(true);
      const look = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(look);
        else if (v && typeof v === 'object') {
          const o = v as Record<string, unknown>;
          if (typeof o.src === 'string' && o.src.startsWith('/media/')) {
            expect(named.has(o.src.slice(7))).toBe(true);
            expect(String(o.alt ?? '').length).toBeGreaterThan(5);
          }
          Object.values(o).forEach(look);
        }
      };
      look(file.pages);
      look(file.types);
    }
  });

  test('every word a person reads is told in each of the interface languages', () => {
    for (const { head, file } of shippedReadySites()) {
      const words = readyWordsIn({ name: head.name, line: head.line, pages: file.pages, forms: file.forms, types: file.types, settings: file.settings });
      const asked = [...words, head.name, head.line];
      for (const language of LANGUAGES) {
        const missing = asked.filter((w) => !head.words[language]?.[w]);
        expect({ site: head.id, language, missing }).toEqual({ site: head.id, language, missing: [] });
      }
    }
  });
});

describe('the words of a ready-made site', () => {
  const head = cleanReadyHead({ id: 'Café', name: 'Café', words: { ro: { 'Book a table': 'Rezervă o masă', Menu: 'Meniu' }, en: { x: 'y' }, 'bad language': { a: 'b' } } });

  test('the head is cleaned: an id, only real languages, no English among them', () => {
    expect(head?.id).toBe('cafe');
    expect(Object.keys(head?.words ?? {})).toEqual(['ro']);
    expect(cleanReadyHead({ name: 'No id' })).toBeNull();
  });

  test('words are told; names a program reads are not', () => {
    const told = tellReady({ title: 'Menu', slug: 'Menu', action: { label: 'Book a table', href: '/book/' }, style: { name: 'Menu' } }, head?.words.ro ?? {});
    expect(told).toEqual({ title: 'Meniu', slug: 'Menu', action: { label: 'Rezervă o masă', href: '/book/' }, style: { name: 'Menu' } });
  });

  test('a page whose address is taken gets another, and links follow it', () => {
    const moves = roomFor(['', 'menu', 'book'], new Set(['', 'menu', 'menu-2']));
    expect([...moves]).toEqual([['', 'home-2'], ['menu', 'menu-3']]);
    expect(moveLinks({ a: { href: '/menu/#fish' }, b: { href: '/' }, c: { href: '/book/' } }, moves)).toEqual({ a: { href: '/menu-3/#fish' }, b: { href: '/home-2/' }, c: { href: '/book/' } });
  });
});

describe('applying one', () => {
  test('a new site with its sample pages takes it whole, in its language, as drafts', async () => {
    const store = await newSite('ro');
    await store.setSite({ ...(await store.site()), name: 'La Mama' });
    expect(await hasNothingOwn(store)).toBe(true);
    const report = await applyReadySite(store, 'restaurant', 'new');
    const site = await store.site();
    expect(site.name).toBe('La Mama');
    expect(site.language).toBe('ro');
    const pages = await store.pages();
    expect(pages.map((p) => p.slug).sort()).toEqual(['', 'book', 'menu']);
    expect(pages.every((p) => !p.published)).toBe(true);
    expect((await store.draft('menu'))?.title).toBe('Meniu');
    expect(report.pages).toBe(3);
    expect((await store.forms()).some((f) => f.name === 'table')).toBe(true);
    expect(await store.publishedSiteStyle()).toBeTruthy();
  });

  test('a site with its own pages is refused the whole site, and takes its pages beside its own', async () => {
    const store = await newSite();
    await store.savePage({ slug: 'menu', title: 'Our own menu', inMenu: true, blocks: [] });
    await store.publish('menu');
    expect(await hasNothingOwn(store)).toBe(false);
    await expect(applyReadySite(store, 'restaurant', 'new')).rejects.toThrow('pages of its own');
    let backups = 0;
    const report = await applyReadySite(store, 'restaurant', 'pages', { backup: async () => `before-ready-site-${++backups}` });
    expect(report.backup).toBe('before-ready-site-1');
    expect((await store.draft('menu'))?.title).toBe('Our own menu');
    expect((await store.draft('menu-2'))?.title).toBe('Menu');
    expect(JSON.stringify((await store.draft('home-2'))?.blocks)).toContain('/menu-2/');
    expect(report.notes.join(' ')).toContain('another address');
  });

  test('only its style: nothing else changes, and the style waits to be published', async () => {
    const store = await newSite();
    const before = await store.pages();
    const published = await store.publishedSiteStyle();
    await applyReadySite(store, 'portfolio', 'style');
    expect(await store.pages()).toEqual(before);
    expect(await store.publishedSiteStyle()).toEqual(published);
    expect(await store.siteStyleChanged()).toBe(true);
  });

  test('one that needs an extension that is not on is refused, unless asked to go without (q6)', async () => {
    const store = await newSite();
    await expect(applyReadySite(store, 'salon', 'new')).rejects.toBeInstanceOf(NeedsExtension);
    const report = await applyReadySite(store, 'salon', 'new', { without: true });
    expect(report.left).toEqual(['bookings']);
    const cards = await readyCards(store, 'en');
    expect(cards.find((c) => c.id === 'salon')?.needs).toEqual([{ name: 'bookings', on: false, installed: false, displayName: 'Bookings' }]);
  });

  test('a card is in the language asked for, and its picture is served', async () => {
    const store = await newSite();
    const cards = await readyCards(store, 'ro');
    expect(cards).toHaveLength(6);
    expect(cards[0]?.name).toBe(shippedReadySites()[0]?.head.words.ro?.[shippedReadySites()[0]?.head.name ?? '']);
    const picture = await readyPicture(store, 'restaurant');
    expect(picture?.type).toBe('image/webp');
  });
});

describe('choosing one when the site is made (q2)', () => {
  test('`uhlaka init --start=restaurant` and the first page\'s choice take a ready-made site; a site with its own pages is left alone', async () => {
    const { startOf, writeStart, startAs } = await import('../src/site/start.ts');
    expect(startOf('restaurant')).toBe('ready:restaurant');
    expect(() => startOf('castle')).toThrow('ready-made site');
    const store = await Store.open(':memory:');
    expect(await writeStart(store, startOf('clinic'))).toBe(3);
    expect((await store.pages()).map((p) => p.slug).sort()).toEqual(['', 'appointments', 'services']);
    await startAs(store, 'empty');
    expect((await store.pages()).map((p) => p.slug).sort()).toEqual(['', 'appointments', 'services']);
    const fresh = await newSite();
    await startAs(fresh, 'empty');
    expect((await fresh.pages()).map((p) => p.slug)).toEqual(['']);
    expect((await fresh.draft(''))?.blocks).toEqual([]);
  });
});


describe('the check before publishing (ADR 0123 p2)', () => {
  test('a ready-made site\'s example sentences are known in every language it carries; short labels are not', () => {
    const examples = new Set(readyExamples(shippedReadySites()));
    const restaurant = shippedReadySites().find((s) => s.head.id === 'restaurant')!.head;
    const sentence = 'A family kitchen by the river, with a short menu that changes with the season.';
    expect(examples.has(sentence)).toBe(true);
    for (const language of LANGUAGES) expect(examples.has(restaurant.words[language]![sentence]!)).toBe(true);
    expect(examples.has('Book a table')).toBe(false);
    expect(examples.has('Trattoria del Ponte')).toBe(false);
    // The footer's line names a business that is not the owner's, short as it is.
    const footer = 'Trattoria del Ponte · 14 River Street · Open Tuesday to Sunday';
    expect(examples.has(footer)).toBe(true);
    for (const language of LANGUAGES) expect(examples.has(restaurant.words[language]![footer]!)).toBe(true);
  });

  test('a page taken from one is not published until its example sentences are replaced, in the site\'s language too', async () => {
    const { startEditor } = await import('../src/site/server.ts');
    const store = await newSite('fr');
    await applyReadySite(store, 'restaurant', 'new');
    const editor = await startEditor(store, { listen: false });
    try {
      const publish = async (slug: string) => {
        const response = await editor.fetch(new Request('http://127.0.0.1:4321/api/publish', { method: 'POST', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify({ slug }) }));
        return { status: response.status, data: (await response.json()) as { examples?: string[] } };
      };
      const refused = await publish('');
      expect(refused.status).toBe(409);
      expect(refused.data.examples).toContain('Une cuisine familiale au bord de la rivière, avec une courte carte qui change au fil des saisons.');
      const home = (await store.draft(''))!;
      const known = new Set(readyExamples(shippedReadySites()));
      const own = (value: unknown): unknown =>
        typeof value === 'string' ? (known.has(value.trim()) ? 'Our own words.' : value) : Array.isArray(value) ? value.map(own) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, own(v)])) : value;
      await store.savePage({ ...home, blocks: own(home.blocks) as typeof home.blocks });
      expect((await publish('')).status).toBe(200);
    } finally {
      editor.stop();
    }
  });
});

describe('ready-made sites and styles an extension brings (ADR 0123 p3, p4)', () => {
  const site = (id: string) => ({ ...(SHIPPED_SITES['office.uhlaka.json'] as Record<string, unknown>), ready: { ...((SHIPPED_SITES['office.uhlaka.json'] as { ready: Record<string, unknown> }).ready), id, name: `Office ${id}` } });
  const style = (name: string) => ({ ...(JSON.parse(readFileSync(join(import.meta.dir, '..', 'styles', 'plain.json'), 'utf8')) as Record<string, unknown>), name });
  const pkg = (manifest: Record<string, unknown>) => ({ format: EXTENSION_FORMAT, code: '', manifest: { name: 'school', displayName: 'School', version: '1.0.0', ...manifest } });

  test('the manifest carries them whole, checked: at most six sites, each a content file with a ready part, and styles a style reads', () => {
    const { pkg: ok } = parseExtension(pkg({ sites: [site('school')], styles: [style('Chalk')] }));
    expect(ok?.manifest.sites).toHaveLength(1);
    expect(ok?.manifest.styles?.[0]?.name).toBe('Chalk');
    expect(parseExtension(pkg({})).pkg?.manifest).not.toHaveProperty('sites');
    expect(parseExtension(pkg({ sites: Array.from({ length: 7 }, (_, i) => site(`s${i}`)) })).problems.join(' ')).toContain('at most 6');
    expect(parseExtension(pkg({ sites: [{ pages: [] }] })).problems.join(' ')).toContain('"ready" part');
    expect(parseExtension(pkg({ sites: [site('a'), site('a')] })).problems.join(' ')).toContain('twice');
    expect(parseExtension(pkg({ styles: [{ name: 'Nothing' }] })).problems.join(' ')).toContain('not a style');
  });

  test('an extension that is on offers its sites beside the program\'s, with its name; off, it offers none', async () => {
    const store = await newSite();
    await store.installExtension(pkg({ sites: [site('school'), site('restaurant')] }), 'a'.repeat(64));
    await store.enableExtension('school', true);
    const cards = await readyCards(store, 'en');
    expect(cards.map((c) => c.id)).toEqual(['restaurant', 'clinic', 'office', 'shop', 'salon', 'portfolio', 'school']);
    expect(cards.at(-1)?.extension).toBe('School');
    const report = await applyReadySite(store, 'school', 'new');
    expect(report.pages).toBeGreaterThanOrEqual(3);
    await store.enableExtension('school', false);
    expect((await readyCards(store, 'en')).map((c) => c.id)).not.toContain('school');
  });

  test('what is not a ready-made site is not read as one; one without a home page gets an empty one', async () => {
    expect(readReadySite('{')).toBeNull();
    expect(readReadySite(JSON.stringify({ pages: [] }))).toBeNull();
    expect(readReadySite(JSON.stringify({ format: 'not.content/9', ready: site('x').ready }))).toBeNull();
    const homeless = { ...site('homeless'), pages: (site('x') as unknown as { pages: { slug: string }[] }).pages.filter((p) => p.slug !== '') };
    const store = await newSite();
    await store.installExtension(pkg({ sites: [homeless] }), 'b'.repeat(64));
    await store.enableExtension('school', true);
    await applyReadySite(store, 'homeless', 'new');
    expect((await store.draft(''))?.blocks).toEqual([]);
  });

  test('the packer carries the files the manifest names', async () => {
    const { packExtension } = await import('../tools/pack-extension.ts');
    const folder = mkdtempSync(join(tmpdir(), 'uhlaka-pack-ready-'));
    try {
      mkdirSync(join(folder, 'sites'));
      mkdirSync(join(folder, 'styles'));
      writeFileSync(join(folder, 'sites', 'school.uhlaka.json'), JSON.stringify(site('school')));
      writeFileSync(join(folder, 'styles', 'chalk.json'), JSON.stringify(style('Chalk')));
      writeFileSync(join(folder, 'manifest.json'), JSON.stringify(pkg({ sites: ['sites/school.uhlaka.json'], styles: ['styles/chalk.json'] }).manifest));
      const { file } = await packExtension(folder);
      const { pkg: packed } = parseExtension(JSON.parse(readFileSync(file, 'utf8')));
      expect(cleanReadyHead(packed?.manifest.sites?.[0]?.ready)?.id).toBe('school');
      expect(packed?.manifest.styles?.[0]?.name).toBe('Chalk');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

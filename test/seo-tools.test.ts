/**
 * Tools for a large site (ADR 0077): links a page could add, every page's
 * title and description in one table. Google Search Console left the program
 * for an extension (ADR 0129): an older site forgets the key it kept.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, linkSuggestions, linksIn, normalizeBlocks, normalizeTypes } from '../src/core/index.ts';
import { SCHEMA_VERSION } from '../src/site/migrations.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-seo-tools-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const text = (body: string, href?: string): Block =>
  normalizeBlocks([{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body, ...(href ? { href } : {}) }] }] } }]).blocks[0] as Block;

describe('links a page could add (ADR 0077 d1)', () => {
  const targets = [
    { title: 'Home', path: '/' },
    { title: 'Oak tables', path: '/oak-tables/' },
    { title: 'Tables', path: '/tables/' },
    { title: 'Despre noi', path: '/despre/' },
    { title: 'Us', path: '/us/' },
    { title: 'Chairs', path: '/chairs/' },
    { title: 'Chairs', path: '/chairs/' },
  ];

  test('another page whose title the words say, not yet linked, longest first', () => {
    const blocks = [text('Our oak tables are made at home, by us. Read more DESPRE NOI and about our chairs. '), text('chairs', 'https://example.com/chairs/?x=1')];
    expect(linksIn(blocks)).toEqual(new Set(['/chairs/']));
    expect(linkSuggestions(blocks, targets, '/oak-tables/')).toEqual([
      { title: 'Despre noi', path: '/despre/' },
      { title: 'Tables', path: '/tables/' },
    ]);
    // Accents do not matter; a word inside another is not the word.
    expect(linkSuggestions([text('Află mai multe despre noi.')], targets, '/')).toEqual([{ title: 'Despre noi', path: '/despre/' }]);
    expect(linkSuggestions([text('Timetables')], targets, '/')).toEqual([]);
    expect(linkSuggestions([], targets, '/')).toEqual([]);
    expect(linkSuggestions([text('tables chairs')], targets, '/', 1)).toHaveLength(1);
  });
});

describe('every title and description in one table (ADR 0077 d2)', () => {
  test('read, written, and published again when nothing else waited', async () => {
    const store = await Store.open(join(dir, 'table.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com', types: normalizeTypes([{ name: 'Events', fields: [] }]) });
    const type = (await store.site()).types[0]?.id as string;
    await store.savePage({ slug: 'about', title: 'About', blocks: [text('We make tables.')] });
    await store.publish('about');
    await store.savePage({ slug: 'draft', title: 'Draft', blocks: [] });
    await store.saveEntry(type, { slug: 'fair', title: 'Fair', blocks: [] });
    await store.publishEntry(type, 'fair');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (method: string, body?: unknown) =>
      editor.fetch(new Request('http://127.0.0.1:4321/api/seo', { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    try {
      const { rows } = (await (await call('GET')).json()) as { rows: { type: string; slug: string; auto: string; path: string; published: boolean }[] };
      expect(rows.map((r) => `${r.type}/${r.slug}`)).toEqual(['/about', '/draft', `${type}/fair`]);
      expect(rows[0]).toMatchObject({ auto: 'We make tables.', path: '/about/', published: true });
      expect(rows[2]?.path).toBe('/events/fair/');

      const { row } = (await (await call('PUT', { type: '', slug: 'about', seoTitle: 'About the workshop', description: ' Who makes the tables. ' })).json()) as { row: { seoTitle: string; description: string } };
      expect(row).toMatchObject({ seoTitle: 'About the workshop', description: 'Who makes the tables.' });
      // Published as it was, so published again: the site says it at once.
      expect((await store.pages()).find((p) => p.slug === 'about')?.changed).toBe(false);
      expect((await store.published()).find((p) => p.slug === 'about')?.description).toBe('Who makes the tables.');

      await call('PUT', { type, slug: 'fair', seoTitle: '', description: 'A fair of wood.' });
      expect((await store.entryDraft(type, 'fair'))?.description).toBe('A fair of wood.');
      expect((await store.entries(type))[0]?.changed).toBe(false);

      // A page with other changes waiting keeps waiting for its author.
      await store.savePage({ slug: 'about', title: 'About us', seoTitle: 'About the workshop', description: 'Who makes the tables.', blocks: [] });
      await call('PUT', { type: '', slug: 'about', seoTitle: 'Workshop', description: 'Who makes the tables.' });
      expect((await store.pages()).find((p) => p.slug === 'about')?.changed).toBe(true);

      expect((await call('PUT', { type: '', slug: 'nowhere', seoTitle: '', description: '' })).status).toBe(400);
      expect((await call('PUT', { type, slug: 'nowhere', seoTitle: '', description: '' })).status).toBe(400);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('Google Search Console, an extension now (ADR 0129)', () => {
  test('an older site forgets the key it kept, and the admin no longer answers for it', async () => {
    const site = join(dir, 'console.db');
    {
      // A site as the program left it while Search Console was its own (ADR 0077 d3), at version 13.
      const store = await Store.open(site);
      await store.setSite({ name: 'Atelier', url: 'https://example.com' });
      await store.rawForTests("INSERT INTO meta (key, value) VALUES ('searchconsole', ?)", [JSON.stringify({ clientEmail: 'reader@project.iam.gserviceaccount.com', privateKey: '-----BEGIN PRIVATE KEY-----', property: 'https://example.com/' })]);
      await store.rawForTests("UPDATE meta SET value = '13' WHERE key = 'schema'");
      await store.close();
    }
    const store = await Store.open(site, { beforeMigrating: async () => {} });
    const editor = await startEditor(store, { listen: false, log: () => {} });
    try {
      const asked = await editor.fetch(new Request('http://127.0.0.1:4321/api/search-console', { headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token } }));
      expect(asked.status).toBe(404);
    } finally {
      editor.stop();
      await store.close();
    }
    const db = new Database(site, { readonly: true });
    expect(db.query("SELECT value FROM meta WHERE key = 'searchconsole'").all()).toEqual([]);
    expect(db.query("SELECT value FROM meta WHERE key = 'schema'").get()).toEqual({ value: String(SCHEMA_VERSION) });
    db.close();
  });
});

/**
 * A different page for each category of a type (ADR 0147 d4): designed in
 * Templates beside the type's own page, it draws the entries of that
 * category; an entry in no such category keeps the type's page.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentPreview, runContentImport } from '../src/import/uhlaka.ts';
import { publishedSite } from '../src/site/export.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { exportContent } from '../src/site/transfer.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-category-pages-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });
const entryPart = (part: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'entry', content: { part } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [{ name: 'Projects', id: 'projects', categories: true }, { name: 'Notes', id: 'notes' }] });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  await store.saveEntry('projects', { slug: 'oak-kitchen', title: 'Oak kitchen', categories: ['Kitchens'], blocks: [text('An oak kitchen.')] });
  await store.publishEntry('projects', 'oak-kitchen');
  await store.saveEntry('projects', { slug: 'pine-desk', title: 'Pine desk', categories: ['Desks'], blocks: [text('A pine desk.')] });
  await store.publishEntry('projects', 'pine-desk');
  return store;
}

describe('a page for a category', () => {
  test('is kept beside the type\'s, as a draft and a published copy', async () => {
    const store = await site('store');
    try {
      await expect(store.setTemplate('notes@x', [text('No.')])).rejects.toThrow('"Notes" has no categories');
      await expect(store.setTemplate('projects@', [text('No.')])).rejects.toThrow('a category has a name');
      await store.setTemplate('projects@Kitchens', [text('Kitchen page.'), entryPart('blocks')]);
      expect(Object.keys(await store.categoryTemplates('projects'))).toEqual(['kitchens']);
      expect(await store.categoryTemplates('projects', true)).toEqual({});
      expect(await store.categoryTemplates('notes')).toEqual({});
      await store.publishTemplate('projects@kitchens');
      expect(Object.keys(await store.categoryTemplates('projects', true))).toEqual(['kitchens']);
      expect(await store.entryTemplate('projects', ['Desks', 'Kitchens'], true)).toEqual(await store.publishedTemplate('projects@kitchens'));
      expect(await store.entryTemplate('projects', ['Desks'], true)).toBeNull();
      await store.setTemplate('projects@kitchens', null);
      expect(await store.categoryTemplates('projects')).toEqual({});
    } finally {
      await store.close();
    }
  });

  test('draws the entries of its category, and only those', async () => {
    const store = await site('export');
    try {
      await store.setTemplate('projects@kitchens', [text('Made in our kitchen workshop.'), entryPart('blocks')]);
      let files = await publishedSite(store);
      expect(String(files.get('projects/oak-kitchen/index.html'))).not.toContain('kitchen workshop');
      await store.publishTemplate('projects@kitchens');
      files = await publishedSite(store);
      const kitchen = String(files.get('projects/oak-kitchen/index.html'));
      expect(kitchen).toContain('Made in our kitchen workshop.');
      expect(kitchen).toContain('An oak kitchen.');
      expect(String(files.get('projects/pine-desk/index.html'))).not.toContain('kitchen workshop');
    } finally {
      await store.close();
    }
  });

  test('through the editor, listed with the templates, and carried by a content file', async () => {
    const store = await site('editor');
    const editor = await startEditor(store, { listen: false });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      const opened = await call('GET', '/api/page?kind=template:projects@kitchens&slug=projects@kitchens');
      expect(opened.data.page.slug).toBe('projects@kitchens');
      expect((await call('GET', '/api/page?kind=template:notes@x&slug=x')).status).toBe(400);
      const saved = await call('PUT', '/api/page?kind=template:projects@kitchens', { kind: 'template:projects@kitchens', page: { ...opened.data.page, blocks: [text('Kitchens only.'), entryPart('blocks')] } });
      expect(saved.status).toBe(200);
      expect(saved.data.templates['projects@kitchens']).toEqual({ custom: true, published: false, changed: true });
      expect((await call('POST', '/api/publish', { kind: 'template:projects@kitchens', slug: 'projects@kitchens' })).data.templates['projects@kitchens']).toEqual({ custom: true, published: true, changed: false });
      expect((await call('GET', '/api/lists')).data.entries.projects.find((e: { slug: string }) => e.slug === 'oak-kitchen').categories).toEqual(['Kitchens']);

      const file = await exportContent(store);
      expect(Object.keys(file.types.find((t) => t.type.id === 'projects')?.categoryTemplates ?? {})).toEqual(['kitchens']);
      const copy = await Store.open(join(dir, 'copy.db'));
      try {
        contentPreview(file);
        await runContentImport(copy, file, { fresh: true });
        expect(Object.keys(await copy.categoryTemplates('projects', true))).toEqual(['kitchens']);
      } finally {
        await copy.close();
      }
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

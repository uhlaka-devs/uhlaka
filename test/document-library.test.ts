/**
 * The library of documents (ADR 0169 d1–d6, d8): names and addresses,
 * categories, versions, the fixed address as the site serves it, who may open
 * a document, and the documents already in Media brought into the library.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { categoryAndBelow, documentName, documentNameOf, DOCUMENT_VERSIONS_KEPT, isDocumentName, numberedName, replaceLinkIn } from '../src/core/index.ts';
import { DEMO_PAGES, DEMO_SITE } from '../src/site/demo.ts';
import { exportSite, publishedSite } from '../src/site/export.ts';
import { exportContent } from '../src/site/transfer.ts';
import { runContentImport } from '../src/import/uhlaka.ts';
import { SCHEMA_VERSION } from '../src/site/migrations.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const enc = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const pdf = (n: number | string): Uint8Array<ArrayBuffer> => enc(`%PDF-1.7\n% version ${n}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);
/** A DOCX's bytes, as the library reads them. */
const DOCX = (() => {
  const header = new Uint8Array(30);
  header.set([0x50, 0x4b, 0x03, 0x04]);
  header[26] = '[Content_Types].xml'.length;
  const rest = enc('[Content_Types].xml<Types/>PK\x03\x04....word/document.xml                    ');
  const out = new Uint8Array(header.length + rest.length);
  out.set(header);
  out.set(rest, header.length);
  return out;
})();

describe('names and addresses', () => {
  test('a name is the file name made safe for an address, with the extension the bytes say', () => {
    expect(documentName('Listă de prețuri 2026.PDF', 'pdf')).toBe('lista-de-preturi-2026.pdf');
    expect(documentName('Raport anual v1.2.docx', 'pdf')).toBe('raport-anual-v1.2.pdf');
    expect(documentName('***', 'xls')).toBe('document.xls');
    expect(documentName('x'.repeat(400), 'pdf').length).toBeLessThanOrEqual(120);
    expect(numberedName('price-list.pdf', 2)).toBe('price-list-2.pdf');
    expect(isDocumentName('price-list.pdf')).toBe(true);
    expect(isDocumentName('../x.pdf')).toBe(false);
    expect(isDocumentName('x.png')).toBe(false);
    expect(documentNameOf('/media/documents/Price-List.pdf?x=1')).toBe('price-list.pdf');
    expect(documentNameOf('/media/abc.pdf')).toBeNull();
  });

  test('a link is put on another address wherever it is written', () => {
    const { value, count } = replaceLinkIn({ a: ['/media/documents/a.pdf', { href: '/media/documents/a.pdf' }], b: '/media/documents/ab.pdf' }, '/media/documents/a.pdf', '/media/documents/b.pdf');
    expect(count).toBe(2);
    expect(value).toEqual({ a: ['/media/documents/b.pdf', { href: '/media/documents/b.pdf' }], b: '/media/documents/ab.pdf' });
  });

  test('a category with those under it', () => {
    const cats = [
      { id: 'a', parent: '', name: 'A', slug: 'a', position: 0 },
      { id: 'b', parent: 'a', name: 'B', slug: 'b', position: 0 },
      { id: 'c', parent: 'b', name: 'C', slug: 'c', position: 0 },
      { id: 'd', parent: '', name: 'D', slug: 'd', position: 1 },
    ];
    expect([...categoryAndBelow(cats, 'a')].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('the library of documents', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  const HOST = '127.0.0.1:4321';
  const call = (path: string, init: { method?: string; body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Response> =>
    editor.fetch(new Request(`http://${HOST}${path}`, { method: init.method ?? 'GET', headers: { host: HOST, 'x-uhlaka-token': editor.token, ...init.headers }, body: init.body as BodyInit | undefined }));

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite(DEMO_SITE);
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    for (const page of DEMO_PAGES) await store.publish((await store.savePage(page)).slug);
    editor = await startEditor(store, { listen: false });
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const link = async (href: string): Promise<void> => {
    const home = (await store.draft('')) as NonNullable<Awaited<ReturnType<Store['draft']>>>;
    await store.savePage({ ...home, blocks: [...home.blocks, { type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'The price list', href }] }] } }] });
    await store.publish('');
  };

  test('a document in Media has a fixed address, a title and no category', async () => {
    const item = await store.addMedia(pdf(1), 'Listă de prețuri.pdf');
    expect(item.path).toBe('/media/documents/lista-de-preturi.pdf');
    expect(item.label).toBe('Listă de prețuri');
    expect(item.document).toMatchObject({ name: 'lista-de-preturi.pdf', category: '', published: true, limit: null, versions: 1 });
    // The same bytes again are the same document; another file of the same name is another document, numbered.
    expect((await store.addMedia(pdf(1), 'again.pdf')).path).toBe(item.path);
    expect((await store.addMedia(pdf(2), 'Listă de prețuri.pdf')).path).toBe('/media/documents/lista-de-preturi-2.pdf');
    // Pictures stay as they are.
    expect((await store.media()).every((m) => m.kind === 'document')).toBe(true);
  });

  test('categories make a tree; one that holds anything is not deleted', async () => {
    const forms = await store.addDocumentCategory('Formulare');
    const tax = await store.addDocumentCategory('Taxe', forms.id);
    expect(tax).toMatchObject({ parent: forms.id, slug: 'taxe' });
    expect((await store.addDocumentCategory('Taxe', forms.id)).slug).toBe('taxe-2');
    await expect(store.setDocumentCategory(forms.id, { parent: tax.id })).rejects.toThrow('inside itself');
    const doc = await store.addDocument(pdf(1), { label: 'cerere.pdf', category: tax.id });
    await expect(store.deleteDocumentCategory(forms.id)).rejects.toThrow('holds other categories');
    await expect(store.deleteDocumentCategory(tax.id)).rejects.toThrow('holds documents');
    await store.setDocument(doc.name, { category: '' });
    await store.deleteDocumentCategory(tax.id);
    expect((await store.documentCategories()).map((c) => c.name)).toEqual(['Formulare', 'Taxe']);
  });

  test('a category is renamed, moved and placed; Media treats a document as one, and deletes it with its versions', async () => {
    const forms = await store.addDocumentCategory('Forms');
    const taxes = await store.addDocumentCategory('Taxes');
    await expect(store.setDocumentCategory(taxes.id, { parent: 'nowhere' })).rejects.toThrow('no such category');
    await expect(store.setDocumentCategory(taxes.id, { name: '  ' })).rejects.toThrow('has a name');
    expect(await store.setDocumentCategory(taxes.id, { name: 'Taxes and fees', parent: forms.id, position: 7 })).toMatchObject({ parent: forms.id, name: 'Taxes and fees', slug: 'taxes-and-fees', position: 7 });

    const item = await store.addMedia(pdf(1), 'Price list.pdf');
    await store.addDocumentVersion('price-list.pdf', pdf(2));
    const file = (await store.libraryDocument('price-list.pdf'))?.file as string;
    expect(item.name).not.toBe(file);
    expect((await store.setMediaTexts(file, { label: 'Prices 2026' })).label).toBe('Prices 2026');
    expect((await store.setMediaTexts(file, {})).label).toBe('Prices 2026');
    await expect(store.setMediaTexts(file, { alt: 'a list' })).rejects.toThrow('only a picture');
    await expect(store.setMediaFocus(file, { x: 10, y: 10 })).rejects.toThrow('only a picture');
    await expect(store.replaceMedia(file, item.name)).rejects.toThrow('new version');
    expect(await store.mediaUsedBy(file)).toEqual([]);
    // Deleted, it goes to the trash (d12); deleted for good there, with its versions and addresses.
    await store.deleteMedia(file);
    expect((await store.media()).some((m) => m.document)).toBe(false);
    const [trashed] = await store.trash();
    expect(trashed).toMatchObject({ kind: '_document', slug: 'price-list.pdf', title: 'Prices 2026', published: true });
    await store.deleteForGood(trashed?.id as string);
    expect(await store.libraryDocument('price-list.pdf')).toBeNull();
    expect(await store.documentAt(item.name)).toBeNull();
  });

  test('a deleted document goes to the trash: gone from the site at once, its name kept, put back as it was', async () => {
    const reports = await store.addDocumentCategory('Reports');
    const doc = await store.addDocument(pdf(1), { label: 'annual.pdf', category: reports.id });
    await store.addDocumentVersion(doc.name, pdf(2));
    await store.setDocument(doc.name, { name: 'annual-2026.pdf' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const item = await store.deleteDocument('annual-2026.pdf', 'u1');
      expect(item).toMatchObject({ kind: '_document', slug: 'annual-2026.pdf', userId: 'u1', published: true });
      await expect(store.deleteDocument('annual-2026.pdf')).rejects.toThrow('no such document');
      expect((await runtime.fetch(new Request('http://site/media/documents/annual-2026.pdf'))).status).toBe(404);
      expect(await store.libraryDocuments()).toEqual([]);
      // While it is there, its name and its old ones are its own: a new file of that name is numbered, and replaces nothing.
      expect((await store.planDocuments(['annual-2026.pdf']))[0]?.replaces).toBeNull();
      expect((await store.addDocument(pdf(9), { label: 'annual.pdf' })).name).toBe('annual-2.pdf');
      // The same bytes make a new document, not the one in the trash.
      expect((await store.addDocument(pdf(2), { label: 'copy.pdf' })).name).toBe('copy.pdf');
      await expect(store.setDocument('annual-2026.pdf', { published: true })).rejects.toThrow('in the trash');
      await expect(store.addDocumentVersion('annual-2026.pdf', pdf(3))).rejects.toThrow('in the trash');
      // Its category is empty for the list, so it may go; put back, the document is then in none.
      await store.deleteDocumentCategory(reports.id);
      expect(await store.putBack(item.id)).toEqual({ kind: '_document', slug: 'annual-2026.pdf' });
      const back = await store.libraryDocument('annual-2026.pdf');
      expect(back).toMatchObject({ published: true, category: '', versions: 2 });
      expect((await runtime.fetch(new Request('http://site/media/documents/annual-2026.pdf'))).status).toBe(200);
      expect((await runtime.fetch(new Request('http://site/media/documents/annual.pdf'))).status).toBe(301);
      expect(await store.trash()).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  test('a withdrawn document comes back withdrawn; the trash forgets it after 30 days, files and all', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'old.pdf', published: false });
    const item = await store.deleteDocument(doc.name);
    expect(item.published).toBe(false);
    await store.putBack(item.id);
    expect((await store.libraryDocument(doc.name))?.published).toBe(false);
    const again = await store.deleteDocument(doc.name, '', new Date(Date.now() - 31 * 86_400_000));
    await store.forgetOldTrash();
    expect(await store.trash()).toEqual([]);
    expect(await store.libraryDocument(doc.name)).toBeNull();
    expect(await store.documentFile(doc.name)).toBeNull();
    await expect(store.putBack(again.id)).rejects.toThrow('no longer in the trash');
  });

  test('a file of the format before or after 2007 is a new version of the document of the other', async () => {
    const word = await store.addDocument(DOCX, { label: 'Raport.docx' });
    expect(word.name).toBe('raport.docx');
    const plan = await store.planDocuments(['raport.doc', 'Raport.DOCX', 'raport.pdf']);
    expect(plan.map((p) => p.replaces?.name ?? null)).toEqual(['raport.docx', 'raport.docx', null]);
  });

  test('in the admin, a document is put back and deleted for good through the trash', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'form.pdf' });
    expect((await call(`/api/media?name=${doc.file}`, { method: 'DELETE' })).status).toBe(200);
    const listed = (await (await call('/api/trash')).json()) as { trash: { id: string; kind: string }[] };
    expect(listed.trash.map((t) => t.kind)).toEqual(['_document']);
    const back = await call('/api/trash', { method: 'POST', body: JSON.stringify({ id: listed.trash[0]?.id }), headers: { 'content-type': 'application/json' } });
    expect(back.status).toBe(200);
    expect((await store.libraryDocument('form.pdf'))?.published).toBe(true);
    expect((await call('/api/documents?name=form.pdf', { method: 'DELETE' })).status).toBe(200);
    const id = (await store.trash())[0]?.id as string;
    expect((await call(`/api/trash?id=${id}`, { method: 'DELETE' })).status).toBe(200);
    expect(await store.libraryDocument('form.pdf')).toBeNull();
  });

  test('a new version keeps the address; the last ten earlier ones are kept, and any comes back', async () => {
    const first = await store.addDocument(pdf(0), { label: 'report.pdf' });
    for (let n = 1; n <= DOCUMENT_VERSIONS_KEPT + 2; n++) await store.addDocumentVersion(first.name, pdf(n));
    const now = await store.libraryDocument(first.name);
    expect(now?.versions).toBe(DOCUMENT_VERSIONS_KEPT + 1);
    expect(now?.history[0]?.file).toBe(now?.file);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      expect(new Uint8Array(await (await runtime.fetch(new Request('http://site/media/documents/report.pdf'))).arrayBuffer())).toEqual(pdf(DOCUMENT_VERSIONS_KEPT + 2));
      const back = await store.restoreDocumentVersion(first.name, now?.history[3]?.file as string);
      expect(back.file).toBe(now?.history[3]?.file as string);
      expect(new Uint8Array(await (await runtime.fetch(new Request('http://site/media/documents/report.pdf'))).arrayBuffer())).toEqual(pdf(DOCUMENT_VERSIONS_KEPT - 1));
    } finally {
      runtime.stop();
    }
  });

  test('a version of another kind, and a new name, give a new address; the old ones lead to it, and pages follow', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'offer.pdf' });
    await link(doc.path);
    const word = await store.addDocumentVersion(doc.name, DOCX);
    expect(word.name).toBe('offer.docx');
    const renamed = await store.setDocument(word.name, { name: 'offer-2027.docx' });
    expect(renamed.path).toBe('/media/documents/offer-2027.docx');
    expect(JSON.stringify(await store.draft(''))).toContain('/media/documents/offer-2027.docx');
    await expect(store.setDocument(renamed.name, { name: 'offer.pdf' })).rejects.toThrow('extension');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      for (const old of ['offer.pdf', 'offer.docx']) {
        const moved = await runtime.fetch(new Request(`http://site/media/documents/${old}`));
        expect(moved.status).toBe(301);
        expect(moved.headers.get('location')).toBe('/media/documents/offer-2027.docx');
      }
    } finally {
      runtime.stop();
    }
  });

  test('the fixed address is never kept long: an ETag of its version, a 304, and the new version at once', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'Price list.pdf' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const first = await runtime.fetch(new Request(`http://site${doc.path}`));
      expect(first.status).toBe(200);
      expect(first.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
      expect(first.headers.get('content-disposition')).toBe(`inline; filename*=UTF-8''${encodeURIComponent('Price list.pdf')}`);
      const etag = first.headers.get('etag') as string;
      expect(etag).toBe(`"${doc.file}"`);
      expect((await runtime.fetch(new Request(`http://site${doc.path}`, { headers: { 'if-none-match': etag } }))).status).toBe(304);
      await store.addDocumentVersion(doc.name, pdf(2));
      const next = await runtime.fetch(new Request(`http://site${doc.path}`, { headers: { 'if-none-match': etag } }));
      expect(next.status).toBe(200);
      expect(new Uint8Array(await next.arrayBuffer())).toEqual(pdf(2));
      // Its file's own address is not served (d3).
      expect((await runtime.fetch(new Request(`http://site/media/${doc.file}`))).status).toBe(404);
    } finally {
      runtime.stop();
    }
  });

  test('a withdrawn document answers 404; a limited one asks to sign in and is kept by no cache', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'minutes.pdf' });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await store.setDocument(doc.name, { published: false });
      expect((await runtime.fetch(new Request(`http://site${doc.path}`))).status).toBe(404);
      await store.setDocument(doc.name, { published: true, limit: { who: 'signed' } });
      const asked = await runtime.fetch(new Request(`http://site${doc.path}`));
      expect(asked.status).toBe(403);
      expect(asked.headers.get('cache-control')).toBe('private, no-store');
      expect(asked.headers.get('content-type')).not.toBe('application/pdf');
    } finally {
      runtime.stop();
    }
  });

  test('a document a page links to cannot be deleted; the static export carries only one anyone may open', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'menu.pdf' });
    await link(doc.path);
    await expect(store.deleteDocument(doc.name)).rejects.toThrow('linked to on: Home');
    const refused = await call(`/api/media?name=${doc.file}`, { method: 'DELETE' });
    expect(((await refused.json()) as { error: string }).error).toContain('linked to on: Home');
    const out = join(dir, 'out');
    await exportSite(store, out);
    expect(new Uint8Array(await Bun.file(join(out, 'media/documents/menu.pdf')).arrayBuffer())).toEqual(pdf(1));
    expect(await Bun.file(join(out, `media/${doc.file}`)).exists()).toBe(false);
    // One only some visitors may open cannot go to a static host, which knows nobody: the export says so.
    await store.setDocument(doc.name, { limit: { who: 'members', levels: ['gold'] } });
    await expect(exportSite(store, join(dir, 'again'))).rejects.toThrow('open only to some visitors');
    // A served site only learns it is there: a mark, never its bytes.
    expect((await publishedSite(store, true)).get('media/documents/menu.pdf')).toEqual(new Uint8Array(0));
    await store.setDocument(doc.name, { limit: null });
    await link('/media/documents/nothing.pdf');
    await expect(exportSite(store, join(dir, 'third'))).rejects.toThrow('links to a document this site does not have');
  });

  test('the admin plans a drop, adds, gives a new version and changes a document; authors only read and add', async () => {
    const made = await call('/api/documents?label=Taxe%202026.pdf', { method: 'POST', body: pdf(1) });
    expect(made.status).toBe(200);
    const plan = await call('/api/documents/plan', { method: 'POST', body: JSON.stringify({ files: ['Taxe 2026.pdf', 'Nou.pdf'] }), headers: { 'content-type': 'application/json' } });
    expect(((await plan.json()) as { plan: unknown[] }).plan).toEqual([
      { label: 'Taxe 2026.pdf', name: 'taxe-2026.pdf', replaces: { name: 'taxe-2026.pdf', title: 'Taxe 2026', category: '' } },
      { label: 'Nou.pdf', name: 'nou.pdf', replaces: null },
    ]);
    const version = await call('/api/documents/version?name=taxe-2026.pdf', { method: 'POST', body: pdf(2) });
    expect(((await version.json()) as { document: { versions: number } }).document.versions).toBe(2);
    const changed = await call('/api/documents?name=taxe-2026.pdf', { method: 'PUT', body: JSON.stringify({ title: 'Taxe locale 2026', published: false }), headers: { 'content-type': 'application/json' } });
    expect(((await changed.json()) as { document: { title: string; published: boolean } }).document).toMatchObject({ title: 'Taxe locale 2026', published: false });
    const one = (await (await call('/api/documents/one?name=taxe-2026.pdf')).json()) as { document: { history: unknown[] }; usedBy: string[] };
    expect(one.document.history.length).toBe(2);
    expect(one.usedBy).toEqual([]);
  });

  test('a content file carries a document under its name, and the import keeps it', async () => {
    const doc = await store.addDocument(pdf(1), { label: 'Program.pdf' });
    await link(doc.path);
    const file = await exportContent(store, ['pages']);
    expect(file.media.map((m) => m.name)).toEqual(['program.pdf']);
    const other = await Store.open(join(dir, 'other.db'));
    try {
      await runContentImport(other, file, { fresh: true });
      expect(await other.libraryDocument('program.pdf')).toMatchObject({ title: 'Program', file: doc.file });
    } finally {
      await other.close();
    }
  });

  test('a backup carries the documents, their versions and categories', async () => {
    const tax = await store.addDocumentCategory('Taxe');
    const doc = await store.addDocument(pdf(1), { label: 'taxe.pdf', category: tax.id });
    await store.addDocumentVersion(doc.name, pdf(2));
    const rows = [];
    for await (const row of store.backupRows()) rows.push(row);
    const other = await Store.open(join(dir, 'other.db'));
    try {
      await other.restoreRows((async function* () {
        yield* rows;
      })());
      const back = await other.libraryDocument(doc.name);
      expect(back).toMatchObject({ category: tax.id, versions: 2 });
      const file = await other.documentFile(doc.name);
      expect(new Uint8Array(await (file?.blob as Blob).arrayBuffer())).toEqual(pdf(2));
    } finally {
      await other.close();
    }
  });
});

describe('documents already in Media (schema version 25)', () => {
  test('each becomes a library document; its old address and the pages linking to it lead to the new one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-'));
    const site = join(dir, 'old.db');
    const hash = `${new Bun.CryptoHasher('sha256').update(pdf(1)).digest('hex').slice(0, 32)}.pdf`;
    try {
      {
        // A site as an older program left it: the document a row of `media`, its file in the folder, a page linking to it.
        const store = await Store.open(site);
        await store.setSite(DEMO_SITE);
        await store.setSiteStyle(plain);
        await store.publishSiteStyle();
        for (const page of DEMO_PAGES) await store.publish((await store.savePage(page)).slug);
        await Bun.write(join(dir, 'old-media', hash.slice(0, 2), hash), pdf(1));
        await store.rawForTests('INSERT INTO media (name, label, size, created_at) VALUES (?, ?, ?, ?)', [hash, 'Meniu de vară.pdf', pdf(1).length, '2026-01-01T00:00:00.000Z']);
        const home = (await store.draft('')) as NonNullable<Awaited<ReturnType<Store['draft']>>>;
        await store.savePage({ ...home, blocks: [...home.blocks, { type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Menu', href: `/media/${hash}` }] }] } }] });
        await store.publish('');
        await store.rawForTests("UPDATE meta SET value = '24' WHERE key = 'schema'");
        await store.close();
      }
      const lines: string[] = [];
      const store = await Store.open(site, { log: (line) => lines.push(line) });
      try {
        expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
        expect(lines.join('\n')).toContain('schema version 25');
        expect(await store.libraryDocument('meniu-de-vara.pdf')).toMatchObject({ title: 'Meniu de vară', category: '', published: true, file: hash, versions: 1 });
        expect(JSON.stringify(await store.published())).toContain('/media/documents/meniu-de-vara.pdf');
        expect(JSON.stringify(await store.published())).not.toContain(`/media/${hash}`);
        expect((await store.media()).map((m) => m.path)).toEqual(['/media/documents/meniu-de-vara.pdf']);
        const runtime = startRuntime(store, { listen: false, log: () => {} });
        try {
          const old = await runtime.fetch(new Request(`http://site/media/${hash}`));
          expect(old.status).toBe(301);
          expect(old.headers.get('location')).toBe('/media/documents/meniu-de-vara.pdf');
          expect(new Uint8Array(await (await runtime.fetch(new Request('http://site/media/documents/meniu-de-vara.pdf'))).arrayBuffer())).toEqual(pdf(1));
        } finally {
          runtime.stop();
        }
        // Run again, the step finds nothing left to bring.
        expect(await store.documentsFromMedia()).toBe(0);
      } finally {
        await store.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

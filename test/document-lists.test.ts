/**
 * The Documents block showing a whole category (ADR 0169 d9): what it lists
 * and in what order, that it is drawn with the page and drawn again when a
 * document changes, and that a static host gets the files it lists.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, type DocumentCategory, DOCUMENT_PAGE, documentsIn, fillDocuments, fillPageDocuments, type LibraryDocument, linkTargets, normalizeBlocks } from '../src/core/index.ts';
import { DEMO_PAGES, DEMO_SITE } from '../src/site/demo.ts';
import { exportSite, publishedSite } from '../src/site/export.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { needsSiteScript, SITE_SCRIPT } from '../src/site/site-script.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const enc = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const pdf = (n: number | string): Uint8Array<ArrayBuffer> => enc(`%PDF-1.7\n% ${n}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);

const category = (id: string, parent = ''): DocumentCategory => ({ id, parent, name: id, slug: id, position: 0 });
const doc = (name: string, title: string, cat: string, at: string, more: Partial<LibraryDocument> = {}): LibraryDocument => ({
  name,
  title,
  category: cat,
  file: `${name}.pdf`,
  size: 10,
  type: 'application/pdf',
  published: true,
  limit: null,
  createdAt: at,
  updatedAt: at,
  at,
  versions: 1,
  path: `/media/documents/${name}`,
  ...more,
});

describe('what a category lists', () => {
  const library = {
    categories: [category('c_a'), category('c_b', 'c_a'), category('c_c')],
    documents: [
      doc('b.pdf', 'Budget 2026', 'c_a', '2026-03-01T00:00:00Z'),
      doc('a.pdf', 'Agenda', 'c_a', '2026-05-01T00:00:00Z'),
      doc('z.pdf', 'Zoning', 'c_b', '2026-01-01T00:00:00Z'),
      doc('w.pdf', 'Withdrawn', 'c_a', '2026-01-01T00:00:00Z', { published: false }),
      doc('m.pdf', 'Members only', 'c_a', '2026-01-01T00:00:00Z', { limit: { who: 'signed' } }),
      doc('o.pdf', 'Other', 'c_c', '2026-01-01T00:00:00Z'),
    ],
  };
  const titles = (category: string, below: boolean, sort: unknown): string[] => documentsIn(library, category, below, sort).map((d) => d.title);

  test('only what anyone may open, of the category, and of those under it when asked', () => {
    expect(titles('c_a', false, '')).toEqual(['Agenda', 'Budget 2026']);
    expect(titles('c_a', true, '')).toEqual(['Agenda', 'Budget 2026', 'Zoning']);
    expect(titles('c_gone', true, '')).toEqual([]);
    expect(titles('', true, '')).toEqual([]);
    expect(documentsIn(library, 'c_a', false, '')[0]).toEqual({ title: 'Agenda', href: '/media/documents/a.pdf', ext: 'pdf', at: '2026-05-01T00:00:00Z', size: 10 });
  });

  test('by title or by date, either way', () => {
    expect(titles('c_a', true, 'title-desc')).toEqual(['Zoning', 'Budget 2026', 'Agenda']);
    expect(titles('c_a', true, 'date')).toEqual(['Zoning', 'Budget 2026', 'Agenda']);
    expect(titles('c_a', true, 'date-desc')).toEqual(['Agenda', 'Budget 2026', 'Zoning']);
    expect(titles('c_a', true, 'anything')).toEqual(['Agenda', 'Budget 2026', 'Zoning']);
  });

  test('blocks without a category list are the same blocks; one inside a group is filled', () => {
    const none: Block[] = [{ id: 'x', type: 'files', content: { title: '', intro: '', category: '', items: [] } }];
    expect(fillDocuments(none, library)).toBe(none);
    const page = { blocks: [{ id: 'g', type: 'group', content: {}, children: [{ id: 'f', type: 'files', content: { category: 'c_c', below: false, sort: '' } }] }] as Block[] };
    const filled = fillPageDocuments(page, library);
    expect((filled.blocks[0]?.children?.[0]?.content.listed as { title: string }[]).map((d) => d.title)).toEqual(['Other']);
    expect(fillPageDocuments({ blocks: none }, library).blocks).toBe(none);
    // A static host is given the files a list links to.
    expect(linkTargets(filled.blocks)).toEqual(['/media/documents/o.pdf']);
  });

  test('a block keeps a category by its id, and an order it knows', () => {
    const { blocks } = normalizeBlocks([{ type: 'files', content: { category: 'c_0123456789ab', below: true, sort: 'date-desc', listed: [{ title: 'x' }] } }, { type: 'files', content: { category: '../x', sort: 'size' } }]);
    expect(blocks[0]?.content).toMatchObject({ category: 'c_0123456789ab', below: true, sort: 'date-desc' });
    // What is drawn is never kept.
    expect(blocks[0]?.content.listed).toBeUndefined();
    expect(blocks[1]?.content).toMatchObject({ category: '', below: false, sort: '' });
  });

  test("the site's script reads the list", () => {
    expect(needsSiteScript('<div class="documents" data-documents="25">')).toBe(true);
    expect(() => new Function(SITE_SCRIPT)).not.toThrow();
  });
});

describe('a category on the site', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  const HOST = '127.0.0.1:4321';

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

  const showOnHome = async (content: Record<string, unknown>): Promise<void> => {
    const home = (await store.draft('')) as NonNullable<Awaited<ReturnType<Store['draft']>>>;
    await store.savePage({ ...home, blocks: [...home.blocks, { type: 'files', content: { title: 'Decisions', ...content } }] });
    await store.publish('');
  };
  const home = async (): Promise<string> => String((await publishedSite(store)).get('index.html'));

  test('the page lists the category as it is now, and a change to a document draws it again', async () => {
    const decisions = await store.addDocumentCategory('Decisions');
    const y2026 = await store.addDocumentCategory('2026', decisions.id);
    await store.addDocument(pdf(1), { label: 'Decision 12.pdf', category: decisions.id });
    const hidden = await store.addDocument(pdf(2), { label: 'Draft.pdf', category: decisions.id, published: false });
    await store.addDocument(pdf(3), { label: 'Decision 40.pdf', category: y2026.id });
    await showOnHome({ category: decisions.id, below: true, sort: 'title' });
    let html = await home();
    expect(html).toContain('href="/media/documents/decision-12.pdf"');
    expect(html).toContain('href="/media/documents/decision-40.pdf"');
    expect(html).not.toContain('draft.pdf');
    // A short list needs no script.
    expect(html).not.toContain('data-documents=');
    expect(html.indexOf('Decision 12')).toBeLessThan(html.indexOf('Decision 40'));

    // Published, it is listed at once: nothing on the page changed but the library.
    await store.setDocument(hidden.name, { published: true, title: 'Annex' });
    html = await home();
    expect(html).toContain('href="/media/documents/draft.pdf"');
    expect(html.indexOf('Annex')).toBeLessThan(html.indexOf('Decision 12'));
    // The block saved holds only the category, never the list.
    expect(JSON.stringify(await store.draft(''))).not.toContain('decision-12.pdf');
  });

  test('a long list is drawn whole, with what the script needs for a search and pages', async () => {
    const forms = await store.addDocumentCategory('Forms');
    for (let n = 1; n <= DOCUMENT_PAGE + 2; n++) await store.addDocument(pdf(`form ${n}`), { label: `Formular ${n}.pdf`, category: forms.id });
    await showOnHome({ category: forms.id, sort: 'date-desc' });
    const html = await home();
    expect(html).toContain(`data-documents="${DOCUMENT_PAGE}"`);
    expect(html.match(/href="\/media\/documents\/formular-\d+\.pdf"/g)?.length).toBe(DOCUMENT_PAGE + 2);
    expect(html).toContain('data-title="formular 1"');
    expect(html).toContain('<option value="date-desc" selected');
    expect(html).toContain('src="/assets/site.js"');
  });

  test('a served site lists a new document without the page being published again', async () => {
    const forms = await store.addDocumentCategory('Forms');
    await store.addDocument(pdf(9), { label: 'Request.pdf', category: forms.id });
    await showOnHome({ category: forms.id });
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      expect(await (await runtime.fetch(new Request('http://site/'))).text()).toContain('/media/documents/request.pdf');
      await store.addDocument(pdf(10), { label: 'Complaint.pdf', category: forms.id });
      // The site's version is asked again at most once a second.
      await Bun.sleep(1100);
      expect(await (await runtime.fetch(new Request('http://site/'))).text()).toContain('/media/documents/complaint.pdf');
    } finally {
      runtime.stop();
    }
  });

  test('a static host is given the files a list shows', async () => {
    const forms = await store.addDocumentCategory('Forms');
    await store.addDocument(pdf(7), { label: 'Request.pdf', category: forms.id });
    await showOnHome({ category: forms.id });
    const out = join(dir, 'out');
    await exportSite(store, out);
    expect(new Uint8Array(await Bun.file(join(out, 'media/documents/request.pdf')).arrayBuffer())).toEqual(pdf(7));
  });

  test('the editor draws the list too', async () => {
    const forms = await store.addDocumentCategory('Forms');
    await store.addDocument(pdf(8), { label: 'Request.pdf', category: forms.id });
    const home = (await store.draft('')) as NonNullable<Awaited<ReturnType<Store['draft']>>>;
    const page = { ...home, blocks: [{ id: 'f1', type: 'files', content: { title: 'Forms', intro: '', category: forms.id, below: false, sort: '', items: [] } }] };
    const response = await editor.fetch(
      new Request(`http://${HOST}/api/render`, { method: 'POST', headers: { host: HOST, 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'page', slug: '', page }) }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { body: string }).body).toContain('href="/media/documents/request.pdf"');
  });
});

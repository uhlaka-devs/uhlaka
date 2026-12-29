import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, normalizeBlocks, normalizeRedirects, redirectMatcher } from '../src/core/index.ts';
import { type ContentContext, htmlToBlocks } from '../src/import/content.ts';
import { packagePreview, readDocumentsPackage, runDocumentsPackage } from '../src/import/filebase.ts';
import { runImport } from '../src/import/run.ts';
import { planImport } from '../src/import/wxr.ts';
import { Store } from '../src/site/store.ts';
import { unzipFiles, zipFiles } from '../src/site/zip.ts';
import plain from '../styles/plain.json';

const WXR = await Bun.file(new URL('./fixtures/wordpress.xml', import.meta.url)).text();
const pdf = (words: string): Uint8Array => new TextEncoder().encode(`%PDF-1.4\n% ${words}\n%%EOF\n`);
const LIMITS = { entries: 100, total: 1024 * 1024 };

/** A package as an exporter on the old site would write it. */
function packageOf(files: Map<string, Uint8Array>, list: Record<string, unknown> = {}): Uint8Array {
  const index: Record<string, unknown> = {
    format: 'uhlaka-documents',
    version: 1,
    source: 'wp-filebase',
    site: 'https://old.example',
    categories: [
      { id: 3, parent: 0, name: 'Reports', path: 'reports', order: 0, limited: false },
      { id: 4, parent: 3, name: 'Board', path: 'reports/board', order: 0, limited: true },
      { id: 5, parent: 0, name: 'Forms', path: 'forms', order: 1, limited: false },
    ],
    files: [
      { id: 12, category: 3, title: 'Annual report 2024', description: 'The whole year', date: '2024-03-01 10:00:00', hidden: false, limited: false, downloads: 34, path: 'reports/annual-2024.pdf', name: 'annual-2024.pdf' },
      { id: 13, category: 4, title: 'Board minutes', description: '', date: '2024-05-02 09:30:00', hidden: false, limited: false, downloads: 2, path: 'reports/board/minutes (May).pdf', name: 'minutes (May).pdf' },
      { id: 14, category: 5, title: 'Old form', description: '', date: '2019-01-01 00:00:00', hidden: true, limited: false, downloads: 0, path: 'forms/old-form.pdf', name: 'old-form.pdf' },
      { id: 15, category: 5, title: 'Not sent', description: '', date: '', hidden: false, limited: false, downloads: 0, path: 'forms/lost.pdf', name: 'lost.pdf' },
    ],
    ...list,
  };
  // Each file's old addresses, as WP-Filebase's reader in the exporter writes them.
  index.files = (index.files as Record<string, unknown>[]).map((f) => ({ addresses: [`/download/${f.path}`, `/wpfb-file/${f.name}`, `/?wpfb_dl=${f.id}`], ...f }));
  const all = new Map<string, string | Uint8Array>([['documents.json', JSON.stringify(index)]]);
  for (const [path, bytes] of files) all.set(`files/${path}`, bytes);
  return zipFiles(all);
}

const FILES = new Map([
  ['reports/annual-2024.pdf', pdf('annual')],
  ['reports/board/minutes (May).pdf', pdf('minutes')],
  ['forms/old-form.pdf', pdf('old form')],
]);

describe('reading a ZIP from elsewhere', () => {
  test('what zipFiles writes is read back, file by file, each checked', () => {
    const zip = zipFiles(new Map<string, string | Uint8Array>([['a.txt', 'hello '.repeat(100)], ['b/c.pdf', pdf('c')]]));
    const entries = unzipFiles(zip, LIMITS);
    expect(entries.map((e) => e.path)).toEqual(['a.txt', 'b/c.pdf']);
    expect(new TextDecoder().decode(entries[0]?.read())).toBe('hello '.repeat(100));
    expect(entries[1]?.read()).toEqual(pdf('c'));
  });

  test('a path that climbs, too many files, too many bytes or damaged bytes are refused', () => {
    expect(() => unzipFiles(zipFiles(new Map([['../up.pdf', 'x']])), LIMITS)).toThrow('not a path');
    expect(() => unzipFiles(zipFiles(new Map([['/root.pdf', 'x']])), LIMITS)).toThrow('not a path');
    expect(() => unzipFiles(zipFiles(new Map([['a', 'x'], ['b', 'y']])), { entries: 1, total: 100 })).toThrow('more than 1 files');
    expect(() => unzipFiles(zipFiles(new Map([['a', 'x'.repeat(2000)]])), { entries: 5, total: 1000 })).toThrow('unpacked');
    const zip = zipFiles(new Map([['a.pdf', pdf('a')]]));
    zip[40] = (zip[40] as number) ^ 0xff;
    const [entry] = unzipFiles(zip, LIMITS);
    expect(() => entry?.read()).toThrow('damaged');
    expect(() => unzipFiles(new TextEncoder().encode('not a zip at all, not at all'), LIMITS)).toThrow('not a ZIP');
  });
});

describe('a package of documents', () => {
  test('is read before anything is written: what it holds, what is missing, what is said', () => {
    const pkg = readDocumentsPackage(packageOf(FILES));
    expect(pkg.site).toBe('https://old.example');
    expect(pkg.categories.map((c) => c.name)).toEqual(['Reports', 'Board', 'Forms']);
    expect(pkg.files.map((f) => f.id)).toEqual([12, 13, 14]);
    expect(pkg.missing).toEqual(['forms/lost.pdf']);
    expect(pkg.files[0]?.date).toBe('2024-03-01T10:00:00.000Z');
    const preview = packagePreview(pkg);
    expect(preview.library).toEqual({ categories: 3, documents: 3, limited: 1, hidden: 1 });
    expect(preview.notes.join('\n')).toContain('One file was for some roles only');
    expect(preview.notes.join('\n')).toContain('forms/lost.pdf');
  });

  test('a ZIP that is not one, or one for another program or version, is refused', () => {
    expect(() => readDocumentsPackage(zipFiles(new Map([['readme.txt', 'hi']])))).toThrow('no documents.json');
    expect(() => readDocumentsPackage(packageOf(FILES, { version: 2 }))).toThrow('newer Uhlaka');
    expect(() => readDocumentsPackage(packageOf(FILES, { source: 'Not a plugin!' }))).toThrow('which plugin');
    expect(() => readDocumentsPackage(packageOf(FILES, { source: undefined }))).toThrow('which plugin');
  });
});

describe("WP-Filebase's shortcodes in pages", () => {
  test('a list, a tree and a file wait as Documents blocks; an address of a file waits as its download link', () => {
    const lost: string[] = [];
    const ctx: ContentContext = { link: (href) => href, image: (src) => src, attachment: () => null, lost: (what, which) => void lost.push(which ?? what) };
    const blocks = htmlToBlocks('<p>Our reports:</p><p>[wpfilebase tag=list id=3 tpl=table]</p><p>[wpfilebase tag="browser" id="5" /]</p><p>[wpfilebase tag=file id=12]</p><p>The <a href="[wpfilebase tag=fileurl id=13]">minutes</a>.</p><p>[wpfilebase tag=stats]</p>', ctx);
    const files = blocks.filter((b) => b.type === 'files');
    expect(files.map((b) => b.content.waiting)).toEqual([
      { from: 'wp-filebase', kind: 'list', id: 3 },
      { from: 'wp-filebase', kind: 'tree', id: 5 },
      { from: 'wp-filebase', kind: 'file', id: 12 },
    ]);
    expect(JSON.stringify(blocks)).toContain('"href":"/?wpfb_dl=13"');
    // A tag with nothing to wait for is named as any other shortcode.
    expect(lost).toContain('wpfilebase');
    // What waits is kept by the block's own cleaning, and nothing else is.
    const clean = normalizeBlocks(files).blocks as Block[];
    expect(clean[0]?.content.waiting).toEqual({ from: 'wp-filebase', kind: 'list', id: 3 });
    expect((normalizeBlocks([{ id: 'x', type: 'files', content: { items: [], waiting: { from: 'Not a source', kind: 'list', id: 1 } } }]).blocks[0] as Block).content.waiting).toBeNull();
  });

  test("a redirect may lead to a document's fixed address, as it is", () => {
    const [r] = normalizeRedirects([{ from: '/download/reports/annual-2024.pdf', to: '/media/documents/annual-2024.pdf' }]);
    expect(r?.to).toBe('/media/documents/annual-2024.pdf');
    expect(redirectMatcher(r ? [r] : [])('/download/reports/annual-2024.pdf')).toEqual({ status: 301, location: '/media/documents/annual-2024.pdf' });
  });
});

describe('importing a package', () => {
  let dir: string;
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-filebase-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** The fixture's About page, with WP-Filebase's shortcodes and links to its downloads. */
  const wxr = WXR.replace(
    'price list</a>',
    'price list</a>.</p><p>[wpfilebase tag=list id=3]</p><p>[wpfilebase tag=file id=13]</p><p>The <a href="https://old.example/download/reports/board/minutes%20(May).pdf">minutes</a>, <a href="https://old.example/?wpfb_dl=12">the report</a> and <a href="[wpfilebase tag=fileurl id=14]">the form</a>',
  );
  // WP-Filebase answers a download only to those it lets in: the WordPress import cannot copy them.
  const closed = async (): Promise<Uint8Array> => Promise.reject(new Error('the old site answered 403'));

  test('after the WordPress import: categories, documents, rights, redirects, and the blocks and links that waited', async () => {
    await runImport(store, planImport(wxr, '2026-12-29'), { fetchImage: closed, fresh: true });
    const before = JSON.stringify(await store.draft('about'));
    expect(before).toContain('"waiting":{"from":"wp-filebase","kind":"list","id":3}');

    const report = await runDocumentsPackage(store, readDocumentsPackage(packageOf(FILES)));
    expect(report).toMatchObject({ documents: 3, categories: 3, versions: 0, filled: 2, redirects: 6 });
    const categories = await store.documentCategories();
    const reports = categories.find((c) => c.name === 'Reports');
    expect(categories.find((c) => c.name === 'Board')?.parent).toBe(reports?.id as string);
    const library = await store.libraryDocuments();
    const annual = library.find((d) => d.title === 'Annual report 2024');
    expect(annual).toMatchObject({ name: 'annual-2024.pdf', category: reports?.id, published: true, limit: null, at: '2024-03-01T10:00:00.000Z' });
    // Limited by its category there; offline there, withdrawn here.
    expect(library.find((d) => d.title === 'Board minutes')?.limit).toEqual({ who: 'signed' });
    expect(library.find((d) => d.title === 'Old form')?.published).toBe(false);

    const about = JSON.stringify(await store.draft('about'));
    expect(about).toContain(`"category":"${reports?.id}"`);
    expect(about).toContain('"src":"/media/documents/minutes-may.pdf","label":"Board minutes"');
    expect(about).not.toContain('"waiting":{');
    expect(about).toContain('"href":"/media/documents/minutes-may.pdf"');
    expect(about).toContain('"href":"/media/documents/annual-2024.pdf"');
    expect(about).toContain('"href":"/media/documents/old-form.pdf"');
    expect(about).not.toContain('old.example/download');
    // What visitors see changed alike.
    expect(JSON.stringify((await store.published()).find((p) => p.slug === 'about'))).toContain(`"category":"${reports?.id}"`);

    const find = redirectMatcher(await store.redirects());
    expect(find('/download/reports/board/minutes%20(May).pdf')?.location).toBe('/media/documents/minutes-may.pdf');
    expect(find('/wpfb-file/annual-2024.pdf')?.location).toBe('/media/documents/annual-2024.pdf');

    // A newer package: a file that changed is a new version; nothing is doubled, and what was changed here stays.
    await store.setDocument('annual-2024.pdf', { title: 'Annual report, final' });
    const newer = new Map(FILES);
    newer.set('reports/annual-2024.pdf', pdf('annual, corrected'));
    const again = await runDocumentsPackage(store, readDocumentsPackage(packageOf(newer)));
    expect(again).toMatchObject({ documents: 0, categories: 0, versions: 1, redirects: 0 });
    expect(await store.libraryDocuments()).toHaveLength(3);
    expect(await store.documentCategories()).toHaveLength(3);
    const corrected = await store.libraryDocument('annual-2024.pdf');
    expect(corrected).toMatchObject({ title: 'Annual report, final', versions: 2 });
  });

  test('before the WordPress import: its blocks are filled at once', async () => {
    await runDocumentsPackage(store, readDocumentsPackage(packageOf(FILES)));
    await runImport(store, planImport(wxr, '2026-12-29'), { fetchImage: closed, fresh: true });
    const about = JSON.stringify(await store.draft('about'));
    expect(about).not.toContain('"waiting":{');
    expect(about).toContain('"src":"/media/documents/minutes-may.pdf"');
    expect(about).toContain('"href":"/media/documents/annual-2024.pdf"');
  });

  test('a document the WordPress import already copied takes its place in the library, not a second one', async () => {
    const copied = await store.addDocument(pdf('annual'), { label: 'annual-2024.pdf', title: 'annual-2024' });
    expect(copied.category).toBe('');
    await runDocumentsPackage(store, readDocumentsPackage(packageOf(FILES)));
    const library = await store.libraryDocuments();
    expect(library).toHaveLength(3);
    expect(library.find((d) => d.name === 'annual-2024.pdf')).toMatchObject({ title: 'Annual report 2024' });
    expect(library.find((d) => d.name === 'annual-2024.pdf')?.category).not.toBe('');
  });

  test("another plugin's package: its own ids, its own old addresses, its own waiting blocks", async () => {
    await runDocumentsPackage(store, readDocumentsPackage(packageOf(FILES)));
    await store.savePage({
      slug: 'prices',
      title: 'Prices',
      blocks: [
        { id: 'w', type: 'files', content: { title: '', intro: '', items: [], waiting: { from: 'download-monitor', kind: 'file', id: 12 } } },
        { id: 't', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'The list', href: 'https://old.example/?download=12#top' }, { text: ' and ' }, { text: 'the report', href: '/?wpfb_dl=12' }] }] } },
      ],
    });
    const other = packageOf(new Map([['2024/prices.pdf', pdf('prices')]]), {
      source: 'download-monitor',
      categories: [],
      files: [{ id: 12, category: 0, title: 'Price list', date: '2024-01-01 00:00:00', hidden: false, limited: false, path: '2024/prices.pdf', name: 'prices.pdf', addresses: ['/download/12/', '/?download=12', '//elsewhere.example/x', '/../up'] }],
    });
    const pkg = readDocumentsPackage(other);
    expect(pkg.files[0]?.addresses).toEqual(['/download/12/', '/?download=12']);
    expect(packagePreview(pkg).site.name).toBe('Download Monitor');
    const report = await runDocumentsPackage(store, pkg);
    expect(report).toMatchObject({ documents: 1, filled: 1, redirects: 1 });
    // The same id in two plugins is two documents.
    expect(await store.documentSource('wp-filebase', 'file', '12')).toBe('annual-2024.pdf');
    expect(await store.documentSource('download-monitor', 'file', '12')).toBe('prices.pdf');
    expect((await store.redirects()).find((r) => r.from.startsWith('/download/12'))?.to).toBe('/media/documents/prices.pdf');
    const page = JSON.stringify(await store.draft('prices'));
    expect(page).toContain('"src":"/media/documents/prices.pdf"');
    expect(page).toContain('"href":"/media/documents/prices.pdf#top"');
    expect(page).toContain('"href":"/media/documents/annual-2024.pdf"');
    expect(page).not.toContain('"waiting":{');
  });
});

/** PHP on this computer, for the plugin that writes the package on the old site; CI's Ubuntu has it. */
const php = Bun.which('php');
const phpZip = php ? Bun.spawnSync([php, '-r', 'echo class_exists("ZipArchive") ? 1 : 0;']).stdout.toString() === '1' : false;

describe('the WordPress plugin that writes the package (ADR 0169 d11)', () => {
  test.skipIf(!phpZip)("writes what WP-Filebase holds as the package Uhlaka reads, with each file's old addresses, never a file outside its folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-exporter-'));
    try {
      const folder = join(dir, 'filebase');
      await mkdir(join(folder, 'reports', 'board'), { recursive: true });
      await writeFile(join(folder, 'reports', 'annual-2024.pdf'), pdf('annual'));
      await writeFile(join(folder, 'reports', 'board', 'minutes (May).pdf'), pdf('minutes'));
      await writeFile(join(dir, 'secret.pdf'), pdf('outside'));
      const rows = {
        cats: [
          { cat_id: '3', cat_parent: '0', cat_name: 'Reports &amp; papers', cat_path: 'reports', cat_order: '0', cat_user_roles: '' },
          { cat_id: '4', cat_parent: '3', cat_name: 'Board', cat_path: 'reports/board', cat_order: '0', cat_user_roles: '|editor|' },
        ],
        files: [
          { file_id: '12', file_name: 'annual-2024.pdf', file_path: 'reports/annual-2024.pdf', file_display_name: 'Annual report 2024', file_description: '<p>The year</p>', file_category: '3', file_date: '2024-03-01 10:00:00', file_hits: '34', file_offline: '0', file_user_roles: '', file_remote_uri: '' },
          { file_id: '13', file_name: 'minutes (May).pdf', file_path: 'reports/board/minutes (May).pdf', file_display_name: '', file_category: '4', file_date: '2024-05-02 09:30:00', file_hits: '2', file_offline: '1', file_user_roles: '', file_remote_uri: '' },
          { file_id: '14', file_name: 'secret.pdf', file_path: '../secret.pdf', file_display_name: 'Secret', file_category: '3', file_date: '', file_hits: '0', file_offline: '0', file_user_roles: '', file_remote_uri: '' },
          { file_id: '15', file_name: 'far.pdf', file_path: 'far.pdf', file_display_name: 'Far', file_category: '3', file_date: '', file_hits: '0', file_offline: '0', file_user_roles: '', file_remote_uri: 'https://elsewhere.example/far.pdf' },
        ],
      };
      await writeFile(join(dir, 'rows.json'), JSON.stringify(rows));
      const plugin = new URL('../src/import/uhlaka-documents-export.php', import.meta.url).pathname;
      const driver = `<?php define('UHLAKA_EXPORT_TEST', true); require $argv[1]; $rows = json_decode(file_get_contents($argv[2]), true); list($categories, $files) = uhlaka_export_wpfilebase($rows['cats'], $rows['files'], '/blog'); echo json_encode(uhlaka_export_package('wp-filebase', $categories, $files, $argv[3], 'https://old.example/blog', $argv[4]));`;
      await writeFile(join(dir, 'driver.php'), driver);
      const run = Bun.spawnSync([php as string, join(dir, 'driver.php'), plugin, join(dir, 'rows.json'), folder, join(dir, 'documents.zip')]);
      expect(run.stderr.toString()).toBe('');
      expect(JSON.parse(run.stdout.toString())).toEqual({ categories: 2, files: 2, remote: 1, missing: ['../secret.pdf'] });

      const pkg = readDocumentsPackage(new Uint8Array(await Bun.file(join(dir, 'documents.zip')).arrayBuffer()));
      expect(pkg.categories.map((c) => [c.name, c.limited])).toEqual([['Reports & papers', false], ['Board', true]]);
      expect(pkg.files.map((f) => [f.title, f.hidden, f.path])).toEqual([['Annual report 2024', false, 'reports/annual-2024.pdf'], ['minutes (May).pdf', true, 'reports/board/minutes (May).pdf']]);
      expect(pkg.read('reports/annual-2024.pdf')).toEqual(pdf('annual'));
      expect(pkg.source).toBe('wp-filebase');
      expect(pkg.files[1]?.addresses).toEqual(['/blog/download/reports/board/minutes%20%28May%29.pdf', '/blog/wpfb-file/minutes%20%28May%29.pdf', '/blog/?wpfb_dl=13']);
      const store = await Store.open(':memory:');
      try {
        const report = await runDocumentsPackage(store, pkg);
        expect(report).toMatchObject({ documents: 2, categories: 2, redirects: 4 });
        expect((await store.libraryDocuments()).find((d) => d.name === 'minutes-may.pdf')).toMatchObject({ published: false, limit: { who: 'signed' } });
      } finally {
        await store.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

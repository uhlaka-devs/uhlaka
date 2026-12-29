/**
 * The command line, run in this process: each command on a real file, checked
 * by what it wrote and what it said.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/site/cli.ts';
import { Store } from '../src/site/store.ts';
import { PATTERN_WORDS } from '../src/core/index.ts';
import { zipFiles } from '../src/site/zip.ts';

/** A small WP-Filebase package (ADR 0169 d11): one category, one file. */
const tinyPackage = (): Uint8Array =>
  zipFiles(
    new Map<string, string | Uint8Array>([
      ['documents.json', JSON.stringify({ format: 'uhlaka-documents', version: 1, source: 'wp-filebase', site: 'https://old.example', categories: [{ id: 3, parent: 0, name: 'Reports', order: 0, limited: false }], files: [{ id: 12, category: 3, title: 'Annual report', date: '2024-03-01 10:00:00', hidden: false, limited: true, path: 'reports/annual.pdf', name: 'annual.pdf' }] })],
      ['files/reports/annual.pdf', new TextEncoder().encode('%PDF-1.4\n% annual\n%%EOF\n')],
    ]),
  );

let dir: string;
let said: string[];
let log: ReturnType<typeof spyOn>;
const run = async (...args: string[]) => {
  said = [];
  return main(args);
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'uhlaka-cli-'));
  log = spyOn(console, 'log').mockImplementation((...words: unknown[]) => void said.push(words.join(' ')));
  process.exitCode = 0;
});
afterEach(async () => {
  log.mockRestore();
  process.exitCode = 0;
  await rm(dir, { recursive: true, force: true });
});

describe('the command line', () => {
  test('check-database says whether a database answers, without printing its password (ADR 0048 d2)', async () => {
    await run('check-database', join(dir, 'tried.db'));
    expect(said.join('\n')).toBe(`${join(dir, 'tried.db')} answers; the site can live there.`);
    await expect(run('check-database', 'postgres://ana:secret@127.0.0.1:1/shop')).rejects.toThrow(/^postgres:\/\/ana:\*\*\*@127\.0\.0\.1:1\/shop does not answer: /);
  });

  test('init makes a site with the sample pages as drafts, or empty, once (ADR 0107, 2026-12-04)', async () => {
    const db = join(dir, 'site.db');
    await run('init', db);
    expect(said.join('\n')).toMatch(/^Created .*site\.db with 4 sample pages, as drafts; /);
    // Pages only: no content type, and so no blog, until the owner makes one (ADR 0093).
    const made = await Store.open(db);
    try {
      expect((await made.site()).types).toEqual([]);
      expect(await made.entries('posts').catch(() => [])).toEqual([]);
      // The ready-made pages, none published: their example words are for the owner to replace.
      expect((await made.pages()).map((p) => [p.slug, p.title, p.published])).toEqual([['', 'Home', false], ['about', 'About', false], ['services', 'Services', false], ['contact', 'Contact', false]]);
      expect((await made.draft(''))?.blocks[0]?.content).toMatchObject({ title: PATTERN_WORDS.heroTitle, action: { label: PATTERN_WORDS.mainButton, href: '/contact/' } });
    } finally {
      await made.close();
    }
    await expect(run('init', db)).rejects.toThrow('already exists');
    const empty = join(dir, 'empty.db');
    await run('init', empty, '--start=empty');
    expect(said.join('\n')).toMatch(/^Created .*empty\.db with an empty home page; /);
    const bare = await Store.open(empty);
    try {
      expect((await bare.pages()).map((p) => [p.slug, p.title, p.published])).toEqual([['', 'Home', false]]);
      expect((await bare.draft(''))?.blocks).toEqual([]);
    } finally {
      await bare.close();
    }
    await expect(run('init', join(dir, 'other.db'), '--start=blank')).rejects.toThrow('--start is sample, empty or a ready-made site');
  });

  test('export writes the published site as files', async () => {
    const db = join(dir, 'site.db');
    await run('init', db, '--start=demo');
    await run('export', db, join(dir, 'out'));
    expect(said.join('\n')).toMatch(/^Wrote \d+ files to /);
    expect(await readFile(join(dir, 'out', 'index.html'), 'utf8')).toContain('<h1>Solid wood furniture, made to measure</h1>');
  });

  // A file that exists is refused before it is opened; a database server is opened and looked into.
  test.skipIf(!process.env.UHLAKA_TEST_POSTGRES)('a database that already holds a site is not filled again', async () => {
    const address = process.env.UHLAKA_TEST_POSTGRES as string;
    const clear = async () => {
      const store = await Store.open(address);
      for (const table of ['meta', 'pages', 'entries', 'media', 'messages', 'users', 'sessions', 'links']) await store.rawForTests(`DROP TABLE IF EXISTS ${table}`);
      await store.close();
    };
    await clear();
    try {
      await run('init', address);
      expect(said.join('\n')).not.toContain('pw@');
      await expect(run('init', address)).rejects.toThrow('already holds a site');
    } finally {
      await clear();
    }
  });

  test('style sets and publishes a style from a file', async () => {
    const db = join(dir, 'site.db');
    await run('init', db, '--start=demo');
    await run('style', db, join(import.meta.dir, '..', 'styles', 'studio.json'));
    expect(said.join('\n')).toMatch(/^Style is now ".+"\.$/);
  });

  test('a site that does not exist is not opened, and nothing is created', async () => {
    const db = join(dir, 'none.db');
    for (const args of [['edit', db], ['forms', db], ['export', db, join(dir, 'out')], ['style', db, 'x.json'], ['theme', db, 'x.json']]) await expect(run(...args)).rejects.toThrow('does not exist');
    await expect(run('import', db, join(dir, 'none.xml'))).rejects.toThrow('does not exist');
    // A site by its address (ADR 0161): its owner's word first, public addresses only.
    await expect(run('import', db, 'https://old.example')).rejects.toThrow('add --mine');
    await expect(run('import', db, 'http://127.0.0.1/', '--mine')).rejects.toThrow('only public addresses');
    expect(existsSync(db)).toBe(false);
  });

  test('import brings a public site by its address (ADR 0161)', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string) =>
      new URL(String(input)).pathname === '/' ? new Response('<html lang="ro"><title>Vechi</title><main><h1>Bun venit</h1><p>Salut.</p></main>', { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 })) as unknown as typeof fetch;
    const moved = join(dir, 'moved.db');
    try {
      await run('import', moved, 'http://93.184.216.34/', '--mine');
    } finally {
      globalThis.fetch = real;
    }
    const store = await Store.open(moved);
    expect((await store.draft(''))?.blocks[0]?.content).toMatchObject({ title: 'Bun venit', subtitle: 'Salut.' });
    expect((await store.site()).language).toBe('ro');
    await store.close();
  });

  test('import brings a WordPress export in, with what to know', async () => {
    const db = join(dir, 'wp.db');
    await run('import', db, join(import.meta.dir, 'fixtures', 'wordpress.xml'), '--no-images', '--types=portfolio', '--categories=');
    const out = said.join('\n');
    expect(out).toMatch(/Imported \d+ pages, \d+ posts/);
    expect(out).toContain('Next: uhlaka edit');
    const store = await Store.open(db);
    try {
      expect((await store.published()).length).toBeGreaterThan(0);
    } finally {
      await store.close();
    }
  });

  test("import brings WP-Filebase's documents in from a package (ADR 0169 d11)", async () => {
    const db = join(dir, 'files.db');
    const zip = join(dir, 'documents.zip');
    await Bun.write(zip, tinyPackage());
    await run('import', db, zip);
    const out = said.join('\n');
    expect(out).toContain('Imported 1 documents and 1 categories');
    expect(out).toContain('for some roles only');
    const store = await Store.open(db);
    try {
      expect((await store.libraryDocuments()).map((d) => d.title)).toEqual(['Annual report']);
    } finally {
      await store.close();
    }
  });

  test('export writes the content in one file, or the site as a ZIP; import brings the content back (ADR 0057)', async () => {
    const db = join(dir, 'site.db');
    await run('init', db, '--start=demo');
    await run('export', db, join(dir, 'site.uhlaka.json'));
    expect(said.join('\n')).toMatch(/^Wrote the content of .*site\.db to .*site\.uhlaka\.json: 3 pages, 0 entries, 0 files\.$/);
    await run('export', db, join(dir, 'pages.uhlaka.json'), '--parts=pages');
    expect(JSON.parse(await readFile(join(dir, 'pages.uhlaka.json'), 'utf8')).parts).toEqual(['pages']);
    await run('export', db, join(dir, 'site.zip'));
    expect(said.join('\n')).toMatch(/^Wrote \d+ files into .*site\.zip\.$/);
    expect((await readFile(join(dir, 'site.zip'))).subarray(0, 2).toString()).toBe('PK');

    const copy = join(dir, 'copy.db');
    await run('import', copy, join(dir, 'site.uhlaka.json'));
    expect(said.join('\n')).toContain('Imported 3 pages, 0 posts into');
    expect(said.join('\n')).toContain('Next: uhlaka edit');
    const store = await Store.open(copy);
    try {
      expect((await store.published()).map((p) => p.slug).sort()).toEqual(['', 'about', 'contact']);
      expect((await store.site()).name).toBe('Atelier Nord');
    } finally {
      await store.close();
    }
    // Into a site that has them already, each is said to be left as it was.
    await run('import', copy, join(dir, 'site.uhlaka.json'));
    expect(said.join('\n')).toContain('What to know:');
  });

  test('edit and forms start their servers and say where', async () => {
    const db = join(dir, 'site.db');
    await run('init', db);
    const editor = await run('edit', db, '0');
    try {
      expect(said.join('\n')).toMatch(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
    } finally {
      editor?.stop();
    }
    const forms = await run('forms', db, '0');
    try {
      expect(said.join('\n')).toContain('Set UHLAKA_SMTP and UHLAKA_MAIL_TO to be told by email.');
    } finally {
      forms?.stop();
    }
    process.env.UHLAKA_SMTP = 'smtp://127.0.0.1:2525';
    process.env.UHLAKA_MAIL_TO = 'owner@example.com';
    try {
      const told = await run('forms', db, '0');
      told?.stop();
      expect(said.join('\n')).toContain('Each message is also sent to owner@example.com.');
    } finally {
      delete process.env.UHLAKA_SMTP;
      delete process.env.UHLAKA_MAIL_TO;
    }
  });

  test('run serves the published site and says how forms reach it', async () => {
    const db = join(dir, 'site.db');
    await run('init', db, '--start=demo');
    await expect(run('run', join(dir, 'none.db'))).rejects.toThrow('does not exist');
    const runtime = await run('run', db, '--port=0');
    try {
      expect(said.join('\n')).toContain('this command serves it without the editor');
      expect(said.join('\n')).toContain('Set UHLAKA_SMTP and UHLAKA_MAIL_TO to be told by email.');
      const page = await fetch(`${(runtime as unknown as { url: string }).url}/`);
      expect(await page.text()).toContain('<h1>Solid wood furniture, made to measure</h1>');
    } finally {
      runtime?.stop();
    }
    process.env.UHLAKA_SMTP = 'smtp://127.0.0.1:2525';
    process.env.UHLAKA_MAIL_TO = 'owner@example.com';
    try {
      const told = await run('run', db, '--port=0');
      told?.stop();
      expect(said.join('\n')).toContain('Each message is also sent to owner@example.com.');
    } finally {
      delete process.env.UHLAKA_SMTP;
      delete process.env.UHLAKA_MAIL_TO;
    }
  });

  test('help shows how to use it; an unknown command also does, and fails', async () => {
    await run('help');
    expect(said.join('\n')).toContain('Usage:');
    await run('--help');
    expect(said.join('\n')).toContain('Usage:');
    expect(process.exitCode).toBe(0);
    await run('nonsense');
    expect(said.join('\n')).toContain('Usage:');
    expect(process.exitCode).toBe(1);
    await run('version');
    expect(said.join('\n')).toMatch(/^uhlaka \d+\.\d+\.\d+/);
  });

  test('without a command, the site here is made if new and opened in the editor, or served with accounts', async () => {
    const site = join(dir, 'here.db');
    process.env.UHLAKA_SITE = site;
    try {
      const editor = await run('--port=0');
      editor?.stop();
      expect(said.join('\n')).toContain('with 4 sample pages, as drafts');
      expect(said.join('\n')).toMatch(/#token=\w+/);
      const again = await run('--port=0');
      again?.stop();
      expect(said.join('\n')).not.toContain('sample pages');
      process.env.UHLAKA_PUBLIC = 'https://cms.example.com';
      const served = await run('--port=0');
      served?.stop();
      expect(said.join('\n')).toMatch(/https:\/\/cms\.example\.com\/admin\/#link=[\w-]+/);
      // While there is no owner, a new link can be had without starting it again; with one, not.
      await run('setup-link', site, '--public=https://cms.example.com');
      expect(said.join('\n')).toMatch(/within the hour[^\n]*\n\n {2}https:\/\/cms\.example\.com\/admin\/#link=[\w-]+$/);
      await expect(run('setup-link', site)).rejects.toThrow('--public=');
      await expect(run('setup-link', join(dir, 'none.db'), '--public=https://cms.example.com')).rejects.toThrow('does not exist');
      const store = await Store.open(site);
      await store.addUser({ email: 'ana@example.com', role: 'owner', password: 'a long enough password' });
      await store.close();
      await expect(run('setup-link', site, '--public=https://cms.example.com')).rejects.toThrow('has an owner');
    } finally {
      delete process.env.UHLAKA_SITE;
      delete process.env.UHLAKA_PUBLIC;
    }
    // Three editors, each building the admin: over the usual 5 seconds on a slow machine.
  }, 20_000);

  test('init --if-new leaves a site that is there as it is', async () => {
    const db = join(dir, 'site.db');
    await run('init', db, '--if-new');
    expect(said.join('\n')).toContain('Created');
    await run('init', db, '--if-new');
    expect(said.join('\n')).toContain('already holds a site; it was left as it is');
  });

  test('update says it runs from the sources, and never replaces them', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => Response.json([{ tag_name: 'v999.0.0' }])) as unknown as typeof fetch;
    try {
      await run('update', '--check');
      expect(said.join('\n')).toContain('999.0.0 is out');
      await expect(run('update')).rejects.toThrow('runs from the sources');
    } finally {
      globalThis.fetch = real;
    }
  });
});

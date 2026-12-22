/**
 * Hardening before beta 1: what an extension's route may answer with, a Test
 * marked only from the page that shows it, a limit on posts from blocks, an
 * outside answer read only up to its limit, a product's files kept out of the
 * open API, links with control characters, the site's files closed to other
 * users where extensions run as users of their own.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT, safeHref } from '../src/core/index.ts';
import { extensionHost, readAtMost, ROUTE_SANDBOX, routeType } from '../src/site/extensions.ts';
import { BLOCK_POSTS, startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { closeSiteFiles, siteFiles } from '../src/site/site-files.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-hardening-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  answer: async (input) => {
    const kind = input.query.kind;
    if (kind === 'script') return { headers: { 'content-type': 'text/javascript' }, body: 'alert(1)' };
    if (kind === 'module') return { headers: { 'content-type': 'Application/ECMAScript; charset=utf-8' }, body: 'alert(1)' };
    if (kind === 'svg') return { headers: { 'content-type': 'image/svg+xml' }, body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' };
    if (kind === 'xhtml') return { headers: { 'content-type': 'application/xhtml+xml' }, body: '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>' };
    if (kind === 'html') return { headers: { 'content-type': 'TEXT/HTML' }, body: '<p>hi</p>' };
    if (kind === 'calendar') return { headers: { 'content-type': 'text/calendar; charset=utf-8' }, body: 'BEGIN:VCALENDAR' };
    return { body: { ok: true } };
  },
  test: async (input) => ({ body: { page: input.page, passed: input.test ? input.test.passed : null } }),
};`;

const manifest = {
  name: 'school',
  displayName: 'School',
  version: '1.0.0',
  actions: [
    { name: 'answer', label: 'Answer' },
    { name: 'test', label: 'Test' },
  ],
  routes: [
    { path: 'answer', action: 'answer', methods: ['GET'] },
    { path: 'test', action: 'test', methods: ['POST'] },
  ],
  blocks: [{ name: 'test', label: 'Test', group: 'forms', fields: [], submit: 'Send', route: 'test', asks: 'questions' }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

const testBlock = (id: string, right: string) => ({ id, type: 'extension', content: { block: 'school/test', title: 'Test', questions: [{ question: 'Which?', answers: right === 'a' ? '*a\nb' : 'a\n*b' }], pass: 100 } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'School', url: 'https://site.example', language: 'en' });
  await store.savePage({ slug: '', title: 'Home', blocks: [] });
  await store.publish('');
  const host = extensionHost(store);
  await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
  host.close();
  // An easy lesson, whose Test's answer is a, and a hard one, whose answer is b.
  await store.savePage({ slug: 'easy', title: 'Easy', blocks: [testBlock('easy1', 'a')] });
  await store.publish('easy');
  await store.savePage({ slug: 'hard', title: 'Hard', blocks: [testBlock('hard1', 'b')] });
  await store.publish('hard');
  return store;
}

const sendTest = (fields: Record<string, string>, address = '203.0.113.9'): Request =>
  new Request('http://site.example/_/x/school/test', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-test-address': address },
    body: new URLSearchParams({ block: 'test', website: '', ...fields }).toString(),
  });

describe("what an extension's route answers with", () => {
  test('a type a browser runs is sent as plain text; a page keeps the site\'s rules', () => {
    expect(routeType('text/javascript', 'text/plain')).toBe('text/plain; charset=utf-8');
    expect(routeType('image/svg+xml', 'text/plain')).toBe('text/plain; charset=utf-8');
    expect(routeType('application/xhtml+xml', 'text/plain')).toBe('text/plain; charset=utf-8');
    expect(routeType('not a type', 'text/plain')).toBe('text/plain; charset=utf-8');
    expect(routeType('TEXT/HTML', 'text/plain')).toBe('text/html; charset=utf-8');
    expect(routeType('text/calendar; charset=utf-8', 'text/plain')).toBe('text/calendar; charset=utf-8');
    expect(routeType(undefined, 'application/json; charset=utf-8')).toBe('application/json; charset=utf-8');
  });

  test('served by the runtime: scripts never, everything but a page in a sandbox', async () => {
    const store = await site('route');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      for (const kind of ['script', 'module', 'svg', 'xhtml']) {
        const got = await runtime.fetch(new Request(`http://site.example/_/x/school/answer?kind=${kind}`));
        expect(got.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        expect(got.headers.get('content-security-policy')).toBe(ROUTE_SANDBOX);
        expect(got.headers.get('x-content-type-options')).toBe('nosniff');
      }
      const calendar = await runtime.fetch(new Request('http://site.example/_/x/school/answer?kind=calendar'));
      expect(calendar.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
      expect(calendar.headers.get('content-security-policy')).toBe(ROUTE_SANDBOX);
      // A page written in capitals is still a page, with the site's own policy.
      const page = await runtime.fetch(new Request('http://site.example/_/x/school/answer?kind=html'));
      expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    } finally {
      runtime.stop();
    }
  });
});

describe('a Test sent from a block', () => {
  test('is marked only as the Test of the page it came from', async () => {
    const store = await site('tests');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      // The easy Test answered on its own page: passed, for that page.
      const easy = (await (await runtime.fetch(sendTest({ back: '/easy/', form: 'easy1', q0: '0' }))).json()) as { page: string; passed: boolean };
      expect(easy).toEqual({ page: '/easy/', passed: true });
      // The easy Test's answers sent as if from the hard lesson: refused before the extension hears of it.
      const swapped = await runtime.fetch(sendTest({ back: '/hard/', form: 'easy1', q0: '0' }));
      expect(swapped.status).toBe(303);
      expect(swapped.headers.get('location')).toBe('/hard/#f-easy1-failed');
      // From a page that does not exist, or one without that Test: the same.
      expect((await runtime.fetch(sendTest({ back: '/nowhere/', form: 'easy1', q0: '0' }))).headers.get('location')).toBe('/nowhere/#f-easy1-failed');
      expect((await runtime.fetch(sendTest({ back: '/', form: 'hard1', q0: '1' }))).headers.get('location')).toBe('/#f-hard1-failed');
      // The hard Test on its own page is marked as it should be.
      const hard = (await (await runtime.fetch(sendTest({ back: '/hard/', form: 'hard1', q0: '0' }))).json()) as { page: string; passed: boolean };
      expect(hard).toEqual({ page: '/hard/', passed: false });
    } finally {
      runtime.stop();
    }
  });

  test('a few at a time from one address, as a form', async () => {
    const store = await site('flood');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const ip = '198.51.100.7';
      for (let i = 0; i < BLOCK_POSTS; i++) expect((await runtime.fetch(sendTest({ back: '/easy/', form: 'easy1', q0: '0' }), ip)).status).toBe(200);
      const over = await runtime.fetch(sendTest({ back: '/easy/', form: 'easy1', q0: '0' }), ip);
      expect(over.status).toBe(303);
      expect(over.headers.get('location')).toBe('/easy/#f-easy1-failed');
      // Another address is not held back by it, and a route not posted from a block is never counted.
      expect((await runtime.fetch(sendTest({ back: '/easy/', form: 'easy1', q0: '0' }), '198.51.100.8')).status).toBe(200);
      expect((await runtime.fetch(new Request('http://site.example/_/x/school/answer'), ip)).status).toBe(200);
    } finally {
      runtime.stop();
    }
  });
});

describe('an outside answer read for an extension', () => {
  test('is read only up to its limit', async () => {
    expect(await readAtMost(new Response('hello'), 10)).toEqual(new TextEncoder().encode('hello'));
    expect(await readAtMost(new Response('x'.repeat(11)), 10)).toBeNull();
    expect(await readAtMost(new Response('x', { headers: { 'content-length': '999' } }), 10)).toBeNull();
    // A stream that never ends is stopped once past the limit.
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => void (pulled++, c.enqueue(new Uint8Array(4))) });
    expect(await readAtMost(new Response(endless), 10)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });
});

describe("a product's files in the open API", () => {
  test('are named, never located', async () => {
    const store = await Store.open(':memory:');
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'A', url: 'https://example.com', language: 'en' });
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = (method: string, path: string, body?: unknown, raw?: Uint8Array) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': raw ? 'application/octet-stream' : 'application/json' }, body: (raw as Uint8Array<ArrayBuffer>) ?? (body === undefined ? undefined : JSON.stringify(body)) }));
    try {
      await call('PUT', '/api/shop', { on: true, transfer: { on: true, holder: 'A', iban: 'RO49AAAA1B31007593840000', bank: 'B' } });
      const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
      const file = ((await (await call('POST', '/api/shop/files?label=Book.pdf', undefined, pdf)).json()) as { file: { id: string; label: string; size: number } }).file;
      await store.saveEntry('products', { title: 'Book', product: { price: '30', delivered: false, files: [{ ...file, variant: '' }] } });
      await store.publishEntry('products', 'book');
      const open = (path: string) => editor.fetch(new Request(`http://127.0.0.1:4321/api/v1${path}`, { headers: { host: '127.0.0.1:4321' } }));
      for (const path of ['/types/products/entries', '/types/products/entry?slug=book']) {
        const text = await (await open(path)).text();
        expect(text).toContain('"label":"Book.pdf"');
        expect(text).not.toContain(file.id.slice(0, 32));
      }
    } finally {
      editor.stop();
    }
  });
});

describe('a link', () => {
  test('with a tab or a line break inside is no link', () => {
    expect(safeHref('/\t/evil.example')).toBe('');
    expect(safeHref('/\n/evil.example')).toBe('');
    expect(safeHref('java\tscript:alert(1)')).toBe('');
    expect(safeHref('/about')).toBe('/about');
  });
});

describe("the site's files", () => {
  test('are closed to other users where extensions run as users of their own', async () => {
    const mask = process.umask(0o022);
    const folder = join(dir, 'closed');
    await mkdir(folder, { mode: 0o755 });
    const db = join(folder, 'site.db');
    await writeFile(db, '', { mode: 0o644 });
    await writeFile(`${db}-wal`, '', { mode: 0o644 });
    await mkdir(join(folder, 'backups'), { mode: 0o755 });
    await mkdir(join(folder, 'site-media'), { mode: 0o755 });
    try {
      // Nowhere to start another user from: nothing changes.
      expect(closeSiteFiles(db, { platform: 'linux', may: () => false, env: {} })).toEqual([]);
      expect(closeSiteFiles(db, { platform: 'darwin', may: () => true, env: {} })).toEqual([]);
      // A server's runners keep the files apart themselves.
      expect(closeSiteFiles(db, { platform: 'linux', may: () => true, env: { UHLAKA_EXTENSION_RUNNER: '/run/x.sock' } })).toEqual([]);
      expect(siteFiles(db)).toContain(join(folder, 'site-media'));
      const closed = closeSiteFiles(db, { platform: 'linux', may: () => true, env: { UHLAKA_MEDIA: '' } });
      expect(closed).toEqual(expect.arrayContaining([db, `${db}-wal`, join(folder, 'backups')]));
      expect((await stat(db)).mode & 0o777).toBe(0o640);
      expect((await stat(`${db}-wal`)).mode & 0o777).toBe(0o640);
      expect((await stat(join(folder, 'backups'))).mode & 0o777).toBe(0o750);
      // The folder that holds the site is the owner's own, left as it is.
      expect((await stat(folder)).mode & 0o777).toBe(0o755);
      // What is written from now on is closed too.
      expect(process.umask() & 0o007).toBe(0o007);
    } finally {
      process.umask(mask);
    }
  });
});

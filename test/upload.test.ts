/**
 * Deploy as static site (ADR 0086), step 1: the comparison, a folder and
 * Netlify as hosts, the upload by itself after a publish, the admin's calls,
 * the key kept out of a backup, and the command line.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerOnly } from '../src/site/accounts.ts';
import { main } from '../src/site/cli.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import {
  DEFAULT_UPLOAD_SETTINGS,
  folderHost,
  hashOf,
  hostName,
  netlifyHost,
  normalizeUploadSettings,
  planUpload,
  SENT_FILE,
  shownUploadSettings,
  type HostSettings,
  uploads,
} from '../src/site/upload.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-upload-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

let made = 0;
/** A small site, published: a home page and an about page. */
async function site(): Promise<{ store: Store; path: string }> {
  const path = join(dir, `site-${++made}.db`);
  const store = await Store.open(path);
  await store.setSite({ name: 'Atelier Ana', language: 'ro', url: 'https://atelier-ana.ro' });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.publish((await store.savePage({ slug: '', title: 'Acasă', blocks: [{ id: 'a', type: 'text', content: { text: 'Bun venit' } }] })).slug);
  await store.publish((await store.savePage({ slug: 'despre', title: 'Despre', blocks: [] })).slug);
  return { store, path };
}
const host = (patch: Partial<HostSettings>): HostSettings => ({ kind: 'folder', folder: '', token: '', siteId: '', siteName: '', address: '', label: '', branch: '', protocol: '', server: '', port: 0, user: '', pin: '', ...patch });

describe('the settings', () => {
  test('anything missing or wrong is the default, and the upload after each publish is on', () => {
    expect(normalizeUploadSettings(null)).toEqual(DEFAULT_UPLOAD_SETTINGS);
    expect(DEFAULT_UPLOAD_SETTINGS.auto).toBe(true);
    expect(normalizeUploadSettings({ reach: 'files', host: { kind: 'gopher' } }).host).toBeNull();
    const kept = normalizeUploadSettings({ reach: 'files', auto: false, host: { kind: 'netlify', token: ' t0k ', siteId: 'ab/../c', address: 'javascript:alert(1)', folder: '/tmp' } });
    expect(kept).toEqual({ reach: 'files', auto: false, host: host({ kind: 'netlify', token: 't0k', siteId: 'ab/c' }), storage: null });
    // An account and a project, an owner and a repository: one slash, nothing that climbs.
    expect(normalizeUploadSettings({ host: { kind: 'cloudflare', siteId: 'acc1/../../x/atelier' } }).host?.siteId).toBe('acc1/x');
    expect(normalizeUploadSettings({ host: { kind: 'github', siteId: 'ana/site', branch: '../gh-pages' } }).host).toMatchObject({ siteId: 'ana/site', branch: 'gh-pages' });
  });

  test('the key is shown back as ***, and the button carries the host\'s name or the one given', () => {
    const set = normalizeUploadSettings({ reach: 'files', host: { kind: 'netlify', token: 'secret' } });
    expect(shownUploadSettings(set).host?.token).toBe('***');
    expect(hostName(host({ kind: 'netlify' }))).toBe('Netlify');
    expect(hostName(host({ kind: 'cloudflare' }))).toBe('Cloudflare Pages');
    expect(hostName(host({ kind: 'github' }))).toBe('GitHub Pages');
    expect(hostName(host({ folder: '/srv/www/atelier-ana.ro' }))).toBe('atelier-ana.ro');
    expect(hostName(host({ folder: '/srv/www/site', label: 'Atelier' }))).toBe('Atelier');
  });
});

describe('only what changed', () => {
  test('new and changed files go first, the pages last, and the ones gone are removed', () => {
    const built = new Map<string, string | Uint8Array>([
      ['index.html', '<p>new</p>'],
      ['media/a.png', new Uint8Array([1, 2])],
      ['style.css', 'body{}'],
    ]);
    const plan = planUpload(built, { 'index.html': 'old', 'style.css': hashOf(new TextEncoder().encode('body{}')), 'gone/index.html': 'x' });
    expect(plan.changed).toEqual(['media/a.png', 'index.html']);
    expect(plan.removed).toEqual(['gone/index.html']);
    expect(plan.hashes['media/a.png']).toBe(hashOf(new Uint8Array([1, 2])));
  });
});

describe('a folder', () => {
  test('the first upload writes every file, the next only what changed, and removes what is gone', async () => {
    const { store } = await site();
    const folder = join(dir, `out-${made}`);
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, auto: true });
    const sender = uploads(store, { log: () => {} });
    const first = await sender.upload('Ana');
    expect(first.ok).toBe(true);
    expect(first.changed).toBe(first.files);
    expect(readFileSync(join(folder, 'despre/index.html'), 'utf8')).toContain('Despre');
    expect(existsSync(join(folder, SENT_FILE))).toBe(true);
    expect((await sender.status()).pending).toEqual({ changed: 0, removed: 0 });

    await store.publish((await store.savePage({ slug: 'contact', title: 'Contact', blocks: [] })).slug);
    await store.deletePage('despre');
    const waiting = (await sender.status()).pending;
    expect(waiting?.removed).toBe(2); // the page and its JSON
    expect(waiting?.changed).toBeGreaterThan(0);

    const second = await sender.upload('Ana');
    expect(second.ok).toBe(true);
    expect(second.changed).toBe(waiting?.changed ?? -1);
    expect(second.changed).toBeLessThan(second.files);
    expect(existsSync(join(folder, 'contact/index.html'))).toBe(true);
    expect(existsSync(join(folder, 'despre'))).toBe(false);
    const history = (await store.uploadHistory()) as { by: string; ok: boolean }[];
    expect(history.map((h) => h.by)).toEqual(['Ana', 'Ana']);
    await store.close();
  });

  test('a file the folder holds that Uhlaka did not put there stays', async () => {
    const { store } = await site();
    const folder = join(dir, `mine-${made}`);
    await folderHost(host({ folder })).test();
    writeFileSync(join(folder, 'mine.txt'), 'mine');
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder } });
    expect((await uploads(store, { log: () => {} }).upload()).ok).toBe(true);
    expect(readFileSync(join(folder, 'mine.txt'), 'utf8')).toBe('mine');
    await store.close();
  });

  test('a folder not given as a whole path is refused, and an address that climbs out of it', async () => {
    expect(folderHost(host({ folder: 'relative/site' })).test()).rejects.toThrow('whole path');
    const plan = planUpload(new Map([['../out.html', 'x']]), {});
    expect(folderHost(host({ folder: join(dir, 'climb') })).send(plan, () => {})).rejects.toThrow('not inside the folder');
  });

  test('a link that leads nowhere stops it, at the check, and nothing is written', async () => {
    const { store } = await site();
    const folder = join(dir, `broken-${made}`);
    await store.publish((await store.savePage({ slug: 'rau', title: 'Rău', blocks: [{ id: 'b', type: 'hero', content: { title: 'Rău', action: { label: 'Mergi', href: '/nu-exista/' } } }] })).slug);
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder } });
    const sender = uploads(store, { log: () => {} });
    const done = await sender.upload();
    expect(done.ok).toBe(false);
    expect(done.problem).toBe('check');
    expect(existsSync(folder)).toBe(false);
    expect((await sender.status()).blocked).toContain('/nu-exista/');
    await store.close();
  });
});

/** Netlify as far as Uhlaka speaks to it: a deploy that asks for the files it lacks. */
function fakeNetlify(options: { refuse?: boolean; has?: Set<string> } = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const has = options.has ?? new Set<string>();
  let listed: Record<string, string> = {};
  const fetcher = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const path = url.replace('https://api.netlify.com/api/v1', '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (options.refuse || new Headers(init.headers).get('authorization') !== 'Bearer good') return Response.json({ code: 401, message: 'Access Denied' }, { status: 401 });
    if (path === '/user') return Response.json({ email: 'ana@example.com' });
    if (path.startsWith('/sites?')) return Response.json([{ id: 's1', name: 'atelier-ana', ssl_url: 'https://atelier-ana.netlify.app' }]);
    if (method === 'POST' && path === '/sites') return Response.json({ id: 's2', name: body.name, ssl_url: `https://${body.name}.netlify.app` });
    if (path === '/sites/s1') return Response.json({ id: 's1' });
    if (method === 'POST' && path === '/sites/s1/deploys') {
      listed = body.files;
      return Response.json({ id: 'd1', required: [...new Set(Object.values(listed))].filter((h) => !has.has(h)) });
    }
    if (method === 'PUT' && path.startsWith('/deploys/d1/files/')) {
      has.add(hashOf(new Uint8Array(init.body as ArrayBuffer)));
      return Response.json({});
    }
    if (path === '/deploys/d1') return Response.json({ state: Object.values(listed).every((h) => has.has(h)) ? 'ready' : 'uploading', ssl_url: 'https://atelier-ana.netlify.app' });
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  return { fetcher, calls, has };
}

describe('Netlify', () => {
  test('every hash goes with the deploy, and only the files Netlify lacks are sent', async () => {
    const { store } = await site();
    const fake = fakeNetlify();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'netlify', token: 'good', siteId: 's1' } });
    const sender = uploads(store, { fetch: fake.fetcher, log: () => {} });
    const first = await sender.upload('Ana');
    expect(first).toMatchObject({ ok: true, host: 'Netlify', address: 'https://atelier-ana.netlify.app' });
    const firstPuts = fake.calls.filter((c) => c.method === 'PUT').length;
    expect(firstPuts).toBeGreaterThan(0);
    const deploy = fake.calls.find((c) => c.method === 'POST' && c.path === '/sites/s1/deploys')?.body as { files: Record<string, string> };
    expect(Object.keys(deploy.files)).toContain('/despre/index.html');

    // One page changed: the deploy still lists every file, and only that page goes.
    await store.publish((await store.savePage({ slug: 'despre', title: 'Despre noi', blocks: [] })).slug);
    fake.calls.length = 0;
    const second = await sender.upload('Ana');
    expect(second.ok).toBe(true);
    const puts = fake.calls.filter((c) => c.method === 'PUT').map((c) => c.path);
    expect(puts).toContain('/deploys/d1/files/despre/index.html');
    expect(puts.length).toBeLessThan(firstPuts);
    await store.close();
  });

  test('a refused key says so, and names where to make a new one', async () => {
    const fake = fakeNetlify({ refuse: true });
    const { store } = await site();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'netlify', token: 'bad', siteId: 's1' } });
    const done = await uploads(store, { fetch: fake.fetcher, log: () => {} }).upload();
    expect(done).toMatchObject({ ok: false, problem: 'key' });
    expect(netlifyHost(host({ kind: 'netlify', token: 'bad' }), fake.fetcher).test()).rejects.toThrow('Netlify refused the key');
    await store.close();
  });
});

describe('by itself, after a publish', () => {
  test('several quick publishings go as one upload, once the wait is over', async () => {
    const { store } = await site();
    const folder = join(dir, `auto-${made}`);
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, auto: true });
    const sender = uploads(store, { delayMs: 50, log: () => {} });
    const off = sender.listen();
    await store.publish((await store.savePage({ slug: 'unu', title: 'Unu', blocks: [] })).slug);
    await store.publish((await store.savePage({ slug: 'doi', title: 'Doi', blocks: [] })).slug);
    expect((await sender.status()).queued).not.toBeNull();
    await Bun.sleep(400);
    expect(existsSync(join(folder, 'doi/index.html'))).toBe(true);
    expect(((await store.uploadHistory()) as unknown[]).length).toBe(1);
    off();
    await store.close();
  });

  test('cancelled, the waiting upload does not go, and the clock leaves it until the next change', async () => {
    const { store } = await site();
    const folder = join(dir, `cancel-${made}`);
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, auto: true });
    const sender = uploads(store, { delayMs: 50, log: () => {} });
    expect((await sender.upload()).ok).toBe(true);
    const off = sender.listen();
    await store.publish((await store.savePage({ slug: 'patru', title: 'Patru', blocks: [] })).slug);
    await Bun.sleep(5);
    await sender.cancel();
    await sender.tick();
    await Bun.sleep(150);
    expect(existsSync(join(folder, 'patru/index.html'))).toBe(false);
    expect((await sender.status()).queued).toBeNull();
    await store.publish((await store.savePage({ slug: 'cinci', title: 'Cinci', blocks: [] })).slug);
    await Bun.sleep(300);
    expect(existsSync(join(folder, 'patru/index.html'))).toBe(true);
    off();
    await store.close();
  });

  test('turned off, a publish uploads nothing', async () => {
    const { store } = await site();
    const folder = join(dir, `manual-${made}`);
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, auto: false });
    const sender = uploads(store, { delayMs: 20, log: () => {} });
    const off = sender.listen();
    await store.publish((await store.savePage({ slug: 'trei', title: 'Trei', blocks: [] })).slug);
    await Bun.sleep(120);
    expect(existsSync(folder)).toBe(false);
    expect((await sender.status()).pending?.changed).toBeGreaterThan(0);
    off();
    await store.close();
  });
});

describe('the admin', () => {
  test('the host is the owner\'s, the status and the button whoever publishes', () => {
    expect(ownerOnly('GET', '/api/upload')).toBe(true);
    expect(ownerOnly('PUT', '/api/upload')).toBe(true);
    expect(ownerOnly('POST', '/api/upload/test')).toBe(true);
    expect(ownerOnly('POST', '/api/upload/sites')).toBe(true);
    expect(ownerOnly('POST', '/api/upload/storage-test')).toBe(true);
    expect(ownerOnly('GET', '/api/upload/status')).toBe(false);
    expect(ownerOnly('POST', '/api/upload/now')).toBe(false);
    expect(ownerOnly('POST', '/api/upload/cancel')).toBe(false);
  });

  test('the kind of site is kept: the admin changes only the host', async () => {
    const { store } = await site();
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const put = async (settings: unknown) =>
      (await editor.fetch(new Request('http://127.0.0.1:4321/api/upload', { method: 'PUT', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify({ settings }) })).then((r) => r.json())) as Record<string, any>;
    try {
      // A dynamic site stays dynamic, and a static one static (ADR 0087 d5).
      expect((await put({ reach: 'files', host: null })).settings.reach).toBe('served');
      await store.setUploadSettings({ reach: 'files', host: null });
      expect((await put({ reach: 'served', host: null })).status).toMatchObject({ reach: 'files', host: null });
    } finally {
      editor.stop();
      await store.close();
    }
  });

  test('settings saved with *** keep the key, the sites are listed, and the key is in no backup', async () => {
    const { store } = await site();
    await store.setUploadSettings({ reach: 'files', host: null });
    const fake = fakeNetlify();
    const editor = await startEditor(store, { listen: false, uploadFetch: fake.fetcher, log: () => {} });
    const call = async (path: string, method = 'GET', body?: unknown) =>
      (await editor.fetch(
        new Request(`http://127.0.0.1:4321${path}`, {
          method,
          headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        }),
      ).then((r) => r.json())) as Record<string, any>;
    try {
      const settings = { reach: 'files', auto: true, host: { kind: 'netlify', token: 'good', siteId: '', siteName: '', address: '', folder: '', label: '' } };
      expect((await call('/api/upload/test', 'POST', { settings })).test).toEqual({ ok: true, problem: '', error: '', who: 'ana@example.com' });
      expect((await call('/api/upload/sites', 'POST', { settings })).sites).toEqual([{ id: 's1', name: 'atelier-ana', address: 'https://atelier-ana.netlify.app' }]);
      const made = await call('/api/upload/sites', 'POST', { settings, create: true });
      expect(made.made.name).toBe('atelier-ana');
      const saved = await call('/api/upload', 'PUT', { settings: { ...settings, host: { ...settings.host, siteId: 's1' } } });
      expect(saved.settings.host.token).toBe('***');
      await call('/api/upload', 'PUT', { settings: saved.settings });
      expect(normalizeUploadSettings(await store.uploadSettings()).host?.token).toBe('good');
      expect((await call('/api/upload/status')).host).toEqual({ kind: 'netlify', name: 'Netlify' });
      await call('/api/upload/now', 'POST');
      for (let i = 0; i < 50 && (await call('/api/upload/status')).running; i++) await Bun.sleep(20);
      expect((await call('/api/upload/status')).last).toMatchObject({ ok: true, address: 'https://atelier-ana.netlify.app' });
      const rows: string[] = [];
      for await (const { table, row } of store.backupRows()) if (table === 'meta') rows.push(JSON.stringify(row));
      expect(rows.some((r) => r.includes('upload'))).toBe(false);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

test('uhlaka init makes a dynamic site, or the kind --mode says', async () => {
  const ask = join(dir, 'init-ask.db');
  const files = join(dir, 'init-files.db');
  await main(['init', ask, '--if-new']);
  await main(['init', files, '--mode=files']);
  await expect(main(['init', join(dir, 'init-bad.db'), '--mode=ftp'])).rejects.toThrow('--mode');
  for (const [path, want] of [[ask, { reach: 'served' }], [files, { reach: 'files' }]] as const) {
    const store = await Store.open(path);
    expect(normalizeUploadSettings(await store.uploadSettings())).toMatchObject(want);
    await store.close();
  }
});

test('uhlaka upload sends the site to the host set', async () => {
  const { store, path } = await site();
  const folder = join(dir, `cli-${made}`);
  await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder } });
  await store.close();
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: string) => lines.push(line);
  try {
    await main(['upload', path]);
  } finally {
    console.log = log;
  }
  expect(lines.at(-1)).toContain('Uploaded:');
  expect(existsSync(join(folder, 'index.html'))).toBe(true);
});

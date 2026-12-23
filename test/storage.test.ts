/**
 * Deploy as static site, step 6 (ADR 0086 d9): the files in a storage of their
 * own when the host is too small, and the host's limits measured by the check
 * before uploading.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import {
  type FileStorage,
  type Host,
  normalizeStorage,
  normalizeUploadSettings,
  overLimits,
  partForStorage,
  s3Storage,
  shownUploadSettings,
  type StorageSettings,
  STORAGE_PREFIX,
  storedAddress,
  trialAddress,
  uploads,
} from '../src/site/upload.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-storage-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
const STORAGE: StorageSettings = { on: true, endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'files', region: 'auto', accessKeyId: 'id', secretAccessKey: 'secret', prefix: 'media/', publicUrl: 'https://media.atelier-ana.ro' };

let made = 0;
/** A published site whose home page shows a picture from the library. */
async function site(): Promise<{ store: Store; image: string }> {
  const store = await Store.open(join(dir, `site-${++made}.db`));
  await store.setSite({ name: 'Atelier Ana', language: 'ro', url: 'https://atelier-ana.ro' });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  const image = await store.addMedia(PNG, 'pixel.png');
  await store.publish((await store.savePage({ slug: '', title: 'Acasă', blocks: [{ id: 'i', type: 'image', content: { image: { src: image.path, alt: 'Un punct' } } }] })).slug);
  return { store, image: image.path };
}

/** A storage in memory, as the upload sees one. */
function memory(): FileStorage & { held: Map<string, Uint8Array>; puts: string[] } {
  const held = new Map<string, Uint8Array>();
  const puts: string[] = [];
  return {
    held,
    puts,
    test: async () => 'https://media.atelier-ana.ro',
    keys: async () => new Set(held.keys()),
    put: async (key, bytes) => {
      puts.push(key);
      held.set(key, bytes);
    },
    remove: async (key) => {
      held.delete(key);
    },
  };
}

describe('the settings', () => {
  test('a bucket makes a storage; it is off until turned on, and its secret is shown as ***', () => {
    expect(normalizeStorage(null)).toBeNull();
    expect(normalizeStorage({ bucket: '' })).toBeNull();
    const kept = normalizeStorage({ bucket: ' files ', prefix: '/../site', publicUrl: 'https://media.example.com/', endpoint: 'javascript:alert(1)', secretAccessKey: 's' });
    expect(kept).toEqual({ on: false, endpoint: '', bucket: 'files', region: 'auto', accessKeyId: '', secretAccessKey: 's', prefix: 'site/', publicUrl: 'https://media.example.com', privateBucket: '' });
    expect(normalizeStorage({ bucket: 'b', publicUrl: 'media.example.com' })?.publicUrl).toBe('');
    expect(normalizeStorage({ bucket: 'b' })?.prefix).toBe(STORAGE_PREFIX);
    expect(normalizeUploadSettings({}).storage).toBeNull();
    const shown = shownUploadSettings(normalizeUploadSettings({ reach: 'files', storage: { ...STORAGE } }));
    expect(shown.storage?.secretAccessKey).toBe('***');
    expect(shown.storage?.on).toBe(true);
  });

  test('Cloudflare\'s r2.dev address is for trying, and said', () => {
    expect(trialAddress('https://pub-abc.r2.dev')).toBe(true);
    expect(trialAddress('https://media.atelier-ana.ro')).toBe(false);
    expect(trialAddress('not an address')).toBe(false);
    expect(storedAddress(STORAGE, 'media/a b.png')).toBe('https://media.atelier-ana.ro/media/a%20b.png');
  });
});

describe('the site parted', () => {
  test('the library\'s files go to the storage, and every address of one points there', () => {
    const name = `${'a'.repeat(32)}.png`;
    const small = `${'a'.repeat(32)}-640.webp`;
    const built = new Map<string, string | Uint8Array>([
      ['index.html', `<img src="/media/${name}" srcset="/media/${small} 640w, /media/${name} 1200w"><a href="/media/missing.pdf">x</a>`],
      ['sitemap.xml', `<image:loc>https://atelier-ana.ro/media/${name}</image:loc>`],
      ['index.json', JSON.stringify({ image: `/media/${name}` })],
      ['assets/site.css', `body{background:url(/media/${name})}`],
      [`media/${name}`, PNG],
      [`media/${small}`, PNG],
    ]);
    const { host, stored } = partForStorage(built, STORAGE, 'https://atelier-ana.ro/');
    expect([...stored.keys()].sort()).toEqual([`media/${small}`, `media/${name}`].sort());
    expect([...host.keys()].some((p) => p.startsWith('media/'))).toBe(false);
    const at = `https://media.atelier-ana.ro/media/${name}`;
    expect(host.get('index.html')).toBe(`<img src="${at}" srcset="https://media.atelier-ana.ro/media/${small} 640w, ${at} 1200w"><a href="/media/missing.pdf">x</a>`);
    expect(host.get('sitemap.xml')).toBe(`<image:loc>${at}</image:loc>`);
    expect(JSON.parse(String(host.get('index.json'))).image).toBe(at);
    expect(host.get('assets/site.css')).toBe(`body{background:url(${at})}`);
  });

  test('a site with no file of the library is left as it is', () => {
    const built = new Map<string, string | Uint8Array>([['index.html', '<p>/media/ is a word here</p>']]);
    expect(partForStorage(built, STORAGE).host.get('index.html')).toBe('<p>/media/ is a word here</p>');
  });
});

describe('the host\'s limits, in the check before uploading', () => {
  test('a file too large, too many files, a site too large', () => {
    const big = new Uint8Array(26 * 1024 * 1024);
    expect(overLimits(new Map([['media/film.mp4', big]]), 'cloudflare')).toEqual(['media/film.mp4 is 26 MB, larger than the 25 MB Cloudflare Pages takes in one file']);
    expect(overLimits(new Map([['media/film.mp4', big]]), 'github')).toEqual([]);
    expect(overLimits(new Map([['media/film.mp4', big]]), 'netlify')).toEqual([]);
    const many = new Map<string, string>(Array.from({ length: 20_001 }, (_, i) => [`p/${i}.html`, '']));
    expect(overLimits(many, 'cloudflare')).toEqual(['the site has 20001 files, more than the 20,000 Cloudflare Pages takes']);
    const large = new Map<string, Uint8Array>(Array.from({ length: 11 }, (_, i) => [`media/${i}.mp4`, new Uint8Array(99 * 1024 * 1024)]));
    expect(overLimits(large, 'github')).toEqual(['the site is 1.1 GB, more than the 1.0 GB GitHub Pages serves']);
  });

  test('a site over the limit stops at the check, nothing is sent, and the storage is offered', async () => {
    const { store } = await site();
    const bytes = new Uint8Array(26 * 1024 * 1024);
    bytes.set(new TextEncoder().encode('\0\0\0\x18ftypisom'));
    const film = await store.addMedia(bytes, 'film.mp4');
    await store.publish((await store.savePage({ slug: 'film', title: 'Film', blocks: [{ id: 'v', type: 'video', content: { video: { src: film.path } } }] })).slug);
    let sent = 0;
    const host = (): Host => ({ test: async () => '', holds: async () => null, send: async (plan) => ((sent += plan.changed.length), { address: 'https://atelier-ana.pages.dev' }) });
    const storage = memory();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'cloudflare', token: 't', siteId: 'acc/atelier' } });
    const sender = uploads(store, { host, storage: () => storage, log: () => {} });
    const status = await sender.status();
    expect(status.over).toBe(true);
    expect(status.pending).toBeNull();
    expect(status.blocked).toContain('larger than the 25 MB Cloudflare Pages takes in one file');
    const stopped = await sender.upload('Ana');
    expect(stopped).toMatchObject({ ok: false, problem: 'limit', files: 0 });
    expect(sent).toBe(0);

    // With the files in their own storage, the pages fit.
    await store.setUploadSettings({ reach: 'files', host: { kind: 'cloudflare', token: 't', siteId: 'acc/atelier' }, storage: { ...STORAGE } });
    expect((await sender.status()).over).toBe(false);
    const done = await sender.upload('Ana');
    expect(done.ok).toBe(true);
    expect([...storage.held.keys()]).toContain(`media/${film.path.slice('/media/'.length)}`);
    await store.close();
  });
});

describe('an upload with the files in their own storage', () => {
  test('the files go to the storage first, only once, and one no page uses is removed after', async () => {
    const { store, image } = await site();
    const folder = join(dir, `out-${made}`);
    const storage = memory();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, storage: { ...STORAGE } });
    const sender = uploads(store, { storage: () => storage, log: () => {} });
    expect((await sender.status()).pending?.changed).toBeGreaterThan(1);
    const first = await sender.upload('Ana');
    expect(first.ok).toBe(true);
    const key = `media/${image.slice('/media/'.length)}`;
    expect(storage.puts).toEqual([key]);
    expect(storage.held.get(key)).toEqual(PNG);
    expect(existsSync(join(folder, 'media'))).toBe(false);
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toContain(`https://media.atelier-ana.ro/${key}`);
    expect((await sender.status()).pending).toEqual({ changed: 0, removed: 0 });

    // Nothing changed: nothing is sent, to the storage either.
    const again = await sender.upload('Ana');
    expect(again).toMatchObject({ ok: true, changed: 0, removed: 0 });
    expect(storage.puts).toHaveLength(1);

    // The picture taken off the page: it leaves the storage after the upload that stops using it.
    await store.publish((await store.savePage({ slug: '', title: 'Acasă', blocks: [] })).slug);
    expect((await sender.status()).pending?.removed).toBeGreaterThanOrEqual(1);
    const third = await sender.upload('Ana');
    expect(third.ok).toBe(true);
    expect(storage.held.size).toBe(0);
    await store.close();
  });

  test('turned on with no public address, it says what is missing', async () => {
    const { store } = await site();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder: join(dir, `none-${made}`) }, storage: { ...STORAGE, publicUrl: '' } });
    const sender = uploads(store, { storage: () => memory(), log: () => {} });
    expect((await sender.status()).blocked).toContain('public address');
    expect(await sender.upload()).toMatchObject({ ok: false, problem: 'storage' });
    await store.close();
  });

  test('turned off, the files stay with the host', async () => {
    const { store } = await site();
    const folder = join(dir, `off-${made}`);
    const storage = memory();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder }, storage: { ...STORAGE, on: false } });
    const done = await uploads(store, { storage: () => storage, log: () => {} }).upload();
    expect(done.ok).toBe(true);
    expect(storage.puts).toHaveLength(0);
    expect(readdirSync(join(folder, 'media')).length).toBe(1);
    await store.close();
  });
});

/** An S3 storage, as small as Bun's client needs it, and its public address. */
function fakeS3(options: { public?: boolean } = {}) {
  const objects = new Map<string, Uint8Array>();
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/public/')) {
        const found = objects.get(decodeURIComponent(url.pathname.slice('/public/'.length)));
        return options.public === false || !found ? new Response('Not found', { status: 404 }) : new Response(found as BodyInit);
      }
      if (!url.pathname.startsWith('/files')) return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 });
      const key = decodeURIComponent(url.pathname.replace(/^\/files\/?/, ''));
      if (request.method === 'PUT') {
        objects.set(key, new Uint8Array(await request.arrayBuffer()));
        return new Response('', { headers: { etag: '"x"' } });
      }
      if (request.method === 'DELETE') {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      if (request.method === 'GET' && !key) {
        const prefix = url.searchParams.get('prefix') ?? '';
        const items = [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k)?.length}</Size></Contents>`);
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>files</Name><Prefix>${prefix}</Prefix><KeyCount>${items.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${items.join('')}</ListBucketResult>`, { headers: { 'content-type': 'application/xml' } });
      }
      return new Response('', { status: 400 });
    },
  });
  const settings: StorageSettings = { ...STORAGE, endpoint: `http://127.0.0.1:${server.port}`, publicUrl: `http://127.0.0.1:${server.port}/public` };
  return { server, objects, settings };
}

describe('an S3 storage', () => {
  test('Test writes a file, reads it back from the public address, and removes it', async () => {
    const s3 = fakeS3();
    try {
      expect(await s3Storage(s3.settings).test()).toBe(s3.settings.publicUrl);
      expect(s3.objects.size).toBe(0);
      const at = s3Storage(s3.settings);
      await at.put(`media/${'b'.repeat(32)}.png`, PNG);
      await at.put('media/not-ours.txt', PNG);
      expect([...(await at.keys())]).toEqual([`media/${'b'.repeat(32)}.png`]);
      await at.remove(`media/${'b'.repeat(32)}.png`);
      expect([...(await at.keys())]).toEqual([]);
    } finally {
      s3.server.stop(true);
    }
  });

  test('a bucket that is not public at the address is found before a page points to it', async () => {
    const s3 = fakeS3({ public: false });
    try {
      await expect(s3Storage(s3.settings).test()).rejects.toThrow('the bucket is not public at that address');
      expect(s3.objects.size).toBe(0);
      await expect(s3Storage({ ...s3.settings, publicUrl: '' }).test()).rejects.toThrow('give the public address');
      await expect(s3Storage({ ...s3.settings, bucket: 'other' }).test()).rejects.toThrow('may not write');
      const wrong = { ...s3.settings, publicUrl: `http://127.0.0.1:${s3.server.port}/elsewhere` };
      const answering = async () => new Response('something else');
      await expect(s3Storage(wrong, answering).test()).rejects.toThrow('the public address is not this bucket');
      await expect(s3Storage(wrong, async () => Promise.reject(new Error('refused'))).test()).rejects.toThrow('cannot be reached');
    } finally {
      s3.server.stop(true);
    }
  });

  test('the admin tests it, keeps its secret given back as ***, and only the owner may', async () => {
    const s3 = fakeS3();
    const { store } = await site();
    await store.setUploadSettings({ reach: 'files', host: { kind: 'folder', folder: join(dir, `admin-${made}`) } });
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (path: string, method = 'GET', body?: unknown) =>
      (await editor
        .fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }))
        .then((r) => r.json())) as Record<string, any>;
    try {
      const shown = await call('/api/upload');
      const settings = { ...shown.settings, storage: { ...s3.settings } };
      expect((await call('/api/upload/storage-test', 'POST', { settings })).test).toEqual({ ok: true, problem: '', error: '', who: s3.settings.publicUrl });
      expect((await call('/api/upload/storage-test', 'POST', { settings: { ...settings, storage: null } })).test.ok).toBe(false);
      const saved = await call('/api/upload', 'PUT', { settings });
      expect(saved.settings.storage.secretAccessKey).toBe('***');
      await call('/api/upload', 'PUT', { settings: saved.settings });
      expect(normalizeUploadSettings(await store.uploadSettings()).storage?.secretAccessKey).toBe('secret');
      // Given to another key, the secret is not carried over.
      await call('/api/upload', 'PUT', { settings: { ...saved.settings, storage: { ...saved.settings.storage, accessKeyId: 'other' } } });
      expect(normalizeUploadSettings(await store.uploadSettings()).storage?.secretAccessKey).toBe('');
      // The upload sends the picture to the storage, and the folder gets the pages.
      await call('/api/upload', 'PUT', { settings });
      await call('/api/upload/now', 'POST');
      for (let i = 0; i < 100 && (await call('/api/upload/status')).running; i++) await Bun.sleep(20);
      expect((await call('/api/upload/status')).last).toMatchObject({ ok: true });
      expect([...s3.objects.keys()].filter((k) => k.endsWith('.png'))).toHaveLength(1);
    } finally {
      editor.stop();
      s3.server.stop(true);
      await store.close();
    }
  });
});


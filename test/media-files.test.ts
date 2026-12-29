/**
 * The library's files out of the database (ADR 0100): where they are kept,
 * the step that moves an older site's files out, backups that still carry
 * them, the move to an S3 storage and back, and the point of a picture that
 * stays in sight.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanFocus, pictureAttrs } from '../src/core/index.ts';
import { ownerOnly } from '../src/site/accounts.ts';
import { publishedSite, picturesFrom } from '../src/site/export.ts';
import { SiteBuilder } from '../src/site/built.ts';
import { diskFiles, type MediaFiles, mediaFolder, memoryFiles, s3Files } from '../src/site/media-files.ts';
import { SCHEMA_VERSION } from '../src/site/migrations.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';
import { solidPng } from './fixtures/pictures.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-media-files-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

/** Where the database says a file is, on disk. */
const onDisk = (folder: string, name: string): string => join(folder, name.slice(0, 2), name);

describe('where the files are kept (d1)', () => {
  test('beside a site that is a file, named after it; under media for a database on a server; or where UHLAKA_MEDIA says', () => {
    expect(mediaFolder('/srv/a/site.db', '')).toBe('/srv/a/site-media');
    expect(mediaFolder('sqlite:///srv/a/shop.sqlite', '')).toBe('/srv/a/shop-media');
    expect(mediaFolder('postgres://u:p@db:5432/uhlaka', '')).toEndWith('/media/postgres-uhlaka');
    expect(mediaFolder('mysql://u:p@db/site_two?ssl=1', '')).toEndWith('/media/mysql-site_two');
    expect(mediaFolder('/srv/a/site.db', '/var/files')).toBe('/var/files');
  });

  test('a file goes to the folder, its row keeps no bytes, and it is read back as it is sent', async () => {
    const site = join(dir, 'kept.db');
    const store = await Store.open(site);
    try {
      const picture = await store.addMedia(solidPng(1200, 600), 'wide.png');
      const pdf = await store.addMedia(PDF, 'menu.pdf');
      const folder = join(dir, 'kept-media');
      expect(store.mediaPlace()).toEqual({ kind: 'disk', where: folder, folder, shop: folder });
      for (const name of [picture.name, pdf.name, `${picture.name.split('.')[0]}-480.webp`, `${picture.name.split('.')[0]}-960.webp`]) expect(existsSync(onDisk(folder, name))).toBe(true);
      // A document is read through the library of documents (ADR 0169), by its title.
      const blob = await store.mediaFile(pdf.name);
      expect(blob?.label).toBe('menu');
      expect(blob?.bytes).toEqual(PDF);
      // Nothing of the file is in the database.
      expect(statSync(site).size).toBeLessThan(200_000);
      // A file lost from the folder is a file the site does not have, not a broken answer.
      await rm(onDisk(folder, pdf.name));
      expect(await store.mediaFile(pdf.name)).toBeNull();
    } finally {
      await store.close();
    }
  });

  test('a file is written whole under another name first, and only names the library gives are read or written', async () => {
    const files = diskFiles(join(dir, 'names'));
    await expect(files.write('../escape.png', new Uint8Array([1]))).rejects.toThrow('not a name of the library');
    expect(await files.read('../../etc/passwd')).toBeNull();
    const name = `${'a'.repeat(32)}.png`;
    await files.write(name, new Uint8Array([1, 2, 3]));
    expect([...(await files.names())]).toEqual([name]);
    await files.remove(name);
    expect((await files.names()).size).toBe(0);
  });
});

describe('an older site, brought forward (schema version 3)', () => {
  test('its files leave the database for the folder, and the column goes', async () => {
    const site = join(dir, 'old.db');
    const folder = join(dir, 'old-media');
    let name = '';
    {
      // A site as an older program left it: the bytes in the rows, nothing in the folder, at version 2.
      const store = await Store.open(site);
      await store.setSite({ name: 'Old' });
      const picture = await store.addMedia(solidPng(1000, 500), 'old.png');
      name = picture.name;
      await store.rawForTests('ALTER TABLE media ADD COLUMN bytes BLOB');
      await store.rawForTests('ALTER TABLE media_variants ADD COLUMN bytes BLOB');
      for (const one of [name, ...(await store.media())[0]!.variants.map((w) => `${name.split('.')[0]}-${w}.webp`)]) {
        const bytes = (await store.mediaFile(one))?.bytes;
        await store.rawForTests(`UPDATE ${one.includes('-') ? 'media_variants' : 'media'} SET bytes = ? WHERE name = ?`, [bytes, one]);
      }
      await store.rawForTests("UPDATE meta SET value = '2' WHERE key = 'schema'");
      await store.close();
      await rm(folder, { recursive: true });
    }
    const lines: string[] = [];
    let backedUp = false;
    const store = await Store.open(site, { log: (line) => lines.push(line), beforeMigrating: async () => void (backedUp = true) });
    try {
      expect(backedUp).toBe(true);
      expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
      expect(lines.join('\n')).toContain('schema version 3');
      expect(existsSync(onDisk(folder, name))).toBe(true);
      expect((await store.mediaFile(name))?.bytes).toEqual(solidPng(1000, 500));
      expect((await store.media())[0]).toMatchObject({ name, variants: [480, 960] });
      // Run again, the step finds nothing left to move.
      expect(await store.moveMediaOut()).toBe(0);
    } finally {
      await store.close();
    }
  });
});

describe('backups carry the files as before (d6)', () => {
  test("a backup holds each file as its row's bytes; put back, the files return and the ones it does not name go", async () => {
    const one = await Store.open(join(dir, 'one.db'));
    const two = await Store.open(join(dir, 'two.db'));
    try {
      const picture = await one.addMedia(solidPng(600, 300, 3), 'kept.png');
      const rows: { table: string; row: Record<string, unknown> }[] = [];
      for await (const row of one.backupRows()) rows.push(row);
      const media = rows.find((r) => r.table === 'media' && r.row.name === picture.name);
      expect(media?.row.bytes).toEqual(solidPng(600, 300, 3));
      expect(rows.find((r) => r.table === 'media_variants')?.row.bytes).toBeInstanceOf(Uint8Array);

      const stray = await two.addMedia(PDF, 'not in the backup.pdf');
      await two.restoreRows(
        (async function* () {
          yield* rows;
        })(),
      );
      expect((await two.mediaFile(picture.name))?.bytes).toEqual(solidPng(600, 300, 3));
      expect(existsSync(onDisk(join(dir, 'two-media'), stray.name))).toBe(false);
      expect((await two.media()).map((m) => m.name)).toEqual([picture.name]);
    } finally {
      await one.close();
      await two.close();
    }
  });
});

/** A storage that keeps its files in memory, and says it is S3. */
const fakeS3 = (): MediaFiles => ({ ...memoryFiles(), kind: 's3', where: 'files/media/' });
const STORAGE = { on: false, endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'files', region: 'auto', accessKeyId: 'id', secretAccessKey: 'secret', prefix: 'media/', publicUrl: 'https://media.atelier.example' };

describe('an S3 storage (d2)', () => {
  test('every file moves there and back, and the pages point their pictures at its public address', async () => {
    const store = await Store.open(join(dir, 's3.db'));
    try {
      await store.setSiteStyle(plain);
      await store.publishSiteStyle();
      await store.setSite({ name: 'Atelier', url: 'https://atelier.example' });
      const picture = await store.addMedia(solidPng(1000, 500, 5), 'hero.png');
      const pdf = await store.addMedia(PDF, 'menu.pdf');
      await store.savePage({
        slug: '',
        title: 'Home',
        blocks: [
          { id: 'b_1', type: 'image', content: { image: { src: picture.path, alt: 'Hero' }, caption: '' } },
          { id: 'b_2', type: 'files', content: { items: [{ file: { src: pdf.path, label: 'Menu' } }] } },
        ],
      });
      await store.publish('');

      const bucket = fakeS3();
      const steps: number[] = [];
      // The document stays on the server, where files sold are kept (ADR 0169 d6): three files move.
      expect(await store.moveMedia(bucket, STORAGE, (done) => steps.push(done))).toBe(3);
      expect(steps.at(-1)).toBe(3);
      expect(store.mediaPlace().kind).toBe('s3');
      expect(await store.mediaStorage()).toMatchObject({ on: true, bucket: 'files' });
      expect((await bucket.names()).size).toBe(3);
      expect([...(await store.localFiles().names())]).toEqual([pdf.name]);

      const home = String((await publishedSite(store, true)).get('index.html'));
      const hash = picture.name.split('.')[0];
      expect(home).toContain(`src="https://media.atelier.example/media/${picture.name}"`);
      expect(home).toContain(`https://media.atelier.example/media/${hash}-480.webp 480w`);
      // A document stays at the site's own address, which reads it from the storage.
      expect(home).toContain(`href="${pdf.path}"`);
      expect((await store.mediaFile(pdf.name))?.bytes).toEqual(PDF);
      // The site the server keeps, drawn a file at a time, says the same (ADR 0099).
      const built = new SiteBuilder(store, { freshMs: 0 });
      const served = async () => new TextDecoder().decode((await built.file('index.html'))?.body);
      expect(await served()).toContain(`src="https://media.atelier.example/media/${picture.name}"`);

      // Another bucket while the files are in this one would leave them behind.
      await expect(store.setMediaStorage({ ...STORAGE, bucket: 'other' })).rejects.toThrow('move them back to the server first');

      expect(await store.moveMedia(store.localFiles(), null)).toBe(3);
      expect(store.mediaPlace().kind).toBe('disk');
      expect(await store.mediaStorage()).toMatchObject({ on: false, bucket: 'files' });
      // Back on the server, the storage may be changed freely.
      await store.setMediaStorage({ ...STORAGE, bucket: 'other' });
      expect(await store.mediaStorage()).toMatchObject({ on: false, bucket: 'other' });
      expect((await bucket.names()).size).toBe(0);
      expect(String((await publishedSite(store, true)).get('index.html'))).toContain(`src="${picture.path}"`);
      expect(await served()).toContain(`src="${picture.path}"`);
    } finally {
      await store.close();
    }
  });

  test("only addresses of the library are pointed elsewhere, with or without the site's own address", () => {
    const name = `${'b'.repeat(32)}.jpg`;
    const files = new Map<string, string | Uint8Array>([
      ['index.html', `<img src="/media/${name}"><a href="/media/${'c'.repeat(32)}.pdf">x</a><a href="/media/other.png">y</a>`],
      ['feed.xml', `<enclosure url="https://atelier.example/media/${name}"/>`],
      [`media/${name}`, new Uint8Array([1])],
    ]);
    const moved = picturesFrom(files, (n) => `https://cdn.example/${n}`, 'https://atelier.example/');
    expect(moved.get('index.html')).toBe(`<img src="https://cdn.example/${name}"><a href="/media/${'c'.repeat(32)}.pdf">x</a><a href="/media/other.png">y</a>`);
    expect(moved.get('feed.xml')).toBe(`<enclosure url="https://cdn.example/${name}"/>`);
    expect(moved.get(`media/${name}`)).toEqual(new Uint8Array([1]));
  });

  test("the calls are the owner's, and the secret is never shown back", async () => {
    expect(ownerOnly('GET', '/api/media/storage')).toBe(true);
    expect(ownerOnly('POST', '/api/media/storage/move')).toBe(true);
    const store = await Store.open(join(dir, 'calls.db'));
    const editor = await startEditor(store, { listen: false });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(
        new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      );
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      expect((await call('GET', '/api/media/storage')).data).toMatchObject({ place: { kind: 'disk' }, storage: null, moving: null });
      expect((await call('POST', '/api/media/storage/move', { to: 's3' })).status).toBe(400);
      const saved = await call('PUT', '/api/media/storage', { storage: { ...STORAGE, publicUrl: 'https://pub-1.r2.dev' } });
      expect(saved.data.storage).toMatchObject({ bucket: 'files', secretAccessKey: '***', on: false });
      expect(saved.data.trial).toBe(true);
      // Sent back as `***`, the secret kept is the one that stays.
      await call('PUT', '/api/media/storage', { storage: { ...STORAGE, secretAccessKey: '***' } });
      expect((await store.mediaStorage())?.secretAccessKey).toBe('secret');
      expect((await call('POST', '/api/media/storage/move', { to: 'disk' })).data.error).toBe('the files are kept there already');
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('the point that stays in sight (d4)', () => {
  test('is two whole numbers from 0 to 100, set from the details of a picture, and drawn as object-position', async () => {
    expect(cleanFocus({ x: 12.4, y: 99.6 })).toEqual({ x: 12, y: 100 });
    expect(cleanFocus({ x: -1, y: 5 })).toBeNull();
    expect(cleanFocus({ x: '5', y: 5 })).toBeNull();
    expect(cleanFocus(null)).toBeNull();
    const name = `${'d'.repeat(32)}.png`;
    const sizes = { [name]: { width: 800, height: 400, variants: [], focus: { x: 20, y: 80 } } };
    expect(pictureAttrs({ sizes, widths: {} }, `/media/${name}`, '64rem', 'card')).toEqual({ width: 800, height: 400, style: 'object-position:20% 80%' });

    const store = await Store.open(':memory:');
    const editor = await startEditor(store, { listen: false });
    const put = async (target: string, body: unknown) => {
      const response = await editor.fetch(
        new Request(`http://127.0.0.1:4321/api/media?name=${target}`, { method: 'PUT', headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      );
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      const picture = await store.addMedia(solidPng(40, 20));
      const pdf = await store.addMedia(PDF);
      expect((await put(picture.name, { focus: { x: 25, y: 75 } })).data.item.focus).toEqual({ x: 25, y: 75 });
      expect((await store.mediaSizes())[picture.name]?.focus).toEqual({ x: 25, y: 75 });
      expect((await put(picture.name, { focus: { x: 140, y: 0 } })).data.error).toContain('two numbers from 0 to 100');
      expect((await put(pdf.name, { focus: { x: 10, y: 10 } })).data.error).toBe('only a picture has a point that stays in sight');
      // The middle is no point at all.
      expect((await put(picture.name, { focus: { x: 50, y: 50 } })).data.item.focus).toBeUndefined();
      await put(picture.name, { focus: { x: 1, y: 2 } });
      expect((await put(picture.name, { focus: null })).data.item.focus).toBeUndefined();
      await store.setMediaFocus(picture.name, { x: 9, y: 9 });
      await store.deleteMedia(picture.name);
      expect((await store.mediaSizes())[picture.name]).toBeUndefined();
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

/** An S3 storage on this computer, as Bun's client and the public address need it: keys under `/files/`, read at `/public/`. */
function bucketServer() {
  const objects = new Map<string, Uint8Array>();
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/public/')) {
        const found = objects.get(decodeURIComponent(url.pathname.slice('/public/'.length)));
        return found ? new Response(found as BodyInit) : new Response('Not found', { status: 404 });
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
      const found = objects.get(key);
      if (!found) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
      if (request.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(found.length), etag: '"x"' } });
      const range = /^bytes=(\d+)-(\d+)?$/.exec(request.headers.get('range') ?? '');
      if (range) return new Response(found.slice(Number(range[1]), range[2] ? Number(range[2]) + 1 : found.length) as BodyInit, { status: 206, headers: { etag: '"x"' } });
      return new Response(found as BodyInit, { headers: { etag: '"x"' } });
    },
  });
  const settings = { ...STORAGE, endpoint: `http://127.0.0.1:${server.port}`, publicUrl: `http://127.0.0.1:${server.port}/public` };
  return { server, objects, settings };
}

describe('an S3 storage reached over the network (d2)', () => {
  test('the files are written at the folder of the bucket, listed, read and removed; other keys stay', async () => {
    const s3 = bucketServer();
    try {
      const files = s3Files(s3.settings);
      expect(files.kind).toBe('s3');
      expect(files.where).toBe('files/media/');
      const name = `${'a'.repeat(32)}.pdf`;
      await files.write(name, PDF);
      s3.objects.set('media/not-ours.txt', PDF);
      expect([...s3.objects.keys()]).toContain(`media/${name}`);
      expect([...(await files.names())]).toEqual([name]);
      expect(new Uint8Array(await ((await files.read(name)) as Blob).arrayBuffer())).toEqual(PDF);
      expect(await files.read(`${'b'.repeat(32)}.pdf`)).toBeNull();
      expect(await files.read('../secret')).toBeNull();
      await expect(files.write('../secret', PDF)).rejects.toThrow('not a name of the library');
      await files.remove(name);
      await files.remove('not-ours.txt');
      expect(await files.names()).toEqual(new Set());
      expect(s3.objects.has('media/not-ours.txt')).toBe(true);
    } finally {
      s3.server.stop(true);
    }
  });

  test('the owner tests the storage, moves every file there in the background, and back', async () => {
    const s3 = bucketServer();
    const store = await Store.open(join(dir, 'network.db'));
    const lines: string[] = [];
    const editor = await startEditor(store, { listen: false, log: (line: string) => lines.push(line) });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await editor.fetch(
        new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }),
      );
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    const until = async (to: string) => {
      for (let i = 0; i < 200; i++) {
        const { data } = await call('GET', '/api/media/storage');
        if (data.moving?.to === to && data.moving.ended) return data;
        await Bun.sleep(10);
      }
      throw new Error('the move did not end');
    };
    try {
      const picture = await store.addMedia(solidPng(600, 300, 7), 'wide.png');
      expect((await call('POST', '/api/media/storage/test', {})).data.error).toBe('a storage needs at least its bucket');
      expect((await call('PUT', '/api/media/storage', { storage: {} })).data.error).toBe('a storage needs at least its bucket');
      expect((await call('POST', '/api/media/storage/move', { to: 's3' })).data.error).toContain('set the S3 storage');

      const tested = await call('POST', '/api/media/storage/test', { storage: s3.settings });
      expect(tested.data).toEqual({ ok: true, address: s3.settings.publicUrl });
      const refused = await call('POST', '/api/media/storage/test', { storage: { ...s3.settings, bucket: 'other' } });
      expect(refused.status).toBe(400);

      await call('PUT', '/api/media/storage', { storage: s3.settings });
      // Kept, then tested with the secret sent back as `***`.
      expect((await call('POST', '/api/media/storage/test', {})).data.ok).toBe(true);
      expect((await call('POST', '/api/media/storage/move', { to: 's3' })).status).toBe(200);
      const there = await until('s3');
      expect(there.moving).toMatchObject({ to: 's3', ended: 'ok', done: 2, of: 2 });
      expect(there.place.kind).toBe('s3');
      expect(s3.objects.has(`media/${picture.name}`)).toBe(true);
      expect((await call('POST', '/api/media/storage/move', { to: 's3' })).data.error).toBe('the files are kept there already');
      // A file is sent from the bucket, at the site's own address too.
      expect((await store.mediaFile(picture.name))?.bytes.length).toBeGreaterThan(0);
      const asked = (headers: Record<string, string> = {}) => editor.fetch(new Request(`http://127.0.0.1:4321/media/${picture.name}`, { headers: { host: '127.0.0.1:4321', ...headers } }));
      const stored = new Uint8Array(s3.objects.get(`media/${picture.name}`) as Uint8Array);
      const whole = await asked();
      expect(whole.status).toBe(200);
      expect(new Uint8Array(await whole.arrayBuffer())).toEqual(stored);
      const part = await asked({ range: 'bytes=1-3' });
      expect(part.status).toBe(206);
      expect(new Uint8Array(await part.arrayBuffer())).toEqual((s3.objects.get(`media/${picture.name}`) as Uint8Array).slice(1, 4));

      await call('POST', '/api/media/storage/move', { to: 'disk' });
      const back = await until('disk');
      expect(back.moving.ended).toBe('ok');
      expect(back.place.kind).toBe(store.localFiles().kind);
      expect([...s3.objects.keys()].filter((k) => k.startsWith('media/'))).toEqual([]);
      expect(lines.some((line) => line.includes('files moved to'))).toBe(true);

      // A bucket that stops answering ends the move with what went wrong, and the files stay where they were.
      s3.server.stop(true);
      await call('POST', '/api/media/storage/move', { to: 's3' });
      const stopped = await until('s3');
      expect(stopped.moving.ended).not.toBe('ok');
      expect(stopped.place.kind).toBe(store.localFiles().kind);
      expect(await store.hasMedia(picture.name)).toBe(true);
    } finally {
      editor.stop();
      s3.server.stop(true);
      await store.close();
    }
  });
});

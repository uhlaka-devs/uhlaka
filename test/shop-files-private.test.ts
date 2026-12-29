/**
 * The files sold and the pictures in reviews never in the public bucket
 * (ADR 0163): with the library in an S3 storage they stay in the folder on
 * the server, or go to a private bucket the owner names; those an older
 * program left in the public bucket are moved out, and still sent meanwhile.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shopSchema } from '../src/parts/shop/schema.ts';
import { type MediaFiles, memoryFiles, normalizeStorage, s3Files } from '../src/site/media-files.ts';
import { Store } from '../src/site/store.ts';
import { s3Storage } from '../src/site/upload.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-shop-private-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
// A file of the library that is not a document: a document is kept with the files sold (ADR 0169 d6).
const SOUND = new Uint8Array([...new TextEncoder().encode('OggS\0\x02'), ...new Uint8Array(20)]);
const BOOK = new TextEncoder().encode('%PDF-1.7\n% the book sold\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const STORAGE = { on: false, endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'files', region: 'auto', accessKeyId: 'id', secretAccessKey: 'secret', prefix: 'media/', publicUrl: 'https://media.atelier.example', privateBucket: '' };

/** A storage that keeps its files in memory, and says it is S3. */
const fakeS3 = (): MediaFiles => ({ ...memoryFiles(), kind: 's3', where: 'files/media/' });

async function shop(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.database().make(shopSchema(store.kind));
  return store;
}

const read = async (store: Store, name: string): Promise<string> => {
  const found = await store.shopFileBlob(name);
  return found ? new TextDecoder().decode(await found.blob.arrayBuffer()) : '';
};

describe('files sold, with the library in a public bucket', () => {
  test('they stay on the server when the library moves to the bucket, and come back with it', async () => {
    const store = await shop('stay');
    try {
      const picture = await store.addMedia(SOUND, 'jingle.ogg');
      const sold = await store.addShopFile(BOOK, 'The book');
      const bucket = fakeS3();
      expect(await store.moveMedia(bucket, STORAGE)).toBe(1);
      expect(store.mediaPlace().kind).toBe('s3');
      expect([...(await bucket.names())]).toEqual([picture.name]);
      expect(await store.localFiles().read(sold.id)).not.toBeNull();
      expect(store.mediaPlace().shop).toBe(store.localFiles().where);
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));

      // A new file sold while the library is in the bucket goes to the server too.
      const second = await store.addShopFile(new TextEncoder().encode('%PDF-1.7\n% second\n%%EOF\n'), 'Second');
      expect((await bucket.names()).has(second.id)).toBe(false);
      expect(await store.localFiles().read(second.id)).not.toBeNull();

      // Backups still carry it.
      let carried = false;
      for await (const { table, row } of store.backupRows()) if (table === 'shop_files' && row.name === sold.id) carried = row.bytes instanceof Uint8Array && row.bytes.length === BOOK.length;
      expect(carried).toBe(true);

      expect(await store.moveMedia(store.localFiles(), null)).toBe(1);
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));
      expect((await bucket.names()).size).toBe(0);
    } finally {
      await store.close();
    }
  });

  test('a file an older program left in the public bucket is still sent, then moved out of it; the library keeps its own copy', async () => {
    const store = await shop('legacy');
    try {
      const sold = await store.addShopFile(BOOK, 'The book');
      const both = await store.addShopFile(SOUND, 'Jingle, sold too');
      const bucket = fakeS3();
      await store.moveMedia(bucket, STORAGE);
      // As an older program kept them: in the bucket, beside the library's files.
      for (const [name, bytes] of [[sold.id, BOOK], [both.id, SOUND]] as const) {
        await bucket.write(name, bytes);
        await store.localFiles().remove(name);
      }
      // The same bytes uploaded to the library as well: its copy is the library's.
      const inLibrary = await store.addMedia(SOUND, 'jingle.ogg');
      expect(inLibrary.name).toBe(both.id);

      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));
      expect(await store.keepShopFilesPrivate()).toBe(2);
      expect((await bucket.names()).has(sold.id)).toBe(false);
      expect((await bucket.names()).has(both.id)).toBe(true);
      expect(await store.localFiles().read(sold.id)).not.toBeNull();
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));
      // Run again, there is nothing left to move.
      expect(await store.keepShopFilesPrivate()).toBe(0);
    } finally {
      await store.close();
    }
  });

  test('a review picture is kept with the files sold, never in the public bucket', async () => {
    const store = await shop('review');
    try {
      const bucket = fakeS3();
      await store.moveMedia(bucket, STORAGE);
      const name = `${'b'.repeat(32)}.webp`;
      await store.keepShopBytes(name, new Uint8Array([1, 2, 3]));
      expect((await bucket.names()).has(name)).toBe(false);
      expect((await store.shopBytes(name))?.size).toBe(3);
      await store.dropShopBytes(name);
      expect(await store.shopBytes(name)).toBeNull();
    } finally {
      await store.close();
    }
  });

  test('the private bucket is kept with the storage, never the public one', async () => {
    expect(normalizeStorage({ ...STORAGE, privateBucket: 'sold files!' })?.privateBucket).toBe('soldfiles');
    expect(normalizeStorage({ bucket: 'files' })?.privateBucket).toBe('');
    const store = await shop('same');
    try {
      await expect(store.setMediaStorage({ ...STORAGE, privateBucket: 'files' })).rejects.toThrow('must be another bucket');
    } finally {
      await store.close();
    }
  });
});

/** S3 on this computer with buckets `files` (read by anyone at `/public/`) and `sold`, which answers only a signed request unless `open`. */
function storageServer() {
  const buckets = new Map<string, Map<string, Uint8Array>>([
    ['files', new Map()],
    ['sold', new Map()],
  ]);
  const state = { open: false };
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/public/')) {
        const found = buckets.get('files')?.get(decodeURIComponent(url.pathname.slice('/public/'.length)));
        return found ? new Response(found as BodyInit) : new Response('Not found', { status: 404 });
      }
      const [, name = '', ...rest] = url.pathname.split('/');
      const objects = buckets.get(name);
      if (!objects) return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 });
      if (name === 'sold' && !state.open && !request.headers.get('authorization')) return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
      const key = decodeURIComponent(rest.join('/'));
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
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${name}</Name><Prefix>${prefix}</Prefix><KeyCount>${items.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${items.join('')}</ListBucketResult>`, { headers: { 'content-type': 'application/xml' } });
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
  return { server, buckets, state, settings };
}

describe('a private bucket for files sold', () => {
  test('the test refuses a bucket for files sold that anyone can read', async () => {
    const s3 = storageServer();
    try {
      expect(await s3Storage({ ...s3.settings, privateBucket: 'sold' }).test()).toBe(s3.settings.publicUrl);
      expect(s3.buckets.get('sold')?.size).toBe(0);
      s3.state.open = true;
      await expect(s3Storage({ ...s3.settings, privateBucket: 'sold' }).test()).rejects.toThrow('anyone can read the bucket for files sold');
      await expect(s3Storage({ ...s3.settings, privateBucket: 'files' }).test()).rejects.toThrow('must be another bucket');
    } finally {
      s3.server.stop(true);
    }
  });

  test('naming one moves the files sold there; the site opened again finds them; moving back brings them to the server', async () => {
    const s3 = storageServer();
    const path = join(dir, 'private.db');
    try {
      let store = await Store.open(path);
      await store.database().make(shopSchema(store.kind));
      const sold = await store.addShopFile(BOOK, 'The book');
      await store.setMediaStorage(s3.settings);
      await store.moveMedia(s3Files(s3.settings), s3.settings);
      expect(await store.localFiles().read(sold.id)).not.toBeNull();

      await store.setMediaStorage({ ...s3.settings, privateBucket: 'sold' });
      expect(store.mediaPlace().shop).toBe('sold/media/');
      expect(s3.buckets.get('sold')?.has(`media/${sold.id}`)).toBe(true);
      expect(s3.buckets.get('files')?.has(`media/${sold.id}`)).toBe(false);
      expect(await store.localFiles().read(sold.id)).toBeNull();
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));
      await store.close();

      store = await Store.open(path);
      expect(await store.shopFilesSwept()).toBe(0);
      expect(store.mediaPlace().shop).toBe('sold/media/');
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));

      await store.moveMedia(store.localFiles(), null);
      expect(s3.buckets.get('sold')?.size).toBe(0);
      expect(await read(store, sold.id)).toBe(new TextDecoder().decode(BOOK));
      await store.close();
    } finally {
      s3.server.stop(true);
    }
  });
});

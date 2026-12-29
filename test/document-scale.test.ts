/**
 * A library of a thousand documents (ADR 0169), as a town hall's site has:
 * 900 PDFs and 100 Excel files from before 2007, in fifty categories, kept on
 * the server or in an S3 storage's private bucket, on every database the
 * store supports. SQLite always runs; PostgreSQL and MySQL when their
 * addresses are given, as in `databases.test.ts` (CI gives both).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type StorageSettings } from '../src/site/upload.ts';
import { publishedSite } from '../src/site/export.ts';
import { s3Files } from '../src/site/media-files.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';
import { pdfBytes, xlsBytes } from './fixtures/documents.ts';

const COUNT = 1000;
const EXCEL = 100;
/** Each run may take this long: a thousand files written and read back, over the network for S3. */
const SLOW = 240_000;

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-scale-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** An S3 service on this computer, path-style, any bucket: `/<bucket>/<key>`. */
function buckets() {
  const objects = new Map<string, Uint8Array>();
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const [bucket = '', ...rest] = decodeURIComponent(url.pathname).slice(1).split('/');
      const key = rest.join('/');
      const at = `${bucket}/${key}`;
      if (request.method === 'PUT') {
        objects.set(at, new Uint8Array(await request.arrayBuffer()));
        return new Response('', { headers: { etag: '"x"' } });
      }
      if (request.method === 'DELETE') {
        objects.delete(at);
        return new Response(null, { status: 204 });
      }
      if (request.method === 'GET' && !key) {
        const prefix = `${bucket}/${url.searchParams.get('prefix') ?? ''}`;
        const items = [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k.slice(bucket.length + 1)}</Key><Size>${objects.get(k)?.length}</Size></Contents>`);
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><KeyCount>${items.length}</KeyCount><MaxKeys>100000</MaxKeys><IsTruncated>false</IsTruncated>${items.join('')}</ListBucketResult>`, { headers: { 'content-type': 'application/xml' } });
      }
      const found = objects.get(at);
      if (!found) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
      if (request.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(found.length), etag: '"x"' } });
      return new Response(found as BodyInit, { headers: { etag: '"x"' } });
    },
  });
  const settings: StorageSettings = {
    on: false,
    endpoint: `http://127.0.0.1:${server.port}`,
    bucket: 'files',
    privateBucket: 'private',
    region: 'auto',
    accessKeyId: 'id',
    secretAccessKey: 'secret',
    prefix: 'media/',
    publicUrl: `http://127.0.0.1:${server.port}/files`,
  };
  return { server, objects, settings };
}

const runs: { name: string; address: string; s3: boolean }[] = [
  { name: 'SQLite, files on the server', address: join(dir, 'disk.db'), s3: false },
  { name: 'SQLite, an S3 storage', address: join(dir, 's3.db'), s3: true },
];
if (process.env.UHLAKA_TEST_POSTGRES) runs.push({ name: 'PostgreSQL, an S3 storage', address: process.env.UHLAKA_TEST_POSTGRES, s3: true });
if (process.env.UHLAKA_TEST_MYSQL) runs.push({ name: 'MySQL, an S3 storage', address: process.env.UHLAKA_TEST_MYSQL, s3: true });

/** The tables this test fills, emptied first on a database server that other tests share. */
const TABLES = ['meta', 'pages', 'versions', 'media', 'media_variants', 'media_texts', 'trash', 'documents', 'document_categories', 'document_versions', 'document_addresses', 'document_sources', 'redirects'];

for (const run of runs) {
  describe(`a thousand documents: ${run.name}`, () => {
    test(
      'they are kept, listed, replaced by name, shown in a category, served, and go to the trash and back',
      async () => {
        if (!run.address.endsWith('.db')) {
          const old = await Store.open(run.address);
          for (const table of TABLES) await old.rawForTests(`DROP TABLE IF EXISTS ${table}`);
          await old.close();
        }
        const store = await Store.open(run.address);
        const s3 = run.s3 ? buckets() : null;
        try {
          await store.setSite({ name: 'Primăria', language: 'ro' });
          await store.setSiteStyle(plain);
          await store.publishSiteStyle();
          if (s3) {
            await store.moveMedia(s3Files(s3.settings), s3.settings);
            expect(store.mediaPlace().kind).toBe('s3');
          }

          // Fifty categories: ten, each with four inside.
          const top: string[] = [];
          const all: string[] = [];
          for (let a = 0; a < 10; a++) {
            const parent = await store.addDocumentCategory(`Secțiunea ${a}`);
            top.push(parent.id);
            all.push(parent.id);
            for (let b = 0; b < 4; b++) all.push((await store.addDocumentCategory(`Anul ${2020 + b}`, parent.id)).id);
          }

          const labels: string[] = [];
          for (let n = 0; n < COUNT; n++) {
            const excel = n < EXCEL;
            const label = excel ? `Situație ${n}.xls` : `Hotărârea ${n}.pdf`;
            labels.push(label);
            await store.addDocument(excel ? xlsBytes(n) : pdfBytes(n), { label, category: all[n % all.length] });
          }

          const listed = await store.libraryDocuments();
          expect(listed.length).toBe(COUNT);
          expect(listed.filter((d) => d.name.endsWith('.xls')).length).toBe(EXCEL);
          expect((await store.media()).filter((m) => m.document).length).toBe(COUNT);
          // In an S3 storage, every one is in the private bucket, none in the public one (d6).
          if (s3) {
            expect([...s3.objects.keys()].filter((k) => k.startsWith('private/')).length).toBe(COUNT);
            expect([...s3.objects.keys()].some((k) => k.startsWith('files/') && /\.(pdf|xls)$/.test(k))).toBe(false);
          }

          // Dropped again, every file is a new version of its document, whatever its category (d5); `.xlsx` too.
          const plan = await store.planDocuments(labels);
          expect(plan.filter((p) => p.replaces).length).toBe(COUNT);
          expect((await store.planDocuments(['Situație 7.xlsx']))[0]?.replaces?.name).toBe('situatie-7.xls');

          // A section with what is inside it, on the home page: its hundred documents, drawn.
          await store.savePage({ slug: '', title: 'Acasă', blocks: [{ type: 'files', content: { title: 'Documente', category: top[3], below: true, sort: 'title' } }] });
          await store.publish('');
          const home = String((await publishedSite(store)).get('index.html'));
          expect(home.match(/href="\/media\/documents\/[a-z0-9.-]+"/g)?.length).toBe(COUNT / 10);

          // Served at their fixed addresses, read from where they are kept.
          const runtime = startRuntime(store, { listen: false, log: () => {} });
          try {
            for (const n of [0, 99, 100, 500, 999]) {
              const name = n < EXCEL ? `situatie-${n}.xls` : `hotararea-${n}.pdf`;
              const answer = await runtime.fetch(new Request(`http://site/media/documents/${name}`));
              expect(answer.status).toBe(200);
              expect(new Uint8Array(await answer.arrayBuffer())).toEqual(n < EXCEL ? xlsBytes(n) : pdfBytes(n));
            }
            // Ten deleted: gone from the site at once, back as they were.
            const trashed = [];
            for (let n = 200; n < 210; n++) trashed.push(await store.deleteDocument(`hotararea-${n}.pdf`));
            expect((await store.libraryDocuments()).length).toBe(COUNT - 10);
            expect((await runtime.fetch(new Request('http://site/media/documents/hotararea-205.pdf'))).status).toBe(404);
            for (const item of trashed) await store.putBack(item.id);
            expect((await store.libraryDocuments()).length).toBe(COUNT);
            expect((await runtime.fetch(new Request('http://site/media/documents/hotararea-205.pdf'))).status).toBe(200);
          } finally {
            runtime.stop();
          }
        } finally {
          // A database server is shared with the other tests: what this one made goes, as it came.
          if (!run.address.endsWith('.db')) for (const table of TABLES) await store.rawForTests(`DROP TABLE IF EXISTS ${table}`).catch(() => undefined);
          await store.close();
          s3?.server.stop(true);
        }
      },
      SLOW,
    );
  });
}

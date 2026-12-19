/**
 * The site as a Cloudflare Worker (ADR 0116): what the Worker is given in
 * place of Bun, held against Bun's own; the Worker's entry on a stand-in D1,
 * R2 and static assets; the library in R2; and the Worker's build.
 * `test/worker-runtime.test.ts` (in CI) runs the built Worker in Cloudflare's runtime.
 */
import { plugin } from 'bun';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMailWith } from '../src/site/mail.ts';
import { makePicturesWith, r2Files } from '../src/site/media-files.ts';
import { readFontsWith } from '../src/site/shipped.ts';
import { buildWorker, wasmModules, wranglerSettings } from '../tools/worker.ts';
import { fakeD1 } from './fake-d1.ts';
import { fakeR2 } from './fake-r2.ts';

// The Worker imports its WebAssembly as modules Cloudflare compiled; here they are compiled from the same bytes.
const wasm = await wasmModules();
plugin({
  name: 'wasm-as-cloudflare-gives-it',
  setup(b) {
    b.onResolve({ filter: /\.wasm$/ }, ({ path }) => ({ path: path.split('/').pop() as string, namespace: 'worker-wasm' }));
    b.onLoad({ filter: /.*/, namespace: 'worker-wasm' }, ({ path }) => ({
      contents: `export default new WebAssembly.Module(new Uint8Array([${(wasm[path] as Uint8Array).join(',')}]));`,
      loader: 'js',
    }));
  },
});
(globalThis as { UHLAKA_WASM?: Record<number, string> }).UHLAKA_WASM = Object.fromEntries(Object.entries(wasm).map(([name, bytes]) => [bytes.length, name]));
const { shim } = await import('../src/worker/bun.ts');

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-worker-test-'));
afterAll(async () => {
  // The Worker, once started, sends mail over `cloudflare:sockets` and reads its fonts from its assets for
  // the whole process (ADR 0116 d1, d6). Bun runs every test file in one process, in an order that changes
  // from run to run, so a file after this one would mail through `worker-hooks.test.ts`'s stand-in socket,
  // which never answers. Each way out is given back to Bun's own.
  connectMailWith(null);
  makePicturesWith(null);
  readFontsWith((path) => Bun.file(path).bytes());
  await rm(dir, { recursive: true, force: true });
});

describe('Bun, as the Worker is given it (ADR 0116 d1)', () => {
  test('a password hashed by Bun is checked by the Worker, and one hashed by the Worker by Bun', async () => {
    const byBun = await Bun.password.hash('the same secret 123', { algorithm: 'argon2id' });
    expect(await shim.password.verify('the same secret 123', byBun)).toBe(true);
    expect(await shim.password.verify('another secret 123', byBun)).toBe(false);
    expect(await shim.password.verify('anything', 'not a hash')).toBe(false);
    const byWorker = await shim.password.hash('kept on Workers 1');
    expect(byWorker).toStartWith('$argon2id$v=19$m=65536,t=2,p=1$');
    expect(await Bun.password.verify('kept on Workers 1', byWorker)).toBe(true);
  });

  test('hashes and checksums answer as Bun answers', () => {
    expect(new shim.CryptoHasher('sha256').update('abc').digest('hex')).toBe(new Bun.CryptoHasher('sha256').update('abc').digest('hex'));
    expect(new shim.CryptoHasher('sha1').update(new Uint8Array([1, 2, 3])).digest('base64url')).toBe(new Bun.CryptoHasher('sha1').update(new Uint8Array([1, 2, 3])).digest('base64url'));
    expect(new shim.CryptoHasher('sha256', 'key').update('x').digest('base64url')).toBe(new Bun.CryptoHasher('sha256', 'key').update('x').digest('base64url'));
    expect(new shim.CryptoHasher('sha256').update(new ArrayBuffer(2)).digest()).toBeInstanceOf(Uint8Array);
    expect(shim.hash.crc32('The quick brown fox')).toBe(Bun.hash.crc32('The quick brown fox'));
    // A key of the Worker's own: the same text gives the same key, another text another.
    expect(shim.hash('a')).toBe(shim.hash('a'));
    expect(shim.hash('a')).not.toBe(shim.hash('b'));
    expect(shim.randomUUIDv7()).toMatch(/^[0-9a-f-]{36}$/);
    shim.gc();
    expect(shim.which()).toBeNull();
  });

  test('what only a server has says so', async () => {
    expect(() => shim.file()).toThrow('Bun.file is not available on Cloudflare Workers');
    expect(() => shim.serve()).toThrow('not available');
    await shim.sleep(1);
  });

  test('WebAssembly not carried beside the Worker is compiled as usual', async () => {
    const empty = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    expect(await WebAssembly.compile(empty)).toBeInstanceOf(WebAssembly.Module);
  });
});

describe('the library in R2 (ADR 0116 d4)', () => {
  test('files are written, read, listed and removed under media/', async () => {
    const bucket = fakeR2();
    const files = r2Files(bucket);
    expect(files.kind).toBe('r2');
    const name = `${'a'.repeat(32)}.png`;
    await files.write(name, new Uint8Array([1, 2, 3]));
    expect([...bucket.kept.keys()]).toEqual([`media/${name}`]);
    const read = await files.read(name);
    expect(read?.type).toBe('image/png');
    expect([...new Uint8Array(await (read as Blob).arrayBuffer())]).toEqual([1, 2, 3]);
    expect(await files.read('../secret.txt')).toBeNull();
    expect(await files.read(`${'b'.repeat(32)}.png`)).toBeNull();
    await expect(files.write('nope.txt', new Uint8Array())).rejects.toThrow('not a name of the library');
    // More than one page of names.
    for (let i = 0; i < 1005; i++) bucket.kept.set(`media/${i.toString(16).padStart(32, '0')}.jpg`, { bytes: new Uint8Array(), uploaded: new Date() });
    bucket.kept.set('media/not-ours.txt', { bytes: new Uint8Array(), uploaded: new Date() });
    expect((await files.names()).size).toBe(1006);
    await files.remove(name);
    await files.remove('../x');
    expect(bucket.kept.has(`media/${name}`)).toBe(false);
  });
});

describe('the Worker (ADR 0116 d1)', () => {
  test('a site that cannot start answers 500, and is started again on the next request', async () => {
    const { default: worker } = await import('../src/worker/index.ts');
    const broken = { prepare: () => { throw new Error('D1 is away'); }, batch: async () => [] };
    const env = { DB: broken, MEDIA: fakeR2(), ASSETS: { fetch: async () => new Response('', { status: 404 }) } };
    const quiet = console.error;
    console.error = () => {};
    try {
      expect((await worker.fetch(new Request('https://site.example/'), env as never)).status).toBe(500);
      expect((await worker.fetch(new Request('https://site.example/'), env as never)).status).toBe(500);
    } finally {
      console.error = quiet;
    }
  });
  test('starts a new site on D1 and serves it, with the fonts from its assets', async () => {
    const { default: worker } = await import('../src/worker/index.ts');
    const fonts = new Map<string, Uint8Array>();
    const env = {
      DB: fakeD1(),
      MEDIA: fakeR2(),
      ASSETS: {
        fetch: async (request: Request | string) => {
          const name = new URL(typeof request === 'string' ? request : request.url).pathname.slice(1);
          const bytes = fonts.get(name) ?? (await Bun.file(join(import.meta.dir, '..', 'fonts', name.replace(/-[a-z0-9]{8}\.woff2$/, '.woff2'))).bytes().catch(() => null));
          return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 });
        },
      },
    };
    const health = await worker.fetch(new Request('https://site.example/_/health', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), env);
    expect(health.status).toBe(200);
    expect(((await health.json()) as { checks: { database: { ok: boolean } } }).checks.database.ok).toBe(true);
    // The new site has its sample pages, as drafts, and the admin answers.
    expect((await worker.fetch(new Request('https://site.example/admin/'), env)).status).toBe(200);
    const css = await (await worker.fetch(new Request('https://site.example/admin/admin.css'), env)).text();
    const font = css.match(/url\(["']?([^"')]+\.woff2)/)?.[1] as string;
    const served = await worker.fetch(new Request(`https://site.example${font}`), env);
    expect(served.status).toBe(200);
    expect(new TextDecoder().decode(new Uint8Array(await served.arrayBuffer()).slice(0, 4))).toBe('wOF2');

    // The cron trigger (d5): one look of the clock, which makes the first backup, in R2 (d8); /_/health then shows the clock.
    const waited: Promise<unknown>[] = [];
    await worker.scheduled(undefined, env, { waitUntil: (work: Promise<unknown>) => void waited.push(work) });
    await Promise.all(waited);
    expect([...env.MEDIA.kept.keys()].some((key) => /^backups\/site-.*\.uhlaka-backup$/.test(key))).toBe(true);
    const clock = ((await (await worker.fetch(new Request('https://site.example/_/health'), env)).json()) as { checks: { clock: { secondsAgo: number | null } | null } }).checks.clock;
    expect(clock?.secondsAgo).toBe(0);
    // A message on the queue (d3): the next part drawn, the message taken.
    let acked = 0;
    await worker.queue({ messages: [{ ack: () => void acked++ }] }, env);
    expect(acked).toBe(1);
  });

});

describe("the Worker's build (ADR 0116 d1)", () => {
  test('one module, its WebAssembly beside it, the fonts in its assets, and settings for wrangler', async () => {
    const folder = join(dir, 'worker');
    const file = await buildWorker(folder);
    expect(file).toBe(join(folder, 'worker.js'));
    const names = await readdir(folder);
    expect(names).toContain('argon2.wasm');
    expect(names).toContain('blake2b.wasm');
    expect((await readdir(join(folder, 'assets'))).some((n) => n.startsWith('inter-latin-'))).toBe(true);
    const code = await Bun.file(file).text();
    expect(code).not.toContain('from "bun"');
    expect(code).toContain('./argon2.wasm');
    const settings = wranglerSettings('site', { name: 'site-db', id: 'abc' }, 'site-media');
    expect(settings.compatibility_flags).toContain('nodejs_compat');
    expect(settings.d1_databases[0]).toEqual({ binding: 'DB', database_name: 'site-db', database_id: 'abc' });
    expect(settings.assets.binding).toBe('ASSETS');
    // Steps 2 and 3: the Images binding, the queue a build leaves the rest on, the clock each minute.
    expect(settings.images.binding).toBe('IMAGES');
    expect(settings.queues.producers[0]).toEqual({ binding: 'QUEUE', queue: 'site-draw' });
    expect(settings.queues.consumers[0]?.queue).toBe('site-draw');
    expect(settings.triggers.crons).toEqual(['* * * * *']);
  }, 120_000);
});

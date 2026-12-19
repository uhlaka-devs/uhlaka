/**
 * What the site does differently on Cloudflare (ADR 0116 steps 2–4), tried
 * here without Cloudflare's runtime: a build that stops at its time's end and
 * goes on (d3), what isolates share in D1, mail with STARTTLS over a socket
 * (d6), and pictures made by the Images binding (d4). The Worker itself, in
 * Cloudflare's runtime, is `worker-runtime.test.ts`.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { SiteBuilder } from '../src/site/built.ts';
import { d1Shared } from '../src/site/d1.ts';
import { connectMailWith, type SmtpSocket, smtpMailer } from '../src/site/mail.ts';
import { exifTurned, imagesPictures, makePicturesWith, makeSizes, pictureSize, squarePicture } from '../src/site/media-files.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';
import { fakeD1 } from './fake-d1.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-cloudflare-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const text = (words: string) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } });

describe('a build that stops at its time and goes on (ADR 0116 d3)', () => {
  test('draws a little at a time, never drawing a file twice, and ends with the whole site', async () => {
    const store = await Store.open(join(dir, 'paused.db'));
    await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.savePage({ slug: '', title: 'Home', blocks: [text('The home page.')] });
    await store.publish('');
    for (let i = 1; i <= 30; i++) {
      await store.savePost({ slug: `post-${i}`, title: `Post ${i}`, date: `2026-01-${String(i).padStart(2, '0')}`, blocks: [text(`Words of post ${i}.`)] });
      await store.publishPost(`post-${i}`);
    }
    let told = 0;
    // A time so short that every build stops as soon as it may, after 25 files.
    const builder = new SiteBuilder(store, { freshMs: 0, budgetMs: 1, onPaused: () => told++ });
    let parts = 0;
    let drawn = 0;
    let last = null;
    for (; parts < 50; parts++) {
      const before = performance.now();
      while (performance.now() - before < 2);
      last = await builder.start();
      drawn += last?.drawn ?? 0;
      if (!last?.paused) break;
    }
    expect(parts).toBeGreaterThan(1);
    expect(told).toBe(parts);
    expect(last?.paused).toBeFalsy();
    // What a stopped build drew is taken as it is: only the few files every build draws are drawn again.
    expect(drawn).toBeLessThan((last?.files as number) + parts * 10);
    const home = new TextDecoder().decode((await builder.file('index.html'))?.body ?? new Uint8Array());
    expect(home).toContain('The home page.');
    expect(new TextDecoder().decode((await builder.file('blog/post-30/index.html'))?.body ?? new Uint8Array())).toContain('Words of post 30.');
    // Nothing is left waiting once it ended.
    expect(await builder.kept.paused()).toBeNull();

    // A publication while a build is stopped: the next one draws the new words, from the stopped one's files.
    await store.savePost({ slug: 'post-31', title: 'Post 31', date: '2026-02-01', blocks: [text('A new one.')] });
    await store.publishPost('post-31');
    const first = await builder.start();
    if (first?.paused) {
      await store.savePost({ slug: 'post-31', title: 'Post 31', date: '2026-02-01', blocks: [text('A newer one.')] });
      await store.publishPost('post-31');
    }
    const free = new SiteBuilder(store, { freshMs: 0 });
    await free.start();
    const post = new TextDecoder().decode((await free.file('blog/post-31/index.html'))?.body ?? new Uint8Array());
    expect(post).toContain(first?.paused ? 'A newer one.' : 'A new one.');
    free.stop();
    builder.stop();
    await store.close();
  }, 60_000);
});

describe('what isolates share, in D1 (ADR 0116)', () => {
  test('tries are counted in their window, a claim is taken once, a value runs out', async () => {
    let now = 1_000_000;
    const shared = d1Shared(fakeD1(), () => now);
    expect(await shared.hit('tries:a', 60_000)).toBe(1);
    expect(await shared.hit('tries:a', 60_000)).toBe(2);
    expect(await shared.count('tries:a')).toBe(2);
    now += 61_000;
    expect(await shared.count('tries:a')).toBe(0);
    expect(await shared.hit('tries:a', 60_000)).toBe(1);
    expect(await shared.claim('clock:1', 30_000)).toBe(true);
    expect(await shared.claim('clock:1', 30_000)).toBe(false);
    now += 31_000;
    expect(await shared.claim('clock:1', 30_000)).toBe(true);
    await shared.set('session:x', 'user-1', 5_000);
    expect(await shared.get('session:x')).toBe('user-1');
    now += 6_000;
    expect(await shared.get('session:x')).toBeNull();
    await shared.set('session:y', 'user-2', 5_000);
    await shared.del('session:y');
    expect(await shared.get('session:y')).toBeNull();
    // take: one statement (DELETE … RETURNING), so of two isolates only one gets the value.
    await shared.set('passkey:c', 'ana', 5_000);
    expect(await Promise.all([shared.take('passkey:c'), shared.take('passkey:c')])).toEqual(['ana', null]);
    await shared.set('passkey:d', 'bo', 5_000);
    now += 6_000;
    expect(await shared.take('passkey:d')).toBeNull();
    expect(shared.status().kind).toBe('d1');
  });
});

describe('mail over a socket with STARTTLS (ADR 0116 d6)', () => {
  test('the connection is turned to TLS before signing in, then the message is sent', async () => {
    const said: string[] = [];
    let tls = false;
    /** A mail server on port 587, as a pair of streams; it answers each line it is told. */
    const server = (secure: boolean): SmtpSocket => {
      let answer: (line: string) => void = () => {};
      const readable = new ReadableStream<Uint8Array>({
        start(controller) {
          answer = (line) => controller.enqueue(new TextEncoder().encode(`${line}\r\n`));
          if (!secure) answer('220 ready');
        },
      });
      let inData = false;
      const writable = new WritableStream<Uint8Array>({
        write(chunk) {
          const text = new TextDecoder().decode(chunk);
          said.push(`${secure ? 'tls' : 'plain'}: ${text.trim().split('\r\n')[0]}`);
          if (inData) {
            inData = false;
            return answer('250 kept');
          }
          if (text.startsWith('STARTTLS')) return answer('220 go ahead');
          if (text.startsWith('AUTH')) return answer(secure ? '235 ok' : '530 TLS first');
          if (text.startsWith('DATA')) {
            inData = true;
            return answer('354 go on');
          }
          if (text.startsWith('QUIT')) return answer('221 bye');
          return answer('250 ok');
        },
      });
      return {
        readable,
        writable,
        ...(secure
          ? {}
          : {
              startTls: () => {
                tls = true;
                return server(true);
              },
            }),
        close: () => {},
      };
    };
    connectMailWith(async (_host, port, secure) => {
      expect(port).toBe(587);
      expect(secure).toBe(true);
      return server(false);
    });
    try {
      const mailer = smtpMailer('smtps://site%40example.com:secret@mail.example.com:587');
      await mailer?.({ from: 'site@example.com', to: 'reader@example.com', subject: 'Hello', text: 'Words.' });
    } finally {
      connectMailWith(null);
    }
    expect(tls).toBe(true);
    expect(said.indexOf('plain: STARTTLS')).toBeGreaterThan(0);
    expect(said.some((line) => line.startsWith('plain: AUTH'))).toBe(false);
    expect(said).toContain('tls: RCPT TO:<reader@example.com>');
  });
});

describe('pictures by the Images binding (ADR 0116 d4)', () => {
  test('sizes are read and smaller copies made through the binding, once each', async () => {
    const asked: number[] = [];
    makePicturesWith(
      imagesPictures({
        info: async () => ({ format: 'image/png', width: 1200, height: 800 }),
        input: () => ({
          transform: ({ width }) => ({
            output: async ({ format }) => {
              asked.push(width);
              expect(format).toBe('image/webp');
              return { response: () => new Response(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])) };
            },
          }),
        }),
      }),
    );
    try {
      expect(await pictureSize(new Uint8Array([1, 2, 3]))).toEqual({ width: 1200, height: 800 });
      const made = await makeSizes('a.png', new Uint8Array([1, 2, 3]), 1200);
      expect(made.map((m) => m.width)).toEqual([480, 960]);
      expect(asked).toEqual([480, 960]);
    } finally {
      makePicturesWith(null);
    }
  });
  test('the icon drawn square, as a PNG, for /favicon.ico (ADR 0117 d1)', async () => {
    const asked: unknown[] = [];
    let ok = true;
    makePicturesWith(
      imagesPictures({
        info: async () => ({ format: 'image/png', width: 64, height: 64 }),
        input: () => ({
          transform: (options) => ({
            output: async ({ format }) => {
              asked.push({ ...options, format });
              return { response: () => (ok ? new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) : new Response('no', { status: 500 })) };
            },
          }),
        }),
      }),
    );
    try {
      expect(await squarePicture(new Uint8Array([1]), 32)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      expect(asked).toEqual([{ width: 32, height: 32, fit: 'cover', format: 'image/png' }]);
      ok = false;
      expect(await squarePicture(new Uint8Array([1]), 16)).toBeNull();
    } finally {
      makePicturesWith(null);
    }
  });
  test("a photo taken on its side is said to be as it is shown", () => {
    // A JPEG with only an EXIF block saying orientation 6 (turned a quarter), little-endian.
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xda]);
    expect(exifTurned(jpeg)).toBe(true);
    jpeg[6 + 24] = 1;
    expect(exifTurned(jpeg)).toBe(false);
    expect(exifTurned(new Uint8Array([0x89, 0x50]))).toBe(false);
  });
});

describe("the first owner's link the installer chose (ADR 0116 d9)", () => {
  test('every isolate gives the same link, and it makes the owner once', async () => {
    const { startEditor } = await import('../src/site/server.ts');
    const store = await Store.open(':memory:');
    const secret = 'chosen-by-the-installer-0123456789abcdef';
    const one = await startEditor(store, { listen: false, public: 'https://site.example', setupSecret: secret, log: () => {} });
    const two = await startEditor(store, { listen: false, public: 'https://site.example', setupSecret: secret, log: () => {} });
    expect(one.setupUrl).toBe(`https://site.example/admin/#link=${secret}`);
    expect(two.setupUrl).toBe(one.setupUrl);
    expect((await store.link(secret))?.kind).toBe('setup');
    one.stop();
    two.stop();
    await store.close();
  });
});

describe('mail settings on Cloudflare (ADR 0116 d6)', () => {
  test('port 25 is refused before it is saved, and the screen is told the site is on Cloudflare', async () => {
    const { startEditor } = await import('../src/site/server.ts');
    const store = await Store.open(':memory:');
    const editor = await startEditor(store, { listen: false, cloudflare: true, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    try {
      expect(((await (await call('GET', '/api/mail')).json()) as { cloudflare?: boolean }).cloudflare).toBe(true);
      const refused = await call('PUT', '/api/mail', { host: 'mail.example.com', security: 'tls', port: 25, from: 'site@example.com' });
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: string }).error).toContain('port 25');
      expect((await call('PUT', '/api/mail', { host: 'mail.example.com', security: 'tls', port: 587, from: 'site@example.com' })).status).toBe(200);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('the clock on Cloudflare in /_/health (ADR 0116 d5)', () => {
  test('when the cron trigger last looked is read from what every isolate shares', async () => {
    const { startEditor } = await import('../src/site/server.ts');
    const store = await Store.open(':memory:');
    const shared = d1Shared(fakeD1());
    const ticked = await startEditor(store, { listen: false, cloudflare: true, shared, log: () => {} });
    const other = await startEditor(store, { listen: false, cloudflare: true, shared, log: () => {} });
    const health = async () => ((await (await other.fetch(new Request('http://127.0.0.1:4321/_/health'))).json()) as { checks: { clock: { ok: boolean; secondsAgo: number | null } | null } }).checks.clock;
    try {
      expect(await health()).toEqual({ ok: true, secondsAgo: null });
      await ticked.tick();
      expect(await health()).toEqual({ ok: true, secondsAgo: 0 });
    } finally {
      ticked.stop();
      other.stop();
      await store.close();
    }
  });
});

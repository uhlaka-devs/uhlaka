/**
 * The Worker's ways out, run in Bun with Cloudflare's modules stood in for
 * (ADR 0116 d6, d7, d8): mail over `cloudflare:sockets`, an extension in a
 * Dynamic Worker, backups in R2. `worker-runtime.test.ts` runs the same in
 * workerd itself, when it is installed.
 */
import { afterAll, describe, expect, mock, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { backups, r2Shelf, readBackupStream } from '../src/site/backup.ts';
import { seal } from '../src/site/backup-crypt.ts';
import type { FromRunner } from '../src/site/extension-runner.ts';
import { Store } from '../src/site/store.ts';
import { dynamicRunner, RUNNER_MODULE, type WorkerLoader } from '../src/worker/extensions.ts';
import { cloudflareSmtp } from '../src/worker/sockets.ts';
import { fakeR2 } from './fake-r2.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-worker-hooks-'));
// The runner module takes `fetch` away from its isolate; here that isolate is this process, so it is given back.
const ownFetch = globalThis.fetch;
afterAll(async () => {
  globalThis.fetch = ownFetch;
  await rm(dir, { recursive: true, force: true });
});

/** What `cloudflare:sockets` was asked for. */
const opened: { hostname: string; port: number; secureTransport: string; upgraded: boolean; closed: boolean }[] = [];
function fakeSocket(seen: (typeof opened)[number]) {
  return {
    opened: Promise.resolve({}),
    readable: new ReadableStream<Uint8Array>(),
    writable: new WritableStream<Uint8Array>(),
    startTls: () => {
      seen.upgraded = true;
      return fakeSocket(seen);
    },
    close: async () => {
      seen.closed = true;
    },
  };
}
mock.module('cloudflare:sockets', () => ({
  connect: (address: { hostname: string; port: number }, options: { secureTransport: string }) => {
    const seen = { ...address, secureTransport: options.secureTransport, upgraded: false, closed: false };
    opened.push(seen);
    return fakeSocket(seen);
  },
}));
mock.module('cloudflare:workers', () => ({ WorkerEntrypoint: class {}, RpcTarget: class {} }));

describe('mail over cloudflare:sockets (ADR 0116 d6)', () => {
  test('port 25 is refused; 465 is TLS from the start; 587 upgrades with STARTTLS; no TLS stays plain', async () => {
    await expect(cloudflareSmtp('mail.example', 25, true)).rejects.toThrow('Cloudflare closes port 25');
    const tls = await cloudflareSmtp('mail.example', 465, true);
    expect(tls.startTls).toBeUndefined();
    const starttls = await cloudflareSmtp('mail.example', 587, true);
    const upgraded = starttls.startTls?.();
    expect(upgraded?.startTls).toBeUndefined();
    await upgraded?.close();
    await cloudflareSmtp('mail.example', 2525, false);
    expect(opened.map((o) => [o.port, o.secureTransport, o.upgraded, o.closed])).toEqual([
      [465, 'on', false, false],
      [587, 'starttls', true, true],
      [2525, 'off', false, false],
    ]);
  });
});

/** A Worker Loader that runs the Dynamic Worker's modules in Bun, from files. */
function fakeLoader(): WorkerLoader & { ids: string[] } {
  const ids: string[] = [];
  return {
    ids,
    get: (id, code) => {
      ids.push(id);
      const entry = (async () => {
        const made = await code();
        expect(made.globalOutbound).toBeNull();
        expect(made.modules['runner.js']).toBe(RUNNER_MODULE);
        const at = join(dir, `worker-${ids.length}`);
        await Bun.$`mkdir -p ${at}`.quiet();
        for (const [name, source] of Object.entries(made.modules)) await writeFile(join(at, name), source);
        const Runner = (await import(join(at, made.mainModule))).default;
        return new Runner();
      })();
      return {
        getEntrypoint: () => ({
          actions: async () => (await entry).actions(),
          run: async (action: string, input: unknown, host: unknown) => (await entry).run(action, input, host),
        }),
      };
    },
  };
}

/** One runner, with what it said kept. */
function runner(loader: WorkerLoader, name: string | undefined) {
  const said: FromRunner[] = [];
  const waits: ((m: FromRunner) => void)[] = [];
  const unseen: FromRunner[] = [];
  const spawn = dynamicRunner(loader, class {});
  const one = spawn(name);
  one.onMessage((message) => {
    said.push(message);
    const wait = waits.shift();
    if (wait) wait(message);
    else unseen.push(message);
  });
  const next = (): Promise<FromRunner> => (unseen.length ? Promise.resolve(unseen.shift() as FromRunner) : new Promise((done) => waits.push(done)));
  return { one, said, next };
}

const EXTENSION = `export const actions = {
  hello: async (input, host) => ({ hello: input.name, site: await host.site() }),
  fails: async () => { throw new Error('it broke'); },
  odd: async () => { throw 'plain'; },
  nothing: async () => undefined,
  calls: async () => fetch('https://example.com'),
};`;

describe('an extension in a Dynamic Worker (ADR 0116 d7)', () => {
  test('loads, runs its actions, asks the host and is answered', async () => {
    const loader = fakeLoader();
    const { one, next } = runner(loader, 'shop');
    expect(one.memory?.()).toBeNull();
    one.send({ t: 'run', id: 1, action: 'hello', input: {} });
    expect(await next()).toEqual({ t: 'done', id: 1, ok: false, error: 'the extension is not loaded' });
    one.send({ t: 'load', code: EXTENSION });
    expect(await next()).toEqual({ t: 'loaded', actions: ['hello', 'fails', 'odd', 'nothing', 'calls'] });
    expect(loader.ids[0]).toMatch(/^shop:[0-9a-f]{24}$/);

    one.send({ t: 'run', id: 2, action: 'hello', input: { name: 'Ana' } });
    const ask = await next();
    expect(ask).toMatchObject({ t: 'ask', run: 2, method: 'site', args: [] });
    one.send({ t: 'answer', id: (ask as { id: number }).id, ok: true, value: { name: 'Atelier' } });
    expect(await next()).toEqual({ t: 'done', id: 2, ok: true, value: { hello: 'Ana', site: { name: 'Atelier' } } });

    one.send({ t: 'run', id: 3, action: 'hello', input: { name: 'Ion' } });
    const refused = (await next()) as { id: number };
    one.send({ t: 'answer', id: refused.id, ok: false, error: 'not allowed' });
    expect(await next()).toEqual({ t: 'done', id: 3, ok: false, error: 'not allowed' });

    one.send({ t: 'run', id: 4, action: 'fails', input: null });
    expect(await next()).toEqual({ t: 'done', id: 4, ok: false, error: 'it broke' });
    one.send({ t: 'run', id: 5, action: 'odd', input: null });
    expect(await next()).toEqual({ t: 'done', id: 5, ok: false, error: 'plain' });
    one.send({ t: 'run', id: 6, action: 'nothing', input: null });
    expect(await next()).toEqual({ t: 'done', id: 6, ok: true, value: null });
    one.send({ t: 'run', id: 7, action: 'calls', input: null });
    expect(await next()).toMatchObject({ t: 'done', id: 7, ok: false, error: expect.stringContaining('host.fetch') });
    one.send({ t: 'run', id: 8, action: 'missing', input: null });
    expect(await next()).toEqual({ t: 'done', id: 8, ok: false, error: 'the extension has no action "missing"' });
    globalThis.fetch = ownFetch;
  });

  test('a load that fails says why; stopping it ends what waits and says nothing more', async () => {
    const broken: WorkerLoader = {
      get: () => {
        throw new Error('no isolate');
      },
    };
    const first = runner(broken, undefined);
    first.one.send({ t: 'load', code: EXTENSION });
    expect(await first.next()).toEqual({ t: 'loaded', error: 'no isolate' });
    const odd: WorkerLoader = {
      get: () => {
        throw 'odd';
      },
    };
    const second = runner(odd, 'x');
    second.one.send({ t: 'load', code: EXTENSION });
    expect(await second.next()).toEqual({ t: 'loaded', error: 'odd' });

    const { one, next, said } = runner(fakeLoader(), 'shop');
    let exited = 0;
    one.onExit(() => exited++);
    one.send({ t: 'load', code: EXTENSION });
    await next();
    globalThis.fetch = ownFetch;
    one.send({ t: 'run', id: 1, action: 'hello', input: { name: 'Ana' } });
    await next();
    const before = said.length;
    one.kill();
    one.kill();
    expect(exited).toBe(1);
    one.send({ t: 'run', id: 2, action: 'nothing', input: null });
    await Bun.sleep(20);
    // The call waiting on the host was stopped, and nothing is told once it is gone.
    expect(said.length).toBe(before);
  });
});

describe('backups in R2 (ADR 0116 d8)', () => {
  test('made in parts, listed, read, put back, deleted; bytes that are no backup are not kept', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', language: 'en' });
    const bucket = fakeR2();
    const shelf = r2Shelf(bucket);
    const kept = backups(store, { dir: shelf, log: () => {} });
    expect(kept.dir).toBe('R2');
    expect(shelf.path('x')).toBeNull();

    const at = new Date('2026-12-06T10:00:00Z');
    const made = await kept.make('manual', at);
    expect(made).toMatchObject({ ok: true, sent: 'none', copied: 'none' });
    expect(bucket.parts.uploads).toBe(1);
    // Two in the same second are both kept.
    const again = await kept.make('manual', at);
    expect(again.name).toContain('-2.uhlaka-backup');
    bucket.kept.set('backups/not-ours.txt', { bytes: new Uint8Array(), uploaded: new Date() });
    expect((await shelf.list()).map((f) => f.name).sort()).toEqual([made.name, again.name].sort());
    expect(await shelf.has('not-ours.txt')).toBe(false);
    expect(await shelf.read('not-ours.txt')).toBeNull();

    const file = await kept.api(new Request('http://x/api/backups/file'), new URL(`http://x/api/backups/file?name=${made.name}`));
    expect(file.headers.get('content-type')).toBe('application/gzip');
    const rows: string[] = [];
    let format = '';
    for await (const { table } of readBackupStream(file.body as ReadableStream<Uint8Array>, (header) => (format = header.format))) rows.push(table);
    expect(format).toBe('uhlaka.backup/1');
    expect(rows).toContain('meta');

    await store.setSite({ name: 'Changed', language: 'en' });
    expect(await kept.restore(made.name, new Date('2026-12-06T11:00:00Z'))).toBeGreaterThan(0);
    expect((await store.site()).name).toBe('Atelier');

    await expect(kept.keep(new Uint8Array([1, 2, 3]), new Date('2026-12-06T12:00:00Z'))).rejects.toThrow('not a Uhlaka backup');
    expect([...bucket.kept.keys()].some((k) => k.includes('uploaded-'))).toBe(false);
    const header = gzipSync(Buffer.from(`${JSON.stringify({ format: 'uhlaka.backup/1', version: 'x', at: '', database: 'sqlite', schema: 1 })}\n`));
    const brought = await kept.keep(new Response(new Uint8Array(header)), new Date('2026-12-06T13:00:00Z'));
    expect(await shelf.has(brought)).toBe(true);
    // An encrypted copy is opened before it is kept (ADR 0117 d2).
    const sealed = await (async () => {
      const parts: Uint8Array[] = [];
      for await (const part of seal((async function* () { yield new Uint8Array(header); })(), 'a passphrase long enough')) parts.push(part);
      return new Uint8Array(Buffer.concat(parts));
    })();
    const opened = await kept.keep(sealed, new Date('2026-12-06T13:30:00Z'), 'a passphrase long enough');
    expect(await shelf.has(opened)).toBe(true);

    await kept.api(new Request('http://x/api/backups/file', { method: 'DELETE' }), new URL(`http://x/api/backups/file?name=${again.name}`));
    expect(await shelf.has(again.name)).toBe(false);
    await store.close();
  });

  test('a stream that is no backup, or is cut, says so', async () => {
    const read = async (bytes: Uint8Array): Promise<string> => {
      try {
        for await (const _ of readBackupStream(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream())) void _;
        return 'read';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(await read(new TextEncoder().encode('plain text'))).toBe('this file is not a Uhlaka backup');
    expect(await read(gzipSync(Buffer.from('{"format":"other"}\n')))).toContain('backup');
    const whole = gzipSync(Buffer.from(`${JSON.stringify({ format: 'uhlaka.backup/1', version: 'x', at: '', database: 'sqlite', schema: 1 })}\n${'{"t":"meta","r":{}}\n'.repeat(2000)}`));
    expect(await read(whole.subarray(0, whole.length - 40))).toBe('the backup is damaged');
  });

  test('a backup that fails while written is not kept', async () => {
    const bucket = fakeR2();
    const shelf = r2Shelf(bucket);
    async function* lines(): AsyncGenerator<string> {
      yield 'one\n';
      throw new Error('the database went away');
    }
    await expect(shelf.write('site-2026-12-06-100000.uhlaka-backup', lines())).rejects.toThrow('the database went away');
    expect(bucket.kept.size).toBe(0);
  });
});

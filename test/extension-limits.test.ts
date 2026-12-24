/**
 * Extensions kept in bounds (ADR 0110 d1–d3): at most four calls at once, a
 * memory limit, turned off after five crashes in ten minutes, and each action
 * one transaction, so its writes are kept all together or not at all.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT } from '../src/core/index.ts';
import { CRASHES_MAX, EXTENSION_CALLS_AT_ONCE, extensionHost } from '../src/site/extensions.ts';
import { Metrics } from '../src/site/metrics.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-limits-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const CODE = `export const actions = {
  together: async (input, host) => {
    const made = await host.collections.insert('notes', { title: input.title, code: input.code });
    await host.collections.update('notes', made.id, { title: input.title + '!' });
    const seen = await host.collections.read('notes', made.id);
    const listed = await host.collections.list('notes');
    const found = await host.collections.find('notes', { where: { code: input.code } });
    await host.collections.add('counts', 'all', { n: 1 });
    await host.later('later', { from: made.id }, 5);
    if (input.fail) throw new Error('changed my mind');
    return { seen: seen.title, listed: listed.length, found: found.count };
  },
  take: async (input, host) => {
    await host.collections.insert('notes', { title: 'before the take', code: '' });
    return host.collections.take('counts', 'all', { n: input.n });
  },
  twice: async (input, host) => {
    await host.collections.insert('notes', { title: 'one', code: input.code });
    return host.collections.insert('notes', { title: 'two', code: input.code });
  },
  wait: async (input) => { await new Promise((r) => setTimeout(r, input.ms)); return 'waited'; },
  die: async () => { process.exit(3); },
  never: async () => new Promise(() => {}),
  later: async () => null,
};`;

const manifest = {
  name: 'bounded',
  displayName: 'Bounded',
  version: '1.0.0',
  collections: [
    { name: 'notes', label: 'Notes', fields: [{ key: 'title', label: 'Title', kind: 'text' }, { key: 'code', label: 'Code', kind: 'text', unique: true }] },
    { name: 'counts', label: 'Counts', fields: [{ key: 'n', label: 'N', kind: 'number' }] },
  ],
  actions: [
    { name: 'together', label: 'Together', reads: ['notes'], writes: ['notes', 'counts'] },
    { name: 'take', label: 'Take', writes: ['notes', 'counts'] },
    { name: 'twice', label: 'Twice', writes: ['notes'] },
    { name: 'wait', label: 'Wait' },
    { name: 'die', label: 'Die' },
    { name: 'never', label: 'Never', timeoutSeconds: 1 },
    { name: 'later', label: 'Later' },
  ],
  jobs: [{ action: 'later', once: true }],
};
const PACKAGE = JSON.stringify({ format: EXTENSION_FORMAT, manifest, code: CODE });

async function installed(name: string, options: Parameters<typeof extensionHost>[1] = {}) {
  const store = await Store.open(join(dir, `${name}.db`));
  const metrics = new Metrics();
  const log: string[] = [];
  const host = extensionHost(store, { log: (line) => log.push(line), metrics, ...options });
  await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
  await host.enable('bounded', true);
  return { store, host, metrics, log };
}

describe('one action, one transaction (d3)', () => {
  test('an action that answers keeps all it wrote, and read its own writes as it went', async () => {
    const { store, host, metrics } = await installed('kept');
    expect(await host.run('bounded', 'together', { title: 'Hello', code: 'a1' })).toEqual({ seen: 'Hello!', listed: 1, found: 1 });
    const notes = await store.extensionRows('bounded', 'notes');
    expect(notes.map((n) => n.title)).toEqual(['Hello!']);
    expect((await store.extensionRow('bounded', 'counts', 'all'))?.n).toBe(1);
    expect(await store.laterCount('bounded')).toBe(1);
    // The unique value is kept with the row.
    expect((await store.extensionRowBy('bounded', 'notes', 'code', 'a1'))?.id).toBe(notes[0]!.id);
    expect(metrics.extension('bounded')).toMatchObject({ runs: 1, kept: 1, dropped: 0 });
    host.close();
  });

  test('an action that fails leaves nothing behind: no row, no count, no job', async () => {
    const { store, host, metrics } = await installed('dropped');
    await expect(host.run('bounded', 'together', { title: 'Hello', code: 'b1', fail: true })).rejects.toThrow('changed my mind');
    expect(await store.extensionRows('bounded', 'notes')).toEqual([]);
    expect(await store.extensionRow('bounded', 'counts', 'all')).toBeNull();
    expect(await store.laterCount('bounded')).toBe(0);
    expect(await store.extensionRowBy('bounded', 'notes', 'code', 'b1')).toBeNull();
    expect(metrics.extension('bounded')).toMatchObject({ runs: 1, kept: 0, dropped: 1 });
    host.close();
  });

  test('a number taken below zero drops what the action wrote before it', async () => {
    const { store, host } = await installed('take');
    await host.run('bounded', 'together', { title: 'Seed', code: 'c1' });
    await expect(host.run('bounded', 'take', { n: 5 })).rejects.toThrow('not enough n left');
    expect((await store.extensionRows('bounded', 'notes')).map((n) => n.title)).toEqual(['Seed!']);
    expect(await host.run('bounded', 'take', { n: 1 })).toMatchObject({ n: 0 });
    expect((await store.extensionRows('bounded', 'notes')).length).toBe(2);
    host.close();
  });

  test('a unique value used twice in one action refuses the action, and keeps neither row', async () => {
    const { store, host } = await installed('unique');
    await expect(host.run('bounded', 'twice', { code: 'same' })).rejects.toThrow('another row already has code "same"');
    expect(await store.extensionRows('bounded', 'notes')).toEqual([]);
    host.close();
  });

  test('the writes are checked again when kept: a value another took meanwhile refuses the whole action', async () => {
    const { store } = await installed('meanwhile');
    await store.commitExtensionWork('bounded', [{ k: 'save', collection: 'notes', id: 'x1', data: { title: 'First', code: 'z' }, unique: ['code'], fresh: true }]);
    await expect(
      store.commitExtensionWork('bounded', [
        { k: 'add', collection: 'counts', id: 'all', fresh: {}, by: { n: 2 } },
        { k: 'save', collection: 'notes', id: 'x2', data: { title: 'Second', code: 'z' }, unique: ['code'], fresh: true },
      ]),
    ).rejects.toThrow('another row already has code "z"');
    expect(await store.extensionRow('bounded', 'counts', 'all')).toBeNull();
    expect((await store.extensionRows('bounded', 'notes')).map((n) => n.id)).toEqual(['x1']);
  });
});

describe('at most four calls at once (d1)', () => {
  test('the fifth and sixth wait their turn, then run', async () => {
    const { host, metrics } = await installed('places');
    const calls = Array.from({ length: 6 }, () => host.run('bounded', 'wait', { ms: 400 }));
    await Bun.sleep(200);
    expect(metrics.extension('bounded')).toMatchObject({ running: EXTENSION_CALLS_AT_ONCE, waiting: 2 });
    expect(await Promise.all(calls)).toEqual(Array(6).fill('waited'));
    expect(metrics.extension('bounded')).toMatchObject({ running: 0, waiting: 0, runs: 6 });
    host.close();
  });

  test('one call more than may wait is refused at once', async () => {
    const { host, metrics } = await installed('busy', { waitingMax: 1 });
    const calls = Array.from({ length: 5 }, () => host.run('bounded', 'wait', { ms: 300 }));
    await expect(host.run('bounded', 'wait', { ms: 1 })).rejects.toThrow('Bounded is busy');
    await Promise.all(calls);
    expect(metrics.extension('bounded').refused).toBe(1);
    host.close();
  });
});

describe('crashes and memory (d2)', () => {
  test(`an extension that crashes ${CRASHES_MAX} times in ten minutes is turned off, and says why until turned on`, async () => {
    const { store, host, metrics, log } = await installed('crashes');
    for (let i = 0; i < CRASHES_MAX; i++) await expect(host.run('bounded', 'die', {})).rejects.toThrow('stopped');
    // The last crash is told once its process is gone.
    for (let i = 0; i < 50 && (await store.extension('bounded'))?.enabled; i++) await Bun.sleep(20);
    expect((await store.extension('bounded'))?.enabled).toBe(false);
    const stopped = await store.extensionStopped('bounded');
    expect(stopped).toMatchObject({ reason: 'its process stopped by itself', crashes: CRASHES_MAX });
    expect(metrics.extension('bounded').crashes).toBe(CRASHES_MAX);
    expect(log.at(-1)).toContain('Bounded was turned off: it crashed 5 times in 10 minutes');
    await expect(host.run('bounded', 'wait', { ms: 1 })).rejects.toThrow('Bounded is turned off');
    await host.enable('bounded', true);
    expect(await store.extensionStopped('bounded')).toBeNull();
    expect(await host.run('bounded', 'wait', { ms: 1 })).toBe('waited');
    host.close();
  });

  test('four crashes, then ten quiet minutes, and the count starts again', async () => {
    let now = Date.now();
    const { store, host } = await installed('window', { now: () => now });
    for (let i = 0; i < CRASHES_MAX - 1; i++) await expect(host.run('bounded', 'die', {})).rejects.toThrow('stopped');
    now += 10 * 60_000 + 1;
    await expect(host.run('bounded', 'die', {})).rejects.toThrow('stopped');
    await Bun.sleep(100);
    expect((await store.extension('bounded'))?.enabled).toBe(true);
    host.close();
  });

  test('an action that does not answer in time counts as a crash, and what it wrote is dropped', async () => {
    const { host, metrics } = await installed('late');
    await expect(host.run('bounded', 'never', {})).rejects.toThrow('did not answer within 1 seconds');
    expect(metrics.extension('bounded')).toMatchObject({ crashes: 1, dropped: 1 });
    host.close();
  });

  test('a route anyone may ask that does not answer is stopped, but never turns the extension off', async () => {
    const { store, host, metrics } = await installed('late-route');
    for (let i = 0; i < CRASHES_MAX; i++) await expect(host.run('bounded', 'never', {}, true)).rejects.toThrow('did not answer within 1 seconds');
    await Bun.sleep(100);
    expect((await store.extension('bounded'))?.enabled).toBe(true);
    expect(metrics.extension('bounded').crashes).toBe(CRASHES_MAX);
    host.close();
  }, 15_000);

  test.if(process.platform === 'linux')('a process that holds more memory than its limit is stopped', async () => {
    // A limit below what any Bun process holds: the first look stops it.
    const { host, metrics, log } = await installed('memory', { memoryMb: 1 });
    await expect(host.run('bounded', 'wait', { ms: 5000 })).rejects.toThrow(/Bounded was stopped: it held \d+ MB of memory, more than its 1 MB/);
    expect(metrics.extension('bounded').crashes).toBe(1);
    expect(log.some((line) => line.includes('more than its 1 MB'))).toBe(true);
    host.close();
  });
});

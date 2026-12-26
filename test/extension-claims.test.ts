/**
 * A name an extension's action holds while it runs (ADR 0110 d6): work asked
 * for twice at the same moment is done once.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_FORMAT } from '../src/core/index.ts';
import { ExtensionWork } from '../src/site/extension-work.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-claims-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** `label` asks the outside once for each order: it claims, looks, asks, and keeps what it was given. */
const CODE = `export const actions = {
  label: async (input, host) => {
    await host.claim('label:' + input.order);
    const had = (await host.collections.find('labels', { where: { order: input.order } })).rows[0];
    if (had) return had.number;
    const number = (await host.fetch('https://courier.example/' + input.order)).body;
    if (input.fail) throw new Error('it failed');
    await host.collections.insert('labels', { order: input.order, number });
    return number;
  },
  two: async (input, host) => {
    await host.claim('a');
    await host.claim('a');
    await host.claim('b');
  },
  named: async (input, host) => host.claim(input.name),
  stuck: async (input, host) => {
    await host.claim('label:' + input.order);
    await new Promise(() => {});
  },
};`;
const PACKAGE = JSON.stringify({
  format: EXTENSION_FORMAT,
  manifest: {
    name: 'labels',
    displayName: 'Labels',
    version: '1.0.0',
    egress: ['courier.example'],
    collections: [{ name: 'labels', label: 'Labels', fields: [{ key: 'order', label: 'Order', kind: 'text' }, { key: 'number', label: 'Number', kind: 'text' }] }],
    actions: [
      { name: 'label', label: 'Label', reads: ['labels'], writes: ['labels'], timeoutSeconds: 10 },
      { name: 'two', label: 'Two' },
      { name: 'named', label: 'Named' },
      { name: 'stuck', label: 'Stuck', timeoutSeconds: 1 },
    ],
  },
  code: CODE,
});

/** The courier: slow, and it gives another number each time it is asked. */
function courier() {
  const asked: string[] = [];
  let at = 0;
  let most = 0;
  const fetch = async (url: string) => {
    asked.push(new URL(url).pathname.slice(1));
    most = Math.max(most, ++at);
    await Bun.sleep(80);
    at--;
    return new Response(`N${asked.length}`);
  };
  return { asked, fetch: fetch as unknown as typeof globalThis.fetch, most: () => most };
}

const claims = (store: Store) => store.database().rows<{ name: string }>('SELECT name FROM extension_claims');

describe('a name claimed', () => {
  test('two that ask at once: the second waits, then finds what the first did', async () => {
    const store = await Store.open(join(dir, 'once.db'));
    const { asked, fetch } = courier();
    const host = extensionHost(store, { log: () => {}, fetch });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    expect(await Promise.all([1, 2, 3].map(() => host.run('labels', 'label', { order: 'o1' })))).toEqual(['N1', 'N1', 'N1']);
    expect(asked).toEqual(['o1']);
    expect(await store.extensionRows('labels', 'labels')).toHaveLength(1);
    expect(await claims(store)).toEqual([]);
    host.close();
  });

  test('also in two processes on one database', async () => {
    const store = await Store.open(join(dir, 'processes.db'));
    const { asked, fetch } = courier();
    const one = extensionHost(store, { log: () => {}, fetch });
    await one.install(PACKAGE, (await one.offer(PACKAGE)).sha256);
    const other = extensionHost(store, { log: () => {}, fetch });
    expect(await Promise.all([one.run('labels', 'label', { order: 'o1' }), other.run('labels', 'label', { order: 'o1' })])).toEqual(['N1', 'N1']);
    expect(asked).toEqual(['o1']);
    one.close();
    other.close();
  });

  test('other names go on side by side', async () => {
    const store = await Store.open(join(dir, 'beside.db'));
    const { asked, fetch, most } = courier();
    const host = extensionHost(store, { log: () => {}, fetch });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await Promise.all(['o1', 'o2', 'o3'].map((order) => host.run('labels', 'label', { order })));
    expect(asked.sort()).toEqual(['o1', 'o2', 'o3']);
    expect(most()).toBe(3);
    host.close();
  });

  test('given back by an action that fails, or does not answer in time', async () => {
    const store = await Store.open(join(dir, 'failed.db'));
    const { fetch } = courier();
    const host = extensionHost(store, { log: () => {}, fetch });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await expect(host.run('labels', 'label', { order: 'o1', fail: true })).rejects.toThrow('it failed');
    expect(await host.run('labels', 'label', { order: 'o1' })).toBe('N2');
    await expect(host.run('labels', 'stuck', { order: 'o1' })).rejects.toThrow('did not answer within 1 seconds');
    expect(await claims(store)).toEqual([]);
    expect(await host.run('labels', 'label', { order: 'o1' })).toBe('N2');
    host.close();
  });

  test('one for each action, of 1 to 120 characters', async () => {
    const store = await Store.open(join(dir, 'names.db'));
    const host = extensionHost(store, { log: () => {} });
    await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
    await expect(host.run('labels', 'two', {})).rejects.toThrow('this action holds "a" already: an action claims one name');
    for (const name of ['', 'x'.repeat(121), 'a\nb']) await expect(host.run('labels', 'named', { name })).rejects.toThrow('a name claimed is 1 to 120 characters');
    expect(await claims(store)).toEqual([]);
    host.close();
  });

  test('held too long, whoever waits is told to try again, before its own time is up', async () => {
    const store = await Store.open(join(dir, 'late.db'));
    const first = new ExtensionWork(store, 'labels');
    await first.claim('a', 10);
    const second = new ExtensionWork(store, 'labels');
    const from = Date.now();
    await expect(second.claim('a', 0.6)).rejects.toThrow('"a" is being done by another of its actions: try again shortly');
    expect(Date.now() - from).toBeLessThan(600);
    await second.end();
    // Refused, it took nothing from the first; another extension's names are its own.
    expect(await claims(store)).toEqual([{ name: 'a' }]);
    const other = new ExtensionWork(store, 'other');
    await other.claim('a', 1);
    await other.end();
    await first.end();
    await second.end();
    expect(await claims(store)).toEqual([]);
  });

  test('an action that ends while it still waits holds nothing afterwards', async () => {
    const store = await Store.open(join(dir, 'ended.db'));
    const first = new ExtensionWork(store, 'labels');
    await first.claim('a', 10);
    const second = new ExtensionWork(store, 'labels');
    const waiting = second.claim('a', 10).catch((error: Error) => error.message);
    const ended = second.end();
    await first.end();
    expect(await waiting).toBe('that action has ended');
    await ended;
    expect(await claims(store)).toEqual([]);
  });
});

const databases: [string, string][] = [['SQLite', join(dir, 'claims.db')]];
if (process.env.UHLAKA_TEST_POSTGRES) databases.push(['Postgres', process.env.UHLAKA_TEST_POSTGRES]);
if (process.env.UHLAKA_TEST_MYSQL) databases.push(['MySQL', process.env.UHLAKA_TEST_MYSQL]);
for (const [name, address] of databases) {
  test(`${name}: of many that ask at once one has the name; run out, the next one has it`, async () => {
    const store = await Store.open(address);
    const now = new Date('2026-12-24T10:00:00Z');
    const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    await store.uninstallExtension('labels');
    const ask = (holder: string, at: Date) => store.claimForExtension('labels', 'a', holder, new Date(at.getTime() + 60_000), at);
    expect((await Promise.all(['h1', 'h2', 'h3', 'h4'].map((h) => ask(h, now)))).filter(Boolean)).toHaveLength(1);
    expect(await ask('h5', now)).toBe(false);
    expect((await Promise.all(['h6', 'h7'].map((h) => ask(h, later(2))))).filter(Boolean)).toHaveLength(1);
    // The one that ran out gives nothing back that is another's.
    await store.endExtensionClaim('labels', 'a', 'h1');
    expect(await ask('h8', later(2))).toBe(false);
    await store.uninstallExtension('labels');
    expect(await ask('h9', now)).toBe(true);
    await store.uninstallExtension('labels');
    await store.close();
  });
}

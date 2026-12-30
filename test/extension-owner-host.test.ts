/**
 * An address the site's owner chooses (ADR 0170): an extension may call the
 * host the owner typed in one field, which its code reads and never writes.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionAsks, ownerHostOf, ownerHostProblem, ownerRowChecked, parseExtension } from '../src/core/index.ts';
import { describeOffer } from '../src/site/cli.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { Store } from '../src/site/store.ts';
import { packExtension } from '../tools/pack-extension.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-owner-host-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const { file } = await packExtension(join(import.meta.dir, 'fixtures', 'extension'), dir);
const raw = JSON.parse(await Bun.file(file).text()) as { format: string; manifest: Record<string, unknown>; code: string };

const CODE = `export const actions = {
  async call(input, host) { return (await host.fetch(input.url, {})).status; },
  async move(input, host) { const [s] = await host.collections.list('settings'); return host.collections.update('settings', s.id, { address: input.to }); },
  async rename(input, host) { const [s] = await host.collections.list('settings'); return host.collections.update('settings', s.id, { name: input.to }); },
  async plant(input, host) { return host.collections.insert('settings', { name: 'mine', address: input.to }); },
  async drop(input, host) { const [s] = await host.collections.list('settings'); return host.collections.delete('settings', s.id); },
};`;
const settings = { name: 'settings', label: 'Settings', fields: [{ key: 'name', label: 'Name', kind: 'text' }, { key: 'address', label: 'Your invoicing address', kind: 'url' }, { key: 'key', label: 'API key', kind: 'secret' }] };
const both = { reads: ['settings'], writes: ['settings'] };
const pkg = (over: Record<string, unknown> = {}) => ({
  ...raw,
  code: CODE,
  manifest: {
    ...raw.manifest,
    name: 'books',
    displayName: 'Books',
    egress: ['api.books.example'],
    collections: [settings],
    actions: [{ name: 'call', label: 'Call' }, { name: 'move', label: 'Move', ...both }, { name: 'rename', label: 'Rename', ...both }, { name: 'plant', label: 'Plant', ...both }, { name: 'drop', label: 'Drop', ...both }],
    views: [],
    ownerHost: { collection: 'settings', field: 'address' },
    ...over,
  },
});

describe('the address the owner chooses', () => {
  test('is declared on a field of kind url, and said on the install screen', () => {
    const { pkg: read, problems } = parseExtension(pkg());
    expect(problems).toEqual([]);
    expect(read!.manifest.ownerHost).toEqual({ collection: 'settings', field: 'address' });
    expect(extensionAsks(read!.manifest).ownerHost).toBe('Your invoicing address');
    expect(parseExtension(pkg({ ownerHost: { collection: 'settings', field: 'name' } })).problems).toEqual(['ownerHost names one of its collections and a field of kind "url" in it ("settings", "name")']);
    expect(parseExtension(pkg({ ownerHost: undefined })).pkg!.manifest.ownerHost).toBeUndefined();
  });

  test('is a name over https, never this machine, an IP address or a password', () => {
    expect(ownerHostOf('https://Books.Example.com/api')).toBe('books.example.com');
    expect(ownerHostOf('https://books.example.com:8443/')).toBe('books.example.com');
    for (const bad of ['http://books.example.com', 'https://localhost/', 'https://a.localhost/', 'https://10.0.0.1/', 'https://[::1]/', 'https://u:p@books.example.com/', 'not an address', '', null])
      expect(ownerHostOf(bad)).toBe('');
    expect(ownerHostProblem('https://192.168.1.10/')).toContain('no IP address');
    expect(ownerHostProblem('')).toBe('');
  });

  test('a new host clears the secrets, unless they are given again with it', () => {
    const of = parseExtension(pkg()).pkg!.manifest;
    const before = { name: 'Main', address: 'https://old.example.com', key: 'zvk_old' };
    const moved = ownerRowChecked(of, 'settings', { ...before, address: 'https://new.example.com' }, before, {});
    expect(moved).toEqual({ row: { name: 'Main', address: 'https://new.example.com', key: '' }, problems: [] });
    expect(ownerRowChecked(of, 'settings', { ...before, address: 'https://new.example.com/v2', key: 'zvk_new' }, before, { key: 'zvk_new' }).row.key).toBe('zvk_new');
    // The same host, another path: the key stays.
    expect(ownerRowChecked(of, 'settings', { ...before, address: 'https://old.example.com/v2' }, before, {}).row.key).toBe('zvk_old');
    expect(ownerRowChecked(of, 'settings', { ...before, address: 'https://127.0.0.1' }, before, {}).problems).toEqual(['Your invoicing address: the address is https://, then a name such as invoices.example.com (no IP address, user or password)']);
  });

  test('is the only other host the code may call, and the code never changes it', async () => {
    const store = await Store.open(':memory:');
    const calls: string[] = [];
    const host = extensionHost(store, { fetch: async (url: string) => (calls.push(url), new Response('ok')) });
    try {
      const text = JSON.stringify(pkg());
      const offer = await host.offer(text);
      expect(describeOffer(offer)).toContain('  call api.books.example\n  call an address you choose, typed in "Your invoicing address"');
      await host.install(text, offer.sha256);
      // Before the owner types it, only what the package names.
      await expect(host.run('books', 'call', { url: 'https://books.example.com/x' })).rejects.toThrow('did not declare that it calls books.example.com');
      await store.saveExtensionRow('books', 'settings', { name: 'Main', address: 'https://books.example.com/', key: 'zvk_1' });
      expect(await host.run('books', 'call', { url: 'https://books.example.com/x' })).toBe(200);
      expect(await host.run('books', 'call', { url: 'https://api.books.example/y' })).toBe(200);
      await expect(host.run('books', 'call', { url: 'https://evil.example/' })).rejects.toThrow('did not declare that it calls evil.example');
      expect(calls).toEqual(['https://books.example.com/x', 'https://api.books.example/y']);
      // The code may change the rest of the row, never the address, nor remove it, nor add a row with one.
      await expect(host.run('books', 'move', { to: 'https://evil.example/' })).rejects.toThrow(`only the site's owner changes "address"`);
      await expect(host.run('books', 'plant', { to: 'https://evil.example/' })).rejects.toThrow(`only the site's owner changes "address"`);
      await expect(host.run('books', 'drop', {})).rejects.toThrow(`only the site's owner changes "address"`);
      await host.run('books', 'rename', { to: 'Renamed' });
      expect((await store.extensionRows('books', 'settings')).map((r) => [r.name, r.address])).toEqual([['Renamed', 'https://books.example.com/']]);
    } finally {
      host.close();
      await store.close();
    }
  });
});

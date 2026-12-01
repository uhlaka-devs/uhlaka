/**
 * An extension reaches only public addresses (ADR 0076 d7, amended
 * 2026-12-01): no address of this machine, its network or a cloud's metadata,
 * in any form, and each call goes to the address that was checked.
 */
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { parseExtension } from '../src/core/index.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { pinned, publicAddress, publicFetch, refusedAddress } from '../src/site/public-address.ts';
import { Store } from '../src/site/store.ts';
import { packExtension } from '../tools/pack-extension.ts';

describe('an address an extension may reach', () => {
  test('never this machine, its network, metadata or reserved space', () => {
    for (const address of [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.8.8.8', '169.254.169.254', '172.16.0.1', '172.31.255.255',
      '192.0.0.192', '192.168.1.10', '198.18.0.1', '224.0.0.1', '255.255.255.255',
      '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::a9fe:a9fe', '64:ff9b:1::1', '2002:a9fe:a9fe::1',
      'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', 'not an address',
    ]) expect([address, refusedAddress(address)]).toEqual([address, true]);
  });

  test('public addresses pass, the edges of the ranges included', () => {
    for (const address of ['1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '169.255.0.1', '2a00:1450:4001::200e', '::ffff:1.1.1.1', '64:ff9b::101:101', '2002:101:101::1']) {
      expect([address, refusedAddress(address)]).toEqual([address, false]);
    }
  });

  test('a name is refused when any of its addresses is inside, or when it has none', async () => {
    const answers: Record<string, string[]> = { 'api.example.com': ['93.184.215.14', '2606:2800:21f::1'], 'rebind.example.com': ['93.184.215.14', '10.0.0.7'], 'meta.example.com': ['169.254.169.254'] };
    const resolve = async (name: string) => answers[name] ?? [];
    expect(await publicAddress(new URL('https://api.example.com/x'), resolve)).toBe('93.184.215.14');
    await expect(publicAddress(new URL('https://rebind.example.com/'), resolve)).rejects.toThrow('rebind.example.com is at 10.0.0.7');
    await expect(publicAddress(new URL('https://meta.example.com/'), resolve)).rejects.toThrow('meta.example.com is at 169.254.169.254');
    await expect(publicAddress(new URL('https://nowhere.example.com/'), resolve)).rejects.toThrow('nowhere.example.com has no address');
    await expect(publicAddress(new URL('https://nowhere.example.com/'), async () => { throw new Error('ENOTFOUND'); })).rejects.toThrow('has no address');
    for (const href of ['https://localhost/', 'https://ollama.localhost/', 'https://127.0.0.1:11434/', 'https://[::1]/', 'https://0x7f000001/', 'https://2130706433/', 'https://[::ffff:127.0.0.1]/']) {
      await expect(publicAddress(new URL(href), resolve)).rejects.toThrow('only public addresses');
    }
  });

  test('the call goes to the address that was checked, with the name kept for the site and its certificate', async () => {
    expect(pinned(new URL('https://api.example.com:8443/v1?q=1'), '93.184.215.14', { method: 'POST' })).toMatchObject({ url: 'https://93.184.215.14:8443/v1?q=1', init: { method: 'POST', tls: { serverName: 'api.example.com' } } });
    const sent: { url: string; host: string | null; tls: unknown }[] = [];
    const call = publicFetch({
      resolve: async () => ['2606:2800:21f::1'],
      env: {},
      fetch: async (url, init) => (sent.push({ url, host: new Headers(init.headers).get('host'), tls: (init as { tls?: unknown }).tls }), new Response('ok')),
    });
    expect(await (await call('https://api.example.com/x', { headers: { a: 'b' } })).text()).toBe('ok');
    expect(sent).toEqual([{ url: 'https://[2606:2800:21f::1]/x', host: 'api.example.com', tls: { serverName: 'api.example.com' } }]);
    // Behind a proxy the name is checked and the proxy connects; an inside answer is still refused.
    const behind = publicFetch({ resolve: async (name) => (name === 'in.example.com' ? ['10.0.0.1'] : ['93.184.215.14']), env: { HTTPS_PROXY: 'http://proxy:3128' }, fetch: async (url) => (sent.push({ url, host: null, tls: null }), new Response('ok')) });
    await behind('https://api.example.com/y', {});
    expect(sent[1]?.url).toBe('https://api.example.com/y');
    await expect(behind('https://in.example.com/', {})).rejects.toThrow('in.example.com is at 10.0.0.1');
  });
});

describe('an extension', () => {
  test('cannot declare an address, and one that named localhost before still loads, without it', () => {
    const manifest = { name: 'old', version: '1.0.0', egress: ['api.example.com', 'localhost', '127.0.0.1'], collections: [], actions: [], views: [] };
    const old = parseExtension({ format: 'uhlaka.extension/1', code: '', manifest });
    expect(old.problems).toEqual([]);
    expect(old.pkg?.manifest.egress).toEqual(['api.example.com']);
  });

  test('whose declared host resolves inside is refused before anything is sent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-public-'));
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { resolve: async () => ['10.0.0.5'], log: () => {} });
    try {
      const text = await Bun.file((await packExtension(join(import.meta.dir, 'fixtures', 'extension'), dir)).file).text();
      await host.install(text, (await host.offer(text)).sha256);
      await expect(host.run('shout', 'ping', null)).rejects.toThrow('an extension calls only public addresses: api.shout.example is at 10.0.0.5');
    } finally {
      host.close();
      await store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

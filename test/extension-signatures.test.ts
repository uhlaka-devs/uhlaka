/**
 * Extensions signed, listed and kept to the versions they work with
 * (ADR 0096): a released program installs only a signed package, by Uhlaka's
 * key or one the owner trusted; a new version keeps its key; the list offers
 * what is out, and a file only from its releases, with the SHA-256 it names;
 * an extension outside its versions is off.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseExtension } from '../src/core/index.ts';
import { type CatalogEntry, catalog, CATALOG_URL, changesSince, cleanCatalog, filesUnder } from '../src/site/catalog.ts';
import { describeOffer, signedLine } from '../src/site/cli.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { startEditor } from '../src/site/server.ts';
import { cleanTrustedKeys, fingerprint, makeKey, readKeyFile, signatureHolds, signerOf, signPackage, UHLAKA_KEYS } from '../src/site/signature.ts';
import { Store } from '../src/site/store.ts';
import { SHIPPED_STATS } from '../src/site/shipped.ts';
import { outsideRange } from '../src/site/update.ts';
import { VERSION } from '../src/site/version.ts';
import { keyCommand } from '../tools/extension-key.ts';
import { nextBreaking, packExtension } from '../tools/pack-extension.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-signatures-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const fixture = join(import.meta.dir, 'fixtures', 'extension');
const uhlakaKey = makeKey('uhlaka-test');
const authorKey = makeKey('author-test');
const otherKey = makeKey('other-test');
const KEYS = { 'uhlaka-test': uhlakaKey.jwk.x };
const write = async (name: string, key: unknown) => {
  const file = join(dir, `${name}.key.json`);
  await Bun.write(file, JSON.stringify(key));
  return file;
};
const pack = async (key: unknown, out: string): Promise<string> => {
  await Bun.write(join(out, '.keep'), '');
  return Bun.file((await packExtension(fixture, out, key ? await write(`k-${out.length}-${Math.random()}`, key) : undefined)).file).text();
};
const BY_UHLAKA = await pack(uhlakaKey, join(dir, 'uhlaka'));
const BY_AUTHOR = await pack(authorKey, join(dir, 'author'));
const BY_OTHER = await pack(otherKey, join(dir, 'other'));
const UNSIGNED = await pack(null, join(dir, 'unsigned'));
const raw = (text: string) => JSON.parse(text) as { format: string; manifest: Record<string, unknown>; code: string; signature?: Record<string, string> };
const resign = (changed: ReturnType<typeof raw>, key = authorKey) => {
  const { signature: _, ...rest } = changed;
  return JSON.stringify({ ...rest, signature: signPackage(rest, key) });
};

describe('a signature', () => {
  test('covers the format, the manifest and the code; a change after signing breaks it', () => {
    const one = raw(BY_AUTHOR);
    const signature = one.signature as { key: string; publicKey: string; value: string };
    expect(signature.key).toBe('author-test');
    expect(signatureHolds(one, signature)).toBe(true);
    expect(signatureHolds({ ...one, code: `${one.code}\n// more` }, signature)).toBe(false);
    expect(signatureHolds({ ...one, manifest: { ...one.manifest, egress: ['evil.example'] } }, signature)).toBe(false);
    expect(fingerprint(signature.publicKey)).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
  });

  test('is read from the key file the tool writes, and that file is refused when it is not one', async () => {
    const lines: string[] = [];
    const file = await keyCommand(['made-key', dir], (l) => lines.push(l));
    const read = readKeyFile(await Bun.file(file).json());
    expect(read.key).toBe('made-key');
    expect(lines.join('\n')).toContain(`Fingerprint: ${fingerprint(read.jwk.x)}`);
    await expect(keyCommand(['made-key', dir], () => {})).rejects.toThrow('a key is made once');
    expect(() => readKeyFile({ key: 'x' })).toThrow('not a key file');
    expect(() => makeKey('Bad Name')).toThrow("a key's name");
  });

  test('decides who signed: Uhlaka, a key trusted, a new one; and refuses the rest', () => {
    const trusted = [{ key: 'author-test', publicKey: authorKey.jwk.x, publisher: 'Author', trustedAt: '' }];
    expect(signerOf(raw(BY_UHLAKA), { trusted, uhlaka: KEYS, unsigned: false }).by).toBe('uhlaka');
    expect(signerOf(raw(BY_AUTHOR), { trusted, uhlaka: KEYS, unsigned: false })).toMatchObject({ by: 'trusted', publisher: 'Author' });
    expect(signerOf(raw(BY_OTHER), { trusted, uhlaka: KEYS, unsigned: false })).toMatchObject({ by: 'new', key: 'other-test' });
    expect(() => signerOf(raw(UNSIGNED), { trusted, uhlaka: KEYS, unsigned: false })).toThrow('it is not signed');
    expect(signerOf(raw(UNSIGNED), { trusted, uhlaka: KEYS, unsigned: true }).by).toBe('unsigned');
    expect(() => signerOf({ ...raw(BY_AUTHOR), signature: { key: 'x' } }, { trusted, uhlaka: KEYS, unsigned: true })).toThrow('not one this program reads');
    // A key named as Uhlaka's, with another public half, is not Uhlaka's.
    expect(signerOf(raw(BY_OTHER), { trusted: [], uhlaka: { 'other-test': authorKey.jwk.x }, unsigned: false }).by).toBe('new');
    // A new version: the installed one's key, or Uhlaka's.
    const installed = { signature: raw(BY_AUTHOR).signature };
    expect(() => signerOf(raw(BY_OTHER), { trusted, uhlaka: KEYS, unsigned: false, installed })).toThrow('signed by another key');
    expect(signerOf(raw(BY_UHLAKA), { trusted, uhlaka: KEYS, unsigned: false, installed }).by).toBe('uhlaka');
    expect(cleanTrustedKeys([...trusted, { key: 'bad key', publicKey: 'x' }, 'no'])).toEqual(trusted);
  });

  test('Uhlaka’s own key is carried by the program, with the fingerprint it publishes', () => {
    expect(Object.entries(UHLAKA_KEYS).map(([key, publicKey]) => `${key} ${fingerprint(publicKey)}`)).toEqual(['uhlaka-2026 7158 acff 61a7 d023 5622 71b1 3a59 e4bf']);
  });

  test('is said before installing, in words', () => {
    expect(signedLine({ by: 'uhlaka', key: 'k', fingerprint: 'f' })).toBe('Signed by Uhlaka (key k, f).');
    expect(signedLine({ by: 'trusted', key: 'k', fingerprint: 'f', publisher: 'Ana' })).toContain('Signed by Ana, whose key you trusted');
    expect(signedLine({ by: 'new', key: 'k', fingerprint: 'f' })).toContain('installing it trusts this key');
    expect(signedLine({ by: 'program' })).toBe('It comes with this program.');
    expect(signedLine({ by: 'unsigned' })).toContain('runs from its sources');
  });
});

describe('a released program', () => {
  test('installs only signed packages, trusts a new key once installed, and keeps the key of an installed one', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { keys: KEYS, unsigned: false });
    try {
      await expect(host.offer(UNSIGNED)).rejects.toThrow('Shout: it is not signed');
      const changed = raw(BY_AUTHOR);
      changed.manifest = { ...changed.manifest, egress: ['evil.example'] };
      await expect(host.offer(JSON.stringify(changed))).rejects.toThrow('its signature does not hold');

      const offer = await host.offer(BY_OTHER);
      expect(offer.signer).toMatchObject({ by: 'new', key: 'other-test' });
      expect(describeOffer(offer)).toContain('Signed by a key this site does not know yet: other-test');
      await host.install(BY_OTHER, offer.sha256);
      expect(cleanTrustedKeys(await store.extensionKeys())).toMatchObject([{ key: 'other-test', publicKey: otherKey.jwk.x, publisher: 'uhlaka tests' }]);
      expect((await store.extension('shout'))?.signature?.key).toBe('other-test');
      expect((await host.offer(BY_OTHER)).signer.by).toBe('trusted');

      // Another author's file for the same name is refused; Uhlaka's is not.
      await expect(host.offer(BY_AUTHOR)).rejects.toThrow('signed by another key');
      expect((await host.offer(BY_UHLAKA)).signer.by).toBe('uhlaka');
      await host.install(BY_UHLAKA, (await host.offer(BY_UHLAKA)).sha256);
      expect(cleanTrustedKeys(await store.extensionKeys())).toHaveLength(1);
    } finally {
      host.close();
      await store.close();
    }
  });

  test('checks the signature again each time an extension starts (ADR 0117 d8)', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { keys: KEYS, unsigned: false });
    try {
      await host.install(BY_OTHER, (await host.offer(BY_OTHER)).sha256);
      // It starts (what its action then asks of the network is beside the point here).
      const started = async (): Promise<boolean> => !String(await host.run('shout', 'ping', null).catch((error: Error) => error.message)).includes('did not start');
      expect(await started()).toBe(true);
      host.close();
      // Code changed where it is kept, after it was installed: it does not start.
      const changed = raw(BY_OTHER);
      changed.code = `${changed.code}\n// planted`;
      await store.rawForTests('UPDATE extensions SET package = ? WHERE name = ?', [JSON.stringify(changed), 'shout']);
      await expect(host.run('shout', 'ping', null)).rejects.toThrow('Shout did not start: its signature does not hold');
      // As it was, but its key no longer trusted by the owner: it does not start either.
      await store.rawForTests('UPDATE extensions SET package = ? WHERE name = ?', [BY_OTHER, 'shout']);
      expect(await started()).toBe(true);
      host.close();
      await store.setExtensionKeys([]);
      await expect(host.run('shout', 'ping', null)).rejects.toThrow('Shout did not start: it is signed by a key this site no longer trusts');
    } finally {
      host.close();
      await store.close();
    }
  });

  test('installs the statistics it carries, which are its own bytes', async () => {
    const { SHIPPED_STATS } = await import('../src/site/shipped.ts');
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { keys: KEYS, unsigned: false });
    try {
      expect((await host.offer(SHIPPED_STATS)).signer).toEqual({ by: 'program' });
      // The same package, one byte changed, is any other file.
      await expect(host.offer(`${SHIPPED_STATS} `)).rejects.toThrow('it is not signed');
    } finally {
      host.close();
      await store.close();
    }
  });
});

describe('the versions of the program an extension works with', () => {
  test('are written when packed, from the first: the next major version, and 2.0.0 from 0.x (ADR 0141 d1)', async () => {
    expect([nextBreaking('0.1.0'), nextBreaking('0.3.2-alpha.1'), nextBreaking('1.4.0'), nextBreaking('2.0.0')]).toEqual(['2.0.0', '2.0.0', '2.0.0', '3.0.0']);
    expect(raw(BY_AUTHOR).manifest.uhlakaMaxVersion).toBe('2.0.0');
    expect(parseExtension(raw(BY_AUTHOR)).pkg?.manifest.uhlakaMaxVersion).toBe('2.0.0');
    expect(parseExtension({ ...raw(BY_AUTHOR), manifest: { ...raw(BY_AUTHOR).manifest, uhlakaMaxVersion: 'soon' } }).problems).toContain('uhlakaMaxVersion is like 0.2.0 ("soon")');
  });

  test('let the statistics the program carries work with this version and with every 1.x, beta 1 first (ADR 0141 d1)', () => {
    const manifest = JSON.parse(SHIPPED_STATS).manifest;
    for (const version of [VERSION, '1.0.0-beta.1', '1.0.0', '1.9.0']) expect(outsideRange(manifest, version)).toBeNull();
    expect(outsideRange(manifest, '2.0.0-beta.1')).toContain('before 2.0.0');
  });

  test('take an extension packed in 0.x from the last alpha to beta 1 and on to 1.x', () => {
    const packed = { uhlakaMinVersion: '0.1.0-alpha.18', uhlakaMaxVersion: nextBreaking('0.1.0-alpha.18') };
    for (const version of ['0.1.0-alpha.17', '0.1.0-alpha.18', '1.0.0-beta.1', '1.0.0', '1.4.2']) expect(outsideRange(packed, version)).toBeNull();
  });

  test('are compared with the program’s version without its pre-release', () => {
    const range = (min: string, max: string) => outsideRange({ uhlakaMinVersion: min, uhlakaMaxVersion: max }, '0.1.0-alpha.13');
    expect(range('0.1.0', '0.2.0')).toBeNull();
    expect(range('0.1.0', '')).toBeNull();
    expect(range('0.2.0', '0.3.0')).toContain('needs version 0.2.0 of this program or newer; this is 0.1.0-alpha.13');
    expect(range('0.0.1', '0.1.0')).toContain('works with versions of this program before 0.1.0');
  });

  test('keep one outside them from installing, and turn off one installed, until a version that fits', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store, { keys: KEYS, unsigned: false });
    try {
      const old = raw(BY_AUTHOR);
      old.manifest = { ...old.manifest, uhlakaMinVersion: '0.0.1', uhlakaMaxVersion: '0.1.0' };
      await expect(host.offer(resign(old))).rejects.toThrow('Shout: it works with versions of this program before 0.1.0');

      // Installed while it fitted (the version is what the store reads): off now, its switch kept.
      const fits = raw(BY_AUTHOR);
      await store.installExtension({ ...old, signature: undefined }, 'x');
      const off = await store.extension('shout');
      expect([off?.enabled, off?.switchedOn, off?.outside]).toEqual([false, true, `it works with versions of this program before 0.1.0; this is ${VERSION} (install a newer version of it)`]);
      await expect(host.enable('shout', true)).rejects.toThrow('Shout: it works with versions');
      await expect(host.run('shout', 'ping', null)).rejects.toThrow('turned off');
      await store.installExtension(fits, 'y');
      expect((await store.extension('shout'))?.enabled).toBe(true);
    } finally {
      host.close();
      await store.close();
    }
  });
});

const entry = (over: Partial<CatalogEntry> = {}): Record<string, unknown> => ({
  name: 'shout',
  displayName: 'Shout',
  description: 'Says it louder',
  publisher: 'uhlaka tests',
  version: '1.0.0',
  uhlakaMinVersion: '0.1.0',
  uhlakaMaxVersion: '2.0.0',
  url: 'https://github.com/uhlaka-devs/uhlaka-extensions/releases/download/shout-v1.0.0/shout-1.0.0.uhlaka-extension',
  sha256: new Bun.CryptoHasher('sha256').update(BY_UHLAKA).digest('hex'),
  changes: [
    { version: '1.0.0', notes: 'Louder.' },
    { version: '0.9.0', notes: 'First.' },
  ],
  ...over,
});

describe('the list of extensions', () => {
  test('keeps only whole entries whose file is that extension’s own release', () => {
    const list = cleanCatalog({
      extensions: [
        entry(),
        entry({ name: 'shout' }),
        entry({ name: 'elsewhere', url: 'https://evil.example/shout.uhlaka-extension' }),
        entry({ name: 'other', url: 'https://github.com/uhlaka-devs/uhlaka-extensions/releases/download/shout-v1.0.0/x' }),
        entry({ name: 'climb', url: 'https://github.com/uhlaka-devs/uhlaka-extensions/releases/download/climb-v1.0.0/../../x' }),
        entry({ name: 'nosum', sha256: 'x' }),
        'no',
      ],
    });
    expect(list.map((e) => e.name)).toEqual(['shout']);
    expect(cleanCatalog(null)).toEqual([]);
    // A mirror's list names files beside it, and only there.
    expect(filesUnder('http://mirror.example/x/catalog/catalog.json')).toBe('http://mirror.example/x/');
    expect(filesUnder('http://mirror.example/list.json')).toBeNull();
    expect(cleanCatalog({ extensions: [entry({ url: 'http://mirror.example/x/shout-v1.0.0/shout.uhlaka-extension' })] }, 'http://mirror.example/x/').map((e) => e.name)).toEqual(['shout']);
    const [one] = list as [CatalogEntry];
    expect(changesSince(one, '0.9.0')).toEqual([{ version: '1.0.0', notes: 'Louder.' }]);
    expect(changesSince(one, null)).toEqual([{ version: '1.0.0', notes: 'Louder.' }]);
  });

  test('is read once an hour, again at once after it could not be reached; a file must have its SHA-256', async () => {
    let now = 0;
    const asked: string[] = [];
    let up = false;
    let body = BY_UHLAKA;
    const fetch = async (url: string) => {
      asked.push(url);
      if (!up) return new Response('no', { status: 503 });
      return url === CATALOG_URL ? Response.json({ extensions: [entry()] }) : new Response(body);
    };
    const list = catalog({ fetch, now: () => now });
    expect(await catalog({ fetch, url: 'https://elsewhere.example/list.json' }).entries()).toBeNull();
    expect(await list.entries()).toBeNull();
    up = true;
    expect((await list.entries())?.map((e) => e.name)).toEqual(['shout']);
    await list.entries();
    expect(asked.filter((u) => u === CATALOG_URL)).toHaveLength(2);
    now += 60 * 60_000;
    await list.entries();
    expect(asked.filter((u) => u === CATALOG_URL)).toHaveLength(3);
    expect((await list.file('shout')).text).toBe(BY_UHLAKA);
    body = BY_OTHER;
    await expect(list.file('shout')).rejects.toThrow('not the one the list names');
    await expect(list.file('none')).rejects.toThrow('has no "none"');
  });

  /** The admin's API, as the owner's browser calls it. */
  const caller = (editor: Awaited<ReturnType<typeof startEditor>>) => async (path: string, method = 'GET', body?: string) => {
    const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token }, body }));
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };

  test('is offered in the admin, installed and updated from there after the same offer', async () => {
    const store = await Store.open(':memory:');
    await store.setSite({ name: 'Atelier' });
    let version = '1.0.0';
    let file = BY_UHLAKA;
    const catalogFetch = async (url: string) =>
      url === CATALOG_URL ? Response.json({ extensions: [entry({ version, url: `https://github.com/uhlaka-devs/uhlaka-extensions/releases/download/shout-v${version}/shout.uhlaka-extension`, sha256: new Bun.CryptoHasher('sha256').update(file).digest('hex') })] }) : new Response(file);
    const options = { listen: false, catalogFetch, extensionKeys: KEYS, unsignedExtensions: false };
    const editor = await startEditor(store, options);
    try {
      const go = caller(editor);
      const first = await go('/api/extensions/catalog');
      expect(first.body.catalog).toMatchObject([{ name: 'shout', version: '1.0.0', installed: null, newer: false, outside: null }]);
      const offered = await go('/api/extensions/catalog/shout/offer', 'POST');
      expect(offered.body.offer.signer).toMatchObject({ by: 'uhlaka' });
      expect((await go('/api/extensions/catalog/shout/install?sha256=wrong', 'POST')).status).toBe(400);
      const installed = await go(`/api/extensions/catalog/shout/install?sha256=${offered.body.offer.sha256}`, 'POST');
      expect(installed.body.extensions.map((e: { name: string; signedBy: { key: string } }) => `${e.name} ${e.signedBy.key}`)).toEqual(['shout uhlaka-test']);
      expect(installed.body.catalog[0]).toMatchObject({ installed: '1.0.0', newer: false });
    } finally {
      editor.stop();
    }
    // A newer version is out; the list is kept an hour, so a new editor reads it again.
    const next = raw(BY_UHLAKA);
    next.manifest = { ...next.manifest, version: '1.1.0' };
    file = resign(next, uhlakaKey);
    version = '1.1.0';
    const again = await startEditor(store, options);
    try {
      const go = caller(again);
      expect((await go('/api/extensions/catalog')).body.catalog[0]).toMatchObject({ installed: '1.0.0', newer: true });
      const offer = (await go('/api/extensions/catalog/shout/offer', 'POST')).body.offer;
      expect(offer.replaces).toBe('1.0.0');
      await go(`/api/extensions/catalog/shout/install?sha256=${offer.sha256}`, 'POST');
      expect((await store.extension('shout'))?.manifest.version).toBe('1.1.0');
      expect((await go('/api/extensions/keys')).body.keys).toEqual([]);
    } finally {
      again.stop();
      await store.close();
    }
  });

  test('cannot be reached: the screen says so, and files still install', async () => {
    const store = await Store.open(':memory:');
    const editor = await startEditor(store, { listen: false, catalogFetch: async () => new Response('', { status: 404 }), extensionKeys: KEYS, unsignedExtensions: false });
    try {
      const go = caller(editor);
      expect((await go('/api/extensions/catalog')).body.catalog).toBeNull();
      const offer = (await go('/api/extensions/offer', 'POST', BY_AUTHOR)).body.offer;
      expect(offer.signer.by).toBe('new');
      await go(`/api/extensions/install?sha256=${offer.sha256}`, 'POST', BY_AUTHOR);
      expect(((await go('/api/extensions/keys')).body.keys as { publicKey: string }[]).map((k) => k.publicKey)).toEqual([authorKey.jwk.x]);
      expect((await go(`/api/extensions/keys?key=${encodeURIComponent(authorKey.jwk.x)}`, 'DELETE')).body).toEqual({ keys: [] });
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

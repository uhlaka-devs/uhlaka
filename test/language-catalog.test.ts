/**
 * Languages translated by the community (ADR 0137): the list, a pack
 * downloaded and checked, offered in the admin and on the first page, an
 * extension's words, and the tool that carries the words to the platform.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flattenCatalog } from '../src/core/index.ts';
import { cleanLanguageCatalog, downloadsFolder, languageCatalog, LANGUAGES_CATALOG_URL, packForVersion, packSignatureHolds, signPack } from '../src/site/language-catalog.ts';
import { ENGLISH, extensionPackWords, languages, packFor, useDownloads } from '../src/site/languages.ts';
import { startEditor } from '../src/site/server.ts';
import { makeKey } from '../src/site/signature.ts';
import { Store } from '../src/site/store.ts';
import { VERSION } from '../src/site/version.ts';
import plain from '../styles/plain.json';
import { fromPlatform, languagesCommand, toPlatform } from '../tools/languages.ts';

const key = makeKey('uhlaka-test');
const KEYS = { 'uhlaka-test': key.jwk.x };
const RELEASES = 'https://github.com/uhlaka-devs/uhlaka-languages/releases/download/';
const sha = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex');
const FRENCH = JSON.stringify({ $language: 'fr', $name: 'Français', $reviewed: 0.1, 'site.menu': 'Menu', 'admin.nav.pages': 'Pages du site' });
const SHOUT_FR = JSON.stringify({ $language: 'fr', $extension: 'shout', Shout: 'Crier' });
const file = (text: string, url: string) => ({ url, sha256: sha(text), ...signPack(text, key) });
const LIST = {
  languages: [
    {
      language: 'fr',
      name: 'Français',
      translated: 0.97,
      reviewed: 0.1,
      packs: { '1.0.0-beta.1': file(FRENCH, `${RELEASES}uhlaka-v1.0.0-beta.1/fr.json`) },
      extensions: { shout: file(SHOUT_FR, `${RELEASES}extensions/fr~shout.json`) },
    },
  ],
};
const served = (list: unknown = LIST, files: Record<string, string> = { [`${RELEASES}uhlaka-v1.0.0-beta.1/fr.json`]: FRENCH, [`${RELEASES}extensions/fr~shout.json`]: SHOUT_FR }) => {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    if (url === LANGUAGES_CATALOG_URL) return Response.json(list);
    return files[url] !== undefined ? new Response(files[url]) : new Response('', { status: 404 });
  };
  return { fetch, asked };
};
const folders: string[] = [];
const folder = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'uhlaka-downloads-'));
  folders.push(dir);
  return join(dir, 'languages');
};

afterAll(async () => {
  // The languages in use are the process's: given back as they were for the other tests.
  useDownloads('');
  for (const dir of folders) await rm(dir, { recursive: true, force: true });
});

describe('the list of languages', () => {
  test('keeps only whole entries whose files are on our releases, never English or Romanian', () => {
    const good = LIST.languages[0]!;
    const list = cleanLanguageCatalog({
      languages: [
        good,
        { ...good, language: 'ro' },
        { ...good, language: 'en' },
        { ...good, language: 'de', packs: { '1.0.0': { ...good.packs['1.0.0-beta.1'], url: 'https://evil.example/fr.json' } } },
        { ...good, language: 'it', packs: { '1.0.0': { ...good.packs['1.0.0-beta.1'], sha256: 'x' } } },
        { ...good, language: 'Not a language' },
        'nonsense',
      ],
    });
    expect(list.map((l) => l.language)).toEqual(['fr']);
    expect(list[0]).toMatchObject({ name: 'Français', translated: 0.97, reviewed: 0.1 });
    expect(Object.keys(list[0]!.extensions)).toEqual(['shout']);
  });

  test("takes this version's pack, or the newest made for an older one", () => {
    const [fr] = cleanLanguageCatalog(LIST);
    expect(packForVersion(fr!, '1.0.0-beta.1')?.version).toBe('1.0.0-beta.1');
    expect(packForVersion(fr!, '1.0.0-beta.2')?.version).toBe('1.0.0-beta.1');
    expect(packForVersion(fr!, '0.1.0-alpha.18')).toBeNull();
  });

  test('a signature holds only for the file it was made for, by a key it trusts', () => {
    const signed = signPack(FRENCH, key);
    expect(packSignatureHolds(FRENCH, signed, KEYS)).toBe(true);
    expect(packSignatureHolds(`${FRENCH} `, signed, KEYS)).toBe(false);
    expect(packSignatureHolds(FRENCH, signed)).toBe(false);
  });

  test('is kept beside the site, or where UHLAKA_LANGUAGE_DOWNLOADS says', () => {
    expect(downloadsFolder('/srv/a/site.db', '')).toBe('/srv/a/languages');
    expect(downloadsFolder('/srv/a/site.db', '/var/packs')).toBe('/var/packs');
  });
});

describe('a language downloaded', () => {
  test('is checked, kept, read at once, and fetched again only when the list has a newer file', async () => {
    const dir = await folder();
    const { fetch, asked } = served();
    const added: string[] = [];
    const list = languageCatalog({ folder: dir, fetch, keys: KEYS, version: '1.0.0-beta.1', added: (name) => added.push(name) });
    await list.download('fr', ['shout', 'other']);
    expect(added).toEqual(['fr.json', 'fr~shout.json']);
    expect(list.downloaded()).toEqual(['fr']);
    useDownloads(dir);
    expect(packFor('fr')?.messages['site.menu']).toBe('Menu');
    expect(languages().find((l) => l.language === 'fr')).toMatchObject({ name: 'Français', reviewed: 0.1 });
    expect(extensionPackWords('shout')).toEqual({ fr: { Shout: 'Crier' } });
    // The same files again: nothing is fetched but the list, which is kept a day.
    expect(await list.update(['shout'])).toEqual([]);
    expect(asked.filter((u) => u === LANGUAGES_CATALOG_URL)).toHaveLength(1);
    await expect(list.download('de')).rejects.toThrow('has no "de"');
  });

  test('is refused when its file is not the one the list names, or not signed by Uhlaka', async () => {
    const changed = served(LIST, { [`${RELEASES}uhlaka-v1.0.0-beta.1/fr.json`]: FRENCH.replace('Menu', 'Pwned') });
    await expect(languageCatalog({ folder: await folder(), fetch: changed.fetch, keys: KEYS, version: '1.0.0-beta.1' }).download('fr')).rejects.toThrow('not the one the list names');
    const other = makeKey('uhlaka-test');
    const forged = { languages: [{ ...LIST.languages[0], packs: { '1.0.0-beta.1': { ...LIST.languages[0]!.packs['1.0.0-beta.1'], ...signPack(FRENCH, other) } } }] };
    const dir = await folder();
    await expect(languageCatalog({ folder: dir, fetch: served(forged).fetch, keys: KEYS, version: '1.0.0-beta.1' }).download('fr')).rejects.toThrow('not signed by Uhlaka');
    expect(existsSync(join(dir, 'fr.json'))).toBe(false);
  });

  test('is offered to the owner in Settings, and downloaded by choosing it', async () => {
    const dir = await folder();
    const url = `${RELEASES}uhlaka-v${VERSION}/fr.json`;
    const list = { languages: [{ ...LIST.languages[0], packs: { [VERSION]: file(FRENCH, url) } }] };
    const store = await Store.open(':memory:');
    await store.setSite({ name: 'Atelier' });
    await store.setSiteStyle(plain);
    const editor = await startEditor(store, { listen: false, languageDownloads: dir, languagesFetch: served(list, { [url]: FRENCH }).fetch, extensionKeys: KEYS });
    const go = async (path: string, method = 'GET', body?: unknown) => {
      const response = await editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    };
    try {
      expect((await go('/api/state')).body.offeredLanguages).toEqual([{ language: 'fr', name: 'Français', translated: 0.97, reviewed: 0.1 }]);
      expect((await go('/api/languages', 'POST', { language: 'xx' })).status).toBe(400);
      const after = (await go('/api/languages', 'POST', { language: 'fr' })).body;
      expect(after.offeredLanguages).toEqual([]);
      expect(after.languages.find((l: { language: string }) => l.language === 'fr')).toMatchObject({ name: 'Français', reviewed: 0.1 });
      expect(existsSync(join(dir, 'fr.json'))).toBe(true);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('the words on the platform', () => {
  test('a plural is one key a form, and comes back whole', () => {
    const messages = { 'admin.ctypes.entries': { one: '1 entrée', many: '{count} d’entrées', other: '{count} entrées' }, 'site.menu': 'Menu' };
    const flat = toPlatform(messages);
    expect(flat).toEqual({ 'admin.ctypes.entries_one': '1 entrée', 'admin.ctypes.entries_many': '{count} d’entrées', 'admin.ctypes.entries_other': '{count} entrées', 'site.menu': 'Menu' });
    expect(fromPlatform({ ...flat, 'site.empty': '' })).toEqual(messages);
    // Written back nested, it reads the same.
    expect(fromPlatform({ site: { menu: 'Menu' }, admin: { ctypes: { entries_one: '1 entrée', entries_many: '{count} d’entrées', entries_other: '{count} entrées' } } })).toEqual(messages);
  });

  test('English goes out whole, and Romanian comes back as it was', async () => {
    const dir = await folder();
    const said: string[] = [];
    await languagesCommand(['source', join(dir, 'en.json')], (line) => said.push(line));
    const english = await Bun.file(join(dir, 'en.json')).json();
    expect(Object.keys(fromPlatform(english))).toHaveLength(Object.keys(flattenCatalog(ENGLISH)).length);
    await languagesCommand(['to-platform', 'languages/ro.json', join(dir, 'ro-platform.json')], (line) => said.push(line));
    await languagesCommand(['pack', join(dir, 'ro-platform.json'), 'ro', 'Română', join(dir, 'ro.json'), '--reviewed=1'], (line) => said.push(line));
    const back = await Bun.file(join(dir, 'ro.json')).json();
    expect(back.$reviewed).toBe(1);
    delete back.$reviewed;
    expect(back).toEqual(await Bun.file('languages/ro.json').json());
    expect(said.at(-1)).toBe('Română: 100% translated, 0 left out.');
  });

  test('a file is signed only with one of the keys the program trusts', async () => {
    const dir = await folder();
    await writeFile(join(dir, '..', 'key.json'), JSON.stringify(key));
    await expect(languagesCommand(['sign', 'languages/ro.json', '--key', join(dir, '..', 'key.json')], () => {})).rejects.toThrow("is not one of Uhlaka's");
  });
});

/**
 * ADR 0119: the pictures of the library described by an extension, by
 * themselves when uploaded and all at once from Media, without ever replacing
 * words a person wrote.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionAsks, parseExtension } from '../src/core/index.ts';
import { DESCRIBE_BATCH, describeNext, describePictures, describer } from '../src/site/describe-media.ts';
import { extensionHost } from '../src/site/extensions.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';
import { packExtension } from '../tools/pack-extension.ts';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
/** The same dot, a different file: the library keeps one file for the same bytes. */
const png = (n: number): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(PNG.length + 4);
  bytes.set(PNG);
  bytes.set([n & 255, (n >> 8) & 255, 0, 0], PNG.length);
  return bytes;
};
const PDF = new TextEncoder().encode('%PDF-1.4\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const dir = await mkdtemp(join(tmpdir(), 'uhlaka-describe-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const { file } = await packExtension(join(import.meta.dir, 'fixtures', 'describer'), dir);
const PACKAGE = await Bun.file(file).text();
const raw = JSON.parse(PACKAGE) as { manifest: Record<string, unknown> };

describe('an action on the media library', () => {
  test('declares that it sees the pictures, and the owner reads so before installing', () => {
    const { pkg, problems } = parseExtension(raw);
    expect(problems).toEqual([]);
    expect(extensionAsks(pkg!.manifest)).toMatchObject({ points: [{ action: 'Describe the pictures', on: 'media' }], pictures: ['Describe the pictures'] });
    const blind = parseExtension({ ...raw, manifest: { ...raw.manifest, actions: [{ name: 'library', label: 'L', on: 'media' }] } });
    expect(blind.problems).toContain('library: an action on the media library declares that it sees the site\'s pictures');
  });
});

describe('describing the library', () => {
  test('only pictures without words, in calls of twelve; one that cannot be seen is left as it is', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store);
    try {
      await store.setSite({ name: 'Atelier', language: 'ro' });
      const loose = await store.addMedia(png(1), 'loose.png');
      expect(await describer(store)).toBeNull();
      expect(await describePictures(store, host, [loose.name])).toEqual([]);

      await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
      expect(await describer(store)).toEqual({ extension: 'seer', action: 'library', displayName: 'Seer' });
      const blind = await store.addMedia(png(2), 'blind.png');
      const named = await store.addMedia(png(3), 'named.png');
      await store.setMediaTexts(named.name, { alt: 'Written by hand' });
      const pdf = await store.addMedia(PDF, 'menu.pdf');
      const kept = await describePictures(store, host, [loose.name, blind.name, named.name, pdf.name]);
      expect(kept).toEqual([loose.name]);
      const alt = new Map((await store.media()).map((m) => [m.name, m.alt]));
      expect(alt.get(loose.name)).toBe('A picture of loose (ro)');
      expect(alt.get(blind.name)).toBe('');
      expect(alt.get(named.name)).toBe('Written by hand');

      // Many at once: twelve in a call, and what is left is said.
      for (let n = 10; n < 10 + DESCRIBE_BATCH + 3; n++) await store.addMedia(png(n), `p${n}.png`);
      const first = await describeNext(store, host, []);
      expect(first.tried).toHaveLength(DESCRIBE_BATCH);
      expect(first.left).toBe(4);
      const second = await describeNext(store, host, first.tried);
      expect(second.left).toBe(0);
      // The blind one was tried and stays without words; asked again with it skipped, nothing is left.
      expect(second.tried).toContain(blind.name);
      expect(await describeNext(store, host, [...first.tried, ...second.tried])).toEqual({ tried: [], described: [], left: 0 });
      expect((await store.media()).filter((m) => m.kind === 'image' && !m.alt)).toHaveLength(1);
    } finally {
      host.close();
      await store.close();
    }
  });

  test('words written while the model was looking are kept, and an answer for another picture is dropped', async () => {
    const store = await Store.open(':memory:');
    const host = extensionHost(store);
    try {
      await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
      const one = await store.addMedia(png(1), 'one.png');
      const two = await store.addMedia(png(2), 'two.png');
      const kept = await describePictures(
        store,
        {
          run: async () => {
            await store.setMediaTexts(one.name, { alt: 'Typed meanwhile' });
            return { pictures: [{ src: one.path, alt: 'From the model' }, { src: '/media/other.png', alt: 'Elsewhere' }, { src: two.path, alt: '  Two \n lines  ' }, { src: two.path, alt: 'Again' }, null, 'x'] };
          },
        },
        [one.name, two.name],
      );
      expect(kept).toEqual([two.name]);
      const alt = new Map((await store.media()).map((m) => [m.name, m.alt]));
      expect(alt.get(one.name)).toBe('Typed meanwhile');
      expect(alt.get(two.name)).toBe('Two lines');
      // An answer with no list keeps nothing.
      const three = await store.addMedia(png(3), 'three.png');
      expect(await describePictures(store, { run: async () => null }, [three.name])).toEqual([]);
    } finally {
      host.close();
      await store.close();
    }
  });
});

describe('in the editor', () => {
  test('an upload is described in the background; Media describes the rest; only the program gives the pictures', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSiteStyle(plain);
    await store.setSite({ name: 'Atelier', language: 'en' });
    const editor = await startEditor(store, { listen: false, public: 'https://cms.example.com' });
    const ana = await store.addUser({ email: 'ana@example.com', role: 'author', password: 'a long password' });
    const author = `uhlaka_session=${await store.startSession(ana.id)}`;
    const ion = await store.addUser({ email: 'ion@example.com', role: 'owner', password: 'a long password' });
    const owner = `uhlaka_session=${await store.startSession(ion.id)}`;
    const call = async (method: string, path: string, body?: unknown, cookie = owner) => {
      const response = await editor.fetch(
        new Request(`https://cms.example.com${path}`, {
          method,
          headers: { host: 'cms.example.com', origin: 'https://cms.example.com', 'x-uhlaka-request': '1', cookie, 'content-type': body instanceof Uint8Array ? 'image/png' : 'application/json' },
          body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
        }),
      );
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      expect((await call('GET', '/api/media/describe')).data).toEqual({ describer: null });
      expect((await call('POST', '/api/media/describe', { skip: [] })).status).toBe(404);
      const before = (await call('POST', '/api/media?label=before.png', png(1))).data.item;

      const host = extensionHost(store);
      await host.install(PACKAGE, (await host.offer(PACKAGE)).sha256);
      host.close();
      expect((await call('GET', '/api/media/describe')).data).toEqual({ describer: 'Seer' });

      const after = (await call('POST', '/api/media?label=after.png', png(2))).data.item;
      await editor.settle();
      const alt = async (name: string) => (await store.media()).find((m) => m.name === name)?.alt;
      expect(await alt(after.name)).toBe('A picture of after (en)');
      expect(await alt(before.name)).toBe('');

      const step = (await call('POST', '/api/media/describe', { skip: [7, 'x'] })).data;
      expect(step).toMatchObject({ tried: [before.name], described: [before.name], left: 0 });
      expect(step.media.find((m: { name: string }) => m.name === before.name).alt).toBe('A picture of before (en)');

      // Nobody hands it pictures of their own choosing through the editor's run.
      expect((await call('POST', '/api/extensions/seer/run/library', { input: { pictures: [{ src: 'https://elsewhere.example/a.png' }] } })).data.error).toBe('pictures are described from the media library');
      // An author sees whether there is a describer, and may not describe the library.
      expect((await call('GET', '/api/media/describe', undefined, author)).data).toEqual({ describer: 'Seer' });
      expect((await call('POST', '/api/media/describe', { skip: [] }, author)).status).toBe(403);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

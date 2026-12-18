/** A video's captions in the library (ADR 0147 d6): taken by their bytes, kept small, served as WebVTT, never sold. */
import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-captions-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

test('a WebVTT file is kept as captions, at most 1 MB, and the shop takes none', async () => {
  const store = await Store.open(join(dir, 'site.db'));
  try {
    const vtt = new TextEncoder().encode('WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n');
    const item = await store.addMedia(vtt, 'workshop.vtt');
    expect(item.kind).toBe('captions');
    expect(item.name).toEndWith('.vtt');
    expect((await store.mediaBlob(item.name))?.type).toBe('text/vtt');
    const big = new TextEncoder().encode(`WEBVTT\n\n${'x'.repeat(1024 * 1024)}`);
    await expect(store.addMedia(big, 'big.vtt')).rejects.toThrow('a file of captions is at most 1 MB');
    await expect(store.addShopFile(vtt, 'c.vtt')).rejects.toThrow('not a file the shop takes');
  } finally {
    await store.close();
  }
});

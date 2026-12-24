/**
 * Bodies read before anyone signs in are held to a size, also when they come
 * in chunks with no `content-length` (audit of 2026-12-24).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { formAtMost, readAtMost, textAtMost } from '../src/site/read-at-most.ts';
import { startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-bodies-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A body sent in pieces, as a chunked request is: it says no length. */
const chunked = (bytes: number): ReadableStream<Uint8Array> => {
  let left = bytes;
  return new ReadableStream({
    pull(controller) {
      if (left <= 0) return controller.close();
      const piece = Math.min(left, 16_384);
      left -= piece;
      controller.enqueue(new Uint8Array(piece).fill(97));
    },
  });
};

describe('reading at most so much', () => {
  test('a body in chunks is cut off past the limit; one within it is read whole', async () => {
    const big = new Request('http://x/', { method: 'POST', body: chunked(200_000) });
    expect(big.headers.get('content-length')).toBeNull();
    expect(await readAtMost(big, 65_536)).toBeNull();
    expect(await textAtMost(new Request('http://x/', { method: 'POST', body: chunked(1000) }), 4096)).toBe('a'.repeat(1000));
    const form = new FormData();
    form.set('l', 'ro');
    const sent = new Request('http://x/', { method: 'POST', body: form });
    expect((await formAtMost(sent, 4096))?.get('l')).toBe('ro');
  });

  test('signing in with a body too large in chunks is refused before it is read whole', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', types: [postsType()] });
    await store.setSiteStyle(plain);
    const editor = await startEditor(store, { listen: false, public: 'https://cms.example.com/' });
    try {
      const response = await editor.fetch(
        new Request('https://cms.example.com/api/session', {
          method: 'POST',
          headers: { host: 'cms.example.com', origin: 'https://cms.example.com', 'x-uhlaka-request': '1', 'content-type': 'application/json' },
          body: chunked(1_000_000),
        }),
      );
      expect(response.status).toBe(413);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

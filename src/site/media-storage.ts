/**
 * Where the library's files are kept, as the owner sets it (ADR 0100 d2): the
 * folder on the server, the default, or an S3 storage with a public address.
 * Changing it moves every file, in the background, with the progress shown;
 * the site keeps the old place until every file is in the new one.
 *
 * Calls under /api/media/storage, the owner's only (accounts.ts `ownerOnly`).
 */
import { HIDDEN } from './backup.ts';
import { normalizeStorage, s3Files, type StorageSettings } from './media-files.ts';
import type { Store } from './store.ts';
import { type Fetch, s3Storage, trialAddress, UploadError } from './upload.ts';

/** How a move is going: how many files are done, of how many, and how it ended. */
export interface MediaMove {
  to: 'disk' | 's3';
  done: number;
  of: number;
  /** Empty while it runs; `ok`, or what went wrong. */
  ended: '' | 'ok' | string;
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The storage as the admin is shown it: the secret left out. */
const shownStorage = (storage: StorageSettings | null): StorageSettings | null => (storage ? { ...storage, secretAccessKey: storage.secretAccessKey ? HIDDEN : '' } : null);

export function mediaStorage(store: Store, options: { fetch?: Fetch; log?: (line: string) => void } = {}) {
  const log = options.log ?? (() => {});
  let moving: MediaMove | null = null;

  /** The settings given, with the secret kept when the admin sends back `***`. */
  const given = async (raw: unknown): Promise<StorageSettings | null> => {
    const storage = normalizeStorage(raw);
    if (!storage) return null;
    if (storage.secretAccessKey === HIDDEN) storage.secretAccessKey = (await store.mediaStorage())?.secretAccessKey ?? '';
    return storage;
  };

  const state = async () => ({ place: store.mediaPlace(), storage: shownStorage(await store.mediaStorage()), moving, trial: trialAddress((await store.mediaStorage())?.publicUrl ?? '') });

  /** Moves every file, in the background; the answer comes at once, the progress with each GET. */
  const move = async (to: 'disk' | 's3'): Promise<Response> => {
    if (moving && !moving.ended) return json({ error: 'the files are being moved already' }, 409);
    const storage = to === 's3' ? await store.mediaStorage() : null;
    if (to === 's3' && (!storage || !storage.publicUrl)) return json({ error: 'set the S3 storage and its public address first, then test it' }, 400);
    if (store.mediaPlace().kind === (to === 's3' ? 's3' : store.localFiles().kind)) return json({ error: 'the files are kept there already' }, 400);
    const now: MediaMove = { to, done: 0, of: 0, ended: '' };
    moving = now;
    void store
      .moveMedia(to === 's3' ? s3Files(storage as StorageSettings) : store.localFiles(), to === 's3' ? storage : null, (done, of) => Object.assign(now, { done, of }))
      .then((count) => {
        now.ended = 'ok';
        log(`The media library's ${count} files moved to ${store.mediaPlace().where}.`);
      })
      .catch((error) => {
        now.ended = message(error);
        log(`Moving the media library's files stopped: ${now.ended}`);
      });
    return json(await state());
  };

  return {
    async api(request: Request, url: URL): Promise<Response> {
      const route = `${request.method} ${url.pathname}`;
      // On Cloudflare the files are in the site's R2 bucket already: a storage elsewhere is not offered (ADR 0116 d4).
      if (store.mediaPlace().kind === 'r2' && request.method !== 'GET') return json({ error: 'on Cloudflare the files are kept in the site\'s R2 bucket; no other storage is offered' }, 400);
      try {
        switch (route) {
          case 'GET /api/media/storage':
            return json(await state());
          case 'PUT /api/media/storage': {
            const body = (await request.json().catch(() => ({}))) as { storage?: unknown };
            const storage = await given(body.storage);
            if (!storage) return json({ error: 'a storage needs at least its bucket' }, 400);
            await store.setMediaStorage(storage);
            return json(await state());
          }
          case 'POST /api/media/storage/test': {
            const body = (await request.json().catch(() => ({}))) as { storage?: unknown };
            const storage = (await given(body.storage)) ?? (await store.mediaStorage());
            if (!storage) return json({ error: 'a storage needs at least its bucket' }, 400);
            return json({ ok: true, address: await s3Storage(storage, options.fetch).test() });
          }
          case 'POST /api/media/storage/move': {
            const body = (await request.json().catch(() => ({}))) as { to?: unknown };
            return await move(body.to === 's3' ? 's3' : 'disk');
          }
          default:
            return json({ error: 'not found' }, 404);
        }
      } catch (error) {
        return json({ error: message(error) }, error instanceof UploadError ? 400 : 500);
      }
    },
    /** Whether a move is under way, for a test that waits for it. */
    moving: (): MediaMove | null => moving,
  };
}

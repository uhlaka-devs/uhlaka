/**
 * Live replies (ADR 0120 d8): a page with a conversation, open in a browser,
 * hears that a new comment is shown there without being reloaded.
 *
 * The page asks `/_/live?e=<type>/<entry>&l=<language>&n=<comments drawn>`
 * with the browser's own `EventSource` (server-sent events). The answer stays
 * open and says `event: comments` with the number now shown, whenever it
 * grows; the site's small script then fetches the page again and puts its
 * comments in place. It never says what was written, nor by whom: only how
 * many, which anyone reading the page sees.
 *
 * One look serves every open page of a process: every LOOK_MS, while someone
 * listens, the site's version is read; once it changed, the page is built
 * (so what the script fetches has the comment) and the comments are counted.
 * A process hears a comment another process showed the same way, through
 * the version they share. Without the script, or on a host that does not
 * keep an answer open, the page is a plain page: a reload shows the reply.
 */
import { commentKey } from '../core/index.ts';

/** How often the site's version is read while a page listens. */
export const LOOK_MS = 3000;
/** A line sent when nothing else was, so the connection is not taken for idle (Bun closes one after 10 s, proxies after more). */
export const PING_MS = 8000;
/** Pages listening in one process, at most, and from one address. */
export const LIVE_MOST = 2000;
export const LIVE_PER_ADDRESS = 20;
/** How long the browser waits before it asks again, after the connection was lost. */
const RETRY_MS = 15_000;

export interface LiveDeps {
  /** The version of what visitors see; it changes when a comment is shown. */
  version: () => Promise<string>;
  /** Waits until the pages of the current version are built. */
  built: () => Promise<unknown>;
  /** How many comments are shown, by `commentKey`. */
  counts: () => Promise<Map<string, number>>;
  /** Whether this is an entry whose comments are shown: published, of a type that takes them. */
  open: (type: string, slug: string) => Promise<boolean>;
  log?: (line: string) => void;
}

interface Listener {
  key: string;
  count: number;
  address: string;
  send: (text: string) => void;
}

export interface Live {
  /** Answers `/_/live`: an open stream of events, or why not. */
  answer: (request: Request, url: URL, address: string) => Promise<Response>;
  /** How many pages listen now. */
  size: () => number;
  /** Closes every stream and stops looking. */
  stop: () => void;
}

const encoder = new TextEncoder();

export function liveComments(deps: LiveDeps): Live {
  const listeners = new Set<Listener>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let seen = '';
  let looking = false;
  const closers = new Map<Listener, () => void>();

  /** One look: when the version changed, the pages are built and each listener whose count grew is told. */
  const look = async (): Promise<void> => {
    if (looking || !listeners.size) return;
    looking = true;
    try {
      const version = await deps.version();
      if (version === seen) return;
      await deps.built();
      seen = version;
      const counts = await deps.counts();
      for (const one of listeners) {
        const now = counts.get(one.key) ?? 0;
        if (now > one.count) one.send(`event: comments\ndata: ${now}\n\n`);
        one.count = now;
      }
    } catch (error) {
      deps.log?.(`Live replies could not look: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      looking = false;
    }
  };

  const start = (): void => {
    if (!timer) timer = setInterval(() => void look(), LOOK_MS);
  };
  const quiet = (): void => {
    if (timer && !listeners.size) {
      clearInterval(timer);
      timer = null;
    }
  };

  const refuse = (status: number, why: string): Response => new Response(`${why}\n`, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

  async function answer(request: Request, url: URL, address: string): Promise<Response> {
    if (request.method !== 'GET') return refuse(405, 'live replies are asked with GET');
    const [type = '', slug = ''] = (url.searchParams.get('e') ?? '').split('/');
    const language = url.searchParams.get('l') ?? '';
    const count = Number(url.searchParams.get('n') ?? '0');
    // A 204 tells the browser's EventSource not to ask again.
    if (!/^[a-z0-9-]{1,60}$/.test(type) || !/^[a-z0-9-]{1,200}$/.test(slug) || !/^([a-z]{2,3}(-[A-Za-z0-9]{2,8})?)?$/.test(language) || !Number.isInteger(count) || count < 0) return refuse(400, 'not a conversation');
    if (!(await deps.open(type, slug))) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    if (listeners.size >= LIVE_MOST || [...listeners].filter((l) => l.address === address).length >= LIVE_PER_ADDRESS) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

    const key = commentKey(type, slug, language);
    let listener: Listener | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    const end = (): void => {
      if (ping) clearInterval(ping);
      ping = null;
      if (listener) {
        listeners.delete(listener);
        closers.delete(listener);
      }
      listener = null;
      quiet();
    };
    const stream = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const send = (text: string): void => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            end();
          }
        };
        listener = { key, count, address, send };
        listeners.add(listener);
        closers.set(listener, () => {
          end();
          try {
            controller.close();
          } catch {
            // Closed already.
          }
        });
        send(`retry: ${RETRY_MS}\n\n`);
        // What was shown between the page being drawn and it listening is said at once.
        const now = (await deps.counts().catch(() => new Map<string, number>())).get(key) ?? 0;
        if (listener && now > listener.count) {
          send(`event: comments\ndata: ${now}\n\n`);
          listener.count = now;
        }
        if (!seen) seen = await deps.version().catch(() => '');
        ping = setInterval(() => send(': \n\n'), PING_MS);
        start();
      },
      cancel: () => end(),
    });
    request.signal?.addEventListener('abort', end);
    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        // A proxy in between (nginx) passes each event at once instead of keeping it.
        'x-accel-buffering': 'no',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  return {
    answer,
    size: () => listeners.size,
    stop: () => {
      for (const close of [...closers.values()]) close();
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

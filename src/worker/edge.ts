/**
 * Pages kept in Cloudflare's cache (ADR 0117 d9), apart from the Worker's
 * entry so the program's tests run it in Bun with a cache of their own.
 */
import { edgeKept } from '../site/runtime.ts';
import type { EditorServer } from '../site/server.ts';

/** What Cloudflare gives each call besides the request: work it waits for before the call ends. */
interface Context {
  waitUntil(work: Promise<unknown>): void;
}

/** Cloudflare's cache in this data centre, as the Worker sees it (`caches.default`); none in a test unless it gives one. */
export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}
export const edgeCache = (): EdgeCache | null => (globalThis as { caches?: { default?: EdgeCache } }).caches?.default ?? null;

/** The header that keeps, in the cache, what the page said of caching to browsers. */
const SAID = 'x-uhlaka-cache-control';

/**
 * A visitor's page from Cloudflare's cache (ADR 0117 d9): kept under its
 * address and the site's live generation, so a publish is seen at once and
 * nothing stale is served; a page that is anyone's own is never kept. A
 * browser that has the same page is told so.
 */
export async function throughEdge(request: Request, server: EditorServer, ip: string, cache: EdgeCache | null, ctx?: Context): Promise<Response> {
  const generation = cache ? await server.edgeKey(request).catch(() => null) : null;
  if (!cache || !generation) return server.fetch(request, ip);
  const url = new URL(request.url);
  const key = new Request(`${url.origin}${url.pathname}?uhlaka-generation=${generation}`);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) {
    server.edgeSeen(request, ip);
    const headers = new Headers(hit.headers);
    headers.set('cache-control', headers.get(SAID) ?? 'public, max-age=0, must-revalidate');
    headers.delete(SAID);
    headers.set('x-uhlaka-edge', 'hit');
    const etag = headers.get('etag');
    if (etag && request.headers.get('if-none-match')?.split(',').some((one) => one.trim().replace(/^W\//, '') === etag)) return new Response(null, { status: 304, headers });
    return new Response(hit.body, { status: hit.status, headers });
  }
  const answer = await server.fetch(request, ip);
  if (edgeKept(answer)) {
    // Kept a year: its key changes with each publish, and Cloudflare lets go of what is not asked for.
    const kept = new Headers(answer.headers);
    kept.set(SAID, answer.headers.get('cache-control') ?? '');
    kept.set('cache-control', 'public, max-age=31536000');
    const put = cache.put(key, new Response(answer.clone().body, { status: 200, headers: kept })).catch((error: unknown) => console.error(error));
    if (ctx) ctx.waitUntil(put);
    else await put;
  }
  return answer;
}

/**
 * The whole site as one Cloudflare Worker (ADR 0116 d1): the public site, the
 * runtime's pages, the admin, the public API and MCP, the same program a
 * server runs, on D1 (`DB`) for the store and R2 (`MEDIA`) for the library.
 *
 * Built by `bun tools/worker.ts`; tried with `wrangler dev`. The site and its
 * server are made once for each isolate, at its first request, and kept for
 * the next ones.
 */
import './bun.ts';
import { type D1Database } from '../site/d1.ts';
import { type R2Bucket, r2Files } from '../site/media-files.ts';
import { type EditorServer, startEditor } from '../site/server.ts';
import { readFontsWith } from '../site/shipped.ts';
import { fill } from '../site/start.ts';
import { Store } from '../site/store.ts';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  /** The fonts the program carries, as static assets that only the Worker reads. */
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  /** The site's address, `https://example.com`; the address it is first asked at when not set. */
  UHLAKA_PUBLIC?: string;
}

let ready: Promise<EditorServer> | null = null;

/** The site and its server, made at the isolate's first request. */
function site(env: Env, asked: URL): Promise<EditorServer> {
  ready ??= (async () => {
    readFontsWith(async (path) => {
      const answer = await env.ASSETS.fetch(`https://assets/${path.split('/').pop()}`);
      if (!answer.ok) throw new Error(`no font file ${path}`);
      return new Uint8Array(await answer.arrayBuffer());
    });
    const store = await Store.openD1(env.DB, r2Files(env.MEDIA));
    // A new site starts as on a server: the theme published, the sample pages as drafts (ADR 0107).
    await fill(store, 'served', 'sample');
    const server = await startEditor(store, { listen: false, public: env.UHLAKA_PUBLIC || asked.origin, log: (line) => console.log(line) });
    // Until the installer hands it over (ADR 0116 d9), the first owner's link is in the Worker's log (`wrangler tail`).
    if (server.setupUrl) console.log(`Nobody has an account yet. Open this link within the hour to make the owner's account: ${server.setupUrl}`);
    return server;
  })().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      // The visitor's address, as Cloudflare gives it: for the limits on signing in and on forms.
      return await (await site(env, new URL(request.url))).fetch(request, request.headers.get('cf-connecting-ip') ?? '');
    } catch (error) {
      console.error(error);
      return new Response('The site could not start. Its log on Cloudflare says why.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  },
};

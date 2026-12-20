/**
 * The whole site as one Cloudflare Worker (ADR 0116 d1): the public site, the
 * runtime's pages, the admin, the public API and MCP, the same program a
 * server runs, on D1 (`DB`) for the store and R2 (`MEDIA`) for the library.
 *
 * Built by `bun tools/worker.ts`; tried with `wrangler dev`. The site and its
 * server are made once for each isolate, at its first request, and kept for
 * the next ones.
 *
 * Besides requests, Cloudflare calls it in two more ways:
 *
 * - `scheduled`, each minute (a cron trigger): one look of the site's clock
 *   (ADR 0116 d5), which publishes what was set for later, sends the mail
 *   queue, runs the extensions' jobs and makes the backups that are due. A
 *   request looks too, at most once a minute in an isolate, because a new
 *   Worker's cron trigger can take up to fifteen minutes to start.
 * - `queue`: a build that drew for as long as it may and has more to draw
 *   puts a message on the site's queue (ADR 0116 d3); each message draws the
 *   next part.
 */
import './bun.ts';
import { type R2Backups, r2Shelf } from '../site/backup.ts';
import { type D1Database, d1Request, d1Shared } from '../site/d1.ts';
import { connectMailWith } from '../site/mail.ts';
import { type ImagesBinding, imagesPictures, makePicturesWith, type R2Bucket, r2Files } from '../site/media-files.ts';
import { type EditorServer, startEditor } from '../site/server.ts';
import { readFontsWith } from '../site/shipped.ts';
import { fill } from '../site/start.ts';
import { Store } from '../site/store.ts';
import { givenPlace } from '../site/auth-key.ts';
import { cloudflareEmail, type EmailBinding } from './email.ts';
import { edgeCache, throughEdge } from './edge.ts';
import { dynamicRunner, type WorkerLoader } from './extensions.ts';
import { cloudflareSmtp } from './sockets.ts';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  /** Cloudflare's Images binding: the smaller copies of a picture, made once at upload (ADR 0116 d4). */
  IMAGES?: ImagesBinding;
  /** The site's queue: what a build left to draw (ADR 0116 d3). */
  QUEUE?: { send(body: unknown): Promise<void> };
  /** The Worker Loader binding: each extension in a Dynamic Worker of its own (ADR 0116 d7). */
  LOADER?: WorkerLoader;
  /** The fonts the program carries, as static assets that only the Worker reads. */
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  /** Cloudflare's Email Service (`send_email`): the site's mail when it names no mail server (ADR 0124 d3). */
  EMAIL?: EmailBinding;
  /** The site's address, `https://example.com`; the address it is first asked at when not set. */
  UHLAKA_PUBLIC?: string;
  /** The first owner's link, chosen by `uhlaka cloudflare` and kept as a secret of the Worker (ADR 0116 d9). */
  UHLAKA_SETUP?: string;
  /**
   * The site's key for signing in, made by `uhlaka cloudflare` and kept as a
   * secret of the Worker, outside D1 (ADR 0106, amended 2026-12-20). Without
   * it the key is kept in D1, as before.
   */
  UHLAKA_AUTH_KEY?: string;
}

/** What Cloudflare gives each call besides the request: work it waits for before the call ends. */
interface Context {
  waitUntil(work: Promise<unknown>): void;
}


/** How long one invocation draws pages before it leaves the rest to the queue (ADR 0116 d3): well inside Cloudflare's 30 s. */
const DRAW_MS = 20_000;

let ready: Promise<EditorServer> | null = null;

/** How often a request also looks at the clock, in one isolate; and when it last did. */
const LOOK_MS = 60_000;
let lookedAt = 0;

/** The site and its server, made at the isolate's first call. */
function site(env: Env, asked: string): Promise<EditorServer> {
  ready ??= (async () => {
    readFontsWith(async (path) => {
      const answer = await env.ASSETS.fetch(`https://assets/${path.split('/').pop()}`);
      if (!answer.ok) throw new Error(`no font file ${path}`);
      return new Uint8Array(await answer.arrayBuffer());
    });
    // Pictures by the Images binding (d4), mail over Cloudflare's sockets (d6).
    if (env.IMAGES) makePicturesWith(imagesPictures(env.IMAGES));
    connectMailWith(cloudflareSmtp);
    const store = await Store.openD1(env.DB, r2Files(env.MEDIA), env.UHLAKA_AUTH_KEY ? { authKey: givenPlace(env.UHLAKA_AUTH_KEY, 'the secret UHLAKA_AUTH_KEY') } : {});
    // Cloudflare's own module, asked for here so the program's tests load this file without it.
    const { RpcTarget } = env.LOADER ? await import('cloudflare:workers') : { RpcTarget: null };
    // A new site starts as on a server: the style published, the sample pages as drafts (ADR 0107).
    await fill(store, 'served', 'sample');
    const server = await startEditor(store, {
      listen: false,
      public: env.UHLAKA_PUBLIC || asked,
      log: (line) => console.log(line),
      setupSecret: env.UHLAKA_SETUP || undefined,
      cloudflare: true,
      ...(env.EMAIL ? { platformMailer: cloudflareEmail(env.EMAIL) } : {}),
      // Every isolate of the site sees the same sessions, tries and locks: they are kept in D1.
      shared: d1Shared(env.DB),
      buildBudgetMs: DRAW_MS,
      // The site's backups, the same files as on a server, in its R2 bucket under backups/ (d8).
      backups: r2Shelf(env.MEDIA as unknown as R2Backups),
      // Each extension's code in a Dynamic Worker (d7); with no loader, an extension that runs code is refused, as on a computer that cannot keep it apart.
      ...(env.LOADER && RpcTarget
        ? { spawnExtension: dynamicRunner(env.LOADER, RpcTarget as new () => object), extensionIsolation: { how: 'worker' as const } }
        : { extensionIsolation: { how: 'none' as const, why: 'this extension runs code, and this Worker has no Worker Loader binding to keep it apart' } }),
      onBuildPaused: () => void env.QUEUE?.send({ draw: true }).catch((error: unknown) => console.error(error)),
    });
    // Without the installer's link (ADR 0116 d9), as under `wrangler dev`, the first owner's link is in the Worker's log.
    if (server.setupUrl && !env.UHLAKA_SETUP) console.log(`Nobody has an account yet. Open this link within the hour to make the owner's account: ${server.setupUrl}`);
    return server;
  })().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

/** Where the site is asked at, when it has no address of its own: a cron trigger or a message has none. */
const ownAddress = (env: Env): string => env.UHLAKA_PUBLIC || 'https://localhost';

/** One visitor's request: the site, started once in this isolate, answers it through Cloudflare's cache. */
async function answer(request: Request, env: Env, ctx?: Context): Promise<Response> {
  try {
    // Started outside any request, so nothing the isolate keeps holds one request's memory.
    const server = await site(env, new URL(request.url).origin);
    // Each request remembers the settings it read, until it writes (src/site/d1.ts).
    return await d1Request(async () => {
      // The visitor's address, as Cloudflare gives it: for the limits on signing in and on forms.
      const answered = await throughEdge(request, server, request.headers.get('cf-connecting-ip') ?? '', edgeCache(), ctx);
      // A build a publication started, mail queued, a webhook: the invocation stays open until they end.
      ctx?.waitUntil(server.settle());
      // The clock looked at from a request too, once a minute in this isolate (ADR 0116 d5): a new Worker's cron trigger
      // reaches Cloudflare's network only after several minutes, up to fifteen. The minute is claimed in D1, so it runs once.
      if (ctx && Date.now() - lookedAt >= LOOK_MS) {
        lookedAt = Date.now();
        ctx.waitUntil(server.tick('request').then(() => server.settle()).catch((error: unknown) => console.error(error)));
      }
      return answered;
    });
  } catch (error) {
    console.error(error);
    return new Response('The site could not start. Its log on Cloudflare says why.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}

export default {
  fetch: answer,

  /** The cron trigger, each minute (ADR 0116 d5). */
  async scheduled(_controller: unknown, env: Env, ctx?: Context): Promise<void> {
    const work = (async () => {
      const server = await site(env, ownAddress(env));
      await server.tick();
      await server.settle();
    })();
    ctx?.waitUntil(work);
    await work;
  },

  /** The site's queue: each message draws the next part of a build (ADR 0116 d3). */
  async queue(batch: { messages: { ack(): void }[] }, env: Env): Promise<void> {
    const server = await site(env, ownAddress(env));
    // One draw for the whole batch: a build that stops again puts a new message on the queue itself.
    await server.draw();
    await server.settle();
    for (const message of batch.messages) message.ack();
  },
};

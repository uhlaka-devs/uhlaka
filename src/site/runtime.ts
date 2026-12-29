/**
 * The site's runtime (ADR 0038, ADR 0044): the published site and what cannot
 * be static, from one address. The pages are the files the export writes,
 * built once for each version of the site and kept where the site's processes
 * share them (Valkey on a server); what a visitor sends goes under `/_/`.
 */
import { timingSafeEqual } from 'node:crypto';
import { addressGroup, clientAddress } from './client-address.ts';
import type { Mailer } from './mail.ts';
import { lockOf, membersOf } from './export.ts';
import { contentsOf, SiteBuilder } from './built.ts';
import { INSIDER_COOKIE, SESSION_COOKIE } from './accounts.ts';
import { mediaResponse } from './serve-media.ts';
import { acceptsGzip, COMPRESS_MIN_BYTES, COMPRESSIBLE, gzipKept, gzipTag, sameTag } from './compress.ts';
import { faviconOf } from './favicon.ts';
import { cleanServices, closedEnded, closedFile, closedOf, retryAfter, contentTypes, CURRENCY_COOKIE, currenciesShown, currencyCode, EMBED_ORIGINS, fillSections, hasWho, LANGUAGE_COOKIE, mediaKindOf, mediaNameOf, DOCUMENTS_PREFIX, documentPath, measures, nextWhoChange, preferredLanguage, prefixOf, redirectMatcher, type RedirectAnswer, serviceOrigins, type SiteServices, showWho, type SitePage, VISITOR_MARKS, whoAsksVisitor } from '../core/index.ts';
import { fillVisitorParts, hasVisitorParts } from './visitor-parts.ts';
import { wordsFor } from '../blocks/words.ts';
import { lockCookie, lockedPage } from './locks.ts';
import { type ClockState, startClock } from './clock.ts';
import { counted } from './metrics.ts';
import { type Health, operator } from './operator.ts';
import { type Batches, batches, type DrawPage, type ExtensionHostApi, extensionHost, type Spawn } from './extensions.ts';
import { textAtMost } from './read-at-most.ts';
import { routePage, sitePageFrame } from './route-page.ts';
import { PREVIEW_PATH, previewPage, readPreviewToken } from './preview.ts';
import { PROPOSAL_KIND, proposalPage } from './proposal-preview.ts';
import { startForms } from './forms.ts';
import { conversationNotices, conversationSummaries, isTalkPath, NO_PICTURE, type NoticeDeps, NOTICES_COOKIE, noticesCookie, noticesSection, sendDigests, talkPage } from './conversations.ts';
import { lineOf, MEASURE_FRAME_PATH, measuredNot, servicesOf } from './measure-script.ts';
import { localShared, type Shared } from './shared.ts';
import { liveComments } from './live.ts';
import { framed } from './framed.ts';
import { hitsOf, resultsPage, SEARCH_MAX_QUERY, SEARCH_RESULTS } from './search.ts';
import { visits as countVisits, type Visits } from './stats.ts';
import { publicId, type Store } from './store.ts';
import { siteMailer } from './site-mail.ts';
import { type VisitorGate, visitorGate } from '../parts/visitors/gate.ts';
import { type ShopGate, shopGate } from '../parts/shop/gate.ts';
import { openMailQueue } from './mail-queue.ts';
import type { EditTarget } from './admin-bar.ts';

/** The shop's other pages (ADR 0135): a cart's reminder, the box at checkout, stock, the wishlist, a review's picture. */
/** How many asks from one place, in how long: orders and the e-mails a visitor asks for; a cart's changes; searches. Far above what a person does. */
const PUBLIC_LIMITS = { order: [10, 10 * 60_000], cart: [200, 10 * 60_000], search: [120, 60_000] } as const;
const SHOP_PATHS = /^\/_\/(cart\/(back|stop)\/[A-Za-z0-9_-]+|checkout\/remind|stock|wishlist|review-picture\/[A-Za-z0-9_-]+)\/?$/;

export interface Runtime {
  url: string;
  port: number;
  /** `seeing.person`: the request is from someone signed in to the admin, who sees the site while it is closed (ADR 0139 d3). */
  fetch: (request: Request, ip?: string, seeing?: { person?: boolean }) => Promise<Response>;
  /** What a page is kept under in Cloudflare's cache, or null (ADR 0117 d9). */
  edgeKey: (request: Request) => Promise<string | null>;
  /** Counts a page Cloudflare's cache answered. */
  edgeSeen: (request: Request, ip: string) => void;
  /** What the runtime reads of each visit for the extensions that listen (ADR 0053, ADR 0062 d8). */
  visits: Visits;
  /** What visits tell the extensions that listen, in batches (ADR 0062 d2). */
  told: Batches;
  /** Visitor accounts (ADR 0064), loaded only once the owner turns them on. */
  visitors: VisitorGate;
  /** The shop (ADR 0065), loaded only once the owner turns it on. */
  shop: ShopGate;
  /** One file of the published site as it is served now (ADR 0099): text as a string. */
  file: (path: string) => Promise<string | Uint8Array | undefined>;
  /** Builds what a publication changed, now, rather than at the next visit; resolves once it is live. */
  build: () => Promise<unknown>;
  /**
   * Draws what the site's current version needs, to its end or to the end of
   * the time a build has (ADR 0116 d3): true when there is more to draw.
   */
  draw: () => Promise<boolean>;
  /** The build under way in this process, if one is: a Worker waits for it before its invocation ends. */
  building: () => Promise<unknown> | null;
  /** What a page's address is in the editor, for the admin bar (ADR 0075): null for any other address. */
  editTarget: (pathname: string) => Promise<EditTarget | null>;
  /** What the site's clock does for the parts the owner turned on: their chores, and the mail they wait to send. */
  chores: (now: Date) => Promise<void>;
  /** What /_/health says (ADR 0110 d5), for Settings → Performance. */
  health: () => Promise<Health>;
  stop: () => void;
}

/**
 * How often the store is asked whether anything visitors see has changed: a
 * publication shows within this. Nothing changed, nothing is built again: the
 * pages are served as they were made (ADR 0044).
 */
export const FRESH_MS = 1000;


export const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  woff2: 'font/woff2',
};

/** Wrong passwords one page takes in ten minutes from every address together (one address alone is held to ten). */
export const UNLOCK_PAGE_TRIES = 60;
/** Posts from extensions' blocks one address may send in BLOCK_POSTS_MS: bookings, sign-ups and Tests take no account, so a script is bounded as a form's sender is. */
export const BLOCK_POSTS = 20;
export const BLOCK_POSTS_MS = 10 * 60_000;

/** What robots ask every site for, to find another software's weak spots: not worth showing the owner. */
const PROBE = /\.(php|asp|aspx|jsp|cgi|env|ini|sql|bak|ya?ml)$|^\/(wp-|\.|cgi-bin|xmlrpc|phpmyadmin|vendor\/)/i;

/** Where a visitor came from to an address not found: the page's host and path, without what follows them. */
const refererOf = (request: Request): string => {
  try {
    const from = new URL(request.headers.get('referer') ?? '');
    return `${from.host}${from.pathname}`.slice(0, 255);
  } catch {
    return '';
  }
};

/** The export's files no visitor is served: the lists a host reads, and the export's own marker. */
const HIDDEN = new Set(['_redirects', '.htaccess']);
/** The library's files: answered by their own name, kept a year by any cache already. */
const MEDIA_PREFIX_PATH = '/media/';
/** Where documents are served (ADR 0169 d3), as a path of the built site. */
const DOCUMENTS_OWN = DOCUMENTS_PREFIX.slice(1);
/** The cookie the owner's link leaves (ADR 0139 d3), and the link's address. */
const CLOSED_COOKIE = 'uhlaka_open';
const CLOSED_OPEN = /^\/_\/open\/([A-Za-z0-9_-]{1,100})$/;
/** The files a closed page itself needs (ADR 0139 d4): its style, script, fonts and pictures; never a page, its data, a feed or the sitemap. */
const CLOSED_KEPT = /\.(css|js|woff2|png|jpe?g|gif|webp|avif|svg|ico)$/i;
/** The cookies a page kept by Cloudflare's cache may be asked with (ADR 0117 d9): the cart's, its count and the language chosen. */
const EDGE_COOKIES = new Set(['uhlaka_cart', 'uhlaka_items', 'uhlaka-lang', 'uhlaka_notices']);
/** And those of the services a visitor agreed to (ADR 0156), which only the visitor's browser reads. */
const SERVICE_COOKIES = /^_(ga|gid|gat|gcl|gac|fb)/;

/** Whether an answer may be kept in Cloudflare's cache (ADR 0117 d9): a whole page the same for everyone, with its ETag. */
export function edgeKept(response: Response): boolean {
  const control = response.headers.get('cache-control') ?? '';
  return response.status === 200 && response.headers.has('etag') && !/private|no-store/.test(control) && !response.headers.has('set-cookie') && !response.headers.has('vary');
}

/** The published site loads nothing from elsewhere, and no script but its own switch of colours (ADR 0074 d4): the page says so to the browser. */
const HEADERS = {
  // Sound and video from the site itself; players only from the services a page may show (ADR 0047).
  'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; media-src 'self'; connect-src 'self'; frame-src ${EMBED_ORIGINS.join(' ')}; base-uri 'none'; frame-ancestors 'none'`,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

/**
 * The headers of a page on which the services the owner turned on may be
 * loaded (ADR 0156 d4): the policy above, with those services' addresses and
 * no others. `framed`: for `/_/measure`, which only the site may frame.
 */
export function measuredHeaders(services: SiteServices, framed = false): Record<string, string> {
  const { script, connect, frame } = serviceOrigins(services);
  const more = (policy: string, name: string, origins: string[]): string => (origins.length ? policy.replace(`${name} `, `${name} ${origins.join(' ')} `) : policy);
  let policy = more(more(more(HEADERS['content-security-policy'], 'script-src', script), 'connect-src', connect), 'frame-src', frame);
  if (framed) policy = policy.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
  return { ...HEADERS, 'content-security-policy': policy };
}

export function startRuntime(
  store: Store,
  options: {
    port?: number;
    listen?: boolean;
    hostname?: string;
    mailer?: Mailer | null;
    /** The platform's own way to send, used when neither the environment nor Settings → E-mail names a server (ADR 0124 d3). */
    platformMailer?: Mailer | null;
    to?: string;
    from?: string;
    log?: (line: string) => void;
    now?: () => number;
    spawnExtension?: Spawn;
    /** The extensions of the editor this runtime is part of, which hears the site's events and runs their jobs itself. */
    extensions?: ExtensionHostApi;
    /** What the site's processes share (ADR 0044 d4); this process alone when not given. */
    shared?: Shared;
    /** How long a CDN may keep a page, in seconds (ADR 0099 d5); UHLAKA_CDN_SECONDS when not given, none by default. */
    cdnSeconds?: number;
    /** The admin has accounts, and tells its people of a sign-in from a new browser through the mail queue (ADR 0108 d1). */
    adminMail?: boolean;
    /** The clock of the editor this runtime is part of, for /_/health (ADR 0110 d5); its own otherwise. */
    clock?: () => ClockState | null | Promise<ClockState | null>;
    /** Whether the process this runtime is part of keeps the site's backups, for /_/health. */
    backups?: () => boolean;
    /** How long one build may draw, on Cloudflare (ADR 0116 d3), and who is told when it stopped with more to draw. */
    buildBudgetMs?: number;
    onBuildPaused?: () => void;
    /** Whether VIES finds an EU VAT number valid (ADR 0134 d5); the Commission's service when not given. */
    vies?: (number: string) => Promise<boolean | null>;
    /** False where an answer cannot stay open (a Cloudflare Worker): `/_/live` tells the page not to listen (ADR 0120 d8). */
    live?: boolean;
    /** How a visitor's sign-in with Google, Apple, Microsoft or Facebook reaches them (ADR 0138 d5); the tests give a fake provider. */
    signInFetch?: typeof fetch;
    /** False where what is sent is compressed further on (a Cloudflare Worker): pages and files the same for everyone go as gzip to a browser that takes it. */
    compress?: boolean;
  } = {},
): Runtime {
  const now = options.now ?? Date.now;
  const shared = options.shared ?? localShared({ now });
  // The extensions' routes, jobs and events (ADR 0041): their code runs apart, as in the editor.
  const own = !options.extensions;
  const extensions: ExtensionHostApi = options.extensions ?? extensionHost(store, { spawn: options.spawnExtension, log: options.log });
  // What every visit tells the extensions that listen, gathered and told in batches (ADR 0062 d2):
  // the statistics are one of them (ADR 0062 d8).
  const told = batches(extensions, { log: options.log });
  const visits = countVisits(store, shared, { now, told });
  const forms = startForms(store, {
    listen: false,
    mailer: options.mailer,
    platformMailer: options.platformMailer,
    to: options.to,
    from: options.from,
    log: options.log,
    shared,
    ask: extensions.ask,
    // Before a visitor posts a question, those already answered that ask the same (ADR 0120 d7), on a page of the site.
    similar: extensions.similar,
    page: async (language, title, inside) => {
      const frame = await frameFor(language);
      return frame === null ? null : new Response(framed(frame, title, inside), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', ...HEADERS } });
    },
    // Who writes a comment, when signed in (ADR 0120 d1); `visitors` is made below, and asked only once a comment arrives.
    visitor: async (request) => {
      const signed = await visitors.lent.visitor(request);
      const member = signed ? await visitors.lent.get(signed.id) : null;
      return signed && member ? { id: member.id, name: member.name, email: member.email, levels: signed.levels } : null;
    },
  });
  let asked: { at: number; version: Promise<string> } | null = null;

  /** The site's version, asked at most once in FRESH_MS. */
  const version = (): Promise<string> => {
    if (!asked || now() - asked.at >= FRESH_MS) asked = { at: now(), version: store.siteVersion() };
    return asked.version;
  };

  /**
   * The published site, kept in the database a file at a time (ADR 0099):
   * built again only where what visitors see has changed, and only by one
   * process at a time; the others read what it wrote.
   */
  const builder = new SiteBuilder(store, { now, freshMs: FRESH_MS, log: options.log, version, budgetMs: options.buildBudgetMs, onPaused: options.onBuildPaused });

  /** One file of the published site, text as a string; undefined when the site has none at that address. */
  /** `/favicon.ico` (ADR 0117 d1): the icon in Settings as an ICO, kept for as long as the same picture is chosen; not found without one. */
  let icon: { name: string; bytes: Uint8Array | null } | null = null;
  const favicon = async (request: Request): Promise<Response> => {
    const name = mediaNameOf((await store.site()).icon?.src ?? '');
    const missing = (): Response => new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    if (!name) return missing();
    if (icon?.name !== name) {
      const file = await store.mediaFile(name);
      icon = { name, bytes: file ? await faviconOf(file.bytes) : null };
    }
    if (!icon.bytes) return missing();
    const etag = `"ico-${name}"`;
    const headers = { 'content-type': 'image/x-icon', etag, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
    return new Response(request.method === 'HEAD' ? null : (icon.bytes as Uint8Array<ArrayBuffer>), { headers });
  };
  const fileOf = async (path: string): Promise<string | Uint8Array | undefined> => {
    const found = await builder.file(path);
    return found ? contentsOf(path, found.body) : undefined;
  };

  /** What an address is in the editor: kept with the page when it was built. */
  const editTarget = async (pathname: string): Promise<EditTarget | null> => {
    let path: string;
    try {
      path = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    if (path.endsWith('/index.html')) path = path.slice(0, -'index.html'.length);
    if (!path.endsWith('/') || path.split('/').some((part) => part === '..')) return null;
    return (await builder.file(`${path.slice(1)}index.html`))?.target ?? null;
  };

  /** The site's frame in a language: its page for a missing address, or the main language's. */
  const frameIn = async (language: string): Promise<string | undefined> => {
    const own = language ? await fileOf(`${language}/404.html`) : undefined;
    const frame = typeof own === 'string' ? own : await fileOf('404.html');
    return typeof frame === 'string' ? frame : undefined;
  };

  /** What an extension's route answers as a page (ADR 0062 d6), in the frame of the site's pages in that language. */
  const drawPage: DrawPage = async (page, language) => {
    const frame = await frameIn(language);
    const siteStyle = await store.publishedSiteStyle();
    if (typeof frame !== 'string' || !siteStyle) return null;
    return routePage(frame, { ...(await store.site()), formDefs: await store.formsByName(), extensionBlocks: await store.extensionBlocks() }, siteStyle, page);
  };

  /** The pages of the site the owner designed (ADR 0089 d5), drawn once for each version of the site and language. */
  let designed: { version: string; frames: Map<string, Promise<string>> } | null = null;
  /**
   * The site's frame in a language: its page for a missing address, in which a
   * page of its own is drawn. For one of the pages of the site the owner
   * designed (ADR 0089 d5), that page around the place its own part goes.
   */
  const frameFor = async (language: string, which?: SitePage): Promise<string | null> => {
    const frame = await frameIn(language);
    if (frame === undefined) return null;
    if (!which) return frame;
    const at = await version();
    if (designed?.version !== at) designed = { version: at, frames: new Map() };
    const key = `${language}\n${which}`;
    let made = designed.frames.get(key);
    if (!made) {
      made = (async () => {
        const blocks = await store.publishedSitePage(which);
        const siteStyle = await store.publishedSiteStyle();
        if (!blocks || !siteStyle) return frame;
        const current = { ...(await store.site()), formDefs: await store.formsByName(), extensionBlocks: await store.extensionBlocks() };
        const local = /<html lang="([^"]+)"/.exec(frame)?.[1] ?? current.language;
        return sitePageFrame(frame, current, siteStyle, fillSections(blocks, await store.publishedSections(), local));
      })().catch(() => frame);
      designed.frames.set(key, made);
    }
    return made;
  };
  // Visitor accounts (ADR 0064): nothing of them is loaded while the owner has not turned them on (ADR 0060 d3).
  const mail = { mailer: options.mailer ?? null, from: options.from, platform: options.platformMailer ?? null };
  const log = options.log ?? ((line: string) => console.log(line));
  // The shop (ADR 0065): nothing of it is loaded while the owner has not turned it on either.
  const shop = shopGate(store);
  // Invoices are made by an extension for the owner's invoicing app (ADR 0081 d3).
  if (extensions.invoicing) shop.invoiceBy(extensions.invoicing);
  // Money given back by the extension whose way paid (ADR 0135 d1).
  if (extensions.refunding) shop.refundBy(extensions.refunding);
  // Text messages sent by the text-message extension that is on (ADR 0153 d2).
  if (extensions.texting) shop.textBy(extensions.texting);
  const visitors = visitorGate(
    store,
    {
      shared,
      log,
      mail,
      frame: frameFor,
      headers: HEADERS,
      ...(options.signInFetch ? { signInFetch: options.signInFetch } : {}),
      // My account's sections (ADR 0089 d6): the shop's orders first, then the extensions' in the order they were installed.
      sections: async (id, language) => {
        const [orders, others] = await Promise.all([shop.ordersOf(id, language), extensions.accountSections(id, language)]);
        // What is new where they follow (ADR 0120 d5), while a type takes conversations from visitors signed in.
        const talking = contentTypes(await store.site()).some((t) => t.comments && t.commentsBy) ? [await noticesSection(store, id, language)] : [];
        return [...(orders ? [orders] : []), ...talking, ...others];
      },
      access: (extension, id, entry) => extensions.access(extension, id, entry),
      // What they did in conversations goes with their data, and is erased with their account (ADR 0120 d9).
      data: async (id) => {
        const kept = await extensions.accountData(id);
        const talked = await store.visitorConversations(id);
        // Their wishlist (ADR 0135 d5), while the shop is on.
        const wished = (await shop.settings()).on ? await shop.wishlistData(id) : [];
        const withWishlist = wished.length ? { ...kept, wishlist: wished } : kept;
        return (talked.comments as unknown[]).length || (talked.topics as unknown[]).length || (talked.follows as unknown[]).length ? { ...withWishlist, conversations: talked } : withWishlist;
      },
      forget: async (id) => {
        await store.forgetVisitorConversations(id);
        await shop.forgetVisitor(id);
      },
    },
    async () => (await siteMailer(store, mail)) !== null,
  );
  /** What the shop is told of the buyer: who is signed in, while visitor accounts are on. */
  const shopDeps = {
    frame: frameFor,
    headers: HEADERS,
    accounts: async () => (await visitors.settings()).on,
    // Ways to pay and to deliver the extensions offer (ADR 0076 d4.1).
    providers: extensions.checkout,
    ...(options.vies ? { vies: options.vies } : {}),
    visitor: async (request: Request) => {
      const signed = await visitors.lent.visitor(request);
      const member = signed ? await visitors.lent.get(signed.id) : null;
      return member ? { id: member.id, name: member.name, email: member.email } : null;
    },
  };
  /**
   * What the clock does for the parts the owner turned on (ADR 0060 d3): the
   * mail they wait to send goes from one queue, the site's (ADR 0065 d7).
   */
  const chores = async (at: Date): Promise<void> => {
    const said = (part: string) => (error: unknown) => log(`${part}: ${error instanceof Error ? error.message : String(error)}`);
    const accountsOn = (await visitors.settings()).on;
    const shopOn = (await shop.settings()).on;
    // A closed site opens at the moment the owner set (ADR 0139 d5).
    const shut = await store.closed().catch(() => null);
    if (shut && closedEnded(shut, at.getTime())) {
      await store.setClosed(null).catch(said('Opening the site'));
      log('The site is open: the moment set for it came.');
    }
    await visitors.chores(at).catch(said('Visitor accounts'));
    await shop.chores(at).catch(said('The shop'));
    // The digests of those who chose one (ADR 0120 d5), while visitor accounts are on.
    if (accountsOn) await sendDigests(store, noticeDeps, at).catch(said('Conversations'));
    // An extension's messages to the addresses visitors gave it (ADR 0114 d3, ADR 0115) go with both parts off: the queue is made once one is queued.
    if (accountsOn || shopOn || options.adminMail || (await store.hasTable('mail_queue'))) await (await openMailQueue(store, mail, log)).send(at).catch(said('Mail'));
  };
  // What they lend extensions (ADR 0064 d7): refused while they are off, and nothing loaded for it.
  extensions.lend(visitors.lent);
  /** Those who follow a conversation are told (ADR 0120 d5): in the site, and by e-mail through the queue. */
  const noticeDeps: NoticeDeps = {
    member: async (id) => {
      if (!(await visitors.settings()).on) return null;
      const found = await visitors.lent.get(id);
      return found ? { email: found.email, name: found.name, language: found.language } : null;
    },
    queue: async (to, what, message) => (await openMailQueue(store, mail, log)).queue(to, what, message),
    log,
  };
  const unheard = conversationNotices(store, noticeDeps);
  // A long conversation's summary (ADR 0120 d7), asked of the AI extension and kept for a moderator.
  const unsummed = conversationSummaries(store, { answers: () => extensions.answers('conversation.summary'), summarize: extensions.summarize, log });
  /** New replies on an open page (ADR 0120 d8): one look at the site's version for every page that listens. */
  const live =
    options.live === false
      ? null
      : liveComments({
          version,
          built: () => builder.ready(),
          counts: async () => new Map(Object.entries(await store.shownComments()).map(([key, list]) => [key, list.length])),
          open: async (type, slug) => contentTypes(await store.site()).some((t) => t.id === type && t.comments) && (await store.publishedEntry(type, slug)) !== null,
          log,
        });

  /** Passwords a visitor may try in a window: enough for a person, too few to guess one. */
  const tooMany = async (ip: string): Promise<boolean> => (await shared.hit(`unlock:${ip}`, 10 * 60_000)) > 10;
  /** Asks of the shop and the search from one place (a network, for IPv6) in their window, before the site answers it to wait. */
  const tooOften = async (what: keyof typeof PUBLIC_LIMITS, ip: string): Promise<boolean> => {
    // Without the client's address (a test, a call from inside the program) there is no place to count. Nor from this
    // computer itself: a proxy on it that does not say who it forwards would make every visitor one, and hold the whole shop.
    if (!ip || /^(127\.|::1$|::ffff:127\.)/.test(ip)) return false;
    const [most, ms] = PUBLIC_LIMITS[what];
    return (await shared.hit(`public-${what}:${addressGroup(ip)}`, ms)) > most;
  };
  const busy = (): Response => new Response('Too many asks from here. Wait a few minutes, then try again.\n', { status: 429, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '300', 'cache-control': 'no-store' } });
  /** And for each page, from everywhere at once: a guesser who comes from many addresses is still slowed to a crawl. */
  const tooManyFor = async (slug: string): Promise<boolean> => (await shared.hit(`unlock-page:${slug}`, 10 * 60_000)) > UNLOCK_PAGE_TRIES;
  const cookieOf = (request: Request, name: string): string => {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const [key, ...value] = part.trim().split('=');
      if (key === name) return value.join('=');
    }
    return '';
  };

  /**
   * Where the home page sends a visitor (ADR 0071 d3): null when the site
   * does not follow the browser; otherwise the home page of the language the
   * browser prefers, when that is not the main one, it is published, and the
   * visitor never chose a language with the switcher.
   */
  const homeFor = async (request: Request): Promise<{ location: string | null } | null> => {
    const current = await store.site();
    if (current.languages.length === 0 || current.visitorLanguage === false) return null;
    if (cookieOf(request, LANGUAGE_COOKIE)) return { location: null };
    const wanted = preferredLanguage(request.headers.get('accept-language') ?? '', [current.language, ...current.languages]);
    if (wanted === null || wanted === current.language) return { location: null };
    const home = `${prefixOf(wanted)}/index.html`;
    return { location: (await builder.file(home)) ? `/${prefixOf(wanted)}/` : null };
  };

  /** How long a cache between the site and its visitors (a CDN) may keep a page (ADR 0099 d5): none unless the operator says. */
  const shared_ = Math.max(0, Math.floor(options.cdnSeconds ?? Number(process.env.UHLAKA_CDN_SECONDS ?? 0)) || 0);

  /** The gzip of the files the same for everyone, by their ETag (`src/site/compress.ts`). */
  const zipped = options.compress === false ? null : gzipKept();

  /** A page is answered with no service on it (ADR 0156 d4), unless it is one of those anyone may see: `open`. */
  const file = (path: string, given: string | Uint8Array, status = 200, open = false): Response => {
    const page = typeof given === 'string' && path.endsWith('.html');
    const services = open && page ? cleanServices(servicesOf(given)) : undefined;
    const body = page && !open ? measuredNot(given) : given;
    return new Response(body as BodyInit, {
      status,
      headers: {
        'content-type': TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream',
        // A stored image is named by its bytes, so it never changes; a page may change at the next publication.
        'cache-control': path.startsWith('media/') ? 'public, max-age=31536000, immutable' : `public, max-age=0, must-revalidate${shared_ ? `, s-maxage=${shared_}` : ''}`,
        // The site's data is for apps and other sites to read, from wherever they run (ADR 0057 d3).
        ...(path.endsWith('.json') ? { 'access-control-allow-origin': '*' } : {}),
        ...(services ? measuredHeaders(services) : HEADERS),
      },
    });
  };

  /**
   * A document at its fixed address (ADR 0169 d3, d6): null when there is no
   * such document, or it is withdrawn, so the site's own 404 answers. An old
   * name leads to the new one. Never kept for long by a browser or a cache in
   * between: its ETag is its version's, so a new version reaches everyone at
   * once, and one limited to some visitors is kept by none.
   */
  async function documentAnswer(request: Request, url: URL, name: string): Promise<Response | null> {
    // Already decoded, as every path of the site is; a name is lower case, whatever a link wrote.
    const asked = name.toLowerCase();
    const at = await store.documentAt(asked);
    if (!at) return null;
    if (at !== asked) return new Response(null, { status: 301, headers: { location: documentPath(at), 'cache-control': 'public, max-age=3600' } });
    const found = await store.documentFile(at);
    if (!found || !found.document.published) return null;
    const limit = found.document.limit;
    if (limit) {
      const closed = await visitors.guard(request, url, limit, (await store.site()).language);
      if (closed) return closed;
    }
    const etag = `"${found.document.file}"`;
    const kept = { etag, 'cache-control': limit ? 'private, no-store' : 'public, max-age=0, must-revalidate' };
    if (sameTag(request, etag)) return new Response(null, { status: 304, headers: kept });
    return mediaResponse(request, at, { type: found.type, blob: found.blob, label: found.document.title }, { ...HEADERS, ...kept });
  }

  /** /_/health and /_/metrics (ADR 0110 d4, d5). The clock is this runtime's own, made below, unless it is part of an editor. */
  let ownClock: (() => ClockState) | null = null;
  const operated = operator(store, { shared: () => shared.status(), clock: () => (options.clock ? options.clock() : (ownClock?.() ?? null)), backups: options.backups ?? (() => false) });

  /**
   * The site closed to visitors (ADR 0139): the closed page, built with the
   * site, is there only while it is, so an open site asks nothing more than
   * whether that one file exists. Null: answer as usual.
   */
  async function closedAnswer(request: Request, url: URL, seeing: { person?: boolean }): Promise<Response | null> {
    const built = await builder.file(closedFile(''));
    if (!built) return null;
    const main = contentsOf(closedFile(''), built.body);
    const closed = typeof main === 'string' ? closedOf(main) : null;
    if (!closed) return null;
    // The owner's link (d3): a secret address that leaves a cookie, then the site.
    const opening = CLOSED_OPEN.exec(url.pathname)?.[1];
    if (opening !== undefined) {
      const secret = await store.closedSecret();
      const right = secret !== '' && opening.length === secret.length && timingSafeEqual(Buffer.from(opening), Buffer.from(secret));
      const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
      const headers: Record<string, string> = { location: '/', 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' };
      if (right) headers['set-cookie'] = `${CLOSED_COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}`;
      return new Response(null, { status: 303, headers });
    }
    if (seeing.person) return null;
    // What keeps working (d4): the page's own files, a form sent from it, the extensions' addresses, a draft's link.
    const path = url.pathname;
    if (path === '/_/send' || path.startsWith('/_/x/') || path.startsWith(PREVIEW_PATH) || path === '/robots.txt' || path === '/favicon.ico' || path.startsWith(MEDIA_PREFIX_PATH) || (!path.startsWith('/_/') && CLOSED_KEPT.test(path))) return null;
    const given = cookieOf(request, CLOSED_COOKIE);
    if (given) {
      const secret = await store.closedSecret();
      if (secret !== '' && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return null;
    }
    // In the language the browser prefers, of those the site has (ADR 0071 d3).
    const current = await store.site();
    const wanted = current.languages.length ? preferredLanguage(request.headers.get('accept-language') ?? '', [current.language, ...current.languages]) : null;
    const local = wanted && wanted !== current.language ? await fileOf(closedFile(`${prefixOf(wanted)}/`)) : undefined;
    const body = typeof local === 'string' ? local : (main as string);
    const soon = closed.how === 'soon';
    const shown = file('index.html', request.method === 'HEAD' ? '' : body, soon ? 200 : 503);
    shown.headers.set('cache-control', 'private, no-store');
    // Coming soon: only the home address may be listed (d1); under maintenance a robot is told when to come back.
    if (soon && path !== '/') shown.headers.set('x-robots-tag', 'noindex');
    const wait = soon ? null : retryAfter(closed, now());
    if (wait !== null) shown.headers.set('retry-after', String(wait));
    if (current.languages.length) shown.headers.set('vary', 'Accept-Language, Cookie');
    return shown;
  }

  async function handle(request: Request, ip = '', seeing: { person?: boolean } = {}): Promise<Response> {
    const url = new URL(request.url);
    const operating = await operated.handle(request, url);
    if (operating) return operating;
    const shut = await closedAnswer(request, url, seeing);
    if (shut) return shut;
    // What cannot be static has its own addresses, under /_/.
    if (url.pathname === '/_/send' || url.pathname === '/_/comment' || isTalkPath(url.pathname.slice(2))) {
      const inner = new URL(request.url);
      inner.pathname = url.pathname.slice(2);
      return forms.fetch(new Request(inner, request), ip);
    }
    // New replies, as they are shown (ADR 0120 d8); where an answer cannot stay open, the browser is told not to ask again.
    if (url.pathname === '/_/live') return live ? live.answer(request, url, ip) : new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    // An extension's own addresses: /_/x/<extension>/<path>.
    const routed = /^\/_\/x\/([a-z][a-z0-9-]{1,39})\/(.+)$/.exec(url.pathname);
    if (routed) {
      const answered = await extensions.route(routed[1] as string, routed[2] as string, request, drawPage, {
        tooMany: async () => (await shared.hit(`block:${ip || 'unknown'}`, BLOCK_POSTS_MS)) > BLOCK_POSTS,
        shown: async (back, form) => {
          // The page as published: its own file, or the folder's index.
          const at = back.slice(1);
          for (const file of at === '' || at.endsWith('/') ? [`${at}index.html`] : [`${at}/index.html`, at]) {
            const body = await fileOf(file);
            if (typeof body === 'string') return body.includes(`name="form" value="${form}"`);
          }
          return false;
        },
      });
      // A page it answers with is a page of the site, with the site's rules (ADR 0062 d6).
      if (answered.headers.get('content-type')?.startsWith('text/html')) for (const [key, value] of Object.entries(HEADERS)) answered.headers.set(key, value);
      return answered;
    }
    if (url.pathname.startsWith(PREVIEW_PATH) && (request.method === 'GET' || request.method === 'HEAD')) {
      // A draft, through a link someone made for it (ADR 0098 d3): for 7 days, kept by no cache, listed by no search engine.
      const secret = await store.keptPreviewSecret();
      // What follows the token is the page asked for inside a proposal (ADR 0166 d4); one draft's link has nothing there.
      const [token = '', ...within] = url.pathname.slice(PREVIEW_PATH.length).split('/');
      const opened = secret ? readPreviewToken(secret, token) : null;
      const siteStyle = (await store.publishedSiteStyle()) ?? (await store.siteStyle());
      // The frames are read from the built site first: the preview draws in them, and asks for them as it goes (ADR 0099 d1).
      const current = await store.site();
      const frames = new Map<string, string | null>();
      for (const prefix of ['', ...(current.languages ?? []).filter((one) => one !== current.language).map(prefixOf)]) {
        const frame = await fileOf(prefix ? `${prefix}/404.html` : '404.html');
        frames.set(prefix, typeof frame === 'string' ? frame : null);
      }
      const frameFor = (prefix: string): string | null => frames.get(prefix) ?? null;
      const asked = within.join('/');
      const proposal = opened?.kind === PROPOSAL_KIND && /^[\w\-/]*$/.test(asked) ? await proposalPage(store, opened.slug, token, asked) : null;
      if (proposal && 'to' in proposal) return new Response(null, { status: 302, headers: { location: proposal.to, 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' } });
      const html = opened && opened.kind !== PROPOSAL_KIND && !within.length && siteStyle ? await previewPage(store, opened, frameFor, siteStyle) : null;
      const shown = proposal ? file('preview.html', proposal.html, proposal.status) : html ? file('preview.html', html) : file('404.html', frameFor('') ?? 'not found\n', 404);
      shown.headers.set('cache-control', 'private, no-store');
      shown.headers.set('x-robots-tag', 'noindex, nofollow');
      shown.headers.set('referrer-policy', 'no-referrer');
      return shown;
    }
    if (url.pathname === '/_/unlock' && request.method === 'POST') {
      // A password given for a page behind one (ADR 0043): right, and the visitor keeps its key; wrong, and they are told.
      const sent = await textAtMost(request, 4096);
      if (sent === null) return new Response('too large\n', { status: 413 });
      const fields = new URLSearchParams(sent);
      const back = /^\/(?!\/)[^\s\\#?]*$/.test(fields.get('back') ?? '') ? (fields.get('back') as string) : '/';
      const body = await fileOf(back.endsWith('/') ? `${back.slice(1)}index.html` : back.slice(1));
      const slug = typeof body === 'string' ? lockOf(body) : null;
      const key = slug !== null && !(await tooMany(ip || 'unknown')) && !(await tooManyFor(slug)) ? await store.unlockPage(slug, fields.get('password') ?? '') : null;
      if (slug === null || key === null) return new Response(null, { status: 303, headers: { location: `${back}#locked-wrong` } });
      const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
      return new Response(null, {
        status: 303,
        headers: { location: back, 'set-cookie': `${lockCookie(slug)}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}` },
      });
    }
    if (url.pathname === '/_/search' && (request.method === 'GET' || request.method === 'HEAD')) {
      if (await tooOften('search', ip)) return busy();
      const main = await fileOf('404.html');
      if (typeof main !== 'string') return new Response('nothing is published yet\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      const query = (url.searchParams.get('q') ?? '').trim().slice(0, SEARCH_MAX_QUERY);
      void visits.searched(request, query).catch(() => {});
      // Asked from a page in another language: answered in it, with its pages, in its frame (ADR 0054).
      const asked = (url.searchParams.get('l') ?? '').toLowerCase();
      const own = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(asked) ? await fileOf(`${asked}/404.html`) : undefined;
      const frame = typeof own === 'string' ? own : main;
      const language = /<html lang="([^"]+)"/.exec(frame)?.[1] ?? 'en';
      // The index the site keeps in its database finds the pages; the words around each match are read here (ADR 0099 d4).
      const hits = hitsOf(await builder.search(query, language, SEARCH_RESULTS), query);
      const page = file('search.html', resultsPage(frame, language, query, hits, typeof own === 'string' ? asked : ''));
      page.headers.set('cache-control', 'no-store');
      return page;
    }
    // The cart, checkout and an order (ADR 0065 d4): not found while the shop is off (d10).
    // And what ADR 0135 adds: a cart's reminder, "E-mail me when it's back", the wishlist and the pictures of reviews.
    if (url.pathname === '/_/cart' || url.pathname === '/_/checkout' || url.pathname.startsWith('/_/order/') || SHOP_PATHS.test(url.pathname)) {
      // An order placed, or an e-mail asked for, is limited per place, as the forms are (ADR 0022); a cart changes more often.
      if (request.method === 'POST' && (await tooOften(/^\/_\/(checkout|stock|checkout\/remind)\/?$/.test(url.pathname) ? 'order' : 'cart', ip))) return busy();
      return shop.fetch(request, url, shopDeps);
    }
    // A visitor's account (ADR 0064 d1): not found while the accounts are off (d8).
    if (url.pathname === '/_/account' || url.pathname.startsWith('/_/account/')) return visitors.fetch(request, url, ip);
    // A writer's picture (ADR 0130): an empty one while visitor accounts are off, so pages built before draw only the initial.
    if (/^\/_\/people\/[0-9a-f]{16}\/picture$/.test(url.pathname) && !(await visitors.settings()).on) {
      return new Response(NO_PICTURE, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } });
    }
    // A writer's profile, and a visitor's notices (ADR 0120 d5): only while visitor accounts are on.
    if ((url.pathname.startsWith('/_/people/') || url.pathname.startsWith('/_/notices')) && (await visitors.settings()).on) {
      const answered = await talkPage(store, request, url, {
        frame: (language) => frameFor(language),
        headers: HEADERS,
        visitor: (asked) => visitors.lent.visitor(asked),
        member: (id) => visitors.lent.get(id),
      });
      if (answered) return answered;
    }
    if (url.pathname === MEASURE_FRAME_PATH && (request.method === 'GET' || request.method === 'HEAD')) {
      // What the checkout and an order tell the services from (ADR 0156 d4): a page with nothing in it, at an address that says nothing.
      const line = seeing.person || cookieOf(request, SESSION_COOKIE) || cookieOf(request, INSIDER_COOKIE) ? '' : lineOf(String((await fileOf('404.html')) ?? ''));
      const services = cleanServices(servicesOf(line));
      if (!measures(services)) return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', ...HEADERS } });
      return new Response(`<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="robots" content="noindex">\n<title></title>\n${line}\n</head>\n<body></body>\n</html>\n`, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', ...measuredHeaders(services as SiteServices, true) },
      });
    }
    if (url.pathname === '/_/language' && (request.method === 'GET' || request.method === 'HEAD')) {
      // A language chosen with the switcher (ADR 0071 d2): kept, so the home page no longer follows the browser, then the page.
      const chosen = url.searchParams.get('l') ?? '';
      const to = url.searchParams.get('to') ?? '/';
      const next = /^\/(?!\/)[^\s\\#]*$/.test(to) ? to : '/';
      const current = await store.site();
      if (![current.language, ...current.languages].includes(chosen)) return new Response(null, { status: 303, headers: { location: next } });
      const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
      return new Response(null, {
        status: 303,
        headers: { location: next, 'cache-control': 'no-store', 'set-cookie': `${LANGUAGE_COOKIE}=${encodeURIComponent(chosen)}; Path=/; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}` },
      });
    }
    if (url.pathname === '/_/currency' && (request.method === 'GET' || request.method === 'HEAD')) {
      // A currency chosen with the switcher (ADR 0134 d3): kept while the shop sells in it, then back to the page it was chosen on.
      const back = (() => {
        try {
          const from = new URL(request.headers.get('referer') ?? '');
          return from.host === url.host && /^\/(?!\/)[^\s\\]*$/.test(from.pathname) ? `${from.pathname}${from.search}` : '/';
        } catch {
          return '/';
        }
      })();
      const chosen = currencyCode(url.searchParams.get('c'));
      const now = await shop.settings();
      const main = (await store.site()).business?.currency || 'RON';
      if (!now.on || !chosen || !currenciesShown(main, now.currencies).includes(chosen)) return new Response(null, { status: 303, headers: { location: back, 'cache-control': 'no-store' } });
      const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
      return new Response(null, {
        status: 303,
        headers: { location: back, 'cache-control': 'no-store', 'set-cookie': `${CURRENCY_COOKIE}=${chosen}; Path=/; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}` },
      });
    }
    if (url.pathname === '/_' || url.pathname === '/_/') return new Response('uhlaka runtime\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (url.pathname.startsWith('/_/')) return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('a page is read with GET\n', { status: 405, headers: { allow: 'GET, HEAD' } });

    let path: string;
    try {
      path = decodeURIComponent(url.pathname).slice(1);
    } catch {
      path = '\0';
    }
    if (path.split('/').some((part) => part === '..' || part.startsWith('.')) || HIDDEN.has(path)) path = '\0';
    const own = path === '' || path.endsWith('/') ? `${path}index.html` : path;
    // The home page, asked for by a browser that prefers another of the site's languages and by a visitor who chose none (ADR 0071 d3).
    const greeting = path === '' ? await homeFor(request) : null;
    if (greeting?.location) return new Response(null, { status: 302, headers: { location: greeting.location, vary: 'Accept-Language, Cookie', 'cache-control': 'private, no-store' } });
    // The site's icon where tools ask for it without reading a page (ADR 0117 d1), made once for each icon chosen.
    if (own === 'favicon.ico') return favicon(request);
    // A document of the library at its fixed address (ADR 0169 d3), read from the library at each ask, never from the build.
    if (own.startsWith(DOCUMENTS_OWN)) {
      const answer = await documentAnswer(request, url, own.slice(DOCUMENTS_OWN.length));
      if (answer) return answer;
    }
    // The build keeps only a mark for a document: one not answered above is not there for this visitor.
    const found = own.startsWith(DOCUMENTS_OWN) ? undefined : await builder.file(own);
    // A document's address from before the library of documents (d8), named by its bytes: it leads to the document now.
    if (!found && /^media\/[a-f0-9]{32}\.[a-z0-9]{2,4}$/.test(own)) {
      const moved = await store.documentAt(own.slice('media/'.length));
      if (moved) return new Response(null, { status: 301, headers: { location: documentPath(moved), 'cache-control': 'public, max-age=3600' } });
    }
    const body = found ? contentsOf(own, found.body) : undefined;
    // An old address the export keeps answers here with a real 301, as Cloudflare and Apache do with its lists (ADR 0036).
    const moved = typeof body === 'string' ? /<meta http-equiv="refresh" content="0; url=([^"]+)">/.exec(body)?.[1] : undefined;
    // One kept for a while says so (ADR 0142 d3): a 302, which search engines do not take as the new address.
    if (moved) return new Response(null, { status: (body as string).includes('<meta name="uhlaka-moved" content="302">') ? 302 : 301, headers: { location: moved.replaceAll('&amp;', '&') } });
    // For visitors signed in or for members (ADR 0064 d4): asked of the accounts, and kept by no cache in between.
    const members = typeof body === 'string' ? membersOf(body) : null;
    if (members !== null) {
      const closed = await visitors.guard(request, url, members, /<html lang="([^"]+)"/.exec(body as string)?.[1] ?? '');
      if (closed) return closed;
    }
    /** Someone signed in to the admin, whose pages no outside service's script may run on (ADR 0156 d4). */
    // Also when they arrive by a link from another site, which brings the marker but not the session.
    const insider = seeing.person === true || cookieOf(request, SESSION_COOKIE) !== '' || cookieOf(request, INSIDER_COOKIE) !== '';
    const locked = typeof body === 'string' ? lockOf(body) : null;
    if (locked !== null) {
      // Behind a password: shown only to a visitor holding its key, and kept by no cache in between.
      const key = await store.pageKey(locked);
      const given = Buffer.from(cookieOf(request, lockCookie(locked)));
      const opened = key !== null && given.length === key.length && timingSafeEqual(given, Buffer.from(key));
      const page = opened ? file(own, body as string) : file(own, lockedPage(String(await fileOf('404.html')), url.pathname), 403);
      if (opened) void visits.seen(request, ip, url.pathname).catch(() => {});
      page.headers.set('cache-control', 'private, no-store');
      return page;
    }
    // Every file of the library is read from where it is kept when it is asked for (ADR 0100), in the part a player asks for (ADR 0046): the built site only says it is shown. Its name is its bytes, so it is its ETag (ADR 0099 d5).
    const stored = /^media\/([^/]+)$/.exec(own)?.[1];
    if (stored && body !== undefined) {
      if (request.headers.get('if-none-match') === `"${stored}"`) return new Response(null, { status: 304, headers: { etag: `"${stored}"`, 'cache-control': 'public, max-age=31536000, immutable' } });
      const kept = await store.mediaBlob(stored);
      if (kept) return mediaResponse(request, stored, kept, { ...HEADERS, etag: `"${stored}"`, 'cache-control': 'public, max-age=31536000, immutable' });
    }
    if (body !== undefined) {
      if (own.endsWith('.html')) void visits.seen(request, ip, url.pathname).catch(() => {});
      // What is for the visitor signed in (ADR 0089 d5), and blocks shown to some visitors or for a while (ADR 0107 d6): decided in the answer to this visitor.
      if (typeof body === 'string' && own.endsWith('.html') && (hasVisitorParts(body) || hasWho(body))) {
        const personal = hasVisitorParts(body) || whoAsksVisitor(body);
        const signed = personal ? await visitors.lent.visitor(request).catch(() => null) : null;
        const now = new Date();
        const seen = hasWho(body) ? showWho(body, { levels: signed ? signed.levels : null, now, ...(signed ? { profile: publicId(signed.id) } : {}) }) : body;
        const language = /<html lang="([^"]+)"/.exec(seen)?.[1] ?? 'en';
        const filled = !hasVisitorParts(seen) ? seen : signed ? await fillVisitorParts(seen, (extension, what, entry) => extensions.visitorPart(extension, what, signed.id, entry, language), wordsFor(language).accountSectionEmpty) : seen.replace(VISITOR_MARKS, '');
        const shown = file(own, filled, 200, !signed && !insider && members === null);
        // The count in the header (ADR 0120 d5): what is new where this visitor follows, said by a cookie the site's script reads.
        if (signed && own.endsWith('.html')) {
          const unseen = await store.unseenNotices(signed.id).catch(() => 0);
          if (unseen || cookieOf(request, NOTICES_COOKIE)) shown.headers.append('set-cookie', noticesCookie(unseen, url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https'));
        }
        if (personal || members !== null) shown.headers.set('cache-control', 'private, no-store');
        else {
          // Only dates: the same for everyone, until the next of them, when a cache in between must ask again.
          const next = nextWhoChange(body, now);
          const left = next ? Math.max(0, Math.floor((next.getTime() - now.getTime()) / 1000)) : null;
          if (shared_ && left !== null) shown.headers.set('cache-control', `public, max-age=0, must-revalidate, s-maxage=${Math.min(shared_, left)}`);
        }
        if (greeting) shown.headers.set('vary', 'Accept-Language, Cookie');
        return shown;
      }
      // The same file is the same bytes: a browser or a CDN that has it is told so, and given nothing again (ADR 0099 d5).
      // To someone signed in to the admin it is another answer, without the services (ADR 0156 d4): never told it is the same.
      const apart = insider && typeof body === 'string' && servicesOf(body) !== null;
      const etag = found && members === null && !apart ? `"${found.hash}"` : null;
      if (etag && (sameTag(request, etag) || sameTag(request, gzipTag(etag)))) {
        const same = new Response(null, { status: 304, headers: { etag, 'cache-control': file(own, '').headers.get('cache-control') as string } });
        if (greeting) same.headers.set('vary', 'Accept-Language, Cookie');
        if (zipped && COMPRESSIBLE.test(TYPES[own.split('.').pop() ?? ''] ?? '')) same.headers.set('vary', greeting ? 'Accept-Language, Cookie, Accept-Encoding' : 'Accept-Encoding');
        return same;
      }
      const shown = file(own, body, 200, !insider && members === null);
      if (etag) shown.headers.set('etag', etag);
      if (members !== null || apart) shown.headers.set('cache-control', 'private, no-store');
      // The same address answers by the browser's language and the visitor's choice: a cache in between must keep them apart.
      if (greeting) shown.headers.set('vary', 'Accept-Language, Cookie');
      // Text the same for everyone goes as gzip to a browser that takes it, under a tag of its own; never what is anyone's own.
      if (zipped && etag && COMPRESSIBLE.test(shown.headers.get('content-type') ?? '')) {
        const size = typeof body === 'string' ? body.length : body.byteLength;
        shown.headers.set('vary', greeting ? 'Accept-Language, Cookie, Accept-Encoding' : 'Accept-Encoding');
        if (size >= COMPRESS_MIN_BYTES && acceptsGzip(request)) {
          const sent = new Response(zipped(etag, body), { status: shown.status, headers: shown.headers });
          sent.headers.set('content-encoding', 'gzip');
          sent.headers.set('etag', gzipTag(etag));
          return sent;
        }
      }
      return shown;
    }
    // An address without its last slash leads to the page that has one.
    if (path !== '\0' && (await builder.file(`${path}/index.html`))) return new Response(null, { status: 301, headers: { location: `${url.pathname}/${url.search}` } });
    // The key that proves to IndexNow the site is the one telling it (ADR 0063 d2), only while the owner asks for that.
    const asked = /^\/([a-zA-Z0-9-]{8,128})\.txt$/.exec(url.pathname)?.[1];
    if (asked && (await store.site()).indexNow && asked === (await store.indexNowKey())) return new Response(asked, { headers: { 'content-type': 'text/plain; charset=utf-8', ...HEADERS } });
    // A section moved or an address gone (ADR 0142 d2, d3): what no small page can say.
    const led = path === '\0' ? null : await redirectFor(url.pathname);
    if (led) return led.status === 410 ? goneAnswer() : new Response(null, { status: led.status, headers: { location: led.location } });
    // An address the site does not have is noted for the owner, unless it is a robot looking for another software's files (ADR 0063 d1).
    if (request.method === 'GET' && !PROBE.test(url.pathname)) void store.addNotFound(url.pathname, refererOf(request)).catch(() => {});
    const missing = await fileOf('404.html');
    return missing === undefined ? new Response('nothing is published yet\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }) : file('404.html', missing, 404);
  }

  /**
   * The redirects the published site wrote (ADR 0142), read again only when
   * the list written for hosts changed: one file read on an address not found.
   */
  let redirects: { hash: string; find: (path: string) => RedirectAnswer | null } | null = null;
  async function redirectFor(path: string): Promise<RedirectAnswer | null> {
    const written = await builder.file('.htaccess');
    if (!written) return null;
    if (redirects?.hash !== written.hash) redirects = { hash: written.hash, find: redirectMatcher(await store.redirects()) };
    return redirects.find(path);
  }
  async function goneAnswer(): Promise<Response> {
    const missing = await fileOf('404.html');
    return missing === undefined ? new Response('gone\n', { status: 410, headers: { 'content-type': 'text/plain; charset=utf-8' } }) : file('404.html', missing, 410);
  }

  let port = options.port ?? 4323;
  const server =
    options.listen === false
      ? null
      : Bun.serve({
          hostname: options.hostname ?? '127.0.0.1',
          port,
          // Each request counted for /_/metrics (ADR 0110 d4).
          fetch: (request, srv) => counted(request, () => handle(request, clientAddress(request, srv.requestIP(request)?.address ?? ''))),
        });
  if (server?.port) port = server.port;
  // The site's clock runs here too: on a server with no editor running, what was set for later is still published (ADR 0039).
  // Mail to visitors waits in a queue this clock sends (ADR 0064 d5).
  const jobs = async (at: Date): Promise<void> => {
    await extensions.jobs(at);
    await chores(at);
  };
  const clock = startClock(store, { run: server !== null, log: options.log, jobs, claim: (key, ms) => shared.claim(key, ms) });
  ownClock = clock.state;
  const unlisten = own ? extensions.listen() : () => {};
  /**
   * What a page is kept under in Cloudflare's cache (ADR 0117 d9): the live
   * generation, for a visitor's GET of a page of the site that carries
   * nothing of the visitor's (no sign-in, no query); null for anything else.
   * A publish makes a new generation, so nothing stale is served; the
   * response itself says whether it may be kept (`edgeKept`).
   */
  async function edgeKey(request: Request): Promise<string | null> {
    if (request.method !== 'GET') return null;
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.search || path === '/' || path.startsWith('/_') || path.startsWith('/admin') || path.startsWith('/api/') || path.startsWith(MEDIA_PREFIX_PATH)) return null;
    // Only the cart's cookies and the language chosen, which change nothing of a page but the home page's greeting.
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const name = part.split('=')[0]?.trim() ?? '';
      if (name && !EDGE_COOKIES.has(name) && !SERVICE_COOKIES.test(name)) return null;
    }
    // The generation a page of the site would be served from: a publish not drawn yet is drawn first, as for a page asked
    // of the site. Read from the live one alone, a page kept from before a publish was served until something else started
    // the build, up to a minute on Cloudflare (found by bench/cloudflare.ts).
    const live = await builder.ready();
    return live.gen > 0 ? `g${live.gen}` : null;
  }
  return {
    url: `http://${options.hostname ?? '127.0.0.1'}:${port}`,
    port,
    fetch: handle,
    edgeKey,
    /** A page served from Cloudflare's cache is counted as one the site sent (ADR 0062). */
    edgeSeen: (request: Request, ip: string): void => {
      const path = new URL(request.url).pathname;
      if (path.endsWith('/') || path.endsWith('.html')) void visits.seen(request, ip, path).catch(() => {});
    },
    visits,
    told,
    visitors,
    shop,
    file: fileOf,
    build: () => builder.ready(),
    draw: async () => (await builder.start())?.paused === true,
    building: () => builder.pending(),
    editTarget,
    chores,
    health: () => operated.health(),
    stop: () => {
      unheard();
      unsummed();
      live?.stop();
      builder.stop();
      void visits.flush().then(() => told.stop());
      clock.stop();
      unlisten();
      if (own) extensions.close();
      server?.stop(true);
    },
  };
}

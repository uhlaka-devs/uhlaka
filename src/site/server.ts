/**
 * The editing server: `uhlaka edit site.db`. It serves the admin, the canvas
 * the admin edits on, and a small JSON API over the store.
 *
 * It is a tool for one person on their own computer, so it listens on
 * 127.0.0.1 only. That is not enough on its own: any web page that person has
 * open can send requests to localhost. So every API call must carry a token
 * that only the admin page was given, must name this server as its host (a
 * page that points its own domain at 127.0.0.1 does not), and must not come
 * from another origin.
 *
 * Given a public address (`uhlaka serve`), it is a server others reach, and
 * it has accounts instead (ADR 0022, src/site/accounts.ts): a session cookie,
 * a header no other site's page can send, and calls only the owner may make.
 */
import { clientAddress, untrustedProxy } from './client-address.ts';
import { mediaResponse } from './serve-media.ts';
import { type ClockState, startClock } from './clock.ts';
import { counted } from './metrics.ts';
import { HEALTH_PATH, METRICS_PATH } from './operator.ts';
import { type Fetch as MoveFetch } from './move.ts';
import { type BackupShelf, backups, type LastBackup, type Remote, type S3Settings } from './backup.ts';
import { type Mailer } from './mail.ts';
import { backupFailedMail, newBrowserMail, siteMailer } from './site-mail.ts';
import { openMailQueue } from './mail-queue.ts';
import { startRuntime } from './runtime.ts';
import { openShared, type Shared, switchable } from './shared.ts';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from 'svelte/compiler';
import { MEDIA_PREFIX, DOCUMENTS_PREFIX, UPLOAD_MAX_BYTES, parseSiteStyle, type SiteStyle, siteStyleCss, FONTS_PATH, fontFacesCss } from '../core/index.ts';
import { type SiteFetch } from '../import/crawl.ts';
import { type FetchImage, IMPORT_MAX_BYTES } from '../import/run.ts';
import { PREVIEW_PATH, previewToken } from './preview.ts';
import { extensionPackWords, languages, packFor, patternExamples, useDownloads } from './languages.ts';
import { languageCatalog, type LanguagesFetch, packForVersion } from './language-catalog.ts';
import { proposalNow, proposals, proposedStore, proposing } from './proposals.ts';
import { PROPOSAL_KIND } from './proposal-preview.ts';
import { readyExamples, readyPicture, readySites } from './ready-sites.ts';
import { changes, sameOrigin } from './same-origin.ts';
import { accounts, allowedBeforeSecondFactor, cleanPublicAddress, hasSecondFactor, shown } from './accounts.ts';
import { API_V1 } from './api-v1.ts';
import { type ApiKey, type Scope } from './api-keys.ts';
import { MCP_PATH } from './mcp.ts';
import { webhooks } from './webhooks.ts';
import { VERSION } from './version.ts';
import { backTo, SIGN_OUT_PATH } from './admin-bar.ts';
import { shopGate } from '../parts/shop/gate.ts';
import { extensionHost, type Isolation, type Spawn } from './extensions.ts';
import { BUILT_ADMIN } from './built-admin.ts';
import { ADMIN_ICON, ADMIN_TOKENS, BASE_CSS, SHIPPED_FACES, SHIPPED_STYLES, shippedFont } from './shipped.ts';
import { type Store, type User, useExtensionPackWords } from './store.ts';
import { findUpdateHere, UPDATE_STATUS, type UpdateHere } from './self-update.ts';
import { isCompiled, type Listed as Release, newestRelease, RELEASES } from './update.ts';
import { reportSignature, type SecurityReport, securityReport } from './security.ts';
import { catalog, type CatalogFetch } from './catalog.ts';
import { type Fetch, uploads } from './upload.ts';
import { mediaStorage } from './media-storage.ts';
import { indexNow } from './indexnow.ts';
import { keptText } from './compress.ts';
import {
  ADMIN_PATHS,
  SECURITY,
  html,
  text,
  json,
  adminPage,
  previewPage,
  sameToken,
  preview,
  CRON_MS,
  CRON_LAST,
} from './editor-common.ts';
import { editorContentParts } from './editor-content.ts';
import { editorImportParts } from './editor-import.ts';
import { editorBuilderParts } from './editor-builder.ts';
import { editorExtensionParts } from './editor-extensions.ts';
import { editorCallParts } from './editor-calls.ts';
import { editorPublicParts } from './editor-public.ts';
import type { EditorCore } from './editor-common.ts';
export type { ImportPreview, ImportProgress } from './editor-common.ts';

/**
 * The admin and the canvas script, built for a browser from their sources.
 *
 * With UHLAKA_COVERAGE set to a folder, the build also writes its source maps
 * there, and the Svelte compiler's own, so that what the browser ran in the
 * end-to-end tests can be counted against the source lines (tools/coverage.ts).
 */
export async function buildAdmin(coverage = process.env.UHLAKA_COVERAGE): Promise<Map<string, string>> {
  const svelteMaps: Record<string, unknown> = {};
  // Found when it is built, not when this is loaded: a Worker has no file to point to (ADR 0116).
  const ADMIN = new URL('../admin/', import.meta.url);
  const result = await Bun.build({
    entrypoints: [new URL('main.ts', ADMIN).pathname, new URL('frame.ts', ADMIN).pathname],
    target: 'browser',
    conditions: ['browser'],
    sourcemap: coverage ? 'external' : 'none',
    // Minified for the browser, half the bytes; the coverage's maps are read against code as it was written.
    minify: !coverage,
    plugins: [
      {
        name: 'svelte-client',
        setup(build) {
          build.onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
            const source = await Bun.file(path).text();
            const { js } = compile(source, { filename: path, generate: 'client', css: 'injected', dev: false });
            if (coverage) svelteMaps[path] = js.map;
            return { contents: js.code, loader: 'js' };
          });
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs, 'the admin did not build');
  const files = new Map<string, string>();
  const maps: Record<string, unknown> = {};
  for (const output of result.outputs) {
    const name = output.path.replace(/^.*[\\/]/, '').replace(/^main\.js/, 'app.js');
    if (output.kind === 'sourcemap') maps[name.replace(/\.map$/, '')] = await output.json();
    else files.set(name, await output.text());
  }
  if (coverage) {
    await mkdir(coverage, { recursive: true });
    await Bun.write(join(coverage, 'admin-maps.json'), JSON.stringify({ root: process.cwd(), bundles: maps, svelte: svelteMaps }));
  }
  return files;
}

/** The styles that ship with the CMS, for the style picker. */
export function bundledSiteStyles(): SiteStyle[] {
  return Object.keys(SHIPPED_STYLES)
    .sort()
    .flatMap((file) => parseSiteStyle(SHIPPED_STYLES[file]).siteStyle ?? []);
}

// The canvas plays the players a page may show (ADR 0047).

/** How long the newest release GitHub named is believed (ADR 0133 d2.9): six hours for the clock, five minutes for the owner opening Security. */
const RELEASE_KEPT_MS = 6 * 3_600_000;
const RELEASE_LOOKED_MS = 5 * 60_000;

export interface EditorServer {
  /** The address to open, token included. */
  url: string;
  /** With accounts and no owner yet: the one-time link that makes the first owner. */
  setupUrl: string;
  token: string;
  port: number;
  /** One request, answered without a network: what the tests call, and a Worker with the visitor's address (ADR 0116). */
  fetch: (request: Request, ip?: string) => Promise<Response>;
  /** One call of the public API as the site's owner, allowed only `scopes`: `uhlaka mcp` on the computer that holds the site (ADR 0103 d3). */
  asOwner: (request: Request, scopes: readonly Scope[]) => Promise<Response>;
  /**
   * One look of the site's clock, now, and everything it starts, waited for:
   * Cloudflare's cron trigger calls it each minute (ADR 0116 d5), since a
   * Worker has no clock of its own. It also draws what a publication left.
   * A request may look too (`'request'`), while a new cron trigger is not yet
   * running: that look is not counted as the cron's in health.
   */
  tick: (by?: 'cron' | 'request') => Promise<void>;
  /** Draws what the site's current version needs, for as long as a build may: true when there is more (ADR 0116 d3). */
  draw: () => Promise<boolean>;
  /** Resolves once what this process started in the background has ended: a Worker keeps its invocation open until then. */
  settle: () => Promise<void>;
  /** What a page is kept under in Cloudflare's cache, or null (ADR 0117 d9). */
  edgeKey: (request: Request) => Promise<string | null>;
  /** Counts a page Cloudflare's cache answered. */
  edgeSeen: (request: Request, ip: string) => void;
  stop: () => void;
}

export async function startEditor(
  /** The site's store; the calls of the admin use {@link proposing}'s, which is a proposal's while a request works in one (ADR 0166). */
  siteStore: Store,
  options: {
    port?: number;
    listen?: boolean;
    /** How an import fetches images; the tests give their own. */
    fetchImage?: FetchImage;
    /** How a site is read by its address (ADR 0161), its pictures too; the tests give their own. */
    fetchSite?: SiteFetch;
    /** The admin's public address, `https://cms.example.com`: with it, people sign in with accounts (ADR 0022). */
    public?: string;
    /** Where to listen; this machine unless said otherwise. */
    hostname?: string;
    /** The site's file or database, as `uhlaka mcp` is given it: the "AI agents" screen shows it on one's own computer (ADR 0103 d5). */
    siteFile?: string;
    /** How an extension's process is started; the tests give their own. */
    spawnExtension?: Spawn;
    /** The site runs as a Cloudflare Worker (ADR 0116): what differs there is said in the admin. */
    cloudflare?: boolean;
    /** The secret of the first owner's link, chosen by the Cloudflare installer (ADR 0116 d9); a new one is made when not given. */
    setupSecret?: string;
    /** The code a one-click platform made (ADR 0087 d3): while the site has no owner, its address asks for it and opens the first page. */
    setupCode?: string;
    /** How it is kept apart, when the program says it itself: in a Dynamic Worker on Cloudflare (ADR 0116 d7). */
    extensionIsolation?: Isolation;
    /** How the list of extensions and their files are fetched (ADR 0096 d3); the network unless a test gives its own. */
    catalogFetch?: CatalogFetch;
    /** Uhlaka's keys and whether an unsigned extension is accepted (ADR 0096 d2); the program's own unless a test gives others. */
    extensionKeys?: Readonly<Record<string, string>>;
    unsignedExtensions?: boolean;
    /** How the owner is told of a message or a comment (ADR 0019). */
    mailer?: Mailer | null;
    /** The platform's own way to send, used when neither the environment nor Settings → E-mail names a server (ADR 0124 d3). */
    platformMailer?: Mailer | null;
    to?: string;
    from?: string;
    log?: (line: string) => void;
    /** Valkey's address from UHLAKA_VALKEY_URL (ADR 0044 d4): it comes before the one saved in Settings → Performance, which cannot change it. */
    valkey?: string;
    /** Where what is kept without Valkey is also written to disk. */
    cacheDir?: string;
    /** What the site's processes share, given whole; the tests give their own. */
    shared?: Shared;
    /** Where languages downloaded from the community's list are kept (ADR 0137 d4); without it, none is offered. */
    languageDownloads?: string;
    /** How the list of languages and its packs are reached; the network unless a test gives its own. */
    languagesFetch?: LanguagesFetch;
    /** The folder backups are kept in (ADR 0051), or the site's R2 bucket on Cloudflare (ADR 0116 d8); without it, the site makes none. */
    backups?: string | BackupShelf;
    /** Where a copy of each backup is sent; S3 unless a test gives its own. */
    backupRemote?: (s3: S3Settings) => Remote;
    /** How another Uhlaka installation is reached, to import its site (ADR 0086 d10); the network unless a test gives its own. */
    moveFetch?: MoveFetch;
    /** How the static host is reached (ADR 0086); the network unless a test gives its own. */
    uploadFetch?: Fetch;
    /** How long an upload by itself waits after a publish (ADR 0086 d4). */
    uploadDelayMs?: number;
    /** How IndexNow is told; the tests give their own. */
    indexNowFetch?: (url: string, init: RequestInit) => Promise<Response>;
    /** How webhooks are sent (ADR 0102); tests answer them here. */
    webhookFetch?: (url: string, init: RequestInit) => Promise<Response>;
    /** The newest release of the program, for the security screen (ADR 0133 d2.9); GitHub's unless a test gives its own. */
    latestRelease?: (looking?: boolean) => Promise<string | null>;
    /** The newest release with its notes, for the update button (ADR 0167); GitHub's unless a test gives its own. */
    releaseNotes?: () => Promise<Release | null>;
    /** Where this server runs and where root says how an update went (ADR 0167); found on this machine unless a test gives its own. */
    updates?: { here?: () => UpdateHere; status?: string };
    /** How Google Fonts is asked for a family's files (ADR 0085 d6); the tests give their own. */
    fontsFetch?: (url: string, init?: RequestInit) => Promise<Response>;
    /** How long one build may draw on Cloudflare, and who is told when it stopped with more to draw (ADR 0116 d3). */
    buildBudgetMs?: number;
    onBuildPaused?: () => void;
  } = {},
): Promise<EditorServer> {
  const store = proposing(siteStore);
  /** What runs in the background, without anyone waiting for it: a Worker waits for it all the same, before its invocation ends. */
  const behind = new Set<Promise<unknown>>();
  const inBackground = <T>(work: Promise<T>): Promise<T> => {
    behind.add(work);
    void work.then(
      () => behind.delete(work),
      () => behind.delete(work),
    );
    return work;
  };
  const assets = BUILT_ADMIN ? new Map(Object.entries(BUILT_ADMIN)) : await buildAdmin();
  /** The admin's scripts and styles as the browser keeps them: by ETag, gzip when it takes it (not on Cloudflare, which compresses itself). */
  const adminFile = keptText();
  const kept = (request: Request, name: string, body: string, type: string): Response => adminFile(request, name, body, { 'content-type': `${type}; charset=utf-8`, ...SECURITY }, !options.cloudflare);
  const siteStyles = bundledSiteStyles();
  const baseCss = BASE_CSS;
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  let port = options.port ?? 4321;
  const publicAddress = options.public ? cleanPublicAddress(options.public) : '';
  if (options.public && !publicAddress) throw new Error('the public address is https://, with nothing after the host (http:// only on this machine)');
  // What the site's processes share: Valkey when an address is set, this process otherwise (ADR 0044 d4).
  const fromEnvironment = options.valkey ?? '';
  const keptAt = { dir: options.cacheDir, log: options.log };
  const shared = switchable(options.shared ?? openShared(fromEnvironment || (await store.valkeyAddress()), keptAt));
  const mailEnvironment = { mailer: options.mailer ?? null, from: options.from, platform: options.platformMailer ?? null };
  // The languages the community translates (ADR 0137 d4): offered, and downloaded when one is chosen.
  if (options.languageDownloads) useDownloads(options.languageDownloads);
  useExtensionPackWords(extensionPackWords);
  const spoken = options.languageDownloads ? languageCatalog({ folder: options.languageDownloads, fetch: options.languagesFetch, keys: options.extensionKeys, added: () => useDownloads(options.languageDownloads as string) }) : null;
  const installedNames = async (): Promise<string[]> => (await store.extensions()).map((e) => e.manifest.name);
  const proposed = proposals(siteStore, shared);
  /** The languages of the list not downloaded yet, with how much is translated and reviewed. */
  const offeredLanguages = async () => {
    const have = new Set(languages().map((l) => l.language));
    return ((await spoken?.entries()) ?? []).filter((l) => !have.has(l.language) && packForVersion(l)).map(({ language, name, translated, reviewed }) => ({ language, name, translated, reviewed }));
  };
  const downloadLanguage = async (language: string): Promise<void> => {
    if (!spoken) throw new Error('this installation does not download languages');
    await spoken.download(language, await installedNames());
  };
  // Once a day, in the background, the downloaded languages are brought up to the list (d4).
  if (spoken) {
    const refresh = () => void installedNames().then((names) => spoken.update(names)).catch(() => {});
    setTimeout(refresh, 60_000).unref?.();
    setInterval(refresh, 24 * 60 * 60_000).unref?.();
  }
  const people = publicAddress
    ? accounts(siteStore, publicAddress, shared, {
        setupCode: options.setupCode,
        offeredLanguages: spoken ? offeredLanguages : undefined,
        downloadLanguage: spoken ? downloadLanguage : undefined,
        // A sign-in from a new browser, told by email through the site's queue (ADR 0108 d1); nothing is queued without a mail server.
        newBrowser: async (user, caller, at) => {
          if (!user.email || !(await siteMailer(store, mailEnvironment))) return;
          const site = await store.site();
          const message = newBrowserMail(site.adminLanguage || site.language, {
            name: user.name || user.email,
            site: site.name || new URL(publicAddress).host,
            browser: caller.agent || '?',
            address: caller.address || '?',
            when: at.toISOString().slice(0, 16).replace('T', ' '),
            link: `${publicAddress}/admin/#at=me`,
          });
          await (await openMailQueue(store, mailEnvironment, options.log ?? console.log)).queue(user.email, 'new-browser', message);
        },
      })
    : null;
  /** On one's own computer, whoever has the key is the owner. */
  const LOCAL_OWNER: User = { id: 'local', email: '', name: '', role: 'owner', active: true, createdAt: '' };

  /** The ready-made styles: the program's, then those of the extensions that are on, with the name of the one that brought each (ADR 0123 p4). */
  const readyStyles = async (): Promise<{ siteStyles: SiteStyle[]; siteStylesFrom: Record<string, string> }> => {
    const brought = (await store.extensions()).filter((e) => e.enabled).flatMap((e) => (e.manifest.styles ?? []).map((style) => ({ style, from: e.manifest.displayName })));
    const more = brought.filter((b, i) => !siteStyles.some((s) => s.name === b.style.name) && brought.findIndex((o) => o.style.name === b.style.name) === i);
    return { siteStyles: [...siteStyles, ...more.map((b) => b.style)], siteStylesFrom: Object.fromEntries(more.map((b) => [b.style.name, b.from])) };
  };
  /** The style the canvas draws with: the site's own, or a ready-made one named in `tried`, shown before it is chosen (ADR 0149 d8). */
  const siteStyle = async (tried?: unknown): Promise<SiteStyle> => {
    if (typeof tried === 'string' && tried) {
      const found = (await readyStyles()).siteStyles.find((one) => one.name === tried);
      if (found) return found;
    }
    const current = await store.siteStyle();
    if (!current) throw new Error('this site has no style yet');
    return current;
  };
  /** The canvas's stylesheet: a stylesheet's address carries no header, so a proposal is named in it (ADR 0166), by an id nobody can guess. */
  const canvasStyle = async (query: URLSearchParams): Promise<SiteStyle> => {
    const within = query.get('proposal') ?? '';
    const own = within && !query.get('try') && (await siteStore.proposal(within)) ? await proposedStore(siteStore, within).siteStyle() : null;
    return own ?? siteStyle(query.get('try'));
  };
  const extensions = extensionHost(siteStore, { spawn: options.spawnExtension, isolation: options.extensionIsolation, log: options.log, keys: options.extensionKeys, unsigned: options.unsignedExtensions });
  const listed = catalog({ fetch: options.catalogFetch });
  // Deploy as static site (ADR 0086): the site sent to its host, by the button or after each publish.
  const uploaded = uploads(siteStore, { fetch: options.uploadFetch, delayMs: options.uploadDelayMs, claim: (key, ms) => shared.claim(key, ms), log: options.log });
  const stored = mediaStorage(siteStore, { fetch: options.uploadFetch, log: options.log });
  // The pictures stored before the server made their smaller copies get them now, one after another (ADR 0100 d3).
  void store.fillVariants().catch(() => {});
  /** A scheduled backup that failed, told by e-mail to each owner (ADR 0117 d3); nothing is queued without a mail server. */
  const backupFailed = async (done: LastBackup): Promise<void> => {
    if (!(await siteMailer(store, mailEnvironment))) return;
    const site = await store.site();
    const owners = (await store.users()).filter((user) => user.role === 'owner' && user.active && user.email);
    const what = [
      !done.ok ? `- ${done.error}` : '',
      done.sent === 'failed' ? `- S3: ${done.sendError}` : '',
      done.copied === 'failed' ? `- ${(await backed?.settings())?.folder ?? ''}: ${done.copyError ?? ''}` : '',
    ].filter(Boolean).join('\n');
    const queue = await openMailQueue(store, mailEnvironment, options.log ?? console.log);
    for (const owner of owners) {
      const message = backupFailedMail(site.adminLanguage || site.language, {
        name: owner.name || owner.email,
        site: site.name || (publicAddress ? new URL(publicAddress).host : 'Uhlaka'),
        when: done.at.slice(0, 16).replace('T', ' '),
        what,
        link: `${publicAddress}/admin/#at=backups`,
      });
      await queue.queue(owner.email, 'backup-failed', message);
    }
  };
  /**
   * The owner's security screen (ADR 0133). Whether an admin request came over
   * plain http while the site's address is https (d2.1), and the newest
   * release: asked at most every six hours by the clock (d2.9), and again when
   * the owner opens Security, at most every five minutes, so a release that
   * came out since is seen at once. Two asks at the same time share one answer.
   */
  let plainSeen = false;
  let release: { at: number; newest: Release | null } | null = null;
  let asking: Promise<Release | null> | null = null;
  const newestListed = async (looking = false): Promise<Release | null> => {
    if (release && Date.now() - release.at < (looking ? RELEASE_LOOKED_MS : RELEASE_KEPT_MS)) return release.newest;
    asking ??= (async () => {
      let newest: Release | null = null;
      try {
        const answered = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'uhlaka' }, signal: AbortSignal.timeout(5000) });
        newest = answered.ok ? newestRelease((await answered.json()) as Release[]) : null;
      } catch {
        newest = null;
      }
      release = { at: Date.now(), newest };
      return newest;
    })().finally(() => {
      asking = null;
    });
    return asking;
  };
  const latestRelease = options.latestRelease ?? (async (looking = false): Promise<string | null> => String((await newestListed(looking))?.tag_name ?? '') || null);
  const releaseNotes = options.releaseNotes ?? (options.latestRelease ? async () => null : () => newestListed());
  /** The update button (ADR 0167): how this installation is updated, and when the owner last asked, in this process. */
  const updateHere = options.updates?.here ?? (() => findUpdateHere({ cloudflare: !!options.cloudflare, compiled: isCompiled() }));
  const updateStatusFile = options.updates?.status ?? UPDATE_STATUS;
  /** Example words of a ready-made part, and a ready-made site's sentences in every language it carries: a page that holds one is not published (ADR 0107 d1, ADR 0123 p2). */
  const exampleSentences = async (): Promise<string[]> => [...patternExamples(), ...readyExamples(await readySites(store))];
  const security = async (me: User, looked = false): Promise<SecurityReport> => {
    const report = await securityReport({ store, me, publicAddress, plainSeen: () => plainSeen, backups: backed !== null, proxy: untrustedProxy, version: VERSION, latest: () => latestRelease(looked) });
    await store.setSecurityState({ at: report.at, needs: report.needs, looks: report.looks, signature: reportSignature(report) }, looked);
    return report;
  };
  /** The checks run by the clock too, once an hour, so health and the dot follow without the owner opening the screen (d3). */
  let securityRanAt = 0;
  const securityTick = async (now: Date): Promise<void> => {
    if (!people || now.getTime() - securityRanAt < 3_600_000) return;
    securityRanAt = now.getTime();
    const owner = (await store.users()).find((u) => u.role === 'owner' && u.active);
    if (owner) await security(owner);
  };

  const backed = options.backups ? backups(siteStore, { dir: options.backups, remote: options.backupRemote, moveFetch: options.moveFetch, claim: (key, ms) => shared.claim(key, ms), log: options.log, failed: backupFailed }) : null;
  // The site itself, at the same address as its admin, as WordPress serves both (ADR 0044).
  const shop = shopGate(siteStore);
  // The editor's clock, made once the server listens; /_/health reads it (ADR 0110 d5).
  let clockState: (() => ClockState | Promise<ClockState>) | null = null;
  const site = startRuntime(siteStore, {
    listen: false,
    extensions,
    shared,
    mailer: options.mailer,
    platformMailer: options.platformMailer,
    to: options.to,
    from: options.from,
    log: options.log,
    adminMail: people !== null,
    clock: () => clockState?.() ?? null,
    backups: () => backed !== null,
    buildBudgetMs: options.buildBudgetMs,
    onBuildPaused: options.onBuildPaused,
    // A Worker does not keep an answer open between requests: no live replies there (ADR 0120 d8).
    live: !options.cloudflare,
    // Cloudflare compresses what it sends itself.
    compress: !options.cloudflare,
  });

  /** The link that shows a whole proposal to whoever has it, for 7 days (ADR 0166 d4). */
  const proposalLink = async (id: string): Promise<{ path: string; url: string; until: string }> => {
    const { token, until } = previewToken(await siteStore.previewSecret(), PROPOSAL_KIND, id);
    const path = `${PREVIEW_PATH}${token}/`;
    return { path, url: `${publicAddress || `http://127.0.0.1:${port}`}${path}`, until: until.toISOString() };
  };

  const core: EditorCore = { siteStore, store, options, inBackground, baseCss, token, publicAddress, fromEnvironment, keptAt, shared, mailEnvironment, spoken, proposed, offeredLanguages, downloadLanguage, people, LOCAL_OWNER, readyStyles, siteStyle, extensions, listed, uploaded, stored, latestRelease, releaseNotes, updateHere, updateStatusFile, exampleSentences, security, backed, shop, site, proposalLink };
  const contentPart = editorContentParts(core);
  const importingPart = editorImportParts({ ...core, ...contentPart });
  const builderPart = editorBuilderParts({ ...core, ...contentPart, ...importingPart });
  const extendingPart = editorExtensionParts({ ...core, ...contentPart, ...importingPart, ...builderPart });
  const callsPart = editorCallParts({ ...core, ...contentPart, ...importingPart, ...builderPart, ...extendingPart });
  const outsidePart = editorPublicParts({ ...core, ...contentPart, ...importingPart, ...builderPart, ...extendingPart, ...callsPart });
  const { importAtSetup } = importingPart;
  const { insideProposal, notTheirs } = extendingPart;
  const { api } = callsPart;
  const { barred, keysApi, hooks, webhooksApi, v1, publicApi, mcpHttp } = outsidePart;
  /**
   * The admin's own addresses are never for search engines: whatever they answer, a page to
   * sign in or an error, carries noindex. The site's pages and its media are left as they are.
   */
  async function handle(request: Request, ip = ''): Promise<Response> {
    const response = await answer(request, ip);
    const path = new URL(request.url).pathname;
    if (ADMIN_PATHS.has(path) || path.startsWith('/admin/') || path.startsWith('/api/')) response.headers.set('x-robots-tag', 'noindex, nofollow');
    return response;
  }

  async function answer(request: Request, ip: string): Promise<Response> {
    const url = new URL(request.url);
    // A monitor asks at whatever address reaches the server, 127.0.0.1 included (ADR 0110 d5): health tells nothing private, and the numbers need a key.
    if (url.pathname === HEALTH_PATH || url.pathname === METRICS_PATH) return site.fetch(request, ip);
    // A page that points its own domain at 127.0.0.1 arrives with its own host name.
    const host = request.headers.get('host') ?? url.host;
    if (people ? host !== new URL(publicAddress).host : host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return json({ error: 'wrong host' }, 403);

    // The public API (ADR 0101): keys, not the admin's session, and its own rules for other sites' pages.
    if (url.pathname === API_V1 || url.pathname.startsWith(`${API_V1}/`)) return publicApi(request, url, ip);
    if (url.pathname === MCP_PATH) {
      try {
        return await mcpHttp(request, url);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    // A ready-made site's card picture (ADR 0123): the program's own, the same for everyone, shown on the first page before anyone signs in.
    const readyCard = request.method === 'GET' ? /^\/api\/ready-sites\/([a-z0-9-]{1,40})\/picture$/.exec(url.pathname) : null;
    if (readyCard) {
      const picture = await readyPicture(store, readyCard[1] ?? '');
      return picture ? new Response(picture.bytes as BodyInit, { headers: { 'content-type': picture.type, 'cache-control': 'public, max-age=86400' } }) : json({ error: 'no such picture' }, 404);
    }
    if (url.pathname.startsWith('/api/')) {
      if (people && publicAddress.startsWith('https://') && url.protocol === 'http:' && request.headers.get('x-forwarded-proto') !== 'https') plainSeen = true;
      const origin = request.headers.get('origin');
      if (origin && origin !== (people ? publicAddress : `http://${host}`)) return json({ error: 'wrong origin' }, 403);
      // Every call that changes something, signing in and out included, comes from the admin's public address, exactly:
      // its Origin, or else its Referer (ADR 0106, amended 2026-12-18). SameSite=Strict on the cookie is the second wall.
      if (people && changes(request.method) && !sameOrigin(request, [publicAddress])) return json({ error: 'wrong origin' }, 403);
      // Each request knows its own person: two people's calls can be answered at once.
      let me = LOCAL_OWNER;
      try {
        if (people) {
          // A page of another site cannot send this header without asking first, and nothing here answers that question.
          if (request.headers.get('x-uhlaka-request') !== '1') return json({ error: 'not a call from the admin' }, 403);
          if (request.method === 'POST' && url.pathname === '/api/link/import') return await importAtSetup(request);
          const open = await people.open(request, url, ip);
          if (open) return open;
          const user = await people.user(request);
          if (!user) return json({ error: 'sign in first', signIn: true }, 401);
          // A site that requires a second factor (ADR 0106 d4): someone without one may only set one up.
          if (!hasSecondFactor(user) && !allowedBeforeSecondFactor(request.method, url.pathname) && (await store.secondFactorRequired()))
            return json({ error: 'this site requires two-factor sign-in or a passkey: set one up to go on', secondFactor: true, me: shown(user) }, 403);
          me = user;
        } else if (!sameToken(request.headers.get('x-uhlaka-token'), token)) return json({ error: 'no token' }, 401);
        const answered = async (): Promise<Response> => {
          if (notTheirs(request.method, url.pathname, me)) return json({ error: 'only the owner may do this' }, 403);
          const served = people;
          if (!served) {
            if (url.pathname.startsWith('/api/users') || url.pathname.startsWith('/api/me/two-factor') || url.pathname === '/api/me/passkeys' || url.pathname.startsWith('/api/me/sessions')) return json({ error: 'accounts are for a served admin' }, 404);
          } else {
            if (url.pathname === '/api/me/two-factor' || url.pathname.startsWith('/api/me/two-factor/')) return await served.twoFactor(request, url, me, ip);
            if (url.pathname === '/api/me/passkeys') return await served.passkeys(request, url, me, ip);
            if (url.pathname === '/api/me/sessions' || url.pathname.startsWith('/api/me/sessions/')) return await served.sessions(request, url, me, ip);
          }
          // Every other change is written in the activity log once it succeeded (ADR 0106 d2).
          const run = async (): Promise<Response> => {
            // The calls answered apart from the rest hold nothing a proposal does.
            if (proposalNow() && request.method !== 'GET' && /^\/api\/(users|keys|webhooks)(\/|$)/.test(url.pathname)) return json({ error: 'this is not part of a proposal: leave the proposal to change it' }, 409);
            if (url.pathname.startsWith('/api/users')) return (served as NonNullable<typeof served>).people(request, url, me, ip);
            if (url.pathname === '/api/keys' || url.pathname.startsWith('/api/keys/')) return keysApi(request, url, me, ip);
            if (url.pathname === '/api/webhooks' || url.pathname.startsWith('/api/webhooks/')) return webhooksApi(request, url);
            return api(request, url, me);
          };
          return await (served ? served.record(request, url, me, run, { address: ip }) : run());
        };
        // A page of the admin working in a proposal says which (ADR 0166 d3); what is done with proposals themselves is never inside one.
        const within = request.headers.get('x-uhlaka-proposal');
        return await (within && !url.pathname.startsWith('/api/proposals') ? insideProposal(within, me, {}, answered) : answered());
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname.startsWith(FONTS_PATH) && request.method === 'GET') {
      // The faces Uhlaka carries (ADR 0068 d1), for the canvas as for the site, published or not.
      // And the site's own (ADR 0085 d6): a Google family it downloaded, a face the owner uploaded.
      const name = url.pathname.slice(FONTS_PATH.length);
      const bytes = (await shippedFont(name)) ?? (await store.fontFile(name));
      return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } }) : json({ error: 'not found' }, 404);
    }
    // A site just installed on a platform (ADR 0087 d3): its address leads to the first page, which asks for the setup code.
    if (url.pathname === '/' && request.method === 'GET' && people && (await people.asksCode())) return new Response(null, { status: 302, headers: { location: '/admin/', 'cache-control': 'no-store' } });
    // A document's fixed address is the site's (ADR 0169 d3): published or not, and who may open it, are decided there.
    if (!ADMIN_PATHS.has(url.pathname) && !url.pathname.startsWith('/admin/') && (!url.pathname.startsWith(MEDIA_PREFIX) || url.pathname.startsWith(DOCUMENTS_PREFIX))) return barred(request, url, ip);
    if (url.pathname === SIGN_OUT_PATH && request.method === 'POST' && people) {
      // The admin bar's form (ADR 0075): the session ends, and the person is left on the page, as a visitor.
      // A form from another site is refused, by its Origin or Referer (ADR 0106, amended 2026-12-18); the cookie is SameSite=Strict, so it would not come with one either.
      if (!sameOrigin(request, [publicAddress])) return json({ error: 'wrong origin' }, 403);
      const fields = new URLSearchParams((await request.text()).slice(0, 4096));
      const out = new Response(null, { status: 303, headers: { location: backTo(fields.get('back')), 'cache-control': 'no-store' } });
      for (const line of await people.signOut(request, ip)) out.headers.append('set-cookie', line);
      return out;
    }
    if (request.method !== 'GET') return json({ error: 'not found' }, 404);
    if (url.pathname.startsWith(MEDIA_PREFIX)) {
      // An <img> cannot carry the token, so a stored file is read without it. Its name is the hash of its bytes.
      const name = url.pathname.slice(MEDIA_PREFIX.length);
      // A document's address from before its fixed one (ADR 0169 d8): the site leads it there.
      if (await store.documentAt(name)) return barred(request, url, ip);
      // Named by its bytes, it never changes: kept a year by the browser and by a cache in front, such as Cloudflare's, as the site itself sends it (ADR 0099 d5).
      const kept = { etag: `"${name}"`, 'cache-control': 'public, max-age=31536000, immutable' };
      const file = await store.mediaBlob(name);
      if (file && request.headers.get('if-none-match') === kept.etag) return new Response(null, { status: 304, headers: kept });
      return file ? mediaResponse(request, name, file, { ...SECURITY, ...kept }) : json({ error: 'not found' }, 404);
    }
    switch (url.pathname) {
      case '/admin':
        return new Response(null, { status: 302, headers: { location: '/admin/' } });
      case '/admin/': {
        const site = await store.site();
        return html(adminPage(packFor(site.adminLanguage || site.language)));
      }
      case '/admin/app.js':
      case '/admin/frame.js':
        return kept(request, url.pathname, assets.get(url.pathname.slice(7)) ?? '', 'text/javascript');
      case '/admin/admin.css':
        // The admin's design tokens and its face (ADR 0084), before the admin's own styles.
        return kept(request, url.pathname, `${fontFacesCss(SHIPPED_FACES.filter((f) => f.family === 'Figtree'))}${ADMIN_TOKENS}`, 'text/css');
      case '/admin/fonts.css':
        // Every face, for the admin's samples of a typeface (ADR 0085 d6).
        return kept(request, url.pathname, fontFacesCss([...SHIPPED_FACES, ...(await store.siteFaces())]), 'text/css');
      case '/admin/icon.svg':
        return text(ADMIN_ICON, 'image/svg+xml');
      case '/preview':
        return html(previewPage((await store.site()).language));
      case '/admin/site.css':
        // The canvas's: the style as it is being built. The structure first, the style after it: where both set the same thing, the style wins.
        // Every face is declared, for a block may name any of them; a browser asks for a file only when a page has its letters.
        return text(`${fontFacesCss([...SHIPPED_FACES, ...(await store.siteFaces())])}${baseCss}${siteStyleCss(await canvasStyle(url.searchParams), { preview: true })}`, 'text/css');
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  const server =
    options.listen === false
      ? null
      : Bun.serve({
          hostname: options.hostname ?? '127.0.0.1',
          port,
          // Each request counted for /_/metrics (ADR 0110 d4).
          fetch: (request, srv) => counted(request, () => handle(request, clientAddress(request, srv.requestIP(request)?.address ?? ''))),
          maxRequestBodySize: Math.max(IMPORT_MAX_BYTES, UPLOAD_MAX_BYTES) + 1024 * 1024,
        });
  if (server?.port) port = server.port;
  // What was set for later is published while the editor runs (ADR 0039).
  // So are the extensions' jobs, and what happens here is told to the extensions that listen (ADR 0041).
  // A backup that is due is made beside them, without holding up a publication (ADR 0051 d2).
  const jobs = async (now: Date): Promise<void> => {
    void inBackground(uploaded.tick()).catch((error: unknown) => (options.log ?? console.log)(`The site was not uploaded: ${error instanceof Error ? error.message : String(error)}`));
    if (backed) void inBackground(backed.tick(now)).catch((error: unknown) => (options.log ?? console.log)(`The backup could not be made: ${error instanceof Error ? error.message : String(error)}`));
    void securityTick(now).catch((error: unknown) => (options.log ?? console.log)(`The security checks could not run: ${error instanceof Error ? error.message : String(error)}`));
    await extensions.jobs(now);
    // Webhooks not yet taken are sent again (ADR 0102).
    await hooks.tick().catch((error: unknown) => (options.log ?? console.log)(`Webhooks could not be sent: ${error instanceof Error ? error.message : String(error)}`));
    // What visitor accounts and the shop wait for: mail to send, accounts never confirmed, carts forgotten (ADR 0064, ADR 0065).
    await site.chores(now);
  };
  const clock = startClock(siteStore, { run: server !== null, jobs, claim: (key, ms) => shared.claim(key, ms) });
  // On Cloudflare the cron trigger reaches one isolate or another: /_/health reads when it last looked from what they share (ADR 0116 d5).
  const startedAt = Date.now();
  clockState = options.cloudflare
    ? async () => {
        let last: { at?: number; ok?: boolean } = {};
        try {
          last = JSON.parse((await shared.get(CRON_LAST)) ?? '{}') as { at?: number; ok?: boolean };
        } catch {
          last = {};
        }
        return { running: true, every: CRON_MS, lastAt: typeof last.at === 'number' ? last.at : null, ok: last.ok !== false, startedAt };
      }
    : clock.state;
  // Search engines told of what is published, when the owner asks for it (ADR 0063 d2).
  // A large site's sitemap names its parts: what they list is read as one (ADR 0099 d10).
  const sitemap = async (): Promise<string> => {
    const index = String((await site.file('sitemap.xml')) ?? '');
    const parts = [...index.matchAll(/<sitemap><loc>[^<]*\/(sitemap-\d+\.xml)<\/loc><\/sitemap>/g)].map((found) => found[1] as string);
    return parts.length ? (await Promise.all(parts.map(async (part) => String((await site.file(part)) ?? '')))).join('\n') : index;
  };
  const told = indexNow(siteStore, { files: async () => new Map([['sitemap.xml', await sitemap()]]), claim: (key, ms) => shared.claim(key, ms), fetch: options.indexNowFetch, log: options.log });
  const unlisten = extensions.listen();
  // What happens here, sent to the owner's webhooks (ADR 0102).
  const unhook = store.onEvent((event) => void hooks.queue(event).catch((error: unknown) => (options.log ?? console.log)(`A webhook could not be queued: ${error instanceof Error ? error.message : String(error)}`)));
  const unlistenUpload = uploaded.listen();
  return {
    url: people ? `${publicAddress}/admin/` : `http://127.0.0.1:${port}/admin/#token=${token}`,
    setupUrl: people ? await people.setupLink(options.setupSecret) : '',
    token,
    port,
    fetch: handle,
    edgeKey: (request) => site.edgeKey(request),
    edgeSeen: (request, ip) => site.edgeSeen(request, ip),
    tick: async (by = 'cron') => {
      await clock.tick();
      // Only the cron trigger tells health that it runs: a request that looked too says nothing of it.
      if (options.cloudflare && by === 'cron') await shared.set(CRON_LAST, JSON.stringify({ at: Date.now(), ok: clock.state().ok }), 24 * 60 * 60 * 1000).catch(() => {});
      // What was published by the clock, or left by a request, is drawn now.
      await site.draw().catch((error: unknown) => (options.log ?? console.log)(`The site was not built: ${error instanceof Error ? error.message : String(error)}`));
    },
    draw: () => site.draw(),
    settle: async () => {
      for (let i = 0; i < 10; i++) {
        const waiting = [...behind, site.building()].filter((work): work is Promise<unknown> => work !== null);
        if (!waiting.length) return;
        await Promise.allSettled(waiting);
      }
    },
    asOwner: (request, scopes) => {
      const key: ApiKey = { id: 'local', userId: LOCAL_OWNER.id, name: 'uhlaka mcp', scopes: [...scopes], review: false, createdAt: '', usedAt: '' };
      return v1.handle(request, new URL(request.url), { user: LOCAL_OWNER, key });
    },
    stop: () => {
      clock.stop();
      told.stop();
      unlisten();
      unhook();
      unlistenUpload();
      site.stop();
      extensions.close();
      shared.close();
      server?.stop(true);
    },
  };
}

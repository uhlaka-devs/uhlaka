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
import { counted, METRICS } from './metrics.ts';
import { HEALTH_PATH, METRICS_PATH } from './operator.ts';
import { type Fetch as MoveFetch } from './move.ts';
import { type BackupShelf, backups, type LastBackup, type Remote, type S3Settings } from './backup.ts';
import { isEmail, type Mailer, smtpMailer } from './mail.ts';
import { backupFailedMail, defaultTemplate as defaultMail, extensionMailKey, mailAddress, newBrowserMail, normalizeMailSettings, normalizeTemplates, ORDER_TEMPLATES, siteMailer, type Template, TEMPLATES } from './site-mail.ts';
import { openMailQueue } from './mail-queue.ts';
import { startRuntime } from './runtime.ts';
import { zoneFor } from './stats.ts';
import { isValkeyAddress, openShared, type Shared, shownAddress, switchable, testValkey } from './shared.ts';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from 'svelte/compiler';
import { SECTION_KIND, takeWords, cleanRow, EXTENSION_PACKAGE_MAX_BYTES, extensionWord, isObject, languageOf, normalizeBlocks, shownRow, uniqueFields, str, MEDIA_PREFIX, DOCUMENTS_PREFIX, UPLOAD_MAX_BYTES, normalizePage, contentTypes, normalizePost, parseSiteStyle, POSTS_TYPE, type SiteStyle, siteStyleCss, FONTS_PATH, fontFacesCss, fontSlug, SITE_PAGE_KIND, stockKey, cleanPerson, PEOPLE_AT_ONCE, type PersonBrought } from '../core/index.ts';
import { type SiteFetch } from '../import/crawl.ts';
import { type FetchImage, IMPORT_MAX_BYTES } from '../import/run.ts';
import { PREVIEW_PATH, previewToken, readPreviewToken } from './preview.ts';
import { extensionPackWords, languages, packFor, patternExamples, useDownloads } from './languages.ts';
import { languageCatalog, type LanguagesFetch, packForVersion } from './language-catalog.ts';
import { inProposal, outsideProposal, partOfProposal, type Proposal, ProposalProblem, proposalNow, proposals, type Proposer, proposedStore, proposing } from './proposals.ts';
import { PROPOSAL_KIND } from './proposal-preview.ts';
import { readyExamples, readyPicture, readySites } from './ready-sites.ts';
import { changes, sameOrigin } from './same-origin.ts';
import { accounts, allowedBeforeSecondFactor, cleanPublicAddress, cookieOf, hasSecondFactor, shown } from './accounts.ts';
import { authorsRefused, ownerOnly } from './rights.ts';
import { type ApiLimitNumbers, apiLimits, DEFAULT_LIMITS } from './api-limits.ts';
import { API_V1, apiV1, PAUSED } from './api-v1.ts';
import { type ApiKey, ENDED, fillPreviewUrl, keyEnded, SCOPES, type Scope } from './api-keys.ts';
import { apiRequest, MCP_PATH, mcpServer } from './mcp.ts';
import { WEBHOOK_EVENTS, webhooks } from './webhooks.ts';
import { moderate, moderation } from './conversations.ts';
import { VERSION } from './version.ts';
import { backTo, barHtml, barLinks, barWords, SIGN_OUT_PATH, withBar } from './admin-bar.ts';
import { shopGate } from '../parts/shop/gate.ts';
import { bringAddress } from './extension-addresses.ts';
import { productsCsv } from '../import/products-csv.ts';
import { extensionHost, type Isolation, type Spawn } from './extensions.ts';
import { BUILT_ADMIN } from './built-admin.ts';
import { downloadGoogle, FONT_FILE_MAX_BYTES, GOOGLE_FAMILIES, googleFamily, isWoff2 } from './google-fonts.ts';
import { ADMIN_ICON, ADMIN_TOKENS, BASE_CSS, SHIPPED_FACES, SHIPPED_STATS, SHIPPED_STYLES, shippedFont } from './shipped.ts';
import { STATS, TRASH_DAYS, type Store, type TrashItem, trashKey, type User, useExtensionPackWords, writesAll } from './store.ts';
import { reportsOf, rowWrites } from '../view/index.ts';
import { askForUpdate, findUpdateHere, readUpdateStatus, UPDATE_STATUS, type UpdateHere, updateWay } from './self-update.ts';
import { isCompiled, type Listed as Release, newer, newestRelease, RELEASES } from './update.ts';
import { reportSignature, type SecurityReport, securityReport } from './security.ts';
import { catalog, type CatalogFetch } from './catalog.ts';
import { cleanTrustedKeys, fingerprint } from './signature.ts';
import { type Fetch, uploads } from './upload.ts';
import { describeNext, describePictures, describer } from './describe-media.ts';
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
    latestRelease?: () => Promise<string | null>;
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
   * release, asked at most every six hours (d2.9).
   */
  let plainSeen = false;
  let release: { at: number; newest: Release | null } | null = null;
  const newestListed = async (): Promise<Release | null> => {
    if (release && Date.now() - release.at < 6 * 3_600_000) return release.newest;
    let newest: Release | null = null;
    try {
      const answered = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'uhlaka' }, signal: AbortSignal.timeout(5000) });
      newest = answered.ok ? newestRelease((await answered.json()) as Release[]) : null;
    } catch {
      newest = null;
    }
    release = { at: Date.now(), newest };
    return newest;
  };
  const latestRelease = options.latestRelease ?? (async (): Promise<string | null> => String((await newestListed())?.tag_name ?? '') || null);
  const releaseNotes = options.releaseNotes ?? (options.latestRelease ? async () => null : newestListed);
  /** The update button (ADR 0167): how this installation is updated, and when the owner last asked, in this process. */
  const updateHere = options.updates?.here ?? (() => findUpdateHere({ cloudflare: !!options.cloudflare, compiled: isCompiled() }));
  const updateStatusFile = options.updates?.status ?? UPDATE_STATUS;
  let updateAsked = '';
  /** Example words of a ready-made part, and a ready-made site's sentences in every language it carries: a page that holds one is not published (ADR 0107 d1, ADR 0123 p2). */
  const exampleSentences = async (): Promise<string[]> => [...patternExamples(), ...readyExamples(await readySites(store))];
  const security = async (me: User, looked = false): Promise<SecurityReport> => {
    const report = await securityReport({ store, me, publicAddress, plainSeen: () => plainSeen, backups: backed !== null, proxy: untrustedProxy, version: VERSION, latest: latestRelease });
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
  const { lists, extensionsFor, catalogFor, state, rowOf, nameOf, noted } = contentPart;
  const { importApi, readyApi, draftApi, exportApi, eachLanguage, importAtSetup } = importingPart;
  const { contentApi } = builderPart;
  /** Extensions (ADR 0026): installing them is the owner's; what they offer in the editor is everyone's. */
  async function extensionsApi(request: Request, url: URL, me: User): Promise<Response> {
    const owner = me.role === 'owner';
    const [, , , name = '', part = '', what = ''] = url.pathname.split('/');
    const refused = json({ error: 'only the owner may do this' }, 403);
    if (!name) return request.method === 'GET' ? json({ extensions: await extensionsFor(me) }) : json({ error: 'not found' }, 404);
    // The list of extensions (ADR 0096 d3): what it offers, and a file fetched from it, shown and installed as one chosen by hand.
    if (name === 'catalog') {
      if (!owner) return refused;
      if (!part && request.method === 'GET') return json(await catalogFor());
      if (request.method !== 'POST' || (what !== 'offer' && what !== 'install')) return json({ error: 'not found' }, 404);
      const { text } = await listed.file(part);
      if (what === 'offer') return json({ offer: await extensions.offer(text) });
      await extensions.install(text, url.searchParams.get('sha256') ?? '');
      return json({ extensions: await extensionsFor(me), ...(await catalogFor()) });
    }
    if (name === 'keys' && owner) {
      // The keys the owner trusted (ADR 0096 d2): listed, and one removed.
      const keys = cleanTrustedKeys(await store.extensionKeys());
      if (request.method === 'DELETE') await store.setExtensionKeys(keys.filter((k) => k.publicKey !== url.searchParams.get('key')));
      else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      return json({ keys: cleanTrustedKeys(await store.extensionKeys()).map((k) => ({ ...k, fingerprint: fingerprint(k.publicKey) })) });
    }
    if (name === 'offer' || name === 'install') {
      if (!owner) return refused;
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      if (Number(request.headers.get('content-length') ?? 0) > EXTENSION_PACKAGE_MAX_BYTES) return json({ error: 'an extension is at most 14 MB' }, 413);
      const text = await request.text();
      if (name === 'offer') return json({ offer: await extensions.offer(text) });
      await extensions.install(text, url.searchParams.get('sha256') ?? '');
      return json({ extensions: await extensionsFor(me) });
    }
    const installed = await store.extension(name);
    if (!installed) return json({ error: `no extension "${name}" is installed` }, 404);
    if (part === 'run' && request.method === 'POST') {
      const action = installed.manifest.actions.find((a) => a.name === what);
      if (!action) return json({ error: `${installed.manifest.displayName} has no action "${what}"` }, 404);
      // An action on an order runs from the order, for whoever handles the orders (ADR 0076 d4.2), never from here.
      if (action.on === 'order') return json({ error: 'an action on an order is run from the order' }, 400);
      if (!action.on && !owner && !(me.role === 'editor' && reportsOf(installed.manifest).includes(action.name))) return refused;
      // An action on the library is given its pictures by the program only (ADR 0119), never what a caller sends.
      if (action.on === 'media') return json({ error: 'pictures are described from the media library' }, 400);
      const body = (await request.json()) as Record<string, unknown>;
      const site = await store.site();
      const given = isObject(body.ask) ? body.ask : {};
      const ask = Object.fromEntries(action.ask.map((a) => [a.key, str(given[a.key], 2000)]));
      if (action.on === 'block') {
        const [block] = normalizeBlocks([body.block]).blocks;
        if (!block) return json({ error: 'there is no block to give it' }, 400);
        const language = languageOf(site, String(body.slug ?? ''));
        const answer = (await extensions.run(name, action.name, { block, language, ask, site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
        // What comes back is a block like any other, cleaned by the same rules, in the same place.
        const [next] = normalizeBlocks([{ ...(isObject(answer?.block) ? answer.block : {}), id: block.id }]).blocks;
        if (!next) return json({ error: `${installed.manifest.displayName} did not give back a block` }, 400);
        // On a translation, only its words change (ADR 0034).
        return json({ block: body.fixed === true ? takeWords([block], [next])[0] : next });
      }
      if (action.on === 'page') {
        const { page } = normalizePage(body.page);
        const language = languageOf(site, page.slug);
        const answer = (await extensions.run(name, action.name, { page, language, ask, site: { name: site.name, language: site.language, languages: site.languages } })) as Record<string, unknown> | null;
        if (!isObject(answer?.page)) return json({ error: `${installed.manifest.displayName} did not give back a page` }, 400);
        const next = normalizePage({ ...answer.page }).page;
        return json({ page: body.fixed === true ? { ...next, slug: page.slug, blocks: takeWords(page.blocks, next.blocks) } : next });
      }
      if (action.ask.some((a) => a.kind === 'people')) {
        // A list from another service (ADR 0159 d2): the program keeps the addresses, and the action is given those that may be asked.
        if (body.agreed !== true) return json({ error: 'say that these people agreed to receive this by e-mail' }, 400);
        const given = Array.isArray(body.people) ? body.people : [];
        if (given.length > PEOPLE_AT_ONCE) return json({ error: `at most ${PEOPLE_AT_ONCE} people at once` }, 400);
        const people: PersonBrought[] = [];
        for (const one of given) {
          const person = isObject(one) ? cleanPerson(one) : null;
          if (person && (await bringAddress(store, name, person.email, person.language))) people.push(person);
        }
        const answer = people.length ? await extensions.run(name, action.name, { people, file: str(body.file, 120), at: new Date().toISOString() }) : null;
        const added = isObject(answer) && Number.isInteger(answer.added) ? Math.max(0, Math.min(people.length, Number(answer.added))) : 0;
        return json({ added, skipped: given.length - added });
      }
      return json({ answer: (await extensions.run(name, action.name, body.input ?? null)) ?? null });
    }
    if (part === 'each' && request.method === 'POST') return eachLanguage(request, name, installed.manifest, what, owner);
    if (!owner) return refused;
    if (!part) {
      if (request.method === 'PUT') {
        const body = (await request.json()) as Record<string, unknown>;
        // The names the owner gave the types it brings, by trait (ADR 0089 d1).
        const given = isObject(body.types) ? body.types : {};
        const names = Object.fromEntries(installed.manifest.types.map((type) => {
          const one = isObject(given[type.trait]) ? given[type.trait] as Record<string, unknown> : {};
          return [type.trait, { name: str(one.name, 60), singular: str(one.singular, 60), path: str(one.path, 80) }];
        }));
        await extensions.enable(name, body.enabled === true, names);
      } else if (request.method === 'DELETE') await extensions.uninstall(name);
      else return json({ error: 'not found' }, 404);
      return json({ extensions: await extensionsFor(me) });
    }
    if (part !== 'rows') return json({ error: 'not found' }, 404);
    // A screen shows its collection: the owner reads and writes it through it, as its screens allow (ADR 0031).
    const may = rowWrites(installed.manifest.views, what);
    const of = installed.manifest.collections.find((c) => c.name === what);
    if (!may.read || !of) return json({ error: 'not found' }, 404);
    const rows = async () => json({ rows: (await store.extensionRows(name, of.name)).map((row) => shownRow(of, row)) });
    if (request.method === 'GET') return rows();
    if (request.method === 'DELETE') {
      if (!may.delete) return json({ error: 'no screen removes these rows' }, 403);
      await store.deleteExtensionRow(name, of.name, url.searchParams.get('id') ?? '');
      return rows();
    }
    if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
    const body = (await request.json()) as Record<string, unknown>;
    const id = typeof body.id === 'string' && body.id ? body.id : null;
    if (id ? !may.edit : !may.create) return json({ error: id ? 'no screen changes these rows' : 'no screen adds these rows' }, 403);
    const before = id ? await store.extensionRow(name, of.name, id) : null;
    if (id && !before) return json({ error: 'no such row' }, 404);
    const { row, problems } = cleanRow(of, body.row, before);
    if (problems.length) return json({ error: problems.join('; ') }, 400);
    try {
      await store.saveExtensionRow(name, of.name, row, id, new Date(), uniqueFields(of));
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 409);
    }
    return rows();
  }

  /**
   * What extensions do on an order (ADR 0076 d4.2, d4.4), for whoever handles
   * the orders: the actions offered on it, run with the order as `orders`
   * lends it, and the files they put on it, downloaded.
   */
  async function orderExtensions(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    const settings = await shop.settings();
    if (!settings.on) return json({ error: 'the shop is off' }, 404);
    if (!(me.role === 'owner' || (me.role === 'editor' && settings.editors))) return json({ error: 'only the owner handles orders' }, 403);
    const what = url.pathname.slice('/api/shop/orders/'.length);
    const offered = async () => {
      const out: { extension: string; action: string; label: string }[] = [];
      for (const e of await store.extensions()) if (e.enabled) for (const a of e.manifest.actions) if (a.on === 'order') out.push({ extension: e.manifest.name, action: a.name, label: extensionWord(e.manifest, (url.searchParams.get('l') ?? '').slice(0, 20) || 'en', a.label) });
      return out;
    };
    const files = async (id: string) => (await store.orderFiles(id)).map(({ id, name, type, size, buyer, extension, createdAt }) => ({ id, name, type, size, buyer, extension, createdAt }));
    if (what === 'extensions' && request.method === 'GET') {
      const order = await shop.lent.get(url.searchParams.get('id') ?? '');
      if (!order) return json({ error: 'there is no such order' }, 404);
      return json({ actions: await offered(), files: await files(order.id) });
    }
    if (what === 'run' && request.method === 'POST') {
      const order = await shop.lent.get(String(body.id ?? ''));
      if (!order) return json({ error: 'there is no such order' }, 404);
      const chosen = (await offered()).find((o) => o.extension === body.extension && o.action === body.action);
      if (!chosen) return json({ error: 'no extension that is on offers that on an order' }, 404);
      let answer: unknown;
      try {
        answer = await extensions.run(chosen.extension, chosen.action, { order });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 502);
      }
      // What it says back is words for the person, nothing more.
      const said = typeof answer === 'string' ? answer : isObject(answer) && typeof answer.message === 'string' ? answer.message : '';
      return json({ said: str(said, 500), order: await shop.lent.get(order.id), files: await files(order.id) });
    }
    if (what === 'file' && request.method === 'GET') {
      const file = await store.extensionFile(url.searchParams.get('id') ?? '');
      if (!file) return json({ error: 'there is no such file' }, 404);
      return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
        headers: { 'content-type': file.type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * Proposals (ADR 0166): the owner and the editors make them, work in them
   * and send them; the owner alone accepts one, refuses it or takes it back
   * (`ownerOnly`), and only here, never through the public API.
   */
  async function proposalsApi(request: Request, url: URL, me: User): Promise<Response> {
    const body = request.method === 'POST' || request.method === 'PUT' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const id = url.searchParams.get('id') ?? str(body.id, 60);
    const listed = async (more: Record<string, unknown> = {}) => json({ ...more, proposals: await Promise.all((await proposed.list({ userId: me.id })).map(async (one) => ({ ...one, by: await nameOf(one.userId) }))), waiting: await siteStore.proposalsWaiting() });
    try {
      switch (`${request.method} ${url.pathname}`) {
        case 'GET /api/proposals':
          return await listed();
        case 'POST /api/proposals':
          return await listed({ proposal: await proposed.start(body, { userId: me.id }) });
        case 'PUT /api/proposals':
          return await listed({ proposal: await proposed.describe(id, body, { userId: me.id }) });
        case 'DELETE /api/proposals':
          await proposed.drop(id, { userId: me.id, owner: me.role === 'owner' });
          return await listed();
        case 'POST /api/proposals/send':
          return await listed({ proposal: await proposed.send(id, body, { userId: me.id }) });
        case 'POST /api/proposals/link':
          await proposed.read(id, { userId: me.id });
          return json(await proposalLink(id));
        case 'POST /api/proposals/accept':
          return await listed({ proposal: await proposed.accept(id, body, me.id), ...(await lists()) });
        case 'POST /api/proposals/refuse':
          return await listed({ proposal: await proposed.refuse(id, body, me.id) });
        case 'POST /api/proposals/back':
          return await listed({ proposal: await proposed.takeBack(id, body, me.id), ...(await lists()) });
      }
    } catch (error) {
      if (error instanceof ProposalProblem) return json({ error: error.message, ...error.more }, error.status);
      throw error;
    }
    return json({ error: 'not found' }, 404);
  }

  /** Runs what a request asks inside a proposal: found, still worked on, and the asker's to reach. */
  async function insideProposal(id: string, me: User, who: Omit<Proposer, 'userId'>, run: () => Promise<Response>): Promise<Response> {
    if (!writesAll(me.role)) return json({ error: 'only the owner and the editors work in a proposal' }, 403);
    let proposal: Proposal;
    try {
      proposal = await proposed.working(id, { userId: me.id, ...who });
    } catch (error) {
      if (error instanceof ProposalProblem) return json({ error: error.message, proposal: null }, error.status);
      throw error;
    }
    return inProposal(siteStore, proposal, run);
  }
  /** Calls only the owner makes; inside a proposal an editor may write the settings and the style it holds, which change nothing yet. */
  const notTheirs = (method: string, path: string, me: User): boolean =>
    ownerOnly(method, path) && me.role !== 'owner' && !(proposalNow() && writesAll(me.role) && ['/api/site', '/api/style', '/api/theme'].includes(path));

  /**
   * The Statistics screen (ADR 0062 d8): the statistics are an extension the
   * program carries. Read by the owner and the editors, it says whether it is
   * installed and on, and offers the owner the packed one when it is not, or
   * when the program carries a newer one. The owner's browser gives the time
   * zone the days begin in (ADR 0053 d3).
   */
  async function statsApi(request: Request, url: URL, me: User): Promise<Response> {
    const owner = me.role === 'owner';
    if (url.pathname === '/api/stats/install') {
      if (!owner) return json({ error: 'only the owner may do this' }, 403);
      if (request.method !== 'POST') return json({ error: 'not found' }, 404);
      await extensions.install(SHIPPED_STATS, url.searchParams.get('sha256') ?? '');
    } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
    const zone = await zoneFor(store, url.searchParams.get('zone') ?? '', owner);
    const installed = await store.extension(STATS);
    const offer = owner ? await extensions.offer(SHIPPED_STATS) : null;
    return json({
      zone,
      installed: installed ? { version: installed.manifest.version, enabled: installed.enabled } : null,
      offer: offer && (!installed || newer(offer.manifest.version, installed.manifest.version)) ? offer : null,
      extensions: await extensionsFor(me),
    });
  }

  /**
   * What an author or a contributor may not do (ADR 0055 d1): a refusal, or
   * null. They write their own entries; the pages, the sections and the rest
   * of the site are the owner's and the editors'. Read from a copy of the
   * request, so the call itself still has its body.
   */
  async function refusedTo(request: Request, url: URL, me: User): Promise<Response | null> {
    if (writesAll(me.role)) return null;
    const no = (error = 'an author writes their own entries only'): Response => json({ error }, 403);
    const path = url.pathname;
    const method = request.method;
    const reading = method === 'GET';
    // What the table of rights refuses them (`rights.ts`); what it lets through goes on to their own entries.
    const refused = authorsRefused(method, path);
    if (refused !== null) return no(refused);
    if (!['/api/schedule', '/api/review', '/api/preview', '/api/page', '/api/publish', '/api/translate', '/api/split'].includes(path)) return null;
    const body = reading || method === 'DELETE' ? {} : ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>);
    const kind = String(url.searchParams.get('kind') ?? body.kind ?? 'page');
    if (path === '/api/schedule') {
      if (reading) return null;
      if (me.role === 'contributor') return no('a contributor sends an entry for review; an editor publishes it');
      return method === 'POST' ? mine(kind, String(body.slug ?? '')) : mine(url.searchParams.get('kind') ?? '', url.searchParams.get('slug') ?? '');
    }
    // Sent for review (the table lets only POST through), and a preview link for what they may change (ADR 0098 d3).
    if (path === '/api/review' || path === '/api/preview') return mine(kind, String(body.slug ?? ''));
    if (reading) return null;
    if (path === '/api/publish' && me.role === 'contributor') return no('a contributor sends an entry for review; an editor publishes it');
    const translation = isObject(body.translation) ? body.translation : null;
    const page = isObject(body.page) ? body.page : {};
    const at =
      method === 'DELETE' ? (url.searchParams.get('slug') ?? '') : path === '/api/split' ? String(body.of ?? '') : translation ? String(translation.of ?? '') : path === '/api/page' ? String(page.slug ?? '') : String(body.slug ?? '');
    // A new entry is theirs from the start.
    if (method === 'PUT' && !translation && body.create === true && kind !== 'page' && kind !== SECTION_KIND && !kind.startsWith('template:') && !kind.startsWith(SITE_PAGE_KIND)) return null;
    return mine(kind, at);

    /** Whether the entry at this address is theirs to change: written by them, and for a contributor never published. */
    async function mine(asked: string, where: string): Promise<Response | null> {
      if (asked === 'page' || asked === SECTION_KIND || asked.startsWith('template:') || asked.startsWith(SITE_PAGE_KIND)) return no('the pages and the sections are the owner\'s and the editors\'');
      const type = await store.type(asked === 'post' ? POSTS_TYPE : asked);
      const slug = (await store.locateEntry(type.id, where))?.of ?? where;
      if ((await store.entryAuthor(type.id, slug)) !== me.id) return no('this entry is someone else\'s');
      if (me.role === 'contributor' && (await store.entryPublished(type.id, slug))) return no('this entry is published; an editor changes it now');
      return null;
    }
  }

  /**
   * Settings → E-mail (ADR 0064 d5): the site's mail server, the sender, a test
   * message, and the words of each message to visitors. UHLAKA_SMTP and
   * UHLAKA_MAIL_FROM are stronger, and the screen says so.
   */
  async function mailApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response> {
    const environment = { mailer: options.mailer ?? null, from: options.from, platform: options.platformMailer ?? null };
    const described = async () => {
      const { password, ...saved } = normalizeMailSettings(await store.mailSettings());
      return { settings: { ...saved, passwordSet: password !== '' }, fromEnvironment: { server: Boolean(options.mailer), from: Boolean(options.from) }, ready: (await siteMailer(store, environment)) !== null, ...(options.cloudflare ? { cloudflare: true } : {}), ...(options.platformMailer ? { platform: true } : {}) };
    };
    const route = `${request.method} ${url.pathname}`;
    if (route === 'GET /api/mail') return json(await described());
    if (route === 'PUT /api/mail') {
      const before = normalizeMailSettings(await store.mailSettings());
      // A password not given again is the one saved.
      const asked = normalizeMailSettings({ ...body, password: typeof body.password === 'string' && body.password ? body.password : before.password });
      if (!asked.host) asked.password = '';
      if (typeof body.from === 'string' && body.from.trim() && !isEmail(body.from.trim())) return json({ error: 'the sender is not an email address' }, 400);
      // Cloudflare closes port 25 (ADR 0116 d6): said before it is saved, not when the first message fails.
      if (options.cloudflare && asked.host && asked.port === 25) return json({ error: 'Cloudflare closes port 25: use 465 (TLS) or 587 (STARTTLS)' }, 400);
      try {
        smtpMailer(mailAddress(asked) || undefined);
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
      await store.setMailSettings(asked);
      return json(await described());
    }
    if (route === 'POST /api/mail/test') {
      const to = String(body.to ?? me.email ?? '').trim();
      if (!isEmail(to)) return json({ error: 'give the address the test is sent to' }, 400);
      const sending = await siteMailer(store, environment);
      if (!sending) return json({ error: 'no mail server and sender are set yet' }, 409);
      const site = await store.site();
      try {
        await sending.mailer({ from: sending.from, to, subject: `A test message from ${site.name}`, text: `This message was sent from Settings → E-mail of ${site.name}. Mail to visitors will go the same way.` });
        return json({ sent: true });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 502);
      }
    }
    if (url.pathname === '/api/mail/templates') {
      const site = await store.site();
      const all = [site.language, ...site.languages];
      const saved = normalizeTemplates(await store.mailTemplates());
      // The site's messages, then those the installed extensions declare (ADR 0064), each with the words it has by itself.
      // The shop's messages are offered only while it is on (ADR 0065 d10).
      const selling = (await shop.settings()).on;
      const program = new Map<string, { label: string; words: (language: string) => Template }>(
        TEMPLATES.filter((n) => selling || !ORDER_TEMPLATES.includes(n)).map((n) => [n, { label: '', words: (l: string) => defaultMail(n, l) }]),
      );
      for (const extension of await store.extensions()) {
        const manifest = extension.manifest;
        for (const mail of manifest.mails) {
          program.set(extensionMailKey(manifest.name, mail.name), {
            label: `${manifest.displayName}: ${extensionWord(manifest, site.language, mail.subject)}`,
            words: (l) => ({ subject: extensionWord(manifest, l, mail.subject), text: extensionWord(manifest, l, mail.text) }),
          });
        }
      }
      if (request.method === 'PUT') {
        const language = String(body.language ?? '');
        const name = String(body.name ?? '');
        const known = program.get(name);
        if (!all.includes(language) || !known) return json({ error: 'no such message' }, 400);
        const subject = String(body.subject ?? '').trim();
        const text = String(body.text ?? '');
        const own = { ...(saved[language] ?? {}) };
        // Left empty, or the same as the program's (or the extension's), it is theirs again.
        const theirs = known.words(language);
        if (!subject || !text.trim() || (subject === theirs.subject && text === theirs.text)) delete own[name];
        else own[name] = { subject, text };
        await store.setMailTemplates(normalizeTemplates({ ...saved, [language]: own }));
      } else if (request.method !== 'GET') return json({ error: 'not found' }, 404);
      const names = [...program.keys()];
      return json({
        languages: all,
        names,
        labels: Object.fromEntries([...program].filter(([, p]) => p.label).map(([n, p]) => [n, p.label])),
        defaults: Object.fromEntries(all.map((l) => [l, Object.fromEntries(names.map((n) => [n, (program.get(n) as { words: (l: string) => Template }).words(l)]))])),
        saved: normalizeTemplates(await store.mailTemplates()),
      });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * The site's own fonts (ADR 0085 d6). `GET /api/fonts`: the ones it has;
   * `GET /api/fonts/google?q=`: families of the catalogue; `POST
   * /api/fonts/google`: a family downloaded once from Google; `POST
   * /api/fonts/own`: a `.woff2` the owner bought, its bytes the body;
   * `DELETE /api/fonts?name=`: one taken away.
   */
  async function fontsApi(request: Request, url: URL): Promise<Response> {
    const fonts = async () => json({ fonts: await store.siteFonts() });
    const path = url.pathname;
    if (path === '/api/fonts' && request.method === 'GET') return fonts();
    if (path === '/api/fonts' && request.method === 'DELETE') {
      await store.deleteSiteFont(url.searchParams.get('name') ?? '');
      return fonts();
    }
    if (path === '/api/fonts/google' && request.method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const found = GOOGLE_FAMILIES.filter((f) => !q || f.family.toLowerCase().includes(q)).sort((a, b) => Number(!a.family.toLowerCase().startsWith(q)) - Number(!b.family.toLowerCase().startsWith(q)));
      return json({ families: found.slice(0, 40).map(({ family, category, subsets }) => ({ family, category, subsets })), total: found.length });
    }
    if (path === '/api/fonts/google' && request.method === 'POST') {
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const family = googleFamily(String(asked.family ?? ''));
      if (!family) return json({ error: 'no such family in the catalogue' }, 404);
      const got = await downloadGoogle(family, options.fontsFetch);
      const font = await store.addSiteFont(`google:${fontSlug(family.family)}`, family.family, got);
      return json({ font, fonts: (await store.siteFonts()) });
    }
    if (path === '/api/fonts/own' && request.method === 'POST') {
      if (Number(request.headers.get('content-length') ?? 0) > FONT_FILE_MAX_BYTES) return json({ error: `a font file is at most ${FONT_FILE_MAX_BYTES / 1024 / 1024} MB` }, 413);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!isWoff2(bytes) || bytes.length > FONT_FILE_MAX_BYTES) return json({ error: 'not a font: a .woff2 file is asked for' }, 400);
      const label = (url.searchParams.get('label') ?? '').trim();
      const slug = fontSlug(label);
      if (!slug) return json({ error: 'give the font a name' }, 400);
      const weight = url.searchParams.get('weight') ?? '400';
      const style = url.searchParams.get('style') === 'italic' ? 'italic' : 'normal';
      const font = await store.addSiteFont(`own:${slug}`, label, [{ face: { weight, style, range: '' }, bytes }]);
      return json({ font, fonts: (await store.siteFonts()) });
    }
    return json({ error: 'not found' }, 404);
  }

  /**
   * Two people on one page (ADR 0098): `POST /api/editing` says the builder
   * has it open and gives who else has, and when it was last saved; `DELETE`
   * says it was closed. `POST /api/preview` makes a link to its draft for
   * someone without an account; `DELETE` stops every link made so far.
   */
  async function together(request: Request, url: URL, me: User): Promise<Response> {
    const body = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    if (url.pathname === '/api/editing') {
      if (request.method === 'DELETE') {
        await store.leaveEditing(me.id);
        return json({ ok: true });
      }
      const at = await rowOf(String(body.kind ?? 'page'), String(body.slug ?? ''));
      if (!at) return json({ editors: [], revision: null, notes: '' });
      const others = await store.seeEditing(at.kind, at.slug, me.id);
      return json({ editors: (await Promise.all(others.map(nameOf))).filter(Boolean).map((name) => ({ name })), revision: await store.revision(at.kind, at.slug), notes: await store.colleagueNotesMark(at.kind, at.slug) });
    }
    if (request.method === 'DELETE') {
      await store.resetPreviewSecret();
      return json({ ok: true });
    }
    const asked = String(body.kind ?? 'page');
    const slug = String(body.slug ?? '');
    const at = asked === SECTION_KIND ? null : await rowOf(asked, slug);
    if (!at || (await store.revision(at.kind, at.slug)) === null) return json({ error: 'only a page or an entry that is saved can be previewed' }, 404);
    const { token, until } = previewToken(await store.previewSecret(), at.kind, slug);
    // The same draft on a front end of the site's own, when the owner named one (ADR 0104 d3).
    const outside = await store.apiPreviewUrl();
    return json({ path: `${PREVIEW_PATH}${token}`, until: until.toISOString(), ...(outside ? { outside: fillPreviewUrl(outside, at.kind, slug, token) } : {}) });
  }

  /**
   * The builder's calls, with a save checked against the one it opened
   * (ADR 0098 d1): saved by someone else since, it is refused with who and
   * when, and the builder offers to take theirs or keep its own. Keeping its
   * own sends `keepTheirs`, and their draft is kept among the versions first.
   */
  async function api(request: Request, url: URL, me: User, via = ''): Promise<Response> {
    const route = `${request.method} ${url.pathname}`;
    // Inside a proposal, only what a proposal holds may be saved (ADR 0166 d3).
    if (proposalNow() && request.method !== 'GET') {
      const asked = request.headers.get('content-type')?.includes('json') ? ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>) : {};
      if (!partOfProposal(request.method, url.pathname, String(url.searchParams.get('kind') ?? asked.kind ?? 'page'))) return json({ error: 'this is not part of a proposal: leave the proposal to change it' }, 409);
    }
    if (url.pathname !== '/api/editing' && url.pathname !== '/api/preview' && url.pathname !== '/api/notes' && route !== 'PUT /api/page' && route !== 'GET /api/page') return apiCalls(request, url, me);
    const refused = await refusedTo(request, url, me);
    if (refused) return refused;
    if (url.pathname === '/api/editing' || url.pathname === '/api/preview') return together(request, url, me);
    if (url.pathname === '/api/notes') return noted.api(request, url, me, via);
    const body = route === 'PUT /api/page' ? ((await request.clone().json().catch(() => ({}))) as Record<string, unknown>) : {};
    const asked = String(url.searchParams.get('kind') ?? body.kind ?? 'page');
    const page = isObject(body.page) ? body.page : {};
    const translation = isObject(body.translation) ? body.translation : null;
    const slug = route === 'GET /api/page' ? (url.searchParams.get('slug') ?? '') : String(translation?.of ?? page.slug ?? '');
    const at = await rowOf(asked, slug).catch(() => null);
    if (at && route === 'PUT /api/page' && body.create !== true && typeof body.revision === 'string') {
      const now = await store.revision(at.kind, at.slug);
      if (now !== null && now !== body.revision) {
        const by = await store.savedBy(at.kind, at.slug);
        const saved = by && by.at === now ? by : null;
        return json({ error: 'someone saved this after you opened it', conflict: { at: now, revision: now, name: saved ? await nameOf(saved.userId) : '', you: saved?.userId === me.id } }, 409);
      }
      if (body.keepTheirs === true) await store.keepDraft(at.kind, at.slug);
    }
    // "Take theirs": what was written here is kept among the versions, and nothing is saved over theirs. A translation's words are not a page of their own.
    if (at && route === 'PUT /api/page' && body.setAside === true) {
      if (translation) return json({ setAside: false });
      const doc = at.kind === 'page' || at.kind === SECTION_KIND ? normalizePage(body.page).page : normalizePost(body.page, undefined, await store.type(at.kind)).post;
      await store.keepAside(at.kind, at.slug, doc);
      return json({ setAside: true, revision: await store.revision(at.kind, at.slug) });
    }
    const answered = await apiCalls(request, url, me);
    if (!at || !answered.ok) return answered;
    if (route === 'PUT /api/page') await store.setSavedBy(at.kind, at.slug, me.id);
    const data = (await answered.json()) as Record<string, unknown>;
    return json({ ...data, revision: await store.revision(at.kind, at.slug) }, answered.status);
  }

  async function apiCalls(request: Request, url: URL, me: User): Promise<Response> {
    const refused = await refusedTo(request, url, me);
    if (refused) return refused;
    if (url.pathname === '/api/proposals' || url.pathname.startsWith('/api/proposals/')) return proposalsApi(request, url, me);
    if (url.pathname === '/api/extensions' || url.pathname.startsWith('/api/extensions/')) return extensionsApi(request, url, me);
    if (url.pathname.startsWith('/api/import')) return importApi(request, url, me);
    if (url.pathname === '/api/shop/products.csv' && request.method === 'GET') return productsCsvApi(url, me);
    if (url.pathname === '/api/ready-sites' || url.pathname.startsWith('/api/ready-sites/')) return readyApi(request, url, me);
    if (url.pathname === '/api/site-draft' || url.pathname.startsWith('/api/site-draft/')) return draftApi(request, url);
    if (url.pathname.startsWith('/api/export/') && request.method === 'GET') return exportApi(url);
    if (url.pathname === '/api/stats' || url.pathname === '/api/stats/install') return statsApi(request, url, me);
    if (url.pathname === '/api/upload' || url.pathname.startsWith('/api/upload/')) return uploaded.api(request, url, me);
    if (url.pathname === '/api/backups' || url.pathname.startsWith('/api/backups/')) return backed ? backed.api(request, url) : json({ error: 'backups are not kept here' }, 404);
    const inbox = await inboxApi(request, url, me);
    if (inbox) return inbox;
    const media = await mediaApi(request, url);
    if (media) return media;
    if (url.pathname === '/api/documents' || url.pathname.startsWith('/api/documents/')) return documentsApi(request, url, me);
    if (url.pathname === '/api/fonts' || url.pathname.startsWith('/api/fonts/')) return fontsApi(request, url);
    // A file a product gives its buyers (ADR 0126 d2): the body is the file itself.
    if (url.pathname === '/api/shop/files') return shop.admin(request, url, me, {});
    const body = request.method === 'GET' || request.method === 'DELETE' ? {} : ((await request.json()) as Record<string, unknown>);
    const texts = await mediaTextsApi(request, url, body);
    if (texts) return texts;
    // Settings → Visitor accounts (ADR 0064): nothing of them is loaded until the owner turns them on.
    if (url.pathname === '/api/visitors' || url.pathname.startsWith('/api/visitors/')) return site.visitors.admin(request, url, me, body);
    if (url.pathname === '/api/mail' || url.pathname.startsWith('/api/mail/')) return mailApi(request, url, me, body);
    // The shop (ADR 0065): nothing of it is loaded until the owner turns it on.
    if (url.pathname.startsWith('/api/shop/orders/')) return orderExtensions(request, url, me, body);
    if (url.pathname === '/api/shop' || url.pathname.startsWith('/api/shop/')) return shop.admin(request, url, me, body);
    const work = await ownWorkApi(request, url, me, body);
    if (work) return work;
    const secure = await securityApi(request, url, me, body);
    if (secure) return secure;
    const seen = await whoSeesApi(request, url, me, body);
    if (seen) return seen;
    return contentApi({ request, url, me, body, route: `${request.method} ${url.pathname}`, slug: url.searchParams.get('slug') ?? '', asked: String(url.searchParams.get('kind') ?? body.kind ?? 'page') });
  }

  /** The products as a list to change and bring back (ADR 0158 d4): for who writes every entry. */
  async function productsCsvApi(url: URL, me: User): Promise<Response> {
    if (!writesAll(me.role)) return json({ error: 'only the owner and the editors may do this' }, 403);
    const site = await store.site();
    const type = site.types.find((t) => t.id === url.searchParams.get('kind') && t.sells);
    if (!type) return json({ error: 'that type does not sell' }, 404);
    const text = productsCsv(await store.entryDrafts(type.id), (await shopGate(store).shown())?.stock ?? {}, (slug, variant) => stockKey(type.id, slug, variant), (site.url || '').replace(/\/+$/, ''));
    return new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${type.path}.csv"` } });
  }

  /** What visitors sent: messages and their files, conversations and comments. Null when the call is not one of these. */
  async function inboxApi(request: Request, url: URL, me: User): Promise<Response | null> {
    if (url.pathname === '/api/messages/file' && request.method === 'GET') {
      // A file a visitor sent with a message (ADR 0107 d5): to the owner only, always as a download, never drawn by the browser.
      const file = await store.messageFile(url.searchParams.get('id') ?? '');
      if (!file) return json({ error: 'no such file' }, 404);
      return new Response(file.bytes as BodyInit, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, no-store',
        },
      });
    }
    if (url.pathname === '/api/messages') {
      const email = url.searchParams.get('email') ?? '';
      if (request.method === 'DELETE') {
        if (email) await store.deleteMessagesFrom(email);
        else await store.deleteMessage(url.searchParams.get('id') ?? '');
      }
      if (request.method === 'DELETE' && email) await store.deleteCommentsFrom(email);
      await store.forgetOldMessages();
      const keep = (await store.site()).keepMessages;
      // Asked for one address: what that visitor sent, messages and comments, to give them or to check before erasing.
      if (request.method === 'GET' && email) return json({ messages: await store.messages(email), comments: await store.comments(email), keep });
      return json({ messages: await store.messages(), keep });
    }
    if (url.pathname === '/api/conversations') {
      // The moderation screen (ADR 0120 d9): an editor's work, as comments are.
      if (request.method === 'GET') return json(await moderation(store));
      if (request.method === 'POST') {
        try {
          return json(await moderate(store, (await request.json().catch(() => ({}))) as Record<string, unknown>, me.id));
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 400);
        }
      }
    }
    if (url.pathname === '/api/comments') {
      // Moderating is an editor's work too: approve what may be shown, delete the rest (ADR 0040).
      const id = url.searchParams.get('id') ?? '';
      if (request.method === 'POST') await store.approveComment(id);
      if (request.method === 'DELETE') await store.deleteComment(id);
      await store.forgetOldMessages();
      return json({ comments: await store.comments() });
    }
    return null;
  }

  /** The media library before a body is read: where files are kept, where one is used, edits, replacing, listing, deleting and adding. */
  async function mediaApi(request: Request, url: URL): Promise<Response | null> {
    // Where the files are kept, and moving them (ADR 0100 d2): the owner's.
    if (url.pathname === '/api/media/storage' || url.pathname.startsWith('/api/media/storage/')) return stored.api(request, url);
    if (url.pathname === '/api/media/used' && request.method === 'GET') {
      // Where a file is shown or linked to, as its details say (ADR 0072 d4).
      return json({ usedBy: await store.mediaUsedBy(url.searchParams.get('name') ?? '') });
    }
    if (url.pathname === '/api/media/edit' && request.method === 'POST') {
      // A picture edited by the server (ADR 0149 d6), for an agent without a canvas: a new picture beside the original.
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      try {
        return json({ item: await store.editMedia(String(asked.name ?? ''), asked.edit, String(asked.label ?? '')), media: await store.media() });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : String(error) }, 400);
      }
    }
    if (url.pathname === '/api/media/replace' && request.method === 'POST') {
      // One file put in another's place everywhere it is used (ADR 0144 d1): the pages change for visitors at once.
      const asked = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      return json({ places: await store.replaceMedia(String(asked.name ?? ''), String(asked.to ?? '')), media: await store.media() });
    }
    if (url.pathname === '/api/media') {
      if (request.method === 'GET') return json({ media: await store.media() });
      if (request.method === 'DELETE') {
        await store.deleteMedia(url.searchParams.get('name') ?? '');
        return json({ media: await store.media() });
      }
      if (request.method === 'POST') {
        // The body is the file itself. What it is, is read from its bytes.
        if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
        const item = await store.addMedia(new Uint8Array(await request.arrayBuffer()), url.searchParams.get('label'));
        // A picture is described by the AI extension in the background, when one is on (ADR 0119 d1): the upload does not wait.
        if (item.kind === 'image') void inBackground(outsideProposal(() => describePictures(store, extensions, [item.name]))).catch((error: unknown) => (options.log ?? console.log)(`The picture was not described: ${error instanceof Error ? error.message : String(error)}`));
        return json({ item, media: await store.media() });
      }
    }
    return null;
  }

  /**
   * The library of documents (ADR 0169): the documents and their categories,
   * one document with its versions and where it is linked to, a new document
   * or version (the body is the file itself), what a set of files dropped on
   * Media would do (d5), and changes.
   */
  async function documentsApi(request: Request, url: URL, me: User): Promise<Response> {
    const name = url.searchParams.get('name') ?? '';
    const listed = async () => ({ documents: await store.libraryDocuments(), categories: await store.documentCategories() });
    const bytes = async (): Promise<Uint8Array | Response> => {
      if (Number(request.headers.get('content-length') ?? 0) > UPLOAD_MAX_BYTES) return json({ error: `the file is too large: at most ${UPLOAD_MAX_BYTES / 1024 / 1024} MB` }, 413);
      return new Uint8Array(await request.arrayBuffer());
    };
    const asked = async (): Promise<Record<string, unknown>> => {
      const read = (await request.json().catch(() => ({}))) as unknown;
      return read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : {};
    };
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /api/documents':
        return json(await listed());
      case 'POST /api/documents': {
        const file = await bytes();
        if (file instanceof Response) return file;
        const document = await store.addDocument(file, { label: url.searchParams.get('label') ?? '', category: url.searchParams.get('category') ?? '' }, me.id);
        return json({ document, ...(await listed()) });
      }
      case 'PUT /api/documents':
        return json({ document: await store.setDocument(name, await asked()), ...(await listed()) });
      case 'DELETE /api/documents':
        await store.deleteDocument(name);
        return json(await listed());
      case 'GET /api/documents/one': {
        const document = await store.libraryDocument(name);
        return document ? json({ document, usedBy: await store.documentUsedBy(name) }) : json({ error: 'no such document' }, 404);
      }
      case 'POST /api/documents/plan': {
        const files = (await asked()).files;
        return json({ plan: await store.planDocuments(Array.isArray(files) ? files : []) });
      }
      case 'POST /api/documents/version': {
        const file = await bytes();
        if (file instanceof Response) return file;
        return json({ document: await store.addDocumentVersion(name, file, me.id), ...(await listed()) });
      }
      case 'POST /api/documents/restore':
        return json({ document: await store.restoreDocumentVersion(name, String((await asked()).file ?? '')), ...(await listed()) });
      case 'POST /api/documents/categories': {
        const given = await asked();
        return json({ category: await store.addDocumentCategory(given.name, given.parent ?? ''), ...(await listed()) });
      }
      case 'PUT /api/documents/categories':
        return json({ category: await store.setDocumentCategory(url.searchParams.get('id') ?? '', await asked()), ...(await listed()) });
      case 'DELETE /api/documents/categories':
        await store.deleteDocumentCategory(url.searchParams.get('id') ?? '');
        return json(await listed());
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** The media library's words: pictures described by an extension, files renamed and described. */
  async function mediaTextsApi(request: Request, url: URL, body: Record<string, unknown>): Promise<Response | null> {
    // Which extension describes the library's pictures (ADR 0119), for the button in Media.
    if (url.pathname === '/api/media/describe' && request.method === 'GET') return json({ describer: (await describer(store))?.displayName ?? null });
    if (url.pathname === '/api/media/describe' && request.method === 'POST') {
      // "Describe every picture without a description" (ADR 0119 d2): twelve at a time; the admin asks again until none is left.
      if (!(await describer(store))) return json({ error: 'no extension that describes pictures is turned on' }, 404);
      const skip = Array.isArray(body.skip) ? body.skip.filter((s): s is string => typeof s === 'string').slice(0, 10_000) : [];
      return json({ ...(await describeNext(store, extensions, skip)), media: await store.media() });
    }
    if (url.pathname === '/api/media' && request.method === 'PUT') {
      // A file renamed, a picture described (ADR 0072 d2, d3), the point of a picture that stays in sight (ADR 0100 d4).
      const name = url.searchParams.get('name') ?? '';
      let item = body.label !== undefined || body.alt !== undefined ? await store.setMediaTexts(name, { label: body.label, alt: body.alt }) : null;
      if ('focus' in body) item = await store.setMediaFocus(name, body.focus);
      if (!item) return json({ error: 'nothing to change' }, 400);
      return json({ item, media: await store.media() });
    }
    return null;
  }

  /** Someone's own work: their profile, an entry's review and author, and the trash. */
  async function ownWorkApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/me' && request.method === 'PUT') {
      // Their own name, the few words about them (ADR 0055 d3) and their picture (ADR 0056 d2).
      if (!people) return json({ error: 'accounts are for a served admin' }, 404);
      await store.setProfile(me.id, body.name, body.bio, body.picture ?? '', body.bar);
      await people.changed();
      return json(await state((await store.user(me.id)) as User));
    }
    if (url.pathname === '/api/review' || url.pathname === '/api/review/return' || url.pathname === '/api/author') {
      const type = await store.type(String(body.kind ?? '') === 'post' ? POSTS_TYPE : String(body.kind ?? ''));
      const at = String(body.slug ?? '');
      const slug = (await store.locateEntry(type.id, at))?.of ?? at;
      if (url.pathname === '/api/author' && request.method === 'PUT') await store.setEntryAuthor(type.id, slug, String(body.id ?? ''));
      // Sent for review by its contributor, or sent back with a note by an editor (ADR 0055 d4).
      else if (url.pathname === '/api/review' && request.method === 'POST') await store.askReview(type.id, slug);
      else if (url.pathname === '/api/review/return' && request.method === 'POST') await store.returnReview(type.id, slug, body.note);
      else return json({ error: 'not found' }, 404);
      return json(await lists());
    }
    if (url.pathname === '/api/trash') {
      // The trash (ADR 0155): all of it for the owner and the editors, what they deleted themselves for the others.
      // An entry of theirs, not only deleted by them: someone an editor before may have deleted others'.
      const seen = async (): Promise<TrashItem[]> => {
        if (writesAll(me.role)) return store.trash();
        const mine: TrashItem[] = [];
        for (const item of await store.trash(me.id)) if ((await store.entryAuthor(item.kind, trashKey(item.id))) === me.id) mine.push(item);
        return mine;
      };
      if (request.method === 'GET') return json({ trash: await seen(), days: TRASH_DAYS });
      const id = String((request.method === 'DELETE' ? url.searchParams.get('id') : body.id) ?? '');
      const item = (await seen()).find((one) => one.id === id);
      if (!item) return json({ error: 'this is no longer in the trash' }, 404);
      if (request.method === 'POST') {
        // A contributor changes nothing visitors see: what was published is an editor's to put back.
        if (me.role === 'contributor' && item.published) return json({ error: 'this entry was published; an editor puts it back' }, 403);
        const back = await store.putBack(id);
        return json({ back, trash: await seen(), days: TRASH_DAYS, ...(await lists()) });
      }
      if (request.method === 'DELETE') {
        await store.deleteForGood(id);
        return json({ trash: await seen(), days: TRASH_DAYS });
      }
      return json({ error: 'not found' }, 404);
    }
    return null;
  }

  /** The owner's Security screen, the update button, the dot in the menu, and Settings → Performance. */
  async function securityApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/security' && request.method === 'GET') {
      // The owner's security screen (ADR 0133): reading it is looking, so the dot goes until something changes.
      if (!people) return json({ local: true, checks: [], needs: 0, looks: 0, at: new Date().toISOString() });
      return json(await security(me, true));
    }
    if (url.pathname === '/api/security/update') {
      // The update button (ADR 0167): what is newer and what it fixes, how this installation is updated, and how the last update went.
      if (!people) return json({ error: 'not found' }, 404);
      const here = updateHere();
      const way = updateWay(here);
      const latest = ((await latestRelease()) ?? '').replace(/^v/, '');
      const later = !!latest && newer(latest, VERSION);
      if (request.method === 'GET') {
        const notes = later ? await releaseNotes() : null;
        const same = notes && String(notes.tag_name ?? '').replace(/^v/, '') === latest;
        return json({
          version: VERSION,
          latest,
          newer: later,
          notes: same ? { name: String(notes.name ?? ''), url: String(notes.html_url ?? ''), body: String(notes.body ?? '').slice(0, 20_000) } : null,
          way,
          status: await readUpdateStatus(updateStatusFile),
          asked: updateAsked,
        });
      }
      if (request.method === 'POST') {
        if (way !== 'button') return json({ error: 'this installation is not updated from the admin; the Security screen says how' }, 409);
        if (!later) return json({ error: `${VERSION} is the newest` }, 409);
        await askForUpdate(here.request);
        updateAsked = new Date().toISOString();
        (options.log ?? console.log)(`${me.email} asked in the admin for ${latest} in place of ${VERSION}.`);
        return json({ asked: updateAsked });
      }
      return json({ error: 'not found' }, 404);
    }
    if (url.pathname === '/api/security/dot' && request.method === 'GET') {
      // The dot beside Security in the menu (d3): something is not good, and the owner has not looked since it changed.
      const state = people ? await store.securityState() : null;
      return json({ dot: state !== null && state.signature !== '' && state.signature !== state.seen, needs: state?.needs ?? 0 });
    }
    if (url.pathname === '/api/performance') {
      // Settings → Performance (ADR 0044 d4): where the processes share what they keep, a test, and a new address.
      const saved = await store.valkeyAddress();
      const described = () => ({ status: shared.status(), address: shownAddress(fromEnvironment || saved), fromEnvironment: fromEnvironment !== '' });
      if (request.method === 'POST') {
        const asked = String(body.address ?? '').trim();
        return json({ test: await testValkey(asked && !asked.includes('***') ? asked : fromEnvironment || saved) });
      }
      if (request.method === 'PUT') {
        if (fromEnvironment) return json({ error: 'Valkey is set by UHLAKA_VALKEY_URL on the server; change it there' }, 409);
        const address = String(body.address ?? '').trim();
        if (address.includes('***') && shownAddress(saved) === address) return json(described());
        if (address && !isValkeyAddress(address)) return json({ error: 'an address starts with redis:// or valkey://' }, 400);
        await store.setValkeyAddress(address);
        shared.use(openShared(address, keptAt));
        // Asked once now, so what the owner sees is whether it answers.
        await shared.count('performance:asked');
        return json({ ...described(), address: shownAddress(address) });
      }
      // The same numbers as /_/health and /_/metrics (ADR 0110 d4, d5), for the owner to read without a monitor.
      return json({ ...described(), health: await site.health(), numbers: METRICS.snapshot(), waiting: await store.waitingWork().catch(() => ({ later: 0, mail: 0, webhooks: 0 })) });
    }
    return null;
  }

  /** Who sees a page or an entry, and when: passwords, audiences and publishing at a set time. */
  async function whoSeesApi(request: Request, url: URL, me: User, body: Record<string, unknown>): Promise<Response | null> {
    if (url.pathname === '/api/locks') {
      // Pages behind a password (ADR 0043): set, changed or taken away; the password itself is never given back.
      // An entry too (ADR 0152 d2), named by its type: its list is beside the pages'.
      const type = request.method === 'DELETE' ? (url.searchParams.get('type') ?? '') : String(body.type ?? '');
      if (request.method === 'POST' && type) await store.lockEntry(type, String(body.slug ?? ''), String(body.password ?? ''));
      else if (request.method === 'POST') await store.lockPage(String(body.slug ?? ''), String(body.password ?? ''));
      else if (request.method === 'DELETE' && type) await store.lockEntry(type, url.searchParams.get('slug') ?? '', null);
      else if (request.method === 'DELETE') await store.lockPage(url.searchParams.get('slug') ?? '', null);
      return json({ locked: await store.lockedPages(), entries: await store.lockedEntries() });
    }
    if (url.pathname === '/api/audiences') {
      // Who sees a page, an entry or a whole type (ADR 0064 d4), with the levels to choose from. Nothing of it while the accounts are off (d8).
      const settings = await site.visitors.settings();
      // Asked by every page's panel: off is an answer, not an error.
      if (!settings.on) return request.method === 'GET' ? json({ on: false }) : json({ error: 'visitor accounts are off' }, 404);
      if (request.method === 'PUT') {
        const kind = String(body.kind ?? '');
        if (kind !== 'page' && kind !== 'entry' && kind !== 'type') return json({ error: 'say whether it is a page, an entry or a type' }, 400);
        // A whole type is the site's settings, which are the owner's.
        if (kind === 'type' && me.role !== 'owner') return json({ error: 'only the owner may do this' }, 403);
        await store.setAudience(kind, String(body.key ?? ''), body.audience ?? null);
      }
      // The choices extensions add (ADR 0089 d7), each for the types that carry one of its traits.
      const types = (await store.site()).types;
      const access = (await store.extensions()).flatMap(({ enabled, manifest }) => {
        const answer = enabled ? manifest.answers.find((a) => a.question === 'access.check') : undefined;
        if (!answer) return [];
        const language = (url.searchParams.get('l') ?? '').slice(0, 20) || 'en';
        return [{ extension: manifest.name, title: extensionWord(manifest, language, answer.title ?? manifest.displayName), types: types.filter((t) => t.trait?.startsWith(`${manifest.name}/`)).map((t) => t.id) }];
      });
      return json({ audiences: await store.audiences(), levels: settings.levels, access });
    }
    if (url.pathname === '/api/schedule') {
      // A page or an entry published at a set time (ADR 0039).
      if (request.method === 'POST') return json({ scheduled: await store.schedule(String(body.kind ?? 'page'), String(body.slug ?? ''), String(body.at ?? '')) });
      if (request.method === 'DELETE') return json({ scheduled: await store.unschedule(url.searchParams.get('kind') ?? 'page', url.searchParams.get('slug') ?? '') });
      return json({ scheduled: await store.scheduled() });
    }
    return null;
  }

  /**
   * A page of the site, with the admin bar over it for a person signed in
   * (ADR 0075). Only a request that carries a session is asked about: a
   * visitor's page is the one the runtime made, untouched, with its headers.
   * A page with the bar is that person's alone, so no cache keeps it.
   */
  async function barred(request: Request, url: URL, ip: string): Promise<Response> {
    if (!people || !cookieOf(request)) return site.fetch(request, ip);
    const user = await people.user(request).catch(() => null);
    // Someone signed in sees the site while it is closed to visitors (ADR 0139 d3), with the bar or without it.
    const seeing = user ? { person: true } : {};
    if (request.method !== 'GET') return site.fetch(request, ip, seeing);
    // Someone who turned the bar off sees the site as a visitor does.
    if (!user || user.bar === false) return site.fetch(request, ip, seeing);
    // The page the browser kept is the one without the bar: it is not told the page is the same (ADR 0099 d5).
    const headers = new Headers(request.headers);
    headers.delete('if-none-match');
    // Asked as plain text, since the bar is put into it; Bun's server sends it as it is.
    headers.delete('accept-encoding');
    const asked = new Request(request, { headers });
    const answered = await site.fetch(asked, ip, seeing);
    if (!(answered.headers.get('content-type') ?? '').startsWith('text/html') || ![200, 403, 404].includes(answered.status)) return answered;
    const current = await store.site();
    const language = current.adminLanguage || current.language;
    const words = barWords(packFor(language));
    const target = await site.editTarget(url.pathname);
    const facts = {
      target,
      author: target && target.kind !== 'page' ? await store.entryAuthor(target.kind, target.main).catch(() => null) : null,
      me: user.id,
      posts: contentTypes(current).find((type) => type.id === POSTS_TYPE) ?? null,
      changed: target ? await store.draftChanged(target.kind, target.main).catch(() => false) : false,
    };
    // What waits is the owner's and the editors' to see to.
    // The orders are the owner's, and the editors' when the owner lets them (ADR 0065).
    const shopNow = await site.shop.settings();
    const orders = shopNow.on && (user.role === 'owner' || (user.role === 'editor' && shopNow.editors === true));
    const waiting = writesAll(user.role) ? await store.waiting(orders).catch(() => ({ comments: 0, review: 0, orders: 0 })) : { comments: 0, review: 0, orders: 0 };
    const notes = await noted.waiting(user).catch(() => 0);
    const person = { name: user.name || user.email, role: user.role };
    const closed = (await store.closed())?.how;
    const bar = barHtml(person, barLinks(person, facts, words, language), { ...waiting, notes }, words, language, `${url.pathname}${url.search}`, closed);
    const sent = new Headers(answered.headers);
    sent.delete('content-length');
    sent.delete('etag');
    sent.set('cache-control', 'private, no-store');
    return new Response(withBar(await answered.text(), bar), { status: answered.status, headers: sent });
  }

  /**
   * Me → API keys (ADR 0101 d2): each person makes and removes their own; the
   * owner sees everyone's and may remove any. The secret is in the answer
   * that makes it, and nowhere after. The sites whose pages may call the API
   * from a browser are the owner's to set (d4).
   */
  async function keysApi(request: Request, url: URL, me: User, address = ''): Promise<Response> {
    if (!people) return json({ error: 'keys are for a served admin, with accounts' }, 404);
    const owner = me.role === 'owner';
    if (url.pathname === '/api/keys/origins') {
      if (request.method === 'GET') return json({ origins: await store.apiOrigins(), preview: await store.apiPreviewUrl(), limits: await store.apiLimits(), defaults: DEFAULT_LIMITS });
      if (request.method !== 'PUT') return json({ error: 'not found' }, 404);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      // The front end's preview address (ADR 0104 d3), checked first: a wrong one changes nothing.
      const preview = 'preview' in body ? await store.setApiPreviewUrl(body.preview) : await store.apiPreviewUrl();
      // How often the API may be called (ADR 0140 d4): kept within bounds; left out, as it was.
      const limits = 'limits' in body ? await store.setApiLimits(body.limits) : await store.apiLimits();
      limitsRead = null;
      return json({ origins: await store.setApiOrigins(body.origins), preview, limits, defaults: DEFAULT_LIMITS });
    }
    const listed = async () => {
      const keys = await store.apiKeys(owner ? undefined : me.id);
      const users = new Map((await store.users()).map((u) => [u.id, u]));
      // As whom each acts (ADR 0108 d3): its person's role, or a contributor's when it sends for review (ADR 0101 d3).
      return {
        keys: keys.map((key) => {
          const person = users.get(key.userId);
          return { ...key, mine: key.userId === me.id, role: key.review ? 'contributor' : (person?.role ?? ''), ...(owner ? { person: person ? person.name || person.email : '' } : {}) };
        }),
      };
    };
    // A key of the person's own, or any, for the owner.
    const reachable = async (id: string) => {
      const key = await store.apiKey(id);
      return key && (owner || key.userId === me.id) ? key : null;
    };
    if (url.pathname === '/api/keys/pause' && request.method === 'POST') {
      // Paused or resumed (ADR 0108 d3): refused at once while paused; nothing else of it changes.
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const key = await reachable(String(body.id ?? ''));
      if (!key) return json({ error: 'no such key' }, 404);
      const paused = body.paused === true;
      await store.pauseApiKey(key.id, paused);
      await store.addActivity({ userId: me.id, who: me.name || me.email, action: paused ? 'key.paused' : 'key.resumed', target: key.name, via: '', address: address.slice(0, 64) }).catch(() => {});
      return json(await listed());
    }
    if (url.pathname === '/api/keys/activity' && request.method === 'GET') {
      // What a key did lately (ADR 0108 d3): its lines in the log, for its person or the owner. The address stays with People → Activity.
      const key = await reachable(url.searchParams.get('id') ?? '');
      if (!key) return json({ error: 'no such key' }, 404);
      const lines = await store.activity({ userId: key.userId, via: key.name, limit: Number(url.searchParams.get('limit') ?? 10) || 10 });
      return json({ activity: lines.map(({ address: _a, ...line }) => line) });
    }
    if (url.pathname !== '/api/keys') return json({ error: 'not found' }, 404);
    if (request.method === 'GET') return json(await listed());
    if (request.method === 'POST') {
      const made = await store.makeApiKey(me.id, await request.json().catch(() => ({})));
      return json({ secret: made.secret, key: made.key, ...(await listed()) });
    }
    if (request.method === 'DELETE') {
      if (!(await store.deleteApiKey(url.searchParams.get('id') ?? '', owner ? undefined : me.id))) return json({ error: 'no such key' }, 404);
      return json(await listed());
    }
    return json({ error: 'not found' }, 404);
  }

  /** The owner's webhooks (ADR 0102): sent what happens here, signed, sent again until taken. */
  const hooks = webhooks(siteStore, { fetch: options.webhookFetch, site: async () => (await store.site()).url || publicAddress || '', log: options.log });
  async function webhooksApi(request: Request, url: URL): Promise<Response> {
    const body = request.method === 'GET' || request.method === 'DELETE' ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    const id = url.searchParams.get('id') ?? String(body.id ?? '');
    const listed = async () => ({ hooks: await Promise.all((await hooks.list()).map(async (hook) => ({ ...hook, deliveries: await hooks.deliveries(hook.id) }))), events: WEBHOOK_EVENTS });
    const route = `${request.method} ${url.pathname}`;
    switch (route) {
      case 'GET /api/webhooks':
        return json(await listed());
      case 'POST /api/webhooks': {
        const made = await hooks.make(body);
        return json({ secret: made.secret, hook: made.hook, ...(await listed()) });
      }
      case 'PUT /api/webhooks':
        await hooks.change(id, body);
        return json(await listed());
      case 'DELETE /api/webhooks':
        if (!(await hooks.remove(id))) return json({ error: 'no such webhook' }, 404);
        return json(await listed());
      case 'POST /api/webhooks/test': {
        // A ping, to this webhook only, whatever it listens to: the receiver is tried before anything real is sent.
        const [sent] = await hooks.queue({ name: 'ping', data: { webhook: id } }, id);
        if (!sent) return json({ error: 'no such webhook' }, 404);
        return json({ delivery: sent, ...(await listed()) });
      }
      case 'POST /api/webhooks/again':
        return json({ delivery: await hooks.again(id), ...(await listed()) });
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  /** The owner's numbers for the API's counts (ADR 0140 d4), read again every few seconds so another process's change reaches this one. */
  let limitsRead: { at: number; numbers: Promise<ApiLimitNumbers> } | null = null;
  function limitNumbers(): Promise<ApiLimitNumbers> {
    if (!limitsRead || Date.now() - limitsRead.at > 10_000) limitsRead = { at: Date.now(), numbers: store.apiLimits().catch(() => DEFAULT_LIMITS) };
    return limitsRead.numbers;
  }
  /**
   * The public API (ADR 0101), with what a browser on another site may do:
   * only the owner's sites are let in (d4), and a session cookie is never
   * read, so no page can act as someone signed in.
   */
  const v1 = apiV1({
    store,
    version: VERSION,
    accounts: people !== null,
    // A preview token (ADR 0098 d3) opens that one draft through the API too, for a front end of the site's own (ADR 0104 d3).
    previewed: async (token) => readPreviewToken(await store.previewSecret(), token),
    draft: (request, url) => api(request, url, LOCAL_OWNER),
    // How often it may be called (ADR 0140), counted where the processes share their counts.
    limit: apiLimits(shared, { numbers: limitNumbers }).count,
    limited: (by) => METRICS.apiLimited(by),
    proposals: {
      of: proposed,
      link: proposalLink,
      inside: insideProposal,
      record: (request, url, me, key, run) => (people ? people.record(request, url, me, run, { via: key.id === 'session' ? '' : key.name }) : run()),
    },
    admin: async (request, url, me, key) => {
      if (notTheirs(request.method, url.pathname, me)) return json({ error: 'only the owner may do this' }, 403);
      // Written in the activity log (ADR 0106 d2), with the key's name when a program or an agent made it.
      const via = key && key.id !== 'session' ? key.name : '';
      return people ? people.record(request, url, me, () => api(request, url, me, via), { via }) : api(request, url, me, via);
    },
  });
  /**
   * The admin's own page calling the public API (ADR 0104 d1): no key, but the
   * session and the header only the admin's page sends, from the site's own
   * origin; on one's own computer, the token from the address. It acts as the
   * person, with every scope: their role, checked by the admin's calls, is
   * the limit. A key, when one is sent, is read instead; anything else is a
   * program or a page of another site, which only reads what is published.
   */
  async function adminSession(request: Request, origin: string | null, own: string): Promise<{ user: User; key: ApiKey } | Response | null> {
    if (request.headers.get('authorization')) return null;
    const asKey = (user: User): { user: User; key: ApiKey } => ({ user, key: { id: 'session', userId: user.id, name: 'the admin', scopes: [...SCOPES], review: false, createdAt: '', usedAt: '' } });
    if (people) {
      if (request.headers.get('x-uhlaka-request') !== '1') return null;
      if (origin && origin !== own) return json({ error: 'wrong origin' }, 403);
      // A change made with the session comes from the admin's own page, exactly (ADR 0106, amended 2026-12-18).
      if (changes(request.method) && !sameOrigin(request, [own])) return json({ error: 'wrong origin' }, 403);
      const user = await people.user(request);
      if (user && !hasSecondFactor(user) && (await store.secondFactorRequired())) return json({ error: 'this site requires two-factor sign-in or a passkey: set one up in Me first', secondFactor: true }, 403);
      return user ? asKey(user) : json({ error: 'sign in first', signIn: true }, 401);
    }
    const given = request.headers.get('x-uhlaka-token');
    if (given === null) return null;
    return sameToken(given, token) ? asKey(LOCAL_OWNER) : json({ error: 'no token' }, 401);
  }

  async function publicApi(request: Request, url: URL, ip: string): Promise<Response> {
    const origin = request.headers.get('origin');
    const own = people ? publicAddress : `http://${request.headers.get('host') ?? url.host}`;
    const origins = origin && origin !== own ? await store.apiOrigins() : [];
    const allowed = !origin || origin === own || origins.includes('*') || origins.includes(origin);
    const cors: Record<string, string> = origin && allowed && origin !== own ? { 'access-control-allow-origin': origin, vary: 'origin', 'access-control-expose-headers': 'etag, retry-after, ratelimit, ratelimit-policy' } : {};
    if (request.method === 'OPTIONS') {
      if (!allowed) return json({ error: 'this site\'s owner has not let pages of that site call its API' }, 403);
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, PUT, POST', 'access-control-allow-headers': 'authorization, content-type, if-none-match', 'access-control-max-age': '600' } });
    }
    if (!allowed) return json({ error: 'this site\'s owner has not let pages of that site call its API' }, 403);
    let response: Response;
    try {
      const session = await adminSession(request, origin, own);
      if (session instanceof Response) return session;
      // The admin's own page, working in a proposal, says which in a header (ADR 0166 d3).
      const within = session ? request.headers.get('x-uhlaka-proposal') : null;
      const handled = () => v1.handle(request, url, session ?? undefined, ip);
      response = session && within ? await insideProposal(within, session.user, {}, handled) : await handled();
    } catch (error) {
      response = json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  }

  /**
   * MCP over HTTP (ADR 0103 d2): an AI agent's messages, with a key, answered
   * by the public API's own calls as the key's person. Only POST, answered
   * with JSON: nothing is pushed to the agent, so no stream is kept open.
   * A page of another site is refused, whoever it lists (d2).
   */
  async function mcpHttp(request: Request, url: URL): Promise<Response> {
    const origin = request.headers.get('origin');
    if (origin && origin !== (people ? publicAddress : `http://${request.headers.get('host') ?? url.host}`)) return json({ error: 'wrong origin' }, 403);
    if (!people) return json({ error: 'MCP over the network is for a site served with accounts; on this computer, start: uhlaka mcp <site.db>' }, 404);
    if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'MCP here is POST only' }), { status: 405, headers: { allow: 'POST', 'content-type': 'application/json; charset=utf-8' } });
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    const found = token ? await store.apiKeyUser(token) : null;
    if (!found) return new Response(JSON.stringify({ error: token ? 'this key is not one of the site\'s, or it was removed' : 'send a key: Authorization: Bearer uhk_… (made under Me → API keys)' }), { status: 401, headers: { 'www-authenticate': 'Bearer realm="uhlaka"', 'content-type': 'application/json; charset=utf-8' } });
    if (found.key.pausedAt) return json({ error: PAUSED }, 403);
    if (keyEnded(found.key)) return json({ error: ENDED }, 401);
    let message: unknown;
    try {
      message = await request.json();
    } catch {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'not JSON' } }, 400);
    }
    const server = mcpServer({ version: VERSION, caller: { scopes: found.key.scopes, review: found.key.review }, call: (call) => {
        const asked = apiRequest(publicAddress, call);
        return v1.handle(asked, new URL(asked.url), found);
      },
    });
    const answered = await server.answer(message);
    return answered === null ? new Response(null, { status: 202 }) : json(answered);
  }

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
      const file = await store.mediaBlob(name);
      return file ? mediaResponse(request, name, file, SECURITY) : json({ error: 'not found' }, 404);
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

/**
 * Installing extensions and running their actions (ADR 0026).
 *
 * A package is checked before anything is kept: its format, what it asks for
 * and the version of the program it needs. The owner sees what it asks for and
 * accepts that exact file, named by its SHA-256. Its code runs in a process of
 * its own (`extension-runner.ts`), one for each extension, started when an
 * action is first run, and only where that process can be kept apart
 * (`isolation`). What the code asks for is answered here, and only within
 * what the extension declared.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { isObject, paid, priceOf, markTest, testPass, testQuestions, type Block, newId, ACCESS_KEPT_SECONDS, ACCESS_SECONDS, ACCOUNT_DATA_BYTES, ACCOUNT_DATA_SECONDS, type AccountSection, ACCOUNT_SECONDS, cleanAccountRows, cleanColumnValues, COLUMN_SECONDS, type ContentType, traitOf, type TypeColumn, type ShippingMethod, ANSWER_SECONDS, extensionWord, cleanBlockPost, cleanFind, cleanRow, findPieces, findRows, LATER_TRIES, uniqueFields, contentTypes, egressAllows, ownerHostOf, entryIn, entryPath, type ExtensionAction, type ExtensionEventName, pagePath, type Question, QUESTIONS, CHECK_REASON_MAX, type CheckAnswer, type ConversationQuestion, SIMILAR_SHOWN, SUMMARY_MAX, SUMMARY_SECONDS, typeIn, type ExtensionManifest, extensionAsks, EXTENSION_PACKAGE_MAX_BYTES, mediaKindOf, mediaNameOf, parseExtension, variantOf, typesToMake, type TypeNames, blocksMailText, blocksMailHtml, issueHtml, localizeBlocks, mailLook, countryOf, SMS_MAX, SMS_SECONDS } from '../core/index.ts';
import { wordsFor as siteWords } from '../blocks/words.ts';
import { type FromRunner, lines, type ToRunner } from './extension-runner.ts';
import type { Invoicer, PayAsk, PaymentChoice, Refunder, ShopProviders, Texting } from '../parts/shop/pages.ts';
import { type InstalledExtension, type SiteEvent, type Store } from './store.ts';
import type { AccountsLent } from '../parts/visitors/gate.ts';
import { extensionMailKey, normalizeTemplates, withoutExtension } from './site-mail.ts';
import { extensionUid, maySwitchUser } from './confine.ts';
import { publicFetch, refusedAddress, type Resolve } from './public-address.ts';
import { isCompiled, outsideRange } from './update.ts';
import { cleanTrustedKeys, signatureOf, type Signer, signerOf } from './signature.ts';
import { isShippedStats, SHIPPED_STATS } from './shipped.ts';
import { readReadySite } from './ready-sites.ts';
import { VERSION } from './version.ts';
import { ExtensionWork } from './extension-work.ts';
import { openMailQueue } from './mail-queue.ts';
import { addressAgreed, addressMayBeWritten, callingCode, cleanNumber, cleanPosts, forgetAddress, GIVEN, linkToAgree, NUMBERS, numberMayBeTexted, postsHtml, rememberAddress, rememberNumber } from './extension-addresses.ts';
import { METRICS, type Metrics } from './metrics.ts';
import { readAtMost } from './read-at-most.ts';

export { readAtMost };

const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex');
/** The largest picture an extension is given (ADR 0059 d3). */
const PICTURE_MAX_BYTES = 5 * 1024 * 1024;
const FETCH_MAX_BYTES = 5 * 1024 * 1024;
/** A process nobody has asked anything for this long is stopped; the next action starts it again. */
const IDLE_MS = 5 * 60_000;
/** How long what the extensions listen to is kept before it is asked again: one installed elsewhere is heard within this. */
const LISTENING_MS = 10_000;
/** The name an extension gives a row it adds to. */
const ROW_ID = /^[A-Za-z0-9._:-]{1,40}$/;
/** Work queued once (ADR 0076 d4.3): at most this far ahead, this large, and this many waiting for one extension. */
const LATER_MAX_MINUTES = 30 * 24 * 60;
const LATER_INPUT_BYTES = 64 * 1024;
const LATER_WAITING_MAX = 1000;
/** At most this many of one extension's calls run at once (ADR 0110 d1); the others wait their turn. */
export const EXTENSION_CALLS_AT_ONCE = 4;
/** At most this many wait for one extension; one more is refused at once, as the extension being busy. */
export const EXTENSION_WAITING_MAX = 100;
/** The memory one extension's process may hold (ADR 0110 d2): above it, it is stopped. systemd's MemoryMax says the same on a server. */
export const EXTENSION_MEMORY_MB = 256;
/** How often the program looks at what an extension's process holds, while it runs. */
export const MEMORY_EVERY_MS = 1000;
/** An extension that crashes this many times within CRASH_WINDOW_MS is turned off, with the reason (ADR 0110 d2). */
export const CRASHES_MAX = 5;
export const CRASH_WINDOW_MS = 10 * 60_000;
/** Files an extension keeps for an order (ADR 0076 d4.4): of these kinds, each at most 10 MB. */
export const FILE_TYPES: readonly string[] = ['application/pdf', 'image/png', 'image/jpeg', 'application/xml', 'text/xml', 'text/plain', 'text/csv', 'application/zip'];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
/** How long the buyer waits for a payment extension to say where to pay. */
const PAY_SECONDS = 20;
/** How long an invoicing app may take to make an invoice (ADR 0081): the shop asks again later when it is longer. */
const INVOICE_SECONDS = 60;
/** What a text message is about, as the extension that sends it counts it: `booking.reminder`, `order.paid`. */
const textWhat = (raw: unknown): string => (typeof raw === 'string' && /^[a-z][a-z0-9.-]{0,60}$/.test(raw) ? raw : 'message');
/** Of what a delivery extension answers, at most this many ways, and places to pick up each. */
const WAYS_MAX = 10;
const POINTS_MAX = 20;
const WAY_ID = /^[a-z0-9-]{1,40}$/;
const POINT_ID = /^[A-Za-z0-9._-]{1,40}$/;

/** The ways to deliver an extension answered (ADR 0076 d4.1), as the shop's own: checked, and named `<extension>:<option>[:<point>]`. */
export function deliveryWays(extension: string, answer: unknown[]): ShippingMethod[] {
  const out: ShippingMethod[] = [];
  const line = (value: unknown, max: number): string => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  for (const raw of answer.slice(0, WAYS_MAX)) {
    if (!raw || typeof raw !== 'object') continue;
    const way = raw as { id?: unknown; name?: unknown; price?: unknown; points?: unknown };
    const id = String(way.id ?? '');
    const name = line(way.name, 80);
    const price = Number(way.price);
    if (!WAY_ID.test(id) || !name || !Number.isInteger(price) || price < 0 || price > 100_000_000) continue;
    if (!Array.isArray(way.points)) {
      out.push({ id: `${extension}:${id}`, name, price, free: null, pickup: '' });
      continue;
    }
    for (const p of way.points.slice(0, POINTS_MAX)) {
      if (!p || typeof p !== 'object') continue;
      const point = p as { id?: unknown; name?: unknown; address?: unknown };
      const pid = String(point.id ?? '');
      const address = line(point.address, 200);
      if (!POINT_ID.test(pid) || !address) continue;
      out.push({ id: `${extension}:${id}:${pid}`, name: `${name}: ${line(point.name, 80) || pid}`, price, free: null, pickup: address });
    }
  }
  return out;
}

/** What a visitor may send to an extension's route: a provider's notice, not a file. */
export const ROUTE_MAX_BYTES = 64 * 1024;
/** Headers a route's action is not given: the editor's session and key are not the extension's. */
const UNSAID = new Set(['cookie', 'x-uhlaka-token']);
/** Headers a route's answer may set. */
const SAID = ['content-type', 'location', 'cache-control'];
/**
 * A type a browser would run as code, or draw as a document that runs code
 * outside the site's own rules: never served from a route. The site's pages
 * allow scripts from the site's own address (`script-src 'self'`), and the
 * admin is on that address too, so a script an extension served there would
 * act as whoever opened it. Such an answer is sent as plain text.
 */
const RUNS = /javascript|ecmascript|jscript|livescript|wasm|xml|xsl|html|svg|multipart|x-shockwave|java-archive|x-java|mpegurl|cache-manifest/i;
/** What the browser is told of an answer that is not a page of the site: it is drawn with no script, as from nowhere (CSP sandbox). */
export const ROUTE_SANDBOX = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'";

/**
 * The type an extension's route may answer with: its own, unless it is one a
 * browser runs (`RUNS`) or not a type at all, then plain text. `text/html`
 * is kept: the runtime gives it the site's rules.
 */

export function routeType(given: string | undefined, fallback: string): string {
  if (given === undefined) return fallback;
  const essence = given.split(';')[0]?.trim().toLowerCase() ?? '';
  // Written one way, so the runtime that gives a page the site's rules always knows it for one.
  if (essence === 'text/html') return 'text/html; charset=utf-8';
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(essence) || RUNS.test(essence)) return 'text/plain; charset=utf-8';
  return given;
}

/**
 * Draws what a route answers as a page (ADR 0062 d6), in the site's layout and
 * the visitor's language; null when the site has nothing published to draw it in.
 */
export type DrawPage = (page: { title: unknown; blocks: unknown }, language: string) => Promise<string | null>;

/** Where a block's form sends the visitor back to: an address on this site, never elsewhere. */
const BACK = /^\/(?!\/)[^\s\\#?]*$/;

/**
 * What the runtime adds to a post from one of an extension's blocks: whether
 * the address it came from is still sending too many, and whether the page at
 * `back` shows the block `form` (a published page of the site, as built).
 */
export interface RoutePosted {
  tooMany?: () => Promise<boolean>;
  shown?: (back: string, form: string) => Promise<boolean>;
}

/** What the owner is shown about a package before installing it. */
export interface ExtensionOffer {
  manifest: ExtensionManifest;
  sha256: string;
  asks: ReturnType<typeof extensionAsks>;
  /** The version installed now, when this one replaces it. */
  replaces: string | null;
  /** It works with visitor accounts, and they are off (ADR 0064 d7): the owner is told before installing. */
  accountsOff: boolean;
  /** It works with the shop, and it is off (ADR 0065 d9): the owner is told before installing. */
  shopOff: boolean;
  /** Who signed it (ADR 0096 d2); `new` is a key installing it trusts. */
  signer: Signer;
}

/** How an extension's code is kept apart: a server's runner, a user of its own, the developer's, a Dynamic Worker on Cloudflare (ADR 0116 d7), or not at all. */
export type Isolation = { how: 'server' | 'user' | 'development' | 'worker' } | { how: 'none'; why: string };

/**
 * How an extension's code is kept apart on this computer (ADR 0076 d7, as
 * amended 2026-11-30):
 * - `server`: systemd starts each process under a user made for it, with no
 *   network and no way into the site (install.sh --server);
 * - `user`: the program starts it under a user of its own (Linux, where the
 *   program may: in the container, whose entrypoint lets it);
 * - `development`: run from the sources, as the developer, for the program's
 *   own tests and development; a released program never is;
 * - `none`: nowhere to keep it apart (Windows, macOS, Linux as an ordinary
 *   user): extensions that bring code are refused, with `why`.
 * On Linux the process also bans itself every socket (`confine.ts`). On
 * Cloudflare the Worker says `worker` itself (ADR 0116 d7), without asking here.
 */
export function isolation(
  options: { env?: Record<string, string | undefined>; platform?: string; compiled?: boolean; maySwitch?: () => boolean; setpriv?: () => string | null } = {},
): Isolation {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (env.UHLAKA_EXTENSION_RUNNER) return { how: 'server' };
  if (!(options.compiled ?? isCompiled())) return { how: 'development' };
  if (platform === 'linux' && (options.maySwitch ?? maySwitchUser)() && (options.setpriv ?? (() => Bun.which('setpriv')))()) return { how: 'user' };
  if (platform === 'linux') {
    return {
      how: 'none',
      why: 'this extension runs code, and here the program cannot give that code a user of its own. Install the site on a server (install.sh --server), or run the container as it starts by default, and the code is kept apart there',
    };
  }
  return {
    how: 'none',
    why: 'this extension runs code. On Windows and macOS that code could read this computer\'s files, so only extensions without code are installed here. Install it where the site is served: on a Linux server or in Docker',
  };
}

/** How a process for an extension is started: the program again, as the runner. */
export type Spawn = (name?: string) => {
  send(message: ToRunner): void;
  onMessage(handler: (message: FromRunner) => void): void;
  onExit(handler: () => void): void;
  kill(): void;
  /** The memory the process holds now, in bytes, where the program can see it; systemd limits a server's runners itself (ADR 0110 d2). */
  memory?(): number | null;
};

/** What a process holds in memory, as Linux says it in /proc (its resident set); null elsewhere or once it is gone. */
export function residentBytes(pid: number): number | null {
  if (process.platform !== 'linux') return null;
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = /^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1];
    return kb ? Number(kb) * 1024 : null;
  } catch {
    return null;
  }
}

/** The setpriv that starts it as `uid`: no group, no capability, nothing it could gain. */
export const asUser = (uid: number, command: string[]): string[] => ['setpriv', `--reuid=${uid}`, `--regid=${uid}`, '--clear-groups', '--inh-caps=-all', '--ambient-caps=-all', '--no-new-privs', '--', ...command];

/** Runners started by the program; with `user`, each extension's under a user of its own. */
export const spawnRunner = (how: Isolation['how'] = 'development'): Spawn => (name) => {
  const runner = isCompiled() ? [process.execPath, '__extension-runner'] : [process.execPath, join(import.meta.dir, 'extension-runner.ts')];
  const uid = how === 'user' ? extensionUid(name ?? '') : null;
  let handler: (message: FromRunner) => void = () => {};
  const exits: (() => void)[] = [];
  const child = Bun.spawn(uid === null ? runner : asUser(uid, runner), {
    // Nothing of the program's: no database address, no key, no setting. The user, so the process can check it is that one.
    env: { PATH: process.env.PATH ?? '', ...(uid === null ? {} : { UHLAKA_EXTENSION_UID: String(uid) }) },
    cwd: process.env.TMPDIR ?? '/tmp',
    stdio: ['ignore', 'ignore', 'inherit'],
    ipc: (message) => handler(message as FromRunner),
    serialization: 'json',
  });
  void child.exited.then(() => exits.forEach((exit) => exit()));
  return {
    send: (message) => child.send(message),
    onMessage: (next) => (handler = next),
    onExit: (exit) => void exits.push(exit),
    kill: () => child.kill(),
    // setpriv becomes the runner, so the pid is the runner's own.
    memory: () => residentBytes(child.pid),
  };
};

/**
 * On a server, a runner is started by systemd for each connection to its
 * socket, under a user of its own with no network and no way into the site's
 * files (install.sh --server). `UHLAKA_EXTENSION_RUNNER` names the socket.
 */
export const socketRunner = (path: string): Spawn => () => {
  let handler: (message: FromRunner) => void = () => {};
  const exits: (() => void)[] = [];
  const queue: string[] = [];
  let socket: { write(data: string): number; end(): void } | null = null;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    exits.forEach((exit) => exit());
  };
  const read = lines((message) => handler(message as FromRunner));
  Bun.connect({
    unix: path,
    socket: {
      open(opened) {
        socket = opened;
        for (const line of queue.splice(0)) opened.write(line);
      },
      data: (_socket, chunk) => read(chunk),
      // The runner went: its side of the connection ends.
      end: close,
      close,
      error: close,
      connectError: close,
    },
  }).catch(close);
  return {
    send: (message) => {
      const line = `${JSON.stringify(message)}\n`;
      if (socket) socket.write(line);
      else queue.push(line);
    },
    onMessage: (next) => (handler = next),
    // A connection refused at once has ended before anyone asked.
    onExit: (exit) => (closed ? queueMicrotask(exit) : void exits.push(exit)),
    kill: () => {
      socket?.end();
      close();
    },
  };
};

interface Running {
  process: ReturnType<Spawn>;
  loaded: Promise<void>;
  runs: Map<number, { action: ExtensionAction; work: ExtensionWork; resolve: (value: unknown) => void; reject: (error: Error) => void }>;
  idle: ReturnType<typeof setTimeout> | null;
  /** The look at its memory, while it runs. */
  watch: ReturnType<typeof setInterval> | null;
}

export function extensionHost(
  store: Store,
  options: {
    spawn?: Spawn;
    isolation?: Isolation;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    resolve?: Resolve;
    log?: (line: string) => void;
    /** Uhlaka's keys (ADR 0096 d2); the program's own unless a test gives others. */
    keys?: Readonly<Record<string, string>>;
    /** Whether an unsigned package is accepted: only by the program run from its sources (ADR 0096 d2). */
    unsigned?: boolean;
    /** Where what the extensions did is counted (ADR 0110 d4); this process's numbers unless a test gives its own. */
    metrics?: Metrics;
    /** The memory one extension may hold, in MB; EXTENSION_MEMORY_MB unless a test gives another. */
    memoryMb?: number;
    /** How many calls may wait for one extension; EXTENSION_WAITING_MAX unless a test gives another. */
    waitingMax?: number;
    now?: () => number;
  } = {},
) {
  const metrics = options.metrics ?? METRICS;
  const memoryLimit = (options.memoryMb ?? EXTENSION_MEMORY_MB) * 1024 * 1024;
  const clock = options.now ?? Date.now;
  const waitingMax = options.waitingMax ?? EXTENSION_WAITING_MAX;
  const log = options.log ?? ((line: string) => console.error(line));
  const kept = options.isolation ?? isolation();
  const unsigned = options.unsigned ?? !isCompiled();
  const spawn = options.spawn ?? (kept.how === 'server' ? socketRunner(process.env.UHLAKA_EXTENSION_RUNNER as string) : spawnRunner(kept.how));
  /** Why an extension that runs code may not run here, or null. */
  const refused = (manifest: ExtensionManifest): string | null => (kept.how === 'none' && manifest.actions.length > 0 ? kept.why : null);
  // Only public addresses, each call to the address that was checked (ADR 0076 d7, 2026-12-01).
  const outbound = options.fetch ?? publicFetch({ resolve: options.resolve });
  const running = new Map<string, Running>();
  let runs = 0;
  /** Each extension's calls running and waiting (ADR 0110 d1). */
  const places = new Map<string, { busy: number; queue: (() => void)[] }>();
  /** When each extension last crashed, within the window (ADR 0110 d2); counted by this process. */
  const crashes = new Map<string, number[]>();
  /** What visitor accounts lend (ADR 0064 d7), given by the runtime that serves them. */
  let accounts: AccountsLent | null = null;
  const lent = (): AccountsLent => {
    if (!accounts) throw new Error('visitor accounts are not reachable here');
    return accounts;
  };

  /** Reads a package file and says what it asks for. Nothing is kept. */
  async function offer(text: string): Promise<ExtensionOffer> {
    if (text.length > EXTENSION_PACKAGE_MAX_BYTES) throw new Error('an extension is at most 14 MB');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error('this is not an extension file');
    }
    const { pkg, problems } = parseExtension(raw);
    if (!pkg) throw new Error(problems.join('; '));
    // Each ready-made site it brings is read as a content file now, so one that is not is refused before it is installed (ADR 0123 p3).
    for (const site of pkg.manifest.sites ?? []) if (!readReadySite(JSON.stringify(site))) throw new Error(`${pkg.manifest.displayName}: the ready-made site "${String((site.ready as { id?: unknown } | undefined)?.id ?? '')}" is not a content file Uhlaka reads`);
    const outside = outsideRange(pkg.manifest);
    if (outside) throw new Error(`${pkg.manifest.displayName}: ${outside}`);
    const why = refused(pkg.manifest);
    if (why) throw new Error(`${pkg.manifest.displayName}: ${why}`);
    const before = await store.extension(pkg.manifest.name);
    // The statistics the program carries are its own bytes (ADR 0096 d2); every other package is signed.
    let signer: Signer = { by: 'program' };
    if (text !== SHIPPED_STATS) {
      const trusted = cleanTrustedKeys(await store.extensionKeys());
      try {
        signer = signerOf(raw, { trusted, uhlaka: options.keys, unsigned, installed: before ? { signature: before.signature ?? undefined } : undefined });
      } catch (error) {
        throw new Error(`${pkg.manifest.displayName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const asks = extensionAsks(pkg.manifest);
    const accountsOff = asks.accounts && (await store.visitorSettings().then((v) => (v as { on?: unknown } | null)?.on !== true));
    const shopOff = asks.shop && (await store.shopSettings().then((v) => (v as { on?: unknown } | null)?.on !== true));
    return { manifest: pkg.manifest, sha256: sha256(text), asks, replaces: before?.manifest.version ?? null, accountsOff, shopOff, signer };
  }

  /**
   * Why an installed extension may not start now, or null (ADR 0117 d8): its
   * package is read again and its signature checked each time its process
   * starts, so code changed where it is kept, or signed by a key the owner no
   * longer trusts, never runs. The statistics the program carries are its own.
   */
  async function signedNow(name: string): Promise<string | null> {
    const text = await store.extensionPackageText(name);
    if (text === null) return 'it is not installed';
    if (isShippedStats(text)) return null;
    try {
      const signer = signerOf(JSON.parse(text), { trusted: cleanTrustedKeys(await store.extensionKeys()), uhlaka: options.keys, unsigned });
      if (signer.by === 'new') return 'it is signed by a key this site no longer trusts';
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Installs the file the owner accepted: the same bytes, or nothing. A key it is signed by that the site did not know is trusted from now on. */
  async function install(text: string, accepted: string): Promise<InstalledExtension> {
    const offered = await offer(text);
    if (offered.sha256 !== accepted) throw new Error('this is not the file that was accepted; look at what it asks for again');
    stop(offered.manifest.name);
    listening = null;
    const raw = JSON.parse(text) as { signature?: unknown };
    const signature = signatureOf(raw);
    if (offered.signer.by === 'new' && signature) {
      const keys = cleanTrustedKeys(await store.extensionKeys());
      await store.setExtensionKeys([...keys, { key: signature.key, publicKey: signature.publicKey, publisher: offered.manifest.publisher || offered.manifest.displayName, trustedAt: new Date().toISOString() }]);
    }
    return store.installExtension(raw, offered.sha256);
  }

  function stop(name: string, why = 'the extension was stopped'): void {
    const one = running.get(name);
    if (!one) return;
    running.delete(name);
    if (one.idle) clearTimeout(one.idle);
    if (one.watch) clearInterval(one.watch);
    for (const run of one.runs.values()) run.reject(new Error(why));
    one.process.kill();
  }

  /**
   * An extension's process ended on its own, held too much memory or did not
   * answer (ADR 0110 d2). The fifth time within ten minutes, it is turned
   * off, and the Extensions screen says why until the owner turns it on.
   */
  async function crashed(extension: InstalledExtension, reason: string, counted = true): Promise<void> {
    const name = extension.manifest.name;
    metrics.extension(name).crashes++;
    // Not counted toward turning it off: what anyone on the internet can ask as often as they like (amended 2026-12-24).
    if (!counted) return log(`${extension.manifest.displayName}: ${reason}`);
    const now = clock();
    const recent = (crashes.get(name) ?? []).filter((at) => now - at < CRASH_WINDOW_MS);
    recent.push(now);
    crashes.set(name, recent);
    log(`${extension.manifest.displayName}: ${reason}`);
    if (recent.length < CRASHES_MAX) return;
    crashes.delete(name);
    try {
      await store.enableExtension(name, false);
      await store.setExtensionStopped(name, { reason, at: new Date(now).toISOString(), crashes: recent.length });
      listening = null;
      log(`${extension.manifest.displayName} was turned off: it crashed ${recent.length} times in ${CRASH_WINDOW_MS / 60_000} minutes (last: ${reason})`);
    } catch (error) {
      log(`${extension.manifest.displayName} could not be turned off: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Waits for one of the extension's places (ADR 0110 d1), or is refused when too many wait. Returns how to give it back. */
  async function place(extension: InstalledExtension): Promise<() => void> {
    const name = extension.manifest.name;
    const counts = metrics.extension(name);
    let at = places.get(name);
    if (!at) places.set(name, (at = { busy: 0, queue: [] }));
    const mine = at;
    if (mine.busy >= EXTENSION_CALLS_AT_ONCE) {
      if (mine.queue.length >= waitingMax) {
        counts.refused++;
        throw new Error(`${extension.manifest.displayName} is busy: ${EXTENSION_CALLS_AT_ONCE} of its calls run and ${waitingMax} wait; try again shortly`);
      }
      counts.waiting++;
      await new Promise<void>((resolve) => mine.queue.push(resolve));
      counts.waiting--;
    } else mine.busy++;
    counts.running = mine.busy;
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const next = mine.queue.shift();
      // The place goes straight to the next one waiting; it stays counted as busy.
      if (next) next();
      else mine.busy--;
      counts.running = mine.busy;
    };
  }

  /**
   * The host the site's owner named for an extension (ADR 0170 r2): the first
   * row of its collection whose field holds an address, as the owner wrote
   * it; '' when there is none. Read at each call, so a change counts at once.
   */
  async function ownersHost(extension: InstalledExtension): Promise<string> {
    const owned = extension.manifest.ownerHost;
    if (!owned) return '';
    const row = (await store.extensionRows(extension.manifest.name, owned.collection)).find((r) => typeof r[owned.field] === 'string' && r[owned.field] !== '');
    return ownerHostOf(row?.[owned.field]);
  }

  /** Answers what the code asked for, if its action declared it. */
  async function answer(extension: InstalledExtension, action: ExtensionAction, work: ExtensionWork, method: string, args: unknown[]): Promise<unknown> {
    const name = extension.manifest.name;
    const collectionOf = (value: unknown, write: boolean) => {
      const wanted = String(value);
      if (!(write ? action.writes : action.reads).includes(wanted)) throw new Error(`the action "${action.name}" did not declare that it ${write ? 'writes' : 'reads'} "${wanted}"`);
      return extension.manifest.collections.find((c) => c.name === wanted) as ExtensionManifest['collections'][number];
    };
    // The owner's address (ADR 0170 r4): only the owner writes it, in the admin; the code reads it, never changes or removes it.
    const owned = extension.manifest.ownerHost;
    const keepsOwners = (collection: string, row: Record<string, unknown>, before: Record<string, unknown> | null): void => {
      if (owned?.collection === collection && (row[owned.field] ?? '') !== (before?.[owned.field] ?? '')) throw new Error(`only the site's owner changes "${owned.field}", the address it calls`);
    };
    switch (method) {
      // What the action writes is held until it answers, and read back as written (ADR 0110 d3).
      case 'list':
        return work.rows(collectionOf(args[0], false).name);
      case 'read':
        return work.row(collectionOf(args[0], false).name, String(args[1]));
      case 'insert':
      case 'update': {
        const of = collectionOf(args[0], true);
        const id = method === 'update' ? String(args[1]) : null;
        const before = id === null ? null : await work.row(of.name, id);
        if (id !== null && !before) throw new Error('no such row');
        const { row, problems } = cleanRow(of, args[method === 'update' ? 2 : 1], before);
        if (problems.length) throw new Error(problems.join('; '));
        keepsOwners(of.name, row, before);
        return work.save(of.name, row, id, uniqueFields(of));
      }
      case 'add': {
        // Numbers added to, not written over (ADR 0062 d5): two processes counting at once lose nothing.
        const of = collectionOf(args[0], true);
        const id = String(args[1]);
        if (!ROW_ID.test(id)) throw new Error('a row added to is named by up to 40 letters, digits, ".", ":", "_" and "-"');
        const by = (args[2] ?? {}) as Record<string, unknown>;
        const numbers: Record<string, number> = {};
        for (const [key, value] of Object.entries(by)) {
          if (of.fields.find((f) => f.key === key)?.kind !== 'number') throw new Error(`"${key}" is not a number of ${of.name}`);
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`what is added to "${key}" is a number`);
          numbers[key] = value;
        }
        const { row, problems } = cleanRow(of, args[3] ?? {}, null);
        if (problems.length) throw new Error(problems.join('; '));
        // A row made here starts without the owner's address; one that exists keeps its own (only its numbers change).
        if (!(await work.row(of.name, id))) keepsOwners(of.name, row, null);
        // A unique value is kept only by insert and update, where it is checked.
        if (uniqueFields(of).some((key) => row[key] !== null && row[key] !== '')) throw new Error(`a row of ${of.name}, which has a unique field, is made with insert`);
        return work.add(of.name, id, row, numbers);
      }
      case 'take': {
        // Taken only while enough is left (ADR 0076 d4.6), in one step.
        const of = collectionOf(args[0], true);
        const by = (args[2] ?? {}) as Record<string, unknown>;
        const numbers: Record<string, number> = {};
        for (const [key, value] of Object.entries(by)) {
          if (of.fields.find((f) => f.key === key)?.kind !== 'number') throw new Error(`"${key}" is not a number of ${of.name}`);
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`what is taken from "${key}" is a number, 0 or more`);
          numbers[key] = value;
        }
        if (!Object.keys(numbers).length) throw new Error('take names at least one number to take');
        return work.take(of.name, String(args[1]), numbers);
      }
      case 'find': {
        // A search the program writes (ADR 0076 d4.5): a value of a unique field is looked up, the rest read and filtered.
        const of = collectionOf(args[0], false);
        const { query, problems } = cleanFind(of, args[1]);
        if (problems.length) throw new Error(problems.join('; '));
        const unique = Object.entries(query.where).find(([key, test]) => of.fields.find((f) => f.key === key)?.unique && (typeof test === 'string' || typeof test === 'number'));
        const rows = unique ? [await work.rowBy(of.name, unique[0], unique[1])].filter((r) => r !== null) : await work.rows(of.name, findPieces(query));
        return findRows(rows, query);
      }
      case 'claim':
        // Kept at once, unlike what the action writes (ADR 0110 d6): how two of its actions do something once.
        return work.claim(String(args[0] ?? ''), action.timeoutSeconds);
      case 'later': {
        // Queued once (ADR 0076 d4.3): only an action it declared as such, and not without end.
        const wanted = String(args[0] ?? '');
        if (!extension.manifest.later.includes(wanted)) throw new Error(`"${wanted.slice(0, 40)}" is not one of its jobs queued once`);
        const minutes = Number(args[2] ?? 0);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > LATER_MAX_MINUTES) throw new Error(`a job is queued 0 to ${LATER_MAX_MINUTES} minutes from now`);
        if (JSON.stringify(args[1] ?? null).length > LATER_INPUT_BYTES) throw new Error('what a job queued once is given is at most 64 KB');
        if ((await store.laterCount(name)) + work.queued >= LATER_WAITING_MAX) throw new Error(`${extension.manifest.displayName} has ${LATER_WAITING_MAX} jobs waiting already`);
        return work.later(wanted, args[1] ?? null, new Date(Date.now() + minutes * 60_000));
      }
      case 'files.put':
      case 'files.remove': {
        // Files for an order (ADR 0076 d4.4), declared: the order must be one of the shop's.
        if (!action.files) throw new Error(`the action "${action.name}" did not declare that it keeps files`);
        if (method === 'files.remove') {
          if (!(await work.fileRemove(String(args[0] ?? '')))) throw new Error('it has no such file');
          return null;
        }
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const file = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { order?: unknown; name?: unknown; type?: unknown; data?: unknown; buyer?: unknown };
        const { shopGate } = await import('../parts/shop/gate.ts');
        const order = await shopGate(store).lent.get(String(file.order ?? ''));
        if (!order) throw new Error('there is no such order');
        const type = String(file.type ?? '').toLowerCase();
        if (!FILE_TYPES.includes(type)) throw new Error(`a file is one of ${FILE_TYPES.join(', ')}`);
        const fileName = String(file.name ?? '').replace(/[\/\\\u0000-\u001f"<>]/g, '').trim().slice(0, 120);
        if (!fileName) throw new Error('a file has a name');
        if (typeof file.data !== 'string' || file.data.length > (FILE_MAX_BYTES * 4) / 3 + 4) throw new Error('a file is its bytes in base64, at most 10 MB');
        const bytes = new Uint8Array(Buffer.from(file.data, 'base64'));
        if (!bytes.length || bytes.length > FILE_MAX_BYTES) throw new Error('a file is its bytes in base64, at most 10 MB');
        return work.filePut({ order: order.id, name: fileName, type, buyer: file.buyer === true, bytes });
      }
      case 'delete': {
        const of = collectionOf(args[0], true);
        const before = await work.row(of.name, String(args[1]));
        if (before) keepsOwners(of.name, {}, before);
        return work.remove(of.name, String(args[1]));
      }
      case 'site': {
        const site = await store.site();
        return { name: site.name, language: site.language, languages: site.languages, url: site.url };
      }
      case 'fetch': {
        const url = new URL(String(args[0]));
        if (url.protocol !== 'https:') throw new Error('an extension calls out over https');
        if (!egressAllows(extension.manifest.egress, url.hostname) && url.hostname.toLowerCase() !== (await ownersHost(extension))) throw new Error(`${extension.manifest.displayName} did not declare that it calls ${url.hostname}`);
        // Never this machine or its network, whatever was declared; a name is checked where it resolves, in `publicFetch`.
        const bare = url.hostname.replace(/^\[|\]$/g, '');
        if (bare === 'localhost' || bare.endsWith('.localhost') || (isIP(bare) && refusedAddress(bare))) throw new Error(`an extension calls only public addresses, not ${bare}`);
        const init = (args[1] ?? {}) as { method?: string; headers?: Record<string, string>; body?: string; as?: unknown };
        // A redirect could lead anywhere: it is answered as it came, not followed.
        const response = await outbound(url.href, { method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body, redirect: 'manual', signal: AbortSignal.timeout(action.timeoutSeconds * 1000) });
        // A label's PDF is bytes, not text (ADR 0079 d6): read as such, it is given whole, in base64.
        // Read only up to the limit: an answer is never held whole before it is measured.
        const read = await readAtMost(response, FETCH_MAX_BYTES);
        if (read === null) throw new Error('the answer is larger than 5 MB');
        const body = init.as === 'base64' ? Buffer.from(read).toString('base64') : new TextDecoder().decode(read);
        return { status: response.status, headers: Object.fromEntries(response.headers), body };
      }
      case 'published': {
        // The program's data, declared (ADR 0062 d4): what visitors can read anyway, nothing behind a password.
        if (!action.uses.includes('published')) throw new Error(`the action "${action.name}" did not declare that it reads "published"`);
        return publishedFor(store);
      }
      case 'entries': {
        // The entries of its own types (ADR 0089 step 6), declared as reading what is published: its fields, no other.
        if (!action.uses.includes('published')) throw new Error(`the action "${action.name}" did not declare that it reads "published"`);
        const trait = extension.manifest.types.find((t) => t.trait === String(args[0] ?? ''));
        if (!trait) throw new Error(`"${String(args[0] ?? '').slice(0, 40)}" is not one of its traits`);
        const type = contentTypes(await store.site()).find((t) => t.trait === traitOf(name, trait.trait));
        if (!type) return [];
        const keys = trait.fields.map((f) => f.key);
        // A type that sells: what one costs now, and in what (ADR 0114 d7), as its page says anyway.
        const currency = type.sells ? (await store.site()).business?.currency || 'RON' : '';
        return (await store.publishedEntries(type.id)).map((entry) => ({
          type: type.id,
          slug: entry.slug,
          address: entryPath(type, entry.slug),
          title: entry.title,
          fields: Object.fromEntries(keys.filter((key) => entry.fields?.[key] !== undefined).map((key) => [key, entry.fields[key]])),
          ...(type.sells ? { price: entry.product && !entry.product.options.length ? paid(priceOf(entry.product)) : null, currency } : {}),
        }));
      }
      case 'members.get':
      case 'members.find':
      case 'members.levels':
      case 'members.give':
      case 'members.take': {
        // The members, declared (ADR 0064 d7): read by one id or one address, never all of them.
        if (!action.uses.includes('members')) throw new Error(`the action "${action.name}" did not declare that it uses "members"`);
        const what = method.slice(8) as 'get' | 'find' | 'levels' | 'give' | 'take';
        if (what === 'levels') return (await lent().levels()).map((l) => ({ id: l.id, name: l.name }));
        if (what === 'get' || what === 'find') return lent()[what](String(args[0] ?? ''));
        return lent()[what](String(args[0] ?? ''), String(args[1] ?? ''));
      }
      case 'orders.again': {
        // A renewal (ADR 0112 d2), declared as using the orders: taken by itself by the way that paid the earlier order, when it can.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        // Into another plan that renews (ADR 0151 d4), when the third is given.
        return shopGate(store).lent.again(String(args[0] ?? ''), String(args[1] ?? ''), chargeAgain, typeof args[2] === 'string' && args[2] ? args[2] : undefined);
      }
      case 'orders.changePlan': {
        // A change of plan (ADR 0151 d4): what is left of the period paid counted, taken as a renewal is.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        const period = (isObject(args[3]) ? args[3] : {}) as Record<string, unknown>;
        return shopGate(store).lent.changePlan(String(args[0] ?? ''), String(args[1] ?? ''), String(args[2] ?? ''), { from: period.from, until: period.until, ...(period.currency === undefined ? {} : { currency: period.currency }) }, chargeAgain);
      }
      case 'orders.make': {
        // An order the extension makes (ADR 0114 d2): a paid booking, of one line or several (ADR 0153 d1).
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        const asked = (isObject(args[0]) ? args[0] : {}) as Record<string, unknown>;
        const lineOf = (l: unknown) => {
          const one = (isObject(l) ? l : {}) as Record<string, unknown>;
          return { product: one.product, detail: one.detail, quantity: one.quantity, on: one.on };
        };
        return shopGate(store).lent.make({ product: asked.product, detail: asked.detail, name: asked.name, email: asked.email, phone: asked.phone, visitor: asked.visitor, language: asked.language, quantity: asked.quantity, coupon: asked.coupon, on: asked.on, ...(asked.deposit === undefined ? {} : { deposit: asked.deposit }), ...(Array.isArray(asked.lines) ? { lines: asked.lines.slice(0, 100).map(lineOf) } : asked.lines !== undefined ? { lines: asked.lines } : {}) });
      }
      case 'orders.rest': {
        // The rest of a paid deposit (ADR 0154 d10): made once, sent to the buyer unless told not to.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        return shopGate(store).lent.rest(String(args[0] ?? ''), args[1] !== false);
      }
      case 'orders.refund': {
        // The whole order given back through the way that paid it (ADR 0148 d3): a visitor cancelling a paid booking.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        // Or so many of one line (ADR 0153 d1): one date of a series paid at once.
        const part = isObject(args[2]) ? { line: Number((args[2] as Record<string, unknown>).line), quantity: Number((args[2] as Record<string, unknown>).quantity) } : undefined;
        return shopGate(store).lent.refund(String(args[0] ?? ''), extension.manifest.displayName, String(args[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), part);
      }
      case 'mail.forget': {
        // An address a visitor gave it, forgotten with what the extension kept of them (ADR 0114 d3).
        if (!action.uses.includes('mail')) throw new Error(`the action "${action.name}" did not declare that it uses "mail"`);
        await forgetAddress(store, name, String(args[0] ?? ''));
        return null;
      }
      case 'orders.get':
      case 'orders.paid':
      case 'orders.refunded':
      case 'orders.tracking':
      case 'orders.sent':
      case 'orders.completed': {
        // The shop's orders, declared (ADR 0065 d9): one by its id, never a list of them all.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        const lent = shopGate(store).lent;
        const id = String(args[0] ?? '');
        if (method === 'orders.tracking' || method === 'orders.sent') return lent[method.slice(7) as 'tracking' | 'sent'](id, String(args[1] ?? ''));
        return lent[method.slice(7) as 'get' | 'paid' | 'refunded' | 'completed'](id);
      }
      case 'invoices.sent': {
        // Where it sent an invoice the site made, and what came back (ADR 0122 d5): shown on the order.
        if (!action.uses.includes('orders')) throw new Error(`the action "${action.name}" did not declare that it uses "orders"`);
        const { shopGate } = await import('../parts/shop/gate.ts');
        return shopGate(store).lent.invoiceSent(name, String(args[0] ?? ''), isObject(args[1]) ? (args[1] as Record<string, unknown>) : {});
      }
      case 'mail.send': {
        // E-mail to one visitor, declared (ADR 0064 d7): never to an address the extension gives.
        if (!action.uses.includes('mail')) throw new Error(`the action "${action.name}" did not declare that it uses "mail"`);
        const asked = String(args[1] ?? '');
        const own = extension.manifest.mails.find((m) => m.name === asked);
        if (asked !== 'welcome' && !own) throw new Error(`"${asked.slice(0, 40)}" is not one of its messages, nor the site's welcome`);
        const values = (args[2] && typeof args[2] === 'object' ? args[2] : {}) as { link?: unknown; name?: unknown; entry?: unknown; unsubscribe?: unknown; html?: unknown };
        let link = await linkFor(extension, typeof values.link === 'string' ? values.link : asked === 'welcome' ? '/_/account' : '');
        const manifest = extension.manifest;
        const to = String(args[0] ?? '');
        if (to.includes('@')) {
          // An address a visitor typed into one of its blocks (ADR 0114 d3); no other.
          if (!own) throw new Error("the site's welcome goes to a member, by id");
          const given = await addressMayBeWritten(store, name, to, Date.now(), values);
          link = await linkToAgree(store, name, given.address, link);
          const key = extensionMailKey(name, own.name);
          const saved = normalizeTemplates(await store.mailTemplates());
          const words = saved[given.language]?.[key] ?? { subject: extensionWord(manifest, given.language, own.subject), text: extensionWord(manifest, given.language, own.text) };
          const greeted = typeof values.name === 'string' && values.name.trim() ? values.name.replace(/[\r\n]+/g, ' ').trim().slice(0, 80) : (given.address.split('@')[0] ?? '');
          // An entry of its own types, its title and words in the address's language (ADR 0115 d2); the page where the reader leaves (d3).
          if (values.html === true && !(typeof values.entry === 'string' && values.entry)) throw new Error('a message is drawn in HTML only from an entry of its own types');
          const entry = typeof values.entry === 'string' && values.entry ? await entryWords(extension, values.entry, given.language, values.html === true) : { title: '', text: '', html: '' };
          const leave = typeof values.unsubscribe === 'string' && values.unsubscribe ? await linkFor(extension, values.unsubscribe) : '';
          if (leave && !values.unsubscribe?.toString().startsWith('/')) throw new Error('where a reader leaves is a page of the site (/…)');
          const filled: Record<string, string> = { name: greeted, link, site: (await store.site()).name, title: entry.title, text: entry.text, unsubscribe: leave };
          const fill = (text: string): string => text.replace(/\{(name|link|site|title|text|unsubscribe)\}/g, (_whole, k: string) => filled[k] as string);
          const mails = await openMailQueue(store, {}, () => {});
          // The issue drawn in HTML beside the text (ADR 0148 d5): by the program, from what the site published.
          const site = await store.site();
          const html =
            values.html === true
              ? issueHtml({ site: site.name, title: entry.title, body: entry.html, link, unsubscribe: leave, language: given.language, look: mailLook(await store.publishedSiteStyle()), words: { read: siteWords(given.language).mailIssueRead, why: siteWords(given.language).mailIssueWhy, leave: siteWords(given.language).mailIssueLeave } })
              : '';
          await mails.queue(given.address, key, { subject: fill(words.subject).replace(/[\r\n]+/g, ' ').slice(0, 300), text: fill(words.text), ...(leave ? { unsubscribe: leave } : {}), ...(html ? { html } : {}) });
          return;
        }
        if (!own) return lent().send(to, 'welcome', link);
        // The owner's words where they changed them in Settings → E-mail, else the extension's, translated.
        const key = extensionMailKey(name, own.name);
        const saved = normalizeTemplates(await store.mailTemplates());
        return lent().send(
          to,
          { what: key, words: (language) => saved[language]?.[key] ?? { subject: extensionWord(manifest, language, own.subject), text: extensionWord(manifest, language, own.text) } },
          link,
        );
      }
      case 'sms.send': {
        // A text message (ADR 0153 d2), declared: to a number a visitor gave it with the box ticked, or to the owner's own.
        if (!action.uses.includes('sms')) throw new Error(`the action "${action.name}" did not declare that it uses "sms"`);
        const site = await store.site();
        const to = String(args[0] ?? '');
        const text = String(args[1] ?? '');
        if (to === 'owner') return texting.send({ to, text, what: textWhat(args[2]), language: site.language, from: name });
        const given = await numberMayBeTexted(store, name, to, callingCode(countryOf(site.business?.country)), Date.now());
        return texting.send({ to: given.number, text, what: textWhat(args[2]), language: given.language, from: name });
      }
      case 'sms.forget': {
        // A number a visitor gave it, forgotten with what the extension kept of them (ADR 0153 d2).
        if (!action.uses.includes('sms')) throw new Error(`the action "${action.name}" did not declare that it uses "sms"`);
        const number = cleanNumber(String(args[0] ?? ''), callingCode(countryOf((await store.site()).business?.country)));
        const row = number ? await store.extensionRowBy(name, NUMBERS, 'number', number) : null;
        if (row) await store.deleteExtensionRow(name, NUMBERS, row.id);
        return null;
      }
      case 'picture': {
        if (!action.pictures) throw new Error(`the action "${action.name}" did not declare that it sees the site's pictures`);
        const name = mediaNameOf(String(args[0]));
        if (!name || mediaKindOf(name) !== 'image') return null;
        // The widest smaller copy up to 1600 pixels is enough to see a picture by, and costs a model less.
        const copies = ((await store.mediaSizes())[name]?.variants ?? []).map((v) => ({ v, width: variantOf(v)?.width ?? 0 })).filter((c) => c.width > 0 && c.width <= 1600);
        const best = copies.sort((a, b) => b.width - a.width)[0]?.v;
        const file = (best ? await store.mediaFile(best) : null) ?? (await store.mediaFile(name));
        if (!file) return null;
        if (file.bytes.length > PICTURE_MAX_BYTES) throw new Error('the picture is larger than 5 MB');
        return { type: file.type, data: Buffer.from(file.bytes).toString('base64') };
      }
      default:
        throw new Error(`there is no "${method}"`);
    }
  }

  /**
   * An entry's title and words for a message (ADR 0115 d2): only an entry of
   * a type that carries one of the extension's traits, as published, in the
   * language asked when it is translated. An entry or a type not for everyone
   * (ADR 0064 d4) gives its title and no words: the message carries its link.
   */
  async function entryWords(extension: InstalledExtension, asked: string, language: string, drawn = false): Promise<{ title: string; text: string; html: string }> {
    const [typeId = '', slug = ''] = asked.split('/');
    const site = await store.site();
    const type = contentTypes(site).find((t) => t.id === typeId && extension.manifest.types.some((x) => traitOf(extension.manifest.name, x.trait) === t.trait));
    if (!type) throw new Error(`"${asked.slice(0, 80)}" is not an entry of one of its types`);
    const entry = slug ? await store.publishedEntry(type.id, slug) : null;
    if (!entry) throw new Error(`"${asked.slice(0, 80)}" is not published`);
    const translation = language !== site.language ? entry.translations?.[language] : undefined;
    const title = (translation?.title || entry.title).replace(/[\r\n]+/g, ' ').trim();
    const audiences = await store.audiences();
    if (audiences.types[type.id] || audiences.entries[`${type.id}/${entry.slug}`]) return { title, text: '', html: '' };
    let origin = '';
    try {
      origin = new URL(site.url).origin;
    } catch {
      // No address set: links of the site stay as they are written.
    }
    const blocks = translation ? localizeBlocks(entry.blocks, translation.fields) : entry.blocks;
    // Drawn in HTML too (ADR 0148 d5), in the look of the site's published style, only when asked.
    return { title, text: blocksMailText(blocks, origin), html: drawn ? blocksMailHtml(blocks, mailLook(await store.publishedSiteStyle()), origin) : '' };
  }

  /**
   * The link a message to a visitor carries (ADR 0064 d7): an address of the
   * site, made whole with the site's own address, or one on a host the
   * extension declared. Nothing else, so a message from the site never leads
   * somewhere the owner did not accept.
   */
  async function linkFor(extension: InstalledExtension, link: string): Promise<string> {
    if (link === '') return '';
    if (link.length > 2000 || /[\s<>"]/.test(link)) throw new Error('a link is an address of the site, or of a host it declared');
    if (/^\/(?!\/)/.test(link)) {
      let origin = '';
      try {
        const own = new URL((await store.site()).url);
        if (own.protocol === 'https:' || own.protocol === 'http:') origin = own.origin;
      } catch {
        // No address set.
      }
      if (!origin) throw new Error("the site's own address is not set, so a link of the site cannot be made");
      return `${origin}${link}`;
    }
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      throw new Error('a link is an address of the site, or of a host it declared');
    }
    let site = '';
    try {
      site = new URL((await store.site()).url).hostname;
    } catch {
      // No address set.
    }
    if (url.protocol !== 'https:' || !(url.hostname === site || egressAllows(extension.manifest.egress, url.hostname))) throw new Error(`a link leads to the site, or over https to a host it declared (${url.hostname})`);
    return url.href;
  }

  function start(extension: InstalledExtension): Running {
    const process = spawn(extension.manifest.name);
    let ready: () => void = () => {};
    let failed: (error: Error) => void = () => {};
    const one: Running = { process, runs: new Map(), idle: null, watch: null, loaded: new Promise((resolve, reject) => ((ready = resolve), (failed = reject))) };
    process.onMessage((message) => {
      if (message.t === 'loaded') return message.error ? failed(new Error(`${extension.manifest.displayName} did not start: ${message.error}`)) : ready();
      const run = one.runs.get(message.t === 'ask' ? message.run : message.id);
      if (message.t === 'done') {
        one.runs.delete(message.id);
        return message.ok ? run?.resolve(message.value) : run?.reject(new Error(message.error));
      }
      if (!run) return process.send({ t: 'answer', id: message.id, ok: false, error: 'that action has ended' });
      answer(extension, run.action, run.work, message.method, message.args).then(
        (value) => process.send({ t: 'answer', id: message.id, ok: true, value: value ?? null }),
        (error: unknown) => process.send({ t: 'answer', id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) }),
      );
    });
    process.onExit(() => {
      if (running.get(extension.manifest.name) !== one) return;
      running.delete(extension.manifest.name);
      if (one.idle) clearTimeout(one.idle);
      if (one.watch) clearInterval(one.watch);
      failed(new Error(`${extension.manifest.displayName} stopped`));
      for (const run of one.runs.values()) run.reject(new Error(`${extension.manifest.displayName} stopped while it worked`));
      // Nobody asked it to stop: a crash (ADR 0110 d2). On a server, systemd ends one that holds more than its MemoryMax this way.
      void crashed(extension, 'its process stopped by itself');
    });
    // Its memory, looked at while it runs (ADR 0110 d2): above the limit, it is stopped, and whatever it was doing is dropped.
    if (process.memory) {
      one.watch = setInterval(() => {
        const held = process.memory?.() ?? null;
        if (held === null || held <= memoryLimit) return;
        const why = `it held ${Math.round(held / 1024 / 1024)} MB of memory, more than its ${Math.round(memoryLimit / 1024 / 1024)} MB`;
        stop(extension.manifest.name, `${extension.manifest.displayName} was stopped: ${why}`);
        void crashed(extension, why);
      }, MEMORY_EVERY_MS);
      one.watch.unref?.();
    }
    process.send({ t: 'load', code: extension.code });
    running.set(extension.manifest.name, one);
    return one;
  }

  /**
   * Runs one of an extension's actions and gives back what it answered. A
   * call `fromVisitor`, one of its routes asked by anyone, that does not
   * answer in time is stopped as any other, but does not count toward
   * turning the extension off: a stranger cannot turn it off by asking.
   */
  async function run(name: string, actionName: string, input: unknown, fromVisitor = false): Promise<unknown> {
    const extension = await store.extension(name);
    if (!extension) throw new Error(`no extension "${name}" is installed`);
    if (!extension.enabled) throw new Error(`${extension.manifest.displayName} is turned off`);
    const action = extension.manifest.actions.find((a) => a.name === actionName);
    if (!action) throw new Error(`${extension.manifest.displayName} has no action "${actionName}"`);
    const why = refused(extension.manifest) ?? (running.has(name) ? null : await signedNow(name));
    if (why) throw new Error(`${extension.manifest.displayName} did not start: ${why}`);
    // At most four of its calls at once; the others wait their turn (ADR 0110 d1).
    const giveBack = await place(extension);
    const counts = metrics.extension(name);
    const work = new ExtensionWork(store, name);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let one: Running | undefined;
    try {
      one = running.get(name) ?? start(extension);
      const mine = one;
      if (mine.idle) clearTimeout(mine.idle);
      mine.idle = null;
      await mine.loaded;
      const id = ++runs;
      const answered = new Promise<unknown>((resolve, reject) => {
        mine.runs.set(id, { action, work, resolve, reject });
        mine.process.send({ t: 'run', id, action: action.name, input });
      });
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // Code that does not answer may never: its process goes, and with it whatever else it was doing.
          const said = `did not answer within ${action.timeoutSeconds} seconds`;
          reject(new Error(`${extension.manifest.displayName} ${said}`));
          stop(name);
          void crashed(extension, `it ${said}`, !fromVisitor);
        }, action.timeoutSeconds * 1000);
      });
      const value = await Promise.race([answered, late]);
      // Everything it wrote, in one transaction, or none of it (ADR 0110 d3).
      await work.commit();
      counts.kept++;
      return value;
    } catch (error) {
      work.drop();
      counts.dropped++;
      throw error;
    } finally {
      counts.runs++;
      if (timer) clearTimeout(timer);
      // The name it held, now that what it wrote is kept (ADR 0110 d6). One not given back runs out by itself.
      await work.end().catch((error: unknown) => log(`${extension.manifest.displayName}: a name it held was not given back: ${error instanceof Error ? error.message : String(error)}`));
      giveBack();
      if (one && running.get(name) === one && one.runs.size === 0 && !one.idle) {
        const idle = one;
        idle.idle = setTimeout(() => stop(name), IDLE_MS);
      }
    }
  }

  const say = (text: string, status: number, headers: Record<string, string> = {}): Response =>
    new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', ...headers } });

  /**
   * Answers a visitor at one of an extension's public addresses (ADR 0041),
   * `/_/x/<extension>/<path>`, with what its action gives back: a text, or
   * `{ status, headers, body }`. The action is told the method, the query,
   * the headers but the session's, and the body as text.
   *
   * Sent from one of its blocks (ADR 0062 d6), it is also told which, the
   * fields as the block declares them, checked, and the address of the page
   * it was sent from (`page`). A robot that filled the trap
   * is sent back as if it had been heard, and nothing runs; a field that does
   * not fit sends the visitor back to the block, to `#…-failed`. An answer
   * `{ page: { title, blocks } }` is drawn in the site's layout; no answer
   * sends the visitor back to the block, to `#…-sent`.
   */
  async function route(name: string, path: string, request: Request, draw?: DrawPage, posted: RoutePosted = {}): Promise<Response> {
    const extension = (await store.extension(name)) ?? null;
    const found = extension?.enabled ? extension.manifest.routes.find((r) => r.path === path.replace(/\/+$/, '')) : undefined;
    if (!extension || !found) return say('not found\n', 404);
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    if (!found.methods.includes(method as 'GET' | 'POST')) return say(`this address takes ${found.methods.join(' or ')}\n`, 405, { allow: found.methods.join(', ') });
    if (Number(request.headers.get('content-length') ?? 0) > ROUTE_MAX_BYTES) return say('too large\n', 413);
    const body = method === 'POST' ? await request.text() : '';
    if (body.length > ROUTE_MAX_BYTES) return say('too large\n', 413);
    const url = new URL(request.url);
    // Sent from one of its blocks: the form says which, and the block is one that posts here.
    const form = method === 'POST' && /^application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? '') ? new URLSearchParams(body) : null;
    const block = form ? extension.manifest.blocks.find((b) => b.name === form.get('block') && b.route === found.path) : undefined;
    let sent: { block: string; fields: Record<string, unknown>; page: string; test?: ReturnType<typeof markTest> } | null = null;
    let back = '';
    if (form && block) {
      const anchor = /^[A-Za-z0-9_-]{1,40}$/.test(form.get('form') ?? '') ? `#f-${form.get('form')}` : '';
      const to = BACK.test(form.get('back') ?? '') ? (form.get('back') as string) : '/';
      back = `${to}${anchor ? `${anchor}-sent` : ''}`;
      if (form.get('website')) return new Response(null, { status: 303, headers: { location: back } });
      // A few from one address at a time, as a form's: a block that books or signs up needs no account (anonymous posts were unbounded).
      if (posted.tooMany && (await posted.tooMany())) return new Response(null, { status: 303, headers: { location: `${to}${anchor ? `${anchor}-failed` : ''}` } });
      const { fields, problems } = cleanBlockPost(block, form);
      if (problems.length) return new Response(null, { status: 303, headers: { location: `${to}${anchor ? `${anchor}-failed` : ''}` } });
      // The page it was sent from, its address on this site: the lesson a "Mark as done" is on (ADR 0089 step 6).
      sent = { block: block.name, fields, page: to };
      // An address the visitor typed here may be written to by this extension (ADR 0114 d3).
      for (const f of block.fields) if (f.kind === 'email' && typeof fields[f.key] === 'string' && fields[f.key]) await rememberAddress(store, name, String(fields[f.key]), url.searchParams.get('l') ?? '');
      // A number typed here with the box for text messages ticked may be texted by this extension (ADR 0153 d2).
      if (block.fields.some((f) => f.kind === 'texts' && fields[f.key] === true)) {
        const country = callingCode(countryOf((await store.site()).business?.country));
        for (const f of block.fields) if (f.kind === 'phone' && typeof fields[f.key] === 'string' && fields[f.key]) await rememberNumber(store, name, String(fields[f.key]), url.searchParams.get('l') ?? '', country);
      }
      // A Test is marked here, from the block as published, so the right answers never leave the site.
      if (block.asks === 'questions') {
        // The Test is the one shown on the page it says it came from: the page is what the extension records as passed.
        const id = form.get('form') ?? '';
        if (posted.shown && !(await posted.shown(to, id))) return new Response(null, { status: 303, headers: { location: `${to}${anchor ? `${anchor}-failed` : ''}` } });
        const placed = await publishedBlock(store, id);
        if (!placed || placed.type !== 'extension' || placed.content.block !== `${name}/${block.name}`) return new Response(null, { status: 303, headers: { location: `${to}${anchor ? `${anchor}-failed` : ''}` } });
        sent.test = markTest(testQuestions(placed.content), testPass(placed.content), (key) => form.getAll(key));
      }
    }
    // The visitor signed in, by id and levels, never the cookie (ADR 0064 d7); null while accounts are off.
    let visitor: { id: string; levels: string[] } | null = null;
    if (accounts) {
      try {
        visitor = await accounts.visitor(request);
      } catch (error) {
        log(`Visitor accounts could not say who is signed in: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // A button pressed on the page a brought address was led to (ADR 0159 d2): its owner agreed.
    const agreed = url.searchParams.get(GIVEN);
    if (method === 'POST' && agreed) await addressAgreed(store, name, agreed);
    const input = {
      method,
      path: found.path,
      query: Object.fromEntries([...url.searchParams].filter(([key]) => key !== GIVEN)),
      headers: Object.fromEntries([...request.headers].filter(([key]) => !UNSAID.has(key.toLowerCase()))),
      body,
      visitor,
      ...(sent ?? {}),
    };
    let answer: unknown;
    try {
      answer = await run(name, found.action, input, true);
    } catch (error) {
      log(`${extension.manifest.displayName} could not answer /_/x/${name}/${found.path}: ${error instanceof Error ? error.message : String(error)}`);
      return say('the extension could not answer\n', 502);
    }
    if (typeof answer === 'string') return say(answer, 200);
    if (sent && (answer === undefined || answer === null)) return new Response(null, { status: 303, headers: { location: back } });
    // A page, drawn in the site's layout, in the visitor's language (ADR 0062 d6).
    const page = answer && typeof answer === 'object' ? (answer as { page?: unknown }).page : undefined;
    if (page && typeof page === 'object' && draw) {
      const asked = (url.searchParams.get('l') ?? '').toLowerCase();
      const drawn = await draw(page as { title: unknown; blocks: unknown }, /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(asked) ? asked : '');
      // Buttons that post back here (ADR 0114 d4): the free times of a day, a booking cancelled.
      const posts = cleanPosts((page as { posts?: unknown }).posts);
      const html = drawn !== null && posts.length ? drawn.replace(/<\/main>/, () => `${postsHtml(`/_/x/${name}/${found.path}${url.search}`, posts)}</main>`) : drawn;
      if (html !== null) return new Response(method === 'GET' && request.method === 'HEAD' ? null : html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    const given = (answer ?? {}) as { status?: unknown; headers?: unknown; body?: unknown };
    const status = Number.isInteger(given.status) && (given.status as number) >= 200 && (given.status as number) <= 599 ? (given.status as number) : 200;
    const asked = given.headers && typeof given.headers === 'object' ? (given.headers as Record<string, unknown>) : {};
    const headers: Record<string, string> = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
    for (const [key, value] of Object.entries(asked)) if (SAID.includes(key.toLowerCase()) && typeof value === 'string' && !/[\r\n]/.test(value)) headers[key.toLowerCase()] = value;
    const text = typeof given.body === 'string' ? given.body : given.body === undefined || given.body === null ? '' : JSON.stringify(given.body);
    headers['content-type'] = routeType(headers['content-type'], typeof given.body === 'string' || text === '' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8');
    // Anything but a page of the site, which the runtime gives the site's rules, is drawn with no script and no origin (CSP sandbox).
    if (!headers['content-type'].toLowerCase().startsWith('text/html')) headers['content-security-policy'] = ROUTE_SANDBOX;
    return new Response(status === 204 || status === 304 ? null : text, { status, headers });
  }

  /** Runs each job that is due (ADR 0041), once across every clock on this database. What failed is said, and tried again at its next time. */
  async function jobs(now = new Date()): Promise<string[]> {
    const ran: Promise<string | null>[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      for (const job of extension.manifest.jobs) {
        if (!(await store.claimJob(extension.manifest.name, job.action, job.everyMinutes, now))) continue;
        ran.push(
          run(extension.manifest.name, job.action, { at: now.toISOString() }).then(
            () => `${extension.manifest.name}.${job.action}`,
            (error: unknown) => {
              log(`${extension.manifest.displayName} could not do "${job.action}": ${error instanceof Error ? error.message : String(error)}`);
              return null;
            },
          ),
        );
      }
    }
    ran.push(...(await queued(now)));
    return (await Promise.all(ran)).filter((x): x is string => x !== null);
  }

  /**
   * Runs the work queued once that is due (ADR 0076 d4.3), each claimed first
   * so that one clock runs it. The action is given `{ input, tries, at }`.
   * What fails waits 2, 4, 8… minutes and is tried again; after LATER_TRIES it
   * is said in the log and dropped. An extension turned off keeps its work
   * for when it is on again.
   */
  async function queued(now: Date): Promise<Promise<string | null>[]> {
    const ran: Promise<string | null>[] = [];
    for (const one of await store.laterDue(now)) {
      const extension = await store.extension(one.extension);
      const action = extension?.manifest.later.includes(one.action) ? extension.manifest.actions.find((a) => a.name === one.action) : undefined;
      if (!extension || !action) {
        // Uninstalled, or a new version that no longer queues it.
        if (extension) log(`${extension.manifest.displayName} no longer has the job "${one.action}"; what was queued for it is dropped`);
        await store.laterRan(one.id, null);
        continue;
      }
      if (!extension.enabled) {
        await store.claimLater(one.id, one.dueAt, new Date(now.getTime() + 60 * 60_000));
        continue;
      }
      // Held while it runs: another clock that looks meanwhile does not run it too.
      if (!(await store.claimLater(one.id, one.dueAt, new Date(now.getTime() + (action.timeoutSeconds + 60) * 1000)))) continue;
      ran.push(
        run(one.extension, one.action, { input: one.input, tries: one.tries, at: now.toISOString() }).then(
          async () => {
            await store.laterRan(one.id, null);
            return `${one.extension}.${one.action}`;
          },
          async (error: unknown) => {
            const tries = one.tries + 1;
            const why = error instanceof Error ? error.message : String(error);
            if (tries >= LATER_TRIES) {
              log(`${extension.manifest.displayName} could not do "${one.action}" after ${tries} tries, and gave it up: ${why}`);
              await store.laterRan(one.id, null);
            } else {
              log(`${extension.manifest.displayName} could not do "${one.action}" (try ${tries} of ${LATER_TRIES}): ${why}`);
              await store.laterRan(one.id, { tries, due: new Date(Date.now() + 2 ** tries * 60_000) });
            }
            return null;
          },
        ),
      );
    }
    return ran;
  }

  /** Tells each extension that listens what happened. What one does with it is its own; a failure is said and goes no further. */
  async function deliver(event: SiteEvent): Promise<void> {
    const told: Promise<unknown>[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      for (const listener of extension.manifest.events.filter((e) => e.on === event.name)) {
        told.push(
          run(extension.manifest.name, listener.action, { event: event.name, ...event.data }).catch((error: unknown) =>
            log(`${extension.manifest.displayName} could not take ${event.name}: ${error instanceof Error ? error.message : String(error)}`),
          ),
        );
      }
    }
    await Promise.all(told);
  }

  /**
   * Asks the extensions that answer a question (ADR 0062 d3) and waits, at
   * most ANSWER_SECONDS, for each. What one does not answer, or answers with
   * what the question does not take, is said and left out: the program then
   * does what it does without it. An answer is a word, or `{ answer, reason }`
   * (ADR 0120 d7): the reason is kept with the extension's name, for the
   * moderator. `none` says nothing and is left out.
   */
  async function ask(question: Question, input: Record<string, unknown>): Promise<CheckAnswer[]> {
    const allowed: readonly string[] = QUESTIONS[question];
    const asked: Promise<CheckAnswer | null>[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      const answering = extension.manifest.answers.find((a) => a.question === question);
      if (!answering) continue;
      const { manifest } = extension;
      asked.push(
        within(run(manifest.name, answering.action, { question, ...input }), ANSWER_SECONDS)
          .then((raw) => {
            const answer = isObject(raw) ? raw.answer : raw;
            if (typeof answer !== 'string' || !allowed.includes(answer)) throw new Error(`"${String(answer).slice(0, 40)}" is not one of ${allowed.join(', ')}`);
            if (answer === 'none') return null;
            const reason = isObject(raw) && typeof raw.reason === 'string' ? raw.reason.replace(/\s+/g, ' ').trim().slice(0, CHECK_REASON_MAX) : '';
            return { answer, by: manifest.displayName, ...(reason ? { reason } : {}) };
          })
          .catch((error: unknown) => {
            log(`${manifest.displayName} did not answer ${question}: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          }),
      );
    }
    return (await Promise.all(asked)).filter((a): a is CheckAnswer => a !== null);
  }

  /**
   * Before a visitor posts a question (ADR 0120 d7): the questions already
   * answered that ask the same, by their ids, as the extensions that answer
   * `conversation.similar` name them, at most SIMILAR_SHOWN, waited for
   * ANSWER_SECONDS. An id that was not given is left out; a late or failing
   * answer is said, and the question is posted as if none were found.
   */
  async function similar(input: { title: string; words: string; language: string; questions: { id: string; title: string; answer: string }[] }): Promise<string[]> {
    if (!input.questions.length) return [];
    const given = new Set(input.questions.map((q) => q.id));
    const found: string[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      const answering = extension.manifest.answers.find((a) => a.question === 'conversation.similar');
      if (!answering) continue;
      const raw = await within(run(extension.manifest.name, answering.action, { question: 'conversation.similar', ...input }), ANSWER_SECONDS).catch((error: unknown) => {
        log(`${extension.manifest.displayName} did not answer conversation.similar: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      const ids = isObject(raw) && Array.isArray(raw.similar) ? raw.similar : [];
      for (const id of ids) if (typeof id === 'string' && given.has(id) && !found.includes(id)) found.push(id);
    }
    return found.slice(0, SIMILAR_SHOWN);
  }

  /**
   * A long conversation's summary (ADR 0120 d7), from the first extension
   * that answers `conversation.summary`, waited for SUMMARY_SECONDS: plain
   * words, at most SUMMARY_MAX. Null when none answers, or none in time.
   */
  async function summarize(input: { title: string; language: string; comments: { name: string; words: string; answer?: boolean }[] }): Promise<{ summary: string; by: string } | null> {
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      const answering = extension.manifest.answers.find((a) => a.question === 'conversation.summary');
      if (!answering) continue;
      const raw = await within(run(extension.manifest.name, answering.action, { question: 'conversation.summary', ...input }), SUMMARY_SECONDS).catch((error: unknown) => {
        log(`${extension.manifest.displayName} did not answer conversation.summary: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      const summary = isObject(raw) && typeof raw.summary === 'string' ? raw.summary.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, SUMMARY_MAX) : '';
      if (summary) return { summary, by: extension.manifest.displayName };
    }
    return null;
  }

  /** The first extension that is on and drafts a site from a description (ADR 0157 d2). */
  const drafting = async () => (await store.extensions()).find((e) => e.enabled && e.manifest.answers.some((a) => a.question === 'site.draft'));
  const drafter = {
    async who(): Promise<string | null> {
      return (await drafting())?.manifest.displayName ?? null;
    },
    /** What it proposes, as it said it: the caller cleans it. Its own error is the owner's to read (no key yet, the model refused). */
    async draft(input: Record<string, unknown>): Promise<unknown> {
      const extension = await drafting();
      const answering = extension?.manifest.answers.find((a) => a.question === 'site.draft');
      if (!extension || !answering) throw new Error('no extension that writes a site from a description is turned on');
      return run(extension.manifest.name, answering.action, { question: 'site.draft', ...input });
    },
  };

  /** Whether an extension that is on answers a question about conversations (ADR 0120 d7): asked before gathering what it is given. */
  async function answers(question: ConversationQuestion): Promise<boolean> {
    return (await store.extensions()).some((e) => e.enabled && e.manifest.answers.some((a) => a.question === question));
  }

  /**
   * The sections of My account the extensions show a signed-in visitor
   * (ADR 0089 d6), in the order they were installed: each asked by the
   * visitor's id and language, waited for at most ACCOUNT_SECONDS. One that
   * fails or is late is said and left out; the page is drawn without it.
   */
  async function accountSections(visitor: string, language: string): Promise<AccountSection[]> {
    const asked: Promise<AccountSection | null>[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled) continue;
      const answering = extension.manifest.answers.find((a) => a.question === 'account.section');
      if (!answering) continue;
      const { manifest } = extension;
      asked.push(
        within(run(manifest.name, answering.action, { question: 'account.section', visitor, language }), ACCOUNT_SECONDS)
          .then((answer) => ({ id: `${manifest.name}/section`, title: extensionWord(manifest, language, answering.title ?? manifest.displayName), ...cleanAccountRows(answer) }))
          .catch((error: unknown) => {
            log(`${manifest.displayName} did not answer account.section: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          }),
      );
    }
    return (await Promise.all(asked)).filter((a): a is AccountSection => a !== null);
  }

  /**
   * What each extension that is on keeps of a visitor, for "download my
   * data" (ADR 0064 d6, ADR 0089 step 6): asked `account.data` by their id,
   * waited for ACCOUNT_DATA_SECONDS, by the extension's name. One that fails,
   * is late or answers more than ACCOUNT_DATA_BYTES is said as such, so the
   * visitor knows something is missing.
   */
  async function accountData(visitor: string): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    await Promise.all(
      (await store.extensions()).map(async (extension) => {
        const answering = extension.enabled ? extension.manifest.answers.find((a) => a.question === 'account.data') : undefined;
        if (!answering) return;
        const { manifest } = extension;
        try {
          const answer = await within(run(manifest.name, answering.action, { question: 'account.data', visitor }), ACCOUNT_DATA_SECONDS);
          const said = JSON.stringify(answer ?? null);
          out[manifest.name] = said.length > ACCOUNT_DATA_BYTES ? { error: 'more than this download holds: ask the site\'s owner' } : JSON.parse(said);
        } catch (error) {
          log(`${manifest.displayName} did not answer account.data: ${error instanceof Error ? error.message : String(error)}`);
          out[manifest.name] = { error: 'it did not answer: ask the site\'s owner' };
        }
      }),
    );
    return out;
  }

  /**
   * The columns the extensions on add to the admin's list of a type that
   * carries one of their traits (ADR 0089 step 4), each asked for the
   * entries shown, waited for at most COLUMN_SECONDS. One that fails or is
   * late is drawn empty.
   */
  async function typeColumns(type: ContentType, slugs: string[], language: string): Promise<TypeColumn[]> {
    const asked: Promise<TypeColumn>[] = [];
    for (const extension of await store.extensions()) {
      if (!extension.enabled || !type.trait) continue;
      const { manifest } = extension;
      const brought = manifest.types.find((x) => traitOf(manifest.name, x.trait) === type.trait);
      for (const column of brought?.columns ?? []) {
        const label = extensionWord(manifest, language, column.label);
        asked.push(
          within(run(manifest.name, column.action, { question: 'type.column', column: column.id, type: type.id, trait: brought?.trait, entries: slugs }), COLUMN_SECONDS)
            .then((answer) => ({ id: `${manifest.name}/${column.id}`, label, values: cleanColumnValues(answer, slugs) }))
            .catch((error: unknown) => {
              log(`${manifest.displayName} did not answer the column ${column.id}: ${error instanceof Error ? error.message : String(error)}`);
              return { id: `${manifest.name}/${column.id}`, label, values: {} };
            }),
        );
      }
    }
    return Promise.all(asked);
  }

  /**
   * What an extension gives the visitor signed in, for a part of an entry
   * (`part:<id>`) or a block (`block:<name>`) that is for the visitor (ADR
   * 0089 d5): asked by the visitor's id and the entry, waited for
   * ACCOUNT_SECONDS. A part has its title; a block's is the owner's, above
   * it. Null when it fails, is late, or the extension is not on.
   */
  async function visitorPart(name: string, what: string, visitor: string, entry: string, language: string): Promise<AccountSection | null> {
    const extension = await store.extension(name);
    if (!extension?.enabled) return null;
    const { manifest } = extension;
    const [kind, id] = what.split(':') as [string, string];
    const part = kind === 'part' ? manifest.types.flatMap((t) => t.parts).find((p) => p.id === id && p.shows === 'visitor') : undefined;
    const block = kind === 'block' ? manifest.blocks.find((b) => b.name === id && b.visitor) : undefined;
    const action = part?.action ?? block?.visitor;
    if (!action) return null;
    const [type = '', slug = ''] = entry.split('/');
    try {
      const answer = await within(run(name, action, { question: 'visitor.part', [kind]: id, visitor, type, entry: slug, language }), ACCOUNT_SECONDS);
      return { id: `${name}/${what}`, title: part ? extensionWord(manifest, language, part.label) : '', ...cleanAccountRows(answer) };
    } catch (error) {
      log(`${manifest.displayName} did not answer ${what}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** What an extension said of a visitor and an entry, kept a minute (ADR 0089 d7). */
  const allowed = new Map<string, { yes: boolean; until: number }>();

  /**
   * Whether an extension lets a signed-in visitor see an entry whose "Who
   * sees it" is its own (ADR 0089 d7): asked `access.check` by the visitor's
   * id and the entry, waited for ACCESS_SECONDS, the answer kept for
   * ACCESS_KEPT_SECONDS. One that fails or is late is a no. An extension
   * turned off or removed no longer decides: the entry is then for those
   * signed in, so nothing a visitor reads is lost with it (d1).
   */
  async function access(name: string, visitor: string, entry: string): Promise<boolean> {
    const extension = await store.extension(name);
    const answering = extension?.enabled ? extension.manifest.answers.find((a) => a.question === 'access.check') : undefined;
    if (!extension || !answering) return true;
    const key = `${name}\n${visitor}\n${entry}`;
    const kept = allowed.get(key);
    if (kept && kept.until > Date.now()) return kept.yes;
    const [type = '', slug = ''] = entry.split('/');
    // Which of its traits the entry's type carries: `lesson`, from `courses/lesson`.
    const mark = (await store.site()).types.find((t) => t.id === type)?.trait ?? '';
    const trait = mark.startsWith(`${name}/`) ? mark.slice(name.length + 1) : '';
    const yes = await within(run(name, answering.action, { question: 'access.check', visitor, type, entry: slug, trait }), ACCESS_SECONDS)
      .then((answer) => answer === true || (isObject(answer) && answer.allowed === true))
      .catch((error: unknown) => {
        log(`${extension.manifest.displayName} did not answer access.check: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      });
    if (allowed.size > 10000) allowed.clear();
    allowed.set(key, { yes, until: Date.now() + ACCESS_KEPT_SECONDS * 1000 });
    return yes;
  }

  /** Runs an action, and gives up waiting after `seconds`. */
  const within = <T>(work: Promise<T>, seconds: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer within ${seconds} seconds`)), seconds * 1000)));
    return Promise.race([work, late]).finally(() => timer && clearTimeout(timer));
  };

  /**
   * A renewal's payment taken by itself (ADR 0112 d3): the extension whose
   * way paid the earlier order is asked `checkout.again`, and only
   * `{ paid: true }` in time is taken as paid. What it says otherwise is in
   * the log, and the buyer is sent the order to pay.
   */
  const chargeAgain = async (way: string, asked: { order: PayAsk['order']; earlier: string }): Promise<boolean> => {
    const [name = '', method = ''] = way.split(':');
    const extension = await store.extension(name);
    const answering = extension?.enabled ? extension.manifest.answers.find((a) => a.question === 'checkout.again') : undefined;
    if (!extension || !answering) return false;
    try {
      const answer = await within(run(name, answering.action, { question: 'checkout.again', method, ...asked }), PAY_SECONDS);
      return isObject(answer) && answer.paid === true;
    } catch (error) {
      log(`${extension.manifest.displayName} could not take the renewal ${asked.order.number} by itself: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  /**
   * What the extensions offer at checkout (ADR 0076 d4.1): the shop asks,
   * and nothing an extension answers is taken without being checked.
   */
  const checkout: ShopProviders = {
    async payments(language) {
      const out: PaymentChoice[] = [];
      for (const extension of await store.extensions()) {
        if (!extension.enabled) continue;
        for (const answer of extension.manifest.answers.filter((a) => a.question === 'checkout.payment'))
          for (const m of answer.methods) out.push({ id: `${extension.manifest.name}:${m.id}`, label: extensionWord(extension.manifest, language, m.label), hint: '' });
      }
      return out;
    },
    /**
     * Where the buyer is sent to pay: the extension answers an address, or
     * `{ redirect }`, over https on a host it declared. It is told the order
     * as `orders` lends it, and the buyer's page of the order to come back to.
     */
    async pay(id, asked) {
      const [name = '', method = ''] = id.split(':');
      const extension = await store.extension(name);
      const answering = extension?.enabled ? extension.manifest.answers.find((a) => a.question === 'checkout.payment' && a.methods.some((m) => m.id === method)) : undefined;
      if (!extension || !answering) throw new Error(`no extension that is on offers "${id}"`);
      try {
        const answer = await within(run(name, answering.action, { question: 'checkout.payment', method, ...asked }), PAY_SECONDS);
        const given = typeof answer === 'string' ? answer : answer && typeof answer === 'object' ? (answer as { redirect?: unknown }).redirect : undefined;
        let url: URL;
        try {
          url = new URL(String(given ?? ''));
        } catch {
          throw new Error('it did not answer where to pay');
        }
        if (url.protocol !== 'https:' || !egressAllows(extension.manifest.egress, url.hostname)) throw new Error(`it sends the buyer to ${url.hostname}, which is not a host it declared, over https`);
        return url.href;
      } catch (error) {
        log(`${extension.manifest.displayName} could not start the payment of order ${asked.order.number}: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    },
    /**
     * The ways to deliver a cart (ADR 0076 d4.1): each extension that answers
     * gives a list of `{ id, name, price }`, `price` in the smallest unit with
     * VAT, and `points` where it is picked up (each `{ id, name, address }`).
     * What one does not answer in time, or answers wrong, is said and left out.
     */
    async deliveries(asked, language) {
      const out: ShippingMethod[] = [];
      for (const extension of await store.extensions()) {
        if (!extension.enabled) continue;
        const answering = extension.manifest.answers.find((a) => a.question === 'checkout.delivery');
        if (!answering) continue;
        const name = extension.manifest.name;
        try {
          const answer = await within(run(name, answering.action, { question: 'checkout.delivery', language, ...asked }), ANSWER_SECONDS);
          if (!Array.isArray(answer)) throw new Error('it did not answer a list');
          out.push(...deliveryWays(name, answer));
        } catch (error) {
          log(`${extension.manifest.displayName} did not answer checkout.delivery: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return out;
    },
  };

  /**
   * Who makes the shop's invoices (ADR 0081 d3): the first extension that is
   * on and answers `invoice.make`. What it answers is checked: a series and a
   * number, a link over https on a host it declared, a PDF that is one.
   */
  const invoicing: Invoicer = {
    async who() {
      for (const extension of await store.extensions())
        if (extension.enabled && extension.manifest.answers.some((a) => a.question === 'invoice.make')) return { name: extension.manifest.name, title: extension.manifest.displayName };
      return null;
    },
    async make(question, order, of) {
      const extension = (await store.extensions()).find((e) => e.enabled && e.manifest.answers.some((a) => a.question === 'invoice.make'));
      if (!extension) throw new Error('no extension that is on makes invoices');
      const answering = extension.manifest.answers.find((a) => a.question === question);
      if (!answering) throw new Error(`${extension.manifest.displayName} does not answer ${question}`);
      const name = extension.manifest.name;
      const answer = await within(run(name, answering.action, { question, order, ...(of ? { invoice: of } : {}) }), INVOICE_SECONDS);
      const given = (answer && typeof answer === 'object' ? answer : {}) as { series?: unknown; number?: unknown; link?: unknown; pdf?: unknown };
      const word = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, 40) : '');
      const number = word(given.number);
      if (!number) throw new Error(`${extension.manifest.displayName} did not answer the invoice's number`);
      let link = '';
      if (typeof given.link === 'string' && given.link) {
        try {
          const url = new URL(given.link);
          if (url.protocol === 'https:' && (egressAllows(extension.manifest.egress, url.hostname) || url.hostname.toLowerCase() === (await ownersHost(extension)))) link = url.href.slice(0, 1000);
        } catch {
          // Not an address: left out.
        }
      }
      const pdf = typeof given.pdf === 'string' && given.pdf.startsWith('JVBER') && given.pdf.length <= (FILE_MAX_BYTES * 4) / 3 + 4 ? given.pdf : '';
      return { extension: name, series: word(given.series), number, link, pdf };
    },
  };

  /**
   * Money given back by the extension whose way paid the order (ADR 0135 d1):
   * asked `checkout.refund` with the order and the sum, and only `{ refunded:
   * true }` in time is taken; its `reference` is kept on the refund.
   */
  const refunding: Refunder = {
    async can(way) {
      const extension = await store.extension(way.split(':')[0] ?? '');
      return Boolean(extension?.enabled && extension.manifest.answers.some((a) => a.question === 'checkout.refund'));
    },
    async refund(way, asked) {
      const [name = '', method = ''] = way.split(':');
      const extension = await store.extension(name);
      const answering = extension?.enabled ? extension.manifest.answers.find((a) => a.question === 'checkout.refund') : undefined;
      if (!extension || !answering) throw new Error('the extension that took this payment is off or gives nothing back');
      const answer = await within(run(name, answering.action, { question: 'checkout.refund', method, ...asked }), PAY_SECONDS);
      if (!isObject(answer) || answer.refunded !== true) {
        const said = isObject(answer) && typeof answer.error === 'string' ? answer.error : 'it did not say the money was given back';
        throw new Error(`${extension.manifest.displayName}: ${said.replace(/\s+/g, ' ').slice(0, 200)}`);
      }
      return typeof answer.reference === 'string' || typeof answer.reference === 'number' ? String(answer.reference).replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    },
  };

  /**
   * Text messages (ADR 0153 d2): sent by the first extension that is on and
   * answers `sms.send`, as a payment goes through the extension that takes it.
   * The text is cleaned and cut here, whoever asks; an answer other than
   * `{ sent: true }` in time is written to the site's log and said to the
   * caller. The extension that sends keeps its own count and tries again.
   */
  const texting: Texting = {
    async who() {
      const extension = (await store.extensions()).find((e) => e.enabled && e.manifest.answers.some((a) => a.question === 'sms.send'));
      return extension ? { name: extension.manifest.name, title: extension.manifest.displayName } : null;
    },
    async send(asked) {
      const extension = (await store.extensions()).find((e) => e.enabled && e.manifest.answers.some((a) => a.question === 'sms.send'));
      const answering = extension?.manifest.answers.find((a) => a.question === 'sms.send');
      if (!extension || !answering) throw new Error('no extension that is on sends text messages');
      const text = asked.text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SMS_MAX);
      if (!text) throw new Error('a text message has words');
      const to = asked.to === 'owner' ? 'owner' : asked.to;
      const what = /^[a-z][a-z0-9.-]{0,60}$/.test(asked.what) ? asked.what : 'message';
      try {
        const answer = await within(run(extension.manifest.name, answering.action, { question: 'sms.send', to, text, what, language: asked.language, from: asked.from }), SMS_SECONDS);
        if (isObject(answer) && answer.sent === true) return;
        const said = isObject(answer) && typeof answer.error === 'string' ? answer.error : 'it did not say the message was sent';
        throw new Error(said.replace(/\s+/g, ' ').slice(0, 200));
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        log(`${extension.manifest.displayName} did not send a text message (${what}, from ${asked.from}): ${why}`);
        throw new Error(`${extension.manifest.displayName}: ${why}`);
      }
    },
  };

  /** Which events an extension that is on listens to, asked at most once in LISTENING_MS. */
  let listening: { at: number; names: Promise<Set<string>> } | null = null;
  async function listens(event: ExtensionEventName): Promise<boolean> {
    if (!listening || Date.now() - listening.at >= LISTENING_MS) {
      const names = store
        .extensions()
        .then((all) => new Set(all.filter((e) => e.enabled).flatMap((e) => e.manifest.events.map((l) => l.on as string))))
        .catch(() => new Set<string>());
      listening = { at: Date.now(), names };
    }
    return (await listening.names).has(event);
  }

  return {
    offer,
    install,
    run,
    route,
    jobs,
    deliver,
    listens,
    ask,
    similar,
    summarize,
    drafter,
    answers,
    accountSections,
    accountData,
    typeColumns,
    access,
    visitorPart,
    checkout,
    invoicing,
    refunding,
    texting,
    /** What visitor accounts lend extensions (ADR 0064 d7), from the runtime that serves them. */
    lend(given: AccountsLent): void {
      accounts = given;
    },
    /** From now on, what happens in the site is told to the extensions that listen. Returns how to stop. */
    listen(): () => void {
      return store.onEvent((event) => void deliver(event));
    },
    /**
     * Turns an extension on or off; off, its process stops. Turned on, the
     * types it brings that the site lacks are made first, under the names the
     * owner gave them (ADR 0089 d1); a name not given is the one it proposes,
     * in the site's language.
     */
    async enable(name: string, enabled: boolean, names: Record<string, TypeNames | undefined> = {}): Promise<void> {
      const installed = await store.extension(name);
      // One that does not work with this version stays off until a version that does is installed (ADR 0096 d4).
      if (enabled && installed?.outside) throw new Error(`${installed.manifest.displayName}: ${installed.outside}`);
      if (enabled && installed?.manifest.types.length) {
        const site = await store.site();
        // An address a page has is not a type's (ADR 0010).
        const taken = new Set((await store.pages()).map((p) => p.slug));
        const made = typesToMake(installed.manifest, site.types, names, (word) => extensionWord(installed.manifest, site.language, word), (path) => taken.has(path));
        if (made.length) await store.setSite({ ...site, types: [...site.types, ...made] });
        // A type it guards starts as its own in "Who sees it" (ADR 0089 d7): the lessons, for those enrolled.
        if (installed.manifest.answers.some((a) => a.question === 'access.check'))
          for (const type of made) if (installed.manifest.types.find((t) => traitOf(name, t.trait) === type.trait)?.guarded) await store.setAudience('type', type.id, { who: 'extension', extension: name });
        // Its ready-made page (ADR 0090 d5): the parts and its blocks in order, the owner's to change in Templates.
        for (const type of made) {
          const page = installed.manifest.types.find((t) => traitOf(name, t.trait) === type.trait)?.page ?? [];
          if (!page.length) continue;
          await store.setTemplate(
            type.id,
            page.map((item) =>
              item.startsWith('block:') ? { id: newId(), type: 'extension', content: { block: `${name}/${item.slice(6)}`, title: '', intro: '' } } : { id: newId(), type: 'entry', content: { part: item } },
            ),
          );
          await store.publishTemplate(type.id);
        }
      }
      await store.enableExtension(name, enabled);
      listening = null;
      if (!enabled) stop(name);
      // Turned on again by the owner: what stopped it is forgotten, and its crashes are counted afresh (ADR 0110 d2).
      if (enabled) {
        crashes.delete(name);
        await store.setExtensionStopped(name, null);
      }
    },
    async uninstall(name: string): Promise<void> {
      stop(name);
      listening = null;
      await store.uninstallExtension(name);
      crashes.delete(name);
      await store.setExtensionStopped(name, null);
      // The owner's words for its messages go with it, as what it kept does.
      const templates = normalizeTemplates(await store.mailTemplates());
      const left = withoutExtension(templates, name);
      if (JSON.stringify(left) !== JSON.stringify(templates)) await store.setMailTemplates(left);
    },
    /** Stops every extension's process. */
    close(): void {
      for (const name of [...running.keys()]) stop(name);
    },
  };
}

export type ExtensionHostApi = ReturnType<typeof extensionHost>;

/** At most this many items in one batch (ADR 0062 d2); more are told in more batches. */
export const BATCH_MAX = 1000;
/** What waits while a listener is still taking the last batch; beyond it, the rest is dropped and said. */
export const WAITING_MAX = 10_000;
/** How often what was gathered is told. */
export const BATCH_MS = 5_000;

/**
 * Tells the events that come with every visit in batches (ADR 0062 d2): a
 * visit does not wake an extension. Each of the site's processes gathers its
 * own; one batch of an event is told at a time, and what comes meanwhile waits.
 */
export function batches(host: Pick<ExtensionHostApi, 'deliver' | 'listens'>, options: { everyMs?: number; log?: (line: string) => void } = {}) {
  const log = options.log ?? ((line: string) => console.error(line));
  const gathered = new Map<ExtensionEventName, Record<string, unknown>[]>();
  const dropped = new Map<ExtensionEventName, number>();
  const telling = new Map<ExtensionEventName, Promise<void>>();

  async function tell(event: ExtensionEventName): Promise<void> {
    const items = gathered.get(event) ?? [];
    if (!items.length || telling.has(event)) return;
    gathered.set(event, []);
    const lost = dropped.get(event) ?? 0;
    dropped.delete(event);
    if (lost) log(`${lost} of ${event} were not told: the extensions that listen did not keep up`);
    const told = (async () => {
      for (let at = 0; at < items.length; at += BATCH_MAX) await host.deliver({ name: event, data: { items: items.slice(at, at + BATCH_MAX) } });
    })()
      .catch((error: unknown) => log(`${event} could not be told: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => telling.delete(event));
    telling.set(event, told);
    await told;
  }

  const flush = async (): Promise<void> => {
    await Promise.all([...gathered.keys()].map((event) => tell(event)));
  };
  const timer = setInterval(() => void flush(), options.everyMs ?? BATCH_MS);
  (timer as { unref?: () => void }).unref?.();

  return {
    /** Whether an extension that is on listens: while none does, nothing is worked out for it. */
    listens: (event: ExtensionEventName) => host.listens(event),
    /** Gathers one item, to be told with the next batch. */
    add(event: ExtensionEventName, item: Record<string, unknown>): void {
      const items = gathered.get(event) ?? [];
      if (items.length >= WAITING_MAX) {
        dropped.set(event, (dropped.get(event) ?? 0) + 1);
        return;
      }
      items.push(item);
      gathered.set(event, items);
    },
    flush,
    /** Tells what is left, then gathers no more by itself. */
    async stop(): Promise<void> {
      clearInterval(timer);
      await Promise.all([...telling.values()]);
      await flush();
    },
  };
}

export type Batches = ReturnType<typeof batches>;

/**
 * The published pages and entries, newest first (ADR 0062 d4): each with its
 * address, title, description, language, type and date. A page behind a
 * password or for members is not one of them; nor is anything in draft.
 */
export async function publishedFor(store: Store): Promise<{ address: string; title: string; description: string; language: string; type: string; date: string }[]> {
  const site = await store.site();
  const locked = new Set(await store.lockedPages());
  // Nor an entry behind a password (ADR 0152 d2).
  const lockedEntries = new Set(await store.lockedEntries());
  // Nor is what is only for members (ADR 0064 d4).
  const audiences = await store.audiences();
  const times = await store.publishedTimes();
  const out: { address: string; title: string; description: string; language: string; type: string; date: string }[] = [];
  for (const page of await store.published()) {
    if (locked.has(page.of) || locked.has(page.slug) || audiences.pages[page.of]) continue;
    out.push({ address: pagePath(page.slug), title: page.title, description: page.description, language: page.language, type: 'page', date: (times.pages[page.of] ?? '').slice(0, 10) });
  }
  for (const type of contentTypes(site)) {
    if (audiences.types[type.id]) continue;
    for (const entry of await store.publishedEntries(type.id)) {
      if (audiences.entries[`${type.id}/${entry.slug}`] || lockedEntries.has(`${type.id}/${entry.slug}`)) continue;
      for (const language of [site.language, ...site.languages.filter((l) => l !== site.language)]) {
        const shown = language === site.language ? entry : entryIn(site, type, entry, language);
        if (!shown) continue;
        out.push({ address: entryPath(typeIn(site, type, language), shown.slug), title: shown.title, description: shown.description, language, type: type.id, date: entry.date });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.address.localeCompare(b.address));
}

/**
 * A block as visitors see it, by its id, wherever it is published: a page,
 * an entry, a type's page, a section (ADR 0089 step 6, a Test marked from
 * what the author wrote). Null when it is on nothing published.
 */
export async function publishedBlock(store: Store, id: string): Promise<Block | null> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  const find = (blocks: Block[]): Block | null => {
    for (const block of blocks) {
      if (block.id === id) return block;
      const inner = block.children ? find(block.children) : null;
      if (inner) return inner;
    }
    return null;
  };
  for (const page of await store.published()) {
    const found = find(page.blocks);
    if (found) return found;
  }
  for (const type of contentTypes(await store.site())) {
    const found = find((await store.publishedTemplate(type.id)) ?? []);
    if (found) return found;
    for (const entry of await store.publishedEntries(type.id)) {
      const inEntry = find(entry.blocks);
      if (inEntry) return inEntry;
    }
  }
  for (const section of await store.publishedSections()) {
    const found = find(section.blocks);
    if (found) return found;
  }
  return null;
}

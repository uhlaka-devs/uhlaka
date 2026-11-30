/**
 * Deploy as static site (ADR 0086): the published site sent from the admin to
 * a host that only serves files, with one button or by itself after each
 * publish, and only what changed.
 *
 * The site is built as the export builds it (ADR 0044 d3, ADR 0057 d4), each
 * file is hashed, and what was sent last is remembered for that host:
 * address → hash. The next upload sends the files that are new or changed and
 * removes the ones that are gone; "3 changes not uploaded" is the same
 * comparison, made without sending anything.
 *
 * Hosts: a folder on this computer and Netlify here, Cloudflare Pages and
 * GitHub Pages in hosts.ts, SFTP, FTPS and FTP in remote.ts (d5).
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { exportedFiles } from './export.ts';
import type { Store, User } from './store.ts';
import { HIDDEN } from './backup.ts';
import { cloudflareHost, GITHUB_BRANCH, githubHost, type HostSite } from './hosts.ts';
import { isUntrusted, REMOTE_PROTOCOLS, remoteHost, type RemoteProtocol } from './remote.ts';

/** The hosts that can be chosen now. */
export const HOST_KINDS = ['netlify', 'cloudflare', 'github', 'ftp', 'folder'] as const;
export type HostKind = (typeof HOST_KINDS)[number];

/** The host, as set in Deploy as static site (d3). */
export interface HostSettings {
  kind: HostKind;
  /** A folder: where on this computer; an account on a server: the site's folder there, the login's own when empty. */
  folder: string;
  /** The host's key (Netlify, Cloudflare, GitHub), or the password or private key of an account on a server; shown back as `***`. */
  token: string;
  /** An account on a server: how Uhlaka speaks to it, the server, its port (0: the protocol's own), the user. */
  protocol: RemoteProtocol | '';
  server: string;
  port: number;
  user: string;
  /** The fingerprint of the server's SSH key, or of an FTPS certificate the owner chose to trust. */
  pin: string;
  /**
   * The site chosen, its name, and the host's own address for it: a Netlify
   * site's id, a Cloudflare account and project (`account/project`), a GitHub
   * repository (`owner/name`).
   */
  siteId: string;
  siteName: string;
  address: string;
  /** The name on the button for a host Uhlaka does not name itself (d1); a folder's own name when empty. */
  label: string;
  /** GitHub: the branch GitHub Pages serves, `gh-pages` when none is given. */
  branch: string;
}

/** How visitors reach the site (d2), the host, and whether each publish is uploaded by itself (d4). */
export interface UploadSettings {
  reach: 'served' | 'files';
  host: HostSettings | null;
  auto: boolean;
}

export const DEFAULT_UPLOAD_SETTINGS: UploadSettings = { reach: 'served', host: null, auto: true };

/** What was sent to a host, address by address. */
export interface SentList {
  /** Which host it is for: another host starts from nothing. */
  host: string;
  /** The site's version when it was built (ADR 0044): a change after it is a change not uploaded. */
  version: string;
  files: Record<string, string>;
}

/** Which step an upload stopped at, and why, in a word the admin says in its own language. */
export type UploadProblem = 'check' | 'key' | 'site' | 'folder' | 'host' | 'network' | 'other';

/** One upload, as the history keeps it (d4). */
export interface UploadRecord {
  at: string;
  /** Who pressed the button; empty when it went by itself after a publish. */
  by: string;
  host: string;
  files: number;
  changed: number;
  removed: number;
  ok: boolean;
  problem: UploadProblem | '';
  error: string;
  /** Where visitors find the site now. */
  address: string;
}

/** What is happening now, for the panel that says it in words. */
export interface UploadProgress {
  /** Checking the site (a link that leads nowhere stops it), counting what changed, sending it, making it live. */
  step: 'checking' | 'preparing' | 'sending' | 'finishing';
  files: number;
  changed: number;
  removed: number;
  sent: number;
}

/** What the top bar is told (d4): where the site stands. */
export interface UploadStatus {
  reach: 'served' | 'files';
  /** The host's kind and the name on its button; null while none is set. */
  host: { kind: HostKind; name: string } | null;
  auto: boolean;
  /** Changes not uploaded: files new or changed, and files gone. Null when the site cannot be built now. */
  pending: { changed: number; removed: number } | null;
  /** Why it cannot be built, when it cannot. */
  blocked: string;
  last: UploadRecord | null;
  running: UploadProgress | null;
  /** When an upload by itself is waiting to go, in milliseconds since 1970. */
  queued: number | null;
}

/** The settings and the history, for the owner's screen. */
export interface UploadShown {
  settings: UploadSettings;
  status: UploadStatus;
  history: UploadRecord[];
}

/** How long Uhlaka waits after a publish before it uploads: five quick publishings go as one (d4). */
export const UPLOAD_DELAY_MS = 30_000;
/** How many uploads the history keeps. */
export const HISTORY_KEPT = 20;
/** The file a folder (and, later, an FTP account) keeps of what is in it, so a second computer knows (d5). */
export const SENT_FILE = '.uhlaka-upload.json';
/** Netlify's API; UHLAKA_NETLIFY_API puts a stand-in in its place, for the tests in a browser. */
const netlifyBase = (): string => process.env.UHLAKA_NETLIFY_API || 'https://api.netlify.com/api/v1';

const text = (value: unknown, max = 500): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Settings as they are kept: anything missing or wrong is the default. */
export function normalizeUploadSettings(input: unknown): UploadSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const h = (raw.host && typeof raw.host === 'object' ? raw.host : null) as Record<string, unknown> | null;
  const kind = HOST_KINDS.find((k) => k === h?.kind);
  const host: HostSettings | null =
    h && kind
      ? {
          kind,
          folder: kind === 'folder' ? text(h.folder, 1000) : kind === 'ftp' ? text(h.folder, 500).replace(/\\/g, '/').replace(/[\r\n\0]/g, '') : '',
          // A private key is long, and keeps its lines; a password or a token does not.
          token: kind === 'ftp' ? (typeof h.token === 'string' ? h.token.replace(/\r\n?/g, '\n').trim().slice(0, 16_000) : '') : kind !== 'folder' ? text(h.token, 300) : '',
          protocol: kind === 'ftp' ? (REMOTE_PROTOCOLS.find((p) => p === h.protocol) ?? 'sftp') : '',
          // A name, an IPv4 or an IPv6 address: nothing a command could be hidden in.
          server: kind === 'ftp' ? text(h.server, 253).replace(/^[a-z]+:\/\//i, '').replace(/[^a-zA-Z0-9.:_-]/g, '') : '',
          port: kind === 'ftp' && Number.isInteger(h.port) && (h.port as number) > 0 && (h.port as number) < 65536 ? (h.port as number) : 0,
          user: kind === 'ftp' ? text(h.user, 200).replace(/[\r\n\0]/g, '') : '',
          pin: kind === 'ftp' && typeof h.pin === 'string' && /^SHA256:[A-Za-z0-9+/]{43}$/.test(h.pin) ? h.pin : '',
          // An id goes into the host's addresses: only what such an id holds, and one slash for an account or an owner.
          siteId:
            kind === 'folder' || kind === 'ftp'
              ? ''
              : text(h.siteId, 200)
                  .split('/')
                  .map((part) => part.replace(/[^a-zA-Z0-9_.-]/g, ''))
                  .filter((part) => part && !/^\.+$/.test(part))
                  .slice(0, 2)
                  .join('/'),
          siteName: kind !== 'folder' && kind !== 'ftp' ? text(h.siteName, 100) : '',
          address: /^https?:\/\/[^\s"<>]+$/.test(text(h.address)) ? text(h.address).replace(/\/+$/, '') : '',
          label: text(h.label, 60),
          branch: kind === 'github' ? text(h.branch, 100).replace(/[^a-zA-Z0-9_./-]/g, '').replace(/\.\.+/g, '.').replace(/^[/.]+|\/+$/g, '') : '',
        }
      : null;
  return { reach: raw.reach === 'files' ? 'files' : 'served', host, auto: raw.auto === undefined ? true : raw.auto === true };
}

/** The settings as the admin is shown them: the key left out. */
export const shownUploadSettings = (settings: UploadSettings): UploadSettings =>
  settings.host ? { ...settings, host: { ...settings.host, token: settings.host.token ? HIDDEN : '' } } : settings;

/** The last part of a folder's path, for the button when the owner named it nothing. */
const folderName = (folder: string): string => folder.split(/[\\/]+/).filter(Boolean).pop() ?? folder;

/** The name on the button (d1): the host's own, or the one the owner gave, or the folder's. */
export function hostName(host: HostSettings): string {
  if (host.kind === 'netlify') return 'Netlify';
  if (host.kind === 'cloudflare') return 'Cloudflare Pages';
  if (host.kind === 'github') return 'GitHub Pages';
  if (host.kind === 'ftp') return host.label || host.server || 'FTP';
  return host.label || folderName(host.folder) || 'folder';
}

/** Which host a list of what was sent belongs to: the same site on another host starts again. */
const hostKey = (host: HostSettings): string =>
  host.kind === 'folder'
    ? `folder:${resolve(host.folder)}`
    : host.kind === 'github'
      ? `github:${host.siteId}@${host.branch || GITHUB_BRANCH}`
      : host.kind === 'ftp'
        ? `ftp:${host.user}@${host.server}:${host.port}/${host.folder}`
        : `${host.kind}:${host.siteId}`;

/** A file's hash, as Netlify asks for it: SHA-1, in hex. */
export const hashOf = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha1').update(bytes).digest('hex');

const bytesOf = (contents: string | Uint8Array): Uint8Array => (typeof contents === 'string' ? new TextEncoder().encode(contents) : contents);

/** What an upload sends: every file with its hash, those new or changed in the order they go, and those gone. */
export interface UploadPlan {
  files: Map<string, Uint8Array>;
  hashes: Record<string, string>;
  changed: string[];
  removed: string[];
}

/**
 * The comparison (d5). New and changed files go first and the pages last, so
 * that a visitor in the middle of it does not meet a link to a file not yet
 * there; the ones gone are removed after.
 */
export function planUpload(built: Map<string, string | Uint8Array>, before: Record<string, string>, hash: (bytes: Uint8Array) => string = hashOf): UploadPlan {
  const files = new Map<string, Uint8Array>();
  const hashes: Record<string, string> = {};
  for (const [path, contents] of built) {
    const bytes = bytesOf(contents);
    files.set(path, bytes);
    hashes[path] = hash(bytes);
  }
  const page = (path: string): number => (path.endsWith('.html') ? 1 : 0);
  const changed = Object.keys(hashes)
    .filter((path) => before[path] !== hashes[path])
    .sort((a, b) => page(a) - page(b) || a.localeCompare(b));
  const removed = Object.keys(before)
    .filter((path) => !(path in hashes))
    .sort();
  return { files, hashes, changed, removed };
}

/** A failure that says at which step and why. */
export class UploadError extends Error {
  constructor(
    readonly problem: UploadProblem,
    message: string,
  ) {
    super(message);
  }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A host: whether it takes the key, what it has, and how the files reach it. */
export interface Host {
  /** Whether it takes what is sent; says whose account, or where, when it does. */
  test(): Promise<string>;
  /** What the host says it holds, when it keeps the list itself (a folder does); null otherwise. */
  holds(): Promise<Record<string, string> | null>;
  send(plan: UploadPlan, progress: (sent: number) => void): Promise<{ address: string }>;
  /** How it names a file's contents, when not by SHA-1 of the bytes (GitHub: git's own id). */
  hash?: (bytes: Uint8Array) => string;
  /** Files of its own beside the site's, such as GitHub's `.nojekyll` and the domain it serves. */
  extras?: (site: { url: string }) => Map<string, string>;
  /** The sites, projects or repositories the key reaches (d3, step 3), and a new one named after the site. */
  sites?: () => Promise<HostSite[]>;
  create?: (name: string) => Promise<HostSite>;
  /** The fingerprint of the server's key that the last test met, for the owner to keep (SFTP). */
  pinned?: () => string;
  /** Its list is far away (on a server): the count of changes uses the one kept here, and only an upload reads the server's. */
  far?: boolean;
}

/** Inside the folder, never above it: an address that climbs out is refused. */
function inside(folder: string, path: string): string {
  const target = resolve(folder, path);
  const from = relative(folder, target);
  if (from === '' || from.startsWith('..') || isAbsolute(from) || from.split(sep).includes('..')) throw new UploadError('folder', `${path} is not inside the folder`);
  return target;
}

/** A folder on this computer (d3): a synced folder, a USB stick, a web server's folder. */
export function folderHost(settings: HostSettings): Host {
  const folder = resolve(settings.folder);
  const list = join(folder, SENT_FILE);
  return {
    test: async () => {
      if (!settings.folder || !isAbsolute(settings.folder)) throw new UploadError('folder', 'give the whole path of the folder, from the start of the disk');
      await mkdir(folder, { recursive: true }).catch((error: unknown) => {
        throw new UploadError('folder', `the folder cannot be made: ${error instanceof Error ? error.message : String(error)}`);
      });
      const probe = join(folder, '.uhlaka-test');
      try {
        await Bun.write(probe, 'uhlaka checks that it may write here; this file is deleted at once.');
        await rm(probe, { force: true });
      } catch (error) {
        throw new UploadError('folder', `Uhlaka may not write in the folder: ${error instanceof Error ? error.message : String(error)}`);
      }
      return folder;
    },
    holds: async () => {
      if (!existsSync(list)) return null;
      const kept = (await Bun.file(list).json().catch(() => null)) as { files?: unknown } | null;
      const files = kept?.files && typeof kept.files === 'object' ? (kept.files as Record<string, unknown>) : {};
      return Object.fromEntries(Object.entries(files).filter((e): e is [string, string] => typeof e[1] === 'string'));
    },
    send: async (plan, progress) => {
      await mkdir(folder, { recursive: true });
      let sent = 0;
      for (const path of plan.changed) {
        const target = inside(folder, path);
        await mkdir(dirname(target), { recursive: true });
        // Written beside it, then put in its place: a visitor never reads half a file.
        await Bun.write(`${target}.uhlaka-part`, plan.files.get(path) as Uint8Array);
        await rename(`${target}.uhlaka-part`, target);
        progress(++sent);
      }
      for (const path of plan.removed) {
        const target = inside(folder, path);
        await rm(target, { force: true });
        // A folder left empty by it goes too, up to the folder itself.
        for (let at = dirname(target); at !== folder && at.startsWith(folder); at = dirname(at)) {
          if ((await readdir(at).catch(() => ['?'])).length > 0) break;
          await rmdir(at).catch(() => {});
        }
      }
      await Bun.write(list, JSON.stringify({ made: 'by Uhlaka: what it put in this folder, so that the next upload sends only what changed', files: plan.hashes }));
      return { address: folder };
    },
  };
}

/** What Netlify answers about a site. */
interface NetlifySite {
  id: string;
  name: string;
  ssl_url?: string;
  url?: string;
}

/** Netlify's own words when it refuses, or its status. */
async function netlifyError(response: Response, what: string): Promise<UploadError> {
  const said = await response.text().catch(() => '');
  let message = '';
  try {
    message = String((JSON.parse(said) as { message?: unknown; errors?: unknown }).message ?? '');
  } catch {
    message = said.slice(0, 200);
  }
  const detail = `${what}: ${response.status}${message ? ` ${message}` : ''}`;
  if (response.status === 401 || response.status === 403) return new UploadError('key', detail);
  if (response.status === 404) return new UploadError('site', detail);
  return new UploadError('host', detail);
}

/** Netlify's API, with the personal access token. */
export function netlifyApi(token: string, fetcher: Fetch = fetch) {
  const call = async (method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<Response> => {
    try {
      return await fetcher(`${netlifyBase()}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(raw ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(raw ? { body: raw as BodyInit } : body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(raw ? 120_000 : 30_000),
      });
    } catch (error) {
      throw new UploadError('network', `Netlify could not be reached: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const asked = async <T>(method: string, path: string, what: string, body?: unknown): Promise<T> => {
    const response = await call(method, path, body);
    if (!response.ok) throw await netlifyError(response, what);
    return (await response.json()) as T;
  };
  const site = (s: NetlifySite) => ({ id: String(s.id), name: String(s.name), address: String(s.ssl_url || s.url || '').replace(/\/+$/, '') });
  return {
    /** Whether the token works. */
    user: () => asked<{ email?: string; full_name?: string; slug?: string }>('GET', '/user', 'Netlify refused the key'),
    /** The sites the token reaches, for the owner to choose from (d3). */
    sites: async () => (await asked<NetlifySite[]>('GET', '/sites?filter=all&per_page=100', 'Netlify did not list the sites')).map(site),
    /** A new site, named after Uhlaka's; Netlify adds to a name already taken. */
    create: async (name: string) => {
      const slug = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'uhlaka-site';
      const response = await call('POST', '/sites', { name: slug });
      if (response.status === 422) return site(await asked<NetlifySite>('POST', '/sites', 'Netlify did not make the site', { name: `${slug}-${crypto.randomUUID().slice(0, 6)}` }));
      if (!response.ok) throw await netlifyError(response, 'Netlify did not make the site');
      return site((await response.json()) as NetlifySite);
    },
    call,
    asked,
  };
}

/** How long Uhlaka waits for Netlify to make a deploy live once every file is there. */
const NETLIFY_READY_MS = 120_000;

/**
 * Netlify (d5): every file's hash goes with the new deploy, Netlify answers
 * with the ones it lacks, and only those are sent, even from a computer that
 * never sent this site before. The deploy replaces the old one when all of it
 * is there: visitors never see half a site.
 */
export function netlifyHost(settings: HostSettings, fetcher: Fetch = fetch, wait = (ms: number) => Bun.sleep(ms)): Host {
  const api = netlifyApi(settings.token, fetcher);
  return {
    test: async () => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      const user = await api.user();
      if (settings.siteId) await api.asked('GET', `/sites/${settings.siteId}`, 'Netlify has no such site for this key');
      return String(user.full_name || user.slug || user.email || '');
    },
    holds: async () => null,
    sites: () => api.sites(),
    create: (name) => api.create(name),
    send: async (plan, progress) => {
      if (!settings.token) throw new UploadError('key', 'give the key first');
      if (!settings.siteId) throw new UploadError('site', 'choose the Netlify site first');
      const files = Object.fromEntries(Object.entries(plan.hashes).map(([path, hash]) => [`/${path}`, hash]));
      const deploy = await api.asked<{ id: string; required?: string[] }>('POST', `/sites/${settings.siteId}/deploys`, 'Netlify did not start the upload', { files });
      const required = new Set(deploy.required ?? []);
      // One file for each hash Netlify lacks: the same bytes at two addresses go once.
      const going = new Map<string, string>();
      for (const [path, hash] of Object.entries(plan.hashes)) if (required.has(hash) && !going.has(hash)) going.set(hash, path);
      const order = [...going.values()].sort((a, b) => plan.changed.indexOf(a) - plan.changed.indexOf(b));
      let sent = 0;
      for (const path of order) {
        const address = path.split('/').map(encodeURIComponent).join('/');
        const response = await api.call('PUT', `/deploys/${deploy.id}/files/${address}`, undefined, plan.files.get(path));
        if (!response.ok) throw await netlifyError(response, `Netlify did not take ${path}`);
        progress(++sent);
      }
      // Live once Netlify has made it so; until then the old deploy is what visitors see.
      const until = Date.now() + NETLIFY_READY_MS;
      for (;;) {
        const now = await api.asked<{ state?: string; error_message?: string; ssl_url?: string; url?: string }>('GET', `/deploys/${deploy.id}`, 'Netlify did not say how the upload went');
        if (now.state === 'ready') return { address: String(now.ssl_url || now.url || settings.address).replace(/\/+$/, '') };
        if (now.state === 'error') throw new UploadError('host', `Netlify did not publish the upload: ${now.error_message ?? 'no reason given'}`);
        if (Date.now() > until) throw new UploadError('host', 'Netlify took the files but did not publish them in two minutes; it may still, see the site on Netlify');
        await wait(1000);
      }
    },
  };
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const problemOf = (error: unknown): UploadProblem => (error instanceof UploadError ? error.problem : 'other');

/**
 * The site's uploads, for the editor: the admin calls `api`, the command line
 * `upload`, publishing wakes `listen`'s wait, and the clock's `tick` finds a
 * change another process made.
 */
export function uploads(
  store: Store,
  options: {
    fetch?: Fetch;
    /** A host of its own in place of the real one, for a test. */
    host?: (settings: HostSettings) => Host;
    /** Takes an upload for this process, where several share one site (ADR 0044 d4). */
    claim?: (key: string, ms: number) => Promise<boolean>;
    delayMs?: number;
    log?: (line: string) => void;
  } = {},
) {
  const fetcher = options.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const hostFor =
    options.host ??
    ((settings: HostSettings): Host =>
      settings.kind === 'netlify' ? netlifyHost(settings, fetcher) : settings.kind === 'cloudflare' ? cloudflareHost(settings, fetcher) : settings.kind === 'github' ? githubHost(settings, fetcher) : settings.kind === 'ftp' ? remoteHost(settings) : folderHost(settings));
  /** The site as the host gets it: the export's files, and the host's own beside them. */
  const builtFor = async (host: Host): Promise<Map<string, string | Uint8Array>> => {
    const built = await exportedFiles(store);
    for (const [path, contents] of host.extras?.({ url: (await store.site()).url ?? '' }) ?? []) built.set(path, contents);
    return built;
  };
  const log = options.log ?? ((line: string) => console.log(line));
  const delay = options.delayMs ?? UPLOAD_DELAY_MS;
  let running: Promise<UploadRecord> | null = null;
  let progress: UploadProgress | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queued: number | null = null;
  /** The version whose upload by itself was cancelled: nothing goes by itself until the site changes again. */
  let held = '';
  /** The comparison, kept for the version of the site and of the list it was made for. */
  let counted: { key: string; pending: UploadStatus['pending']; blocked: string } | null = null;

  const settings = async (): Promise<UploadSettings> => normalizeUploadSettings(await store.uploadSettings());
  const sentList = async (): Promise<SentList | null> => {
    const raw = (await store.uploadSent()) as SentList | null;
    return raw && typeof raw === 'object' && raw.files && typeof raw.files === 'object' ? raw : null;
  };
  const history = async (): Promise<UploadRecord[]> => {
    const raw = await store.uploadHistory();
    return Array.isArray(raw) ? (raw as UploadRecord[]) : [];
  };
  /** What the host holds, as far as this site knows: the host's own list, or the one kept here for it. */
  const before = async (host: HostSettings, near = false): Promise<Record<string, string>> => {
    const at = hostFor(host);
    const held = near && at.far ? null : await at.holds().catch(() => null);
    if (held) return held;
    const sent = await sentList();
    return sent && sent.host === hostKey(host) ? sent.files : {};
  };

  /** How many changes are not uploaded (d4), made again only when the site or the list changed. */
  async function pending(set: UploadSettings): Promise<{ pending: UploadStatus['pending']; blocked: string }> {
    if (set.reach !== 'files' || !set.host) return { pending: null, blocked: '' };
    const sent = await sentList();
    const key = `${hostKey(set.host)}\n${await store.siteVersion()}\n${sent?.host ?? ''}\n${sent?.version ?? ''}`;
    if (counted?.key === key) return counted;
    let result: { pending: UploadStatus['pending']; blocked: string };
    try {
      const host = hostFor(set.host);
      const plan = planUpload(await builtFor(host), await before(set.host, true), host.hash);
      result = { pending: { changed: plan.changed.length, removed: plan.removed.length }, blocked: '' };
    } catch (error) {
      result = { pending: null, blocked: message(error) };
    }
    counted = { key, ...result };
    return result;
  }

  async function status(): Promise<UploadStatus> {
    const set = await settings();
    const { pending: waiting, blocked } = await pending(set);
    return {
      reach: set.reach,
      host: set.host ? { kind: set.host.kind, name: hostName(set.host) } : null,
      auto: set.auto,
      pending: waiting,
      blocked,
      last: (await history())[0] ?? null,
      running: progress,
      queued,
    };
  }

  /** Builds the site, checks it, and sends what changed (d4, d5). One at a time. */
  async function upload(by = ''): Promise<UploadRecord> {
    if (running) return running;
    progress = { step: 'checking', files: 0, changed: 0, removed: 0, sent: 0 };
    running = (async (): Promise<UploadRecord> => {
      if (timer) clearTimeout(timer);
      timer = null;
      queued = null;
      const set = await settings();
      const record: UploadRecord = { at: new Date().toISOString(), by, host: set.host ? hostName(set.host) : '', files: 0, changed: 0, removed: 0, ok: false, problem: '', error: '', address: '' };
      try {
        if (!set.host) throw new UploadError('site', 'choose where the site goes first, in Deploy as static site');
        const version = await store.siteVersion();
        const host = hostFor(set.host);
        let built: Map<string, string | Uint8Array>;
        try {
          // The check before publishing stops it, as it stops the export (ADR 0029 d2).
          built = await builtFor(host);
        } catch (error) {
          throw new UploadError('check', message(error));
        }
        progress = { step: 'preparing', files: built.size, changed: 0, removed: 0, sent: 0 };
        const plan = planUpload(built, await before(set.host), host.hash);
        record.files = plan.files.size;
        record.changed = plan.changed.length;
        record.removed = plan.removed.length;
        progress = { step: 'sending', files: record.files, changed: record.changed, removed: record.removed, sent: 0 };
        const done = await host.send(plan, (sent) => {
          if (progress) progress = { ...progress, sent };
        });
        progress = { ...progress, step: 'finishing' };
        await store.setUploadSent({ host: hostKey(set.host), version, files: plan.hashes } satisfies SentList);
        record.ok = true;
        record.address = done.address || (await store.site()).url || '';
      } catch (error) {
        record.problem = problemOf(error);
        record.error = message(error);
        log(`The site was not uploaded: ${record.error}`);
      } finally {
        progress = null;
      }
      await store.setUploadHistory([record, ...(await history())].slice(0, HISTORY_KEPT));
      counted = null;
      return record;
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  /** After a publish: half a minute, so that five quick publishings go as one (d4). */
  function soon(): void {
    if (timer) return;
    queued = Date.now() + delay;
    timer = setTimeout(() => {
      timer = null;
      void (async () => {
        const set = await settings();
        if (set.reach !== 'files' || !set.host || !set.auto) {
          queued = null;
          return;
        }
        if (options.claim && !(await options.claim(`upload:${await store.siteVersion()}`, delay * 4))) {
          queued = null;
          return;
        }
        await upload();
      })().catch((error: unknown) => log(`The site was not uploaded: ${message(error)}`));
    }, delay);
    (timer as { unref?: () => void }).unref?.();
  }

  /** Hears each change to what visitors see, in this process. */
  function listen(): () => void {
    const off = store.onTouch(() => {
      counted = null;
      held = '';
      void settings().then((set) => {
        if (set.reach === 'files' && set.host && set.auto) soon();
      });
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
      timer = null;
      queued = null;
    };
  }

  /** The clock's look: a change made by another process, or before Uhlaka started (a page published later, ADR 0039), is uploaded too. */
  async function tick(): Promise<void> {
    if (running || timer) return;
    const set = await settings();
    if (set.reach !== 'files' || !set.host || !set.auto) return;
    const sent = await sentList();
    // A host never uploaded to waits for the first press; one up to date waits for a change.
    const version = await store.siteVersion();
    if (!sent || sent.host !== hostKey(set.host) || sent.version === version || held === version) return;
    // One that just failed is tried again after an hour, or at the next publish.
    const last = (await history())[0];
    if (last && !last.ok && Date.parse(last.at) > Date.now() - 60 * 60_000) return;
    soon();
  }

  /** "Cancel" in the snackbar after Publish: the upload waiting to go by itself does not, until the next change. */
  async function cancel(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    queued = null;
    held = await store.siteVersion();
  }

  const json = (data: unknown, status = 200): Response =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  const shown = async (): Promise<UploadShown> => ({ settings: shownUploadSettings(await settings()), status: await status(), history: await history() });

  /** Settings saved from the admin: a key given back as `***` keeps the one saved. */
  const withKey = async (input: unknown): Promise<UploadSettings> => {
    const next = normalizeUploadSettings(input);
    const saved = await settings();
    // The kept key goes only where it was given: the same host, and for an account the same server and user.
    const same = (a: HostSettings, b: HostSettings): boolean => a.kind === b.kind && (a.kind !== 'ftp' || (a.server === b.server && a.user === b.user && a.protocol === b.protocol));
    if (next.host && next.host.token === HIDDEN) next.host.token = saved.host && same(saved.host, next.host) ? saved.host.token : '';
    return next;
  };

  /**
   * Every call under /api/upload. Where the site stands, and the button, are
   * for whoever publishes; the host and its key only the owner sees or
   * changes (d3), which the server sees to.
   */
  async function api(request: Request, url: URL, me: User): Promise<Response> {
    const route = `${request.method} ${url.pathname}`;
    const by = me.name || me.email;
    try {
      switch (route) {
        case 'GET /api/upload/status':
          return json(await status());
        case 'POST /api/upload/cancel':
          await cancel();
          return json(await status());
        case 'POST /api/upload/now': {
          // Answered at once: the panel follows it through the status.
          void upload(by);
          return json(await status());
        }
        case 'GET /api/upload':
          return json(await shown());
        case 'PUT /api/upload': {
          const body = (await request.json()) as { settings?: unknown };
          const next = await withKey(body.settings);
          const before = await settings();
          // The kind of site is set when it is made (d2, ADR 0087 d5): only the host and the upload by itself change here.
          next.reach = before.reach;
          await store.setUploadSettings(next);
          // A new host starts from what it holds: nothing of the old one is assumed.
          if (next.host && (!before.host || hostKey(before.host) !== hostKey(next.host))) counted = null;
          return json(await shown());
        }
        case 'POST /api/upload/test': {
          const body = (await request.json()) as { settings?: unknown };
          const { host } = await withKey(body.settings);
          if (!host) return json({ test: { ok: false, problem: 'site', error: 'choose where the site goes first' } });
          try {
            const at = hostFor(host);
            const who = await at.test();
            const pin = at.pinned?.() ?? '';
            return json({ test: { ok: true, problem: '', error: '', who, ...(pin ? { pin } : {}) } });
          } catch (error) {
            // A certificate this computer does not trust: its fingerprint, for the owner to trust it, or not.
            return json({ test: { ok: false, problem: problemOf(error), error: message(error), ...(isUntrusted(error) ? { untrusted: error.pin } : {}) } });
          }
        }
        case 'POST /api/upload/sites': {
          // The sites the key reaches, or a new one made with the site's name (d3, step 3).
          const body = (await request.json()) as { settings?: unknown; create?: unknown };
          const { host } = await withKey(body.settings);
          if (!host || host.kind === 'folder' || !host.token) return json({ error: 'give the key first' }, 400);
          const at = hostFor(host);
          if (!at.sites || !at.create) return json({ error: 'this host has no sites to choose from' }, 400);
          if (body.create === true) return json({ made: await at.create((await store.site()).name), sites: await at.sites() });
          return json({ sites: await at.sites() });
        }
        default:
          return json({ error: 'not found' }, 404);
      }
    } catch (error) {
      return json({ error: message(error), problem: problemOf(error) }, error instanceof UploadError ? 400 : 500);
    }
  }

  return { api, status, upload, listen, tick, cancel, settings };
}

export type Uploads = ReturnType<typeof uploads>;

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
 *
 * A host too small for the site's files may leave them to a storage of their
 * own (d9): any S3 storage with a public address. The host's limits are
 * measured by the check before uploading, so a file too large stops it there,
 * with the storage offered, not halfway through the upload.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { exportedFiles } from './export.ts';
import type { Store, User } from './store.ts';
import { HIDDEN } from './backup.ts';
import { cloudflareHost, GITHUB_BRANCH, githubHost, type HostSite } from './hosts.ts';
import { TYPES } from './runtime.ts';
import { isUntrusted, REMOTE_PROTOCOLS, remoteHost, type RemoteProtocol } from './remote.ts';
import { normalizeStorage, STORAGE_PREFIX, type StorageSettings } from './media-files.ts';

/** The most Cloudflare Pages takes in one file (ADR 0086 d9 offers a storage of its own beyond it). Kept here, not with the hosts, which load after this module. */
export const CLOUDFLARE_FILE_MAX = 25 * 1024 * 1024;

export { normalizeStorage, STORAGE_PREFIX, type StorageSettings };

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

/** How visitors reach the site (d2), the host, whether each publish is uploaded by itself (d4), and the files' own storage (d9). */
export interface UploadSettings {
  reach: 'served' | 'files';
  host: HostSettings | null;
  auto: boolean;
  storage: StorageSettings | null;
}

export const DEFAULT_UPLOAD_SETTINGS: UploadSettings = { reach: 'served', host: null, auto: true, storage: null };

/** What was sent to a host, address by address. */
export interface SentList {
  /** Which host it is for: another host starts from nothing. */
  host: string;
  /** The site's version when it was built (ADR 0044): a change after it is a change not uploaded. */
  version: string;
  files: Record<string, string>;
  /** The files in the storage of their own (d9), by key, and which storage: another one starts from nothing. */
  stored?: string[];
  storage?: string;
}

/** Which step an upload stopped at, and why, in a word the admin says in its own language. */
export type UploadProblem = 'check' | 'limit' | 'storage' | 'key' | 'site' | 'folder' | 'host' | 'network' | 'other';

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
  /** The check found a file or a site larger than the host takes (d9): the storage of their own is offered. */
  over: boolean;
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
  return { reach: raw.reach === 'files' ? 'files' : 'served', host, auto: raw.auto === undefined ? true : raw.auto === true, storage: normalizeStorage(raw.storage) };
}

/** The settings as the admin is shown them: the keys left out. */
export const shownUploadSettings = (settings: UploadSettings): UploadSettings => ({
  ...settings,
  host: settings.host ? { ...settings.host, token: settings.host.token ? HIDDEN : '' } : null,
  storage: settings.storage ? { ...settings.storage, secretAccessKey: settings.storage.secretAccessKey ? HIDDEN : '' } : null,
});

/** Cloudflare's own `r2.dev` address: for trying, not for a site (d9), which the screen says. */
export const trialAddress = (publicUrl: string): boolean => {
  try {
    return /(^|\.)r2\.dev$/i.test(new URL(publicUrl).hostname);
  } catch {
    return false;
  }
};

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

// ——— The files in a storage of their own (d9) ———

/** A storage the site's files go to: what it holds, a file put or taken out, and a test from end to end. */
export interface FileStorage {
  /** Writes a small file, reads it back from the public address, and removes it; says the address. */
  test(): Promise<string>;
  /** The keys Uhlaka put there, under its folder. */
  keys(): Promise<Set<string>>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
}

/** The address visitors read a key at: the public address, then the key, each part as an address writes it. */
export const storedAddress = (storage: StorageSettings, key: string): string => `${storage.publicUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;

/** Which storage a list of what was stored belongs to. */
const storageKey = (storage: StorageSettings): string => `${storage.endpoint}|${storage.bucket}|${storage.prefix}|${storage.publicUrl}`;

/** A key Uhlaka put there: its folder, then a file of the library, named by its bytes (ADR 0001). */
const OURS = /^[a-f0-9]{32}(-\d+)?\.[a-z0-9]+$/;

/** What a storage refused, as the admin names it. */
function storageError(error: unknown, what: string): UploadError {
  const said = message(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (/AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Forbidden|403/i.test(`${String(code ?? '')} ${said}`)) return new UploadError('storage', `${what}: the storage refused the key (${said})`);
  if (/NoSuchBucket|404/i.test(`${String(code ?? '')} ${said}`)) return new UploadError('storage', `${what}: the storage has no such bucket (${said})`);
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Unable to connect|fetch failed/i.test(said)) return new UploadError('network', `${what}: the storage could not be reached (${said})`);
  return new UploadError('storage', `${what}: ${said}`);
}

/** Any S3 storage: Cloudflare R2, Amazon S3, Backblaze B2 and others. */
/**
 * Checks the bucket for files sold (ADR 0163): Uhlaka writes in it with the
 * key and reads the file back, and nobody reads it without the key, neither
 * at the public address nor at the storage's own.
 */
async function testPrivate(storage: StorageSettings, fetcher: Fetch): Promise<void> {
  if (storage.privateBucket === storage.bucket) throw new UploadError('storage', 'the bucket for files sold must be another bucket, one nobody can read without the key');
  const client = new Bun.S3Client({ endpoint: storage.endpoint || undefined, bucket: storage.privateBucket, region: storage.region, accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey });
  const key = `${storage.prefix}uhlaka-test-${crypto.randomUUID().slice(0, 8)}.txt`;
  const words = `uhlaka checks that only it can read what it puts here; this file is deleted at once. ${key}`;
  try {
    await client.write(key, words, { type: 'text/plain; charset=utf-8' });
  } catch (error) {
    throw storageError(error, `Uhlaka may not write in the bucket for files sold, ${storage.privateBucket}`);
  }
  try {
    const back = await client.file(key).text().catch(() => '');
    if (back !== words) throw new UploadError('storage', `Uhlaka wrote in ${storage.privateBucket} but could not read the file back with the key`);
    const path = key.split('/').map(encodeURIComponent).join('/');
    const open = [`${storage.publicUrl}/${path}`, storage.endpoint ? `${storage.endpoint}/${encodeURIComponent(storage.privateBucket ?? '')}/${path}` : `https://${storage.privateBucket}.s3.${storage.region === 'auto' ? 'us-east-1' : storage.region}.amazonaws.com/${path}`];
    for (const address of open) {
      const read = await fetcher(address, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (read?.ok && (await read.text()) === words) throw new UploadError('storage', `anyone can read the bucket for files sold at ${address}: make ${storage.privateBucket} private, or leave it empty to keep those files on this server`);
    }
  } finally {
    await client.delete(key).catch(() => {});
  }
}

export function s3Storage(storage: StorageSettings, fetcher: Fetch = fetch): FileStorage {
  const client = new Bun.S3Client({
    endpoint: storage.endpoint || undefined,
    bucket: storage.bucket,
    region: storage.region,
    accessKeyId: storage.accessKeyId,
    secretAccessKey: storage.secretAccessKey,
  });
  const typeOf = (key: string): string => TYPES[key.split('.').pop() ?? ''] ?? 'application/octet-stream';
  return {
    test: async () => {
      if (!storage.publicUrl) throw new UploadError('storage', 'give the public address the files are served from');
      const key = `${storage.prefix}uhlaka-test-${crypto.randomUUID().slice(0, 8)}.txt`;
      const words = `uhlaka checks that visitors can read what it puts here; this file is deleted at once. ${key}`;
      try {
        await client.write(key, words, { type: 'text/plain; charset=utf-8' });
      } catch (error) {
        throw storageError(error, 'Uhlaka may not write in the storage');
      }
      try {
        const address = storedAddress(storage, key);
        let read: Response;
        try {
          read = await fetcher(address, { signal: AbortSignal.timeout(30_000) });
        } catch (error) {
          throw new UploadError('storage', `the file was written, but ${address} cannot be reached: ${message(error)}`);
        }
        if (!read.ok) throw new UploadError('storage', `the file was written, but ${address} answers ${read.status}: the bucket is not public at that address`);
        if ((await read.text()) !== words) throw new UploadError('storage', `${address} does not show the file Uhlaka wrote: the public address is not this bucket's`);
      } finally {
        await client.delete(key).catch(() => {});
      }
      if (storage.privateBucket) await testPrivate(storage, fetcher);
      return storage.publicUrl;
    },
    keys: async () => {
      const found = new Set<string>();
      let continuationToken: string | undefined;
      try {
        do {
          const listed = await client.list({ prefix: storage.prefix, maxKeys: 1000, ...(continuationToken ? { continuationToken } : {}) });
          for (const item of listed.contents ?? []) if (OURS.test(item.key.slice(storage.prefix.length))) found.add(item.key);
          continuationToken = listed.isTruncated ? listed.nextContinuationToken : undefined;
        } while (continuationToken);
      } catch (error) {
        throw storageError(error, 'the storage did not list its files');
      }
      return found;
    },
    put: async (key, bytes) => {
      try {
        await client.write(key, bytes, { type: typeOf(key) });
      } catch (error) {
        throw storageError(error, `the storage did not take ${key}`);
      }
    },
    remove: async (key) => {
      try {
        await client.delete(key);
      } catch (error) {
        throw storageError(error, `the storage did not remove ${key}`);
      }
    },
  };
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The site parted (d9): the library's files for the storage, by key, and the
 * rest for the host, with every address of a file, in the pages, the feeds,
 * the sitemap, the JSON and the stylesheet, pointing to the storage's public
 * address. A file's name is made from its bytes, so its key is too.
 */
export function partForStorage(built: Map<string, string | Uint8Array>, storage: StorageSettings, siteUrl = ''): { host: Map<string, string | Uint8Array>; stored: Map<string, Uint8Array> } {
  const stored = new Map<string, Uint8Array>();
  const moved = new Map<string, string>();
  for (const [path, contents] of built) {
    const name = path.startsWith('media/') ? path.slice('media/'.length) : '';
    if (!OURS.test(name)) continue;
    const key = `${storage.prefix}${name}`;
    stored.set(key, bytesOf(contents));
    moved.set(name, storedAddress(storage, key));
  }
  const host = new Map<string, string | Uint8Array>();
  const site = siteUrl.replace(/\/+$/, '');
  const address = new RegExp(`${site ? `(?:${escaped(site)})?` : ''}/media/([a-z0-9.-]+)`, 'g');
  for (const [path, contents] of built) {
    if (path.startsWith('media/') && moved.has(path.slice('media/'.length))) continue;
    host.set(path, typeof contents === 'string' && moved.size ? contents.replace(address, (all, name: string) => moved.get(name) ?? all) : contents);
  }
  return { host, stored };
}

/** What a host takes (d9): the most for one file, the most files, the most in all, in bytes. */
export interface HostLimits {
  file?: number;
  files?: number;
  total?: number;
}

const MIB = 1024 * 1024;
/** The limits the hosts publish: Cloudflare Pages 25 MiB a file and 20,000 files, GitHub Pages 100 MB a file and about 1 GB in all. */
export const HOST_LIMITS: Partial<Record<HostKind, HostLimits>> = {
  cloudflare: { file: CLOUDFLARE_FILE_MAX, files: 20_000 },
  github: { file: 100 * MIB, total: 1024 * MIB },
};

const size = (bytes: number): string => (bytes >= 1024 * MIB ? `${(bytes / (1024 * MIB)).toFixed(1)} GB` : `${Math.ceil(bytes / MIB)} MB`);

/** What of the site is over the host's limits, in plain lines; none when it fits. */
export function overLimits(files: Map<string, string | Uint8Array>, kind: HostKind): string[] {
  const limits = HOST_LIMITS[kind];
  if (!limits) return [];
  const name = kind === 'cloudflare' ? 'Cloudflare Pages' : 'GitHub Pages';
  const found: string[] = [];
  let total = 0;
  for (const [path, contents] of files) {
    const length = typeof contents === 'string' ? Buffer.byteLength(contents) : contents.length;
    total += length;
    if (limits.file && length > limits.file) found.push(`${path} is ${size(length)}, larger than the ${size(limits.file)} ${name} takes in one file`);
  }
  if (limits.files && files.size > limits.files) found.push(`the site has ${files.size} files, more than the ${limits.files.toLocaleString('en')} ${name} takes`);
  if (limits.total && total > limits.total) found.push(`the site is ${size(total)}, more than the ${size(limits.total)} ${name} serves`);
  return found;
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
    /** A storage of its own in place of S3, for a test. */
    storage?: (settings: StorageSettings) => FileStorage;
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
  const storageFor = options.storage ?? ((settings: StorageSettings): FileStorage => s3Storage(settings, fetcher));
  /** The storage the files go to, when it is on and set (d9). */
  const storageOf = (set: UploadSettings): StorageSettings | null => (set.storage?.on && set.storage.publicUrl ? set.storage : null);
  /**
   * The site as the host gets it: the export's files, the host's own beside
   * them, and, with a storage of their own, the library's files parted for it.
   */
  const builtFor = async (host: Host, set: UploadSettings): Promise<{ files: Map<string, string | Uint8Array>; stored: Map<string, Uint8Array> }> => {
    const built = await exportedFiles(store);
    const url = (await store.site()).url ?? '';
    for (const [path, contents] of host.extras?.({ url }) ?? []) built.set(path, contents);
    if (set.storage?.on && !set.storage.publicUrl) throw new UploadError('storage', 'give the public address of the files, in Deploy as static site');
    const storage = storageOf(set);
    if (!storage) return { files: built, stored: new Map() };
    const parted = partForStorage(built, storage, url);
    return { files: parted.host, stored: parted.stored };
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
  let counted: { key: string; pending: UploadStatus['pending']; blocked: string; over: boolean } | null = null;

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
  async function pending(set: UploadSettings): Promise<{ pending: UploadStatus['pending']; blocked: string; over: boolean }> {
    if (set.reach !== 'files' || !set.host) return { pending: null, blocked: '', over: false };
    const sent = await sentList();
    const storage = storageOf(set);
    const key = `${hostKey(set.host)}\n${storage ? storageKey(storage) : ''}\n${await store.siteVersion()}\n${sent?.host ?? ''}\n${sent?.version ?? ''}`;
    if (counted?.key === key) return counted;
    let result: { pending: UploadStatus['pending']; blocked: string; over: boolean };
    try {
      const host = hostFor(set.host);
      const built = await builtFor(host, set);
      // The host's limits are part of the check before uploading (d9): a file too large is said now, not halfway through.
      const over = overLimits(built.files, set.host.kind);
      if (over.length) result = { pending: null, blocked: over.join('\n'), over: true };
      else {
        const plan = planUpload(built.files, await before(set.host, true), host.hash);
        const stored = new Set(storage && sent?.storage === storageKey(storage) ? (sent.stored ?? []) : []);
        const going = [...built.stored.keys()].filter((k) => !stored.has(k)).length;
        const gone = storage ? [...stored].filter((k) => !built.stored.has(k)).length : 0;
        result = { pending: { changed: plan.changed.length + going, removed: plan.removed.length + gone }, blocked: '', over: false };
      }
    } catch (error) {
      result = { pending: null, blocked: message(error), over: false };
    }
    counted = { key, ...result };
    return result;
  }

  async function status(): Promise<UploadStatus> {
    const set = await settings();
    const { pending: waiting, blocked, over } = await pending(set);
    return {
      reach: set.reach,
      host: set.host ? { kind: set.host.kind, name: hostName(set.host) } : null,
      auto: set.auto,
      pending: waiting,
      blocked,
      over,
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
        const storage = storageOf(set);
        let built: Awaited<ReturnType<typeof builtFor>>;
        try {
          // The check before publishing stops it, as it stops the export (ADR 0029 d2).
          built = await builtFor(host, set);
        } catch (error) {
          throw error instanceof UploadError ? error : new UploadError('check', message(error));
        }
        // And so do the host's limits (d9): nothing is sent of a site the host would refuse halfway.
        const over = overLimits(built.files, set.host.kind);
        if (over.length) throw new UploadError('limit', over.join('\n'));
        progress = { step: 'preparing', files: built.files.size + built.stored.size, changed: 0, removed: 0, sent: 0 };
        const plan = planUpload(built.files, await before(set.host), host.hash);
        // The storage says what it holds: a file already there is not sent again, even from another computer.
        const held = storage ? await storageFor(storage).keys() : new Set<string>();
        const going = [...built.stored.keys()].filter((k) => !held.has(k));
        const gone = [...held].filter((k) => !built.stored.has(k));
        record.files = plan.files.size + built.stored.size;
        record.changed = plan.changed.length + going.length;
        record.removed = plan.removed.length + gone.length;
        progress = { step: 'sending', files: record.files, changed: record.changed, removed: record.removed, sent: 0 };
        // The files first, so that no page points to one not there yet.
        let sent = 0;
        if (storage) {
          const to = storageFor(storage);
          for (const key of going) {
            await to.put(key, built.stored.get(key) as Uint8Array);
            sent += 1;
            if (progress) progress = { ...progress, sent };
          }
        }
        const done = await host.send(plan, (count) => {
          if (progress) progress = { ...progress, sent: sent + count };
        });
        progress = { ...progress, step: 'finishing' };
        // A file no page uses any more goes once the pages that used it are gone (d9).
        if (storage) {
          const from = storageFor(storage);
          for (const key of gone) await from.remove(key);
        }
        await store.setUploadSent({ host: hostKey(set.host), version, files: plan.hashes, ...(storage ? { stored: [...built.stored.keys()], storage: storageKey(storage) } : {}) } satisfies SentList);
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
    // The storage's secret too: kept only for the same storage and the same key.
    if (next.storage && next.storage.secretAccessKey === HIDDEN)
      next.storage.secretAccessKey = saved.storage && saved.storage.endpoint === next.storage.endpoint && saved.storage.bucket === next.storage.bucket && saved.storage.accessKeyId === next.storage.accessKeyId ? saved.storage.secretAccessKey : '';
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
        case 'POST /api/upload/storage-test': {
          // The storage of the files (d9): a file written, read back from the public address, removed.
          const body = (await request.json()) as { settings?: unknown };
          const { storage } = await withKey(body.settings);
          if (!storage) return json({ test: { ok: false, problem: 'storage', error: 'give the bucket first' } });
          try {
            return json({ test: { ok: true, problem: '', error: '', who: await storageFor(storage).test() } });
          } catch (error) {
            return json({ test: { ok: false, problem: problemOf(error), error: message(error) } });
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

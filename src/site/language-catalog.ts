/**
 * The languages the community translates (ADR 0137 d4): `languages.json`,
 * which the release workflow of `uhlaka-languages` publishes in its release
 * `catalog`, beside a pack of each language for each release of Uhlaka and,
 * for each extension of `uhlaka-extensions`, a pack of its words (d5).
 *
 * A pack is downloaded only when a language is chosen, only from that
 * repository's releases, and only when its SHA-256 is the list's and its
 * signature holds with one of Uhlaka's keys (the key that signs extensions).
 * It is then kept in the installation's folder of downloaded languages, and
 * read as a pack in `UHLAKA_LANGUAGES` is (ADR 0021 d2).
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isObject } from '../core/index.ts';
import { readAtMost } from './read-at-most.ts';
import { databaseKind } from './store.ts';
import { type KeyFile, UHLAKA_KEYS } from './signature.ts';
import { newer } from './update.ts';
import { VERSION } from './version.ts';

/** Where the community's languages are published; `UHLAKA_LANGUAGES_CATALOG_URL` may name a mirror of the list, whose files are then beside it. */
export const LANGUAGES_REPOSITORY = 'uhlaka-devs/uhlaka-languages';
const RELEASES = `https://github.com/${LANGUAGES_REPOSITORY}/releases/download/`;
export const LANGUAGES_CATALOG_URL = `${RELEASES}catalog/languages.json`;
/** The list is asked again after a day (d4: packs are updated at most once a day). */
const KEPT_MS = 24 * 60 * 60_000;
/** After the list could not be reached, it is not asked again before this. */
const RETRY_MS = 10 * 60_000;
const CATALOG_MAX_BYTES = 2 * 1024 * 1024;
/** A pack is at most this large: Romanian, the largest, is about 270 KB. */
const PACK_MAX_BYTES = 2 * 1024 * 1024;

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{64}$/;
const KEY_NAME = /^[a-z0-9][a-z0-9.-]{0,62}$/;
const VALUE = /^[A-Za-z0-9_-]{86}$/;

/** One file the list names: where it is, its SHA-256, and the signature over it. */
export interface PackFile {
  url: string;
  sha256: string;
  key: string;
  signature: string;
}

/** One language the list offers. */
export interface CatalogLanguage {
  language: string;
  /** Its name in itself: "Français". */
  name: string;
  /** How much of English is translated, AI drafts counting, and how much of it people reviewed, each from 0 to 1. */
  translated: number;
  reviewed: number;
  /** A pack of the program's words for each release of Uhlaka, by version. */
  packs: Record<string, PackFile>;
  /** A pack of each extension's words, by the extension's name. */
  extensions: Record<string, PackFile>;
}

const line = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const share = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** The bytes signed for a pack: a word that names this way of signing, then the file as it is published. */
export const signedPack = (text: string): string => `uhlaka.language.signature/1\n${text}`;

/** Signs a pack's file, as the release workflow of `uhlaka-languages` does. */
export function signPack(text: string, key: KeyFile): { key: string; signature: string } {
  const value = sign(null, Buffer.from(signedPack(text)), createPrivateKey({ key: key.jwk, format: 'jwk' })).toString('base64url');
  return { key: key.key, signature: value };
}

/** Whether a pack's signature holds with one of these keys. */
export function packSignatureHolds(text: string, file: Pick<PackFile, 'key' | 'signature'>, keys: Readonly<Record<string, string>> = UHLAKA_KEYS): boolean {
  const x = keys[file.key];
  if (!x) return false;
  try {
    return verify(null, Buffer.from(signedPack(text)), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }), Buffer.from(file.signature, 'base64url'));
  } catch {
    return false;
  }
}

/** Where files may come from, for a list read at `url`: what is before `catalog/languages.json`. */
export const languageFilesUnder = (url: string): string | null => (url.endsWith('/catalog/languages.json') ? url.slice(0, -'catalog/languages.json'.length) : null);

function packFile(raw: unknown, under: string, release: string): PackFile | null {
  if (!isObject(raw)) return null;
  const url = line(raw.url, 400);
  const sha256 = line(raw.sha256, 64).toLowerCase();
  const key = line(raw.key, 63);
  const signature = line(raw.signature, 86);
  if (!SHA.test(sha256) || !KEY_NAME.test(key) || !VALUE.test(signature)) return null;
  // Only from the releases of our repository, and only from the release it belongs to.
  if (!url.startsWith(`${under}${release}/`) || url.includes('..')) return null;
  return { url, sha256, key, signature };
}

/** The list, cleaned: a language or a file that is not whole, or whose file is elsewhere, is left out. */
export function cleanLanguageCatalog(value: unknown, under: string = RELEASES): CatalogLanguage[] {
  const entries = isObject(value) && Array.isArray(value.languages) ? value.languages : [];
  const out: CatalogLanguage[] = [];
  for (const raw of entries.slice(0, 300)) {
    if (!isObject(raw)) continue;
    const language = line(raw.language, 20);
    // English and Romanian are the program's own (d1): a list never replaces them.
    if (!LANGUAGE.test(language) || language === 'en' || language === 'ro' || out.some((l) => l.language === language)) continue;
    const packs: Record<string, PackFile> = {};
    if (isObject(raw.packs))
      for (const [version, file] of Object.entries(raw.packs).slice(0, 200)) {
        const checked = VERSION_RE.test(version) ? packFile(file, under, `uhlaka-v${version}`) : null;
        if (checked) packs[version] = checked;
      }
    const extensions: Record<string, PackFile> = {};
    if (isObject(raw.extensions))
      for (const [name, file] of Object.entries(raw.extensions).slice(0, 200)) {
        const checked = NAME.test(name) ? packFile(file, under, 'extensions') : null;
        if (checked) extensions[name] = checked;
      }
    if (!Object.keys(packs).length) continue;
    out.push({ language, name: line(raw.name, 60) || language, translated: share(raw.translated), reviewed: share(raw.reviewed), packs, extensions });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The pack for this version of the program: its own, or else the newest made
 * for an older version (what that pack says that this version no longer has
 * is left out when it is read, and what it lacks is said in English).
 */
export function packForVersion(entry: CatalogLanguage, version: string = VERSION): { version: string; file: PackFile } | null {
  if (entry.packs[version]) return { version, file: entry.packs[version] };
  const older = Object.keys(entry.packs)
    .filter((v) => !newer(v, version))
    .sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0));
  return older[0] ? { version: older[0], file: entry.packs[older[0]]! } : null;
}

/**
 * Where downloaded languages are kept (ADR 0137 d4): UHLAKA_LANGUAGE_DOWNLOADS,
 * or `languages` beside a site that is a file, or in the folder the program
 * runs in. They belong to the installation, as `backups` does.
 */
export function downloadsFolder(site: string, given = process.env.UHLAKA_LANGUAGE_DOWNLOADS ?? ''): string {
  if (given) return resolve(given);
  if (databaseKind(site) === 'sqlite') return join(dirname(resolve(site.replace(/^sqlite:\/\//i, ''))), 'languages');
  return resolve('languages');
}

export type LanguagesFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** What is kept beside the packs: for each, the file it was, so a newer one is fetched only when the list has one. */
interface Kept {
  [file: string]: { sha256: string; version?: string };
}

/**
 * The list and the downloads, for one installation. `folder` is where packs
 * are kept; `added` is told of each pack written, as the text read from the
 * file, so the languages in use change without a restart.
 */
export function languageCatalog(options: { folder: string; fetch?: LanguagesFetch; url?: string; now?: () => number; keys?: Readonly<Record<string, string>>; version?: string; added?: (file: string, text: string) => void }) {
  const get = options.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const now = options.now ?? Date.now;
  const address = options.url ?? (process.env.UHLAKA_LANGUAGES_CATALOG_URL || LANGUAGES_CATALOG_URL);
  const under = languageFilesUnder(address);
  const version = options.version ?? VERSION;
  let kept: { at: number; entries: Promise<CatalogLanguage[] | null> } | null = null;
  const keptFile = join(options.folder, 'downloaded.json');
  const readKept = (): Kept => {
    try {
      const value: unknown = JSON.parse(readFileSync(keptFile, 'utf8'));
      return isObject(value) ? (value as Kept) : {};
    } catch {
      return {};
    }
  };

  async function read(): Promise<CatalogLanguage[] | null> {
    try {
      if (!under) return null;
      const response = await get(address, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return null;
      const bytes = await readAtMost(response, CATALOG_MAX_BYTES);
      if (!bytes) return null;
      const text = new TextDecoder().decode(bytes);
      return cleanLanguageCatalog(JSON.parse(text), under);
    } catch {
      return null;
    }
  }

  async function entries(): Promise<CatalogLanguage[] | null> {
    const t = now();
    if (kept && t - kept.at < KEPT_MS) {
      const listed = await kept.entries;
      if (listed !== null || t - kept.at < RETRY_MS) return listed;
    }
    kept = { at: t, entries: read() };
    return kept.entries;
  }

  /** Fetches one file the list names, checks it, and keeps it as `name`; false when it is the one already kept. */
  async function fetchFile(name: string, file: PackFile, fileVersion?: string): Promise<boolean> {
    const before = readKept();
    if (before[name]?.sha256 === file.sha256 && existsSync(join(options.folder, name))) return false;
    const response = await get(file.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`the language could not be downloaded (${response.status})`);
    const bytes = await readAtMost(response, PACK_MAX_BYTES);
    if (!bytes) throw new Error('a language pack is at most 2 MB');
    const text = new TextDecoder().decode(bytes);
    if (new Bun.CryptoHasher('sha256').update(text).digest('hex') !== file.sha256) throw new Error('the language downloaded is not the one the list names');
    if (!packSignatureHolds(text, file, options.keys)) throw new Error('the language downloaded is not signed by Uhlaka');
    JSON.parse(text);
    mkdirSync(options.folder, { recursive: true });
    const path = join(options.folder, name);
    writeFileSync(`${path}.part`, text);
    renameSync(`${path}.part`, path);
    writeFileSync(keptFile, JSON.stringify({ ...readKept(), [name]: { sha256: file.sha256, ...(fileVersion ? { version: fileVersion } : {}) } }, null, 2));
    options.added?.(name, text);
    return true;
  }

  /** The languages downloaded into the folder, by code. */
  const downloaded = (): string[] =>
    existsSync(options.folder)
      ? readdirSync(options.folder)
          .filter((f) => f.endsWith('.json') && f !== 'downloaded.json' && !f.includes('~'))
          .map((f) => f.slice(0, -'.json'.length))
      : [];

  return {
    folder: options.folder,
    entries,
    downloaded,
    /** Downloads a language's pack for this version of the program, and its packs for these extensions. */
    async download(language: string, extensionNames: string[] = []): Promise<CatalogLanguage> {
      const entry = (await entries())?.find((l) => l.language === language);
      if (!entry) throw new Error(`the list of languages has no "${language}" (or it cannot be reached now)`);
      const pack = packForVersion(entry, version);
      if (!pack) throw new Error(`${entry.name} has no pack for Uhlaka ${version} yet`);
      await fetchFile(`${language}.json`, pack.file, pack.version);
      for (const name of extensionNames) if (entry.extensions[name]) await fetchFile(`${language}~${name}.json`, entry.extensions[name]).catch(() => false);
      return entry;
    },
    /**
     * Brings every downloaded language up to the list (d4): a newer pack for
     * this version, and the packs of the installed extensions. Says which
     * files changed; one that cannot be fetched now is tried at the next.
     */
    async update(extensionNames: string[] = []): Promise<string[]> {
      const listed = await entries();
      if (!listed) return [];
      const changed: string[] = [];
      for (const language of downloaded()) {
        const entry = listed.find((l) => l.language === language);
        const pack = entry ? packForVersion(entry, version) : null;
        if (!entry || !pack) continue;
        if (await fetchFile(`${language}.json`, pack.file, pack.version).catch(() => false)) changed.push(`${language}.json`);
        for (const name of extensionNames)
          if (entry.extensions[name] && (await fetchFile(`${language}~${name}.json`, entry.extensions[name]).catch(() => false))) changed.push(`${language}~${name}.json`);
      }
      return changed;
    },
  };
}

export type LanguageCatalog = ReturnType<typeof languageCatalog>;

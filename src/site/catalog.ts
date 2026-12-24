/**
 * The list of extensions (ADR 0096 d3): `catalog.json`, which the release
 * workflow of `uhlaka-extensions` publishes in its release `catalog`. The
 * site's server reads it at most once an hour; the admin offers what it lists,
 * and a newer version of what is installed. A file is fetched only from that
 * repository's releases, and must have the SHA-256 the list says; it is then
 * checked as any file is (its signature, what it asks for).
 */
import { isObject } from '../core/index.ts';
import { newer } from './update.ts';
import { readAtMost } from './read-at-most.ts';

/** Where our own extensions are published; `UHLAKA_CATALOG_URL` may name a mirror of the list, whose files are then beside it. */
export const EXTENSIONS_REPOSITORY = 'uhlaka-devs/uhlaka-extensions';
const RELEASES = `https://github.com/${EXTENSIONS_REPOSITORY}/releases/download/`;
/** The list, replaced by each release of an extension. */
export const CATALOG_URL = `${RELEASES}catalog/catalog.json`;
/** How long the list is kept before it is asked again. */
const KEPT_MS = 60 * 60_000;
/** A list larger than this is not one. */
const CATALOG_MAX_BYTES = 2 * 1024 * 1024;
/** A package is at most this large (as `EXTENSION_PACKAGE_MAX_BYTES`, with room for its signature). */
const PACKAGE_MAX_BYTES = 15 * 1024 * 1024;

/** What changed in one version, from the extension's CHANGELOG.md. */
export interface Change {
  version: string;
  notes: string;
}

/** One extension the list offers: its newest version. */
export interface CatalogEntry {
  name: string;
  displayName: string;
  description: string;
  publisher: string;
  version: string;
  uhlakaMinVersion: string;
  uhlakaMaxVersion: string;
  /** The file, on the repository's releases. */
  url: string;
  sha256: string;
  /** Its last versions' changes, newest first. */
  changes: Change[];
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{64}$/;
const line = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

/**
 * Where files may come from, for a list read at `url`: what is before
 * `catalog/catalog.json`, our releases unless `UHLAKA_CATALOG_URL` names a
 * mirror the server's operator trusts; null when the address is not of a list.
 */
export const filesUnder = (url: string): string | null => (url.endsWith('/catalog/catalog.json') ? url.slice(0, -'catalog/catalog.json'.length) : null);

/** The list, cleaned: an entry that is not whole, or whose file is elsewhere, is left out. */
export function cleanCatalog(value: unknown, under: string = RELEASES): CatalogEntry[] {
  const entries = isObject(value) && Array.isArray(value.extensions) ? value.extensions : [];
  const out: CatalogEntry[] = [];
  for (const raw of entries.slice(0, 500)) {
    if (!isObject(raw)) continue;
    const name = line(raw.name, 40);
    const version = line(raw.version, 40);
    const min = line(raw.uhlakaMinVersion, 40) || '0.0.0';
    const max = line(raw.uhlakaMaxVersion, 40);
    const url = line(raw.url, 400);
    const sha256 = line(raw.sha256, 64).toLowerCase();
    if (!NAME.test(name) || !VERSION.test(version) || !VERSION.test(min) || (max && !VERSION.test(max)) || !SHA.test(sha256)) continue;
    // Only from the releases of our repository, and only that extension's own release.
    if (!url.startsWith(`${under}${name}-v${version}/`) || url.includes('..')) continue;
    if (out.some((e) => e.name === name)) continue;
    const changes = (Array.isArray(raw.changes) ? raw.changes : [])
      .slice(0, 20)
      .flatMap((c) => (isObject(c) && VERSION.test(line(c.version, 40)) ? [{ version: line(c.version, 40), notes: line(c.notes, 4000) }] : []));
    out.push({ name, displayName: line(raw.displayName, 60) || name, description: line(raw.description, 400), publisher: line(raw.publisher, 80), version, uhlakaMinVersion: min, uhlakaMaxVersion: max, url, sha256, changes });
  }
  return out.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** What changed after the version installed, up to the one offered. */
export const changesSince = (entry: CatalogEntry, installed: string | null): Change[] =>
  installed ? entry.changes.filter((c) => newer(c.version, installed) && !newer(c.version, entry.version)) : entry.changes.slice(0, 1);

export type CatalogFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The list, read when asked and kept an hour; null while it cannot be reached. */
export function catalog(options: { fetch?: CatalogFetch; url?: string; now?: () => number } = {}) {
  const get = options.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const now = options.now ?? Date.now;
  // A mirror, or a list of one's own for tests, set by the server's operator.
  const address = options.url ?? (process.env.UHLAKA_CATALOG_URL || CATALOG_URL);
  const under = filesUnder(address);
  let kept: { at: number; entries: Promise<CatalogEntry[] | null> } | null = null;

  async function read(): Promise<CatalogEntry[] | null> {
    try {
      if (!under) return null;
      const response = await get(address, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return null;
      const bytes = await readAtMost(response, CATALOG_MAX_BYTES);
      if (!bytes) return null;
      const text = new TextDecoder().decode(bytes);
      return cleanCatalog(JSON.parse(text), under);
    } catch {
      return null;
    }
  }

  return {
    /** The list as it was last read, read again after an hour, or at once after it could not be reached. */
    async entries(): Promise<CatalogEntry[] | null> {
      if (!kept || now() - kept.at >= KEPT_MS) kept = { at: now(), entries: read() };
      const entries = await kept.entries;
      if (entries === null) kept = null;
      return entries;
    },
    /** One extension's file, as the list names it: refused unless its SHA-256 is the list's. */
    async file(name: string): Promise<{ entry: CatalogEntry; text: string }> {
      const entry = (await this.entries())?.find((e) => e.name === name);
      if (!entry) throw new Error(`the list of extensions has no "${name}" (or it cannot be reached now)`);
      const response = await get(entry.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${entry.displayName} could not be downloaded (${response.status})`);
      const bytes = await readAtMost(response, PACKAGE_MAX_BYTES);
      if (!bytes) throw new Error('an extension is at most 5 MB');
      const text = new TextDecoder().decode(bytes);
      if (new Bun.CryptoHasher('sha256').update(text).digest('hex') !== entry.sha256) throw new Error(`${entry.displayName}: the file downloaded is not the one the list names`);
      return { entry, text };
    },
  };
}

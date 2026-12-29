/**
 * A library of documents brought in as a package (ADR 0169 d11), from a
 * plugin of the old site that keeps them where WordPress's export file does
 * not: WP-Filebase first, others by the same package.
 *
 * A ZIP: a `documents.json` at its root, which says where it comes from and
 * what each category and file is, and the files under `files/<path>`. Each
 * file lists the addresses it was downloaded at on the old site, so nothing
 * here knows one plugin's addresses.
 *
 * ```json
 * { "format": "uhlaka-documents", "version": 1, "source": "wp-filebase", "site": "https://old.example",
 *   "categories": [{ "id": 3, "parent": 0, "name": "Reports", "path": "reports", "order": 0, "limited": false }],
 *   "files": [{ "id": 12, "category": 3, "title": "Annual report", "description": "", "date": "2024-03-01 10:00:00",
 *               "hidden": false, "limited": false, "downloads": 34, "path": "reports/annual-2024.pdf", "name": "annual-2024.pdf",
 *               "addresses": ["/download/reports/annual-2024.pdf", "/wpfb-file/annual-2024.pdf", "/?wpfb_dl=12"] }] }
 * ```
 *
 * The import makes the categories and the documents, remembers the plugin's
 * ids and old addresses by `source` (`document_sources`), so that a second
 * import updates instead of doubling and the plugin's shortcodes can be read;
 * fills every Documents block a WordPress import left waiting for a list or
 * a file of that source; and leads the old addresses to the documents.
 */
import { cleanWaiting, documentPath, isObject, MAX_REDIRECTS, normalizeRedirects, type Redirect, str, strictPath, type WaitingValue } from '../core/index.ts';
import { type ZipEntry, unzipFiles } from '../site/zip.ts';
import type { Store } from '../site/store.ts';
import type { ImportReport } from './run.ts';

/** What the package is called inside, at its root. */
export const PACKAGE_INDEX = 'documents.json';
/** Where its files are, inside. */
const FILES = 'files/';
/** A source: the plugin a package comes from, as its ids are kept under (`wp-filebase`, `download-monitor`). */
const SOURCE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The plugins this program knows by name, for what the owner reads. Any other source is read the same way. */
export const SOURCE_LABELS: Record<string, string> = { 'wp-filebase': 'WP-Filebase', 'download-monitor': 'Download Monitor', 'download-manager': 'WordPress Download Manager' };
const labelOf = (source: string): string => SOURCE_LABELS[source] ?? source;

/** The most a package may hold: files, and bytes unpacked. The admin takes less, by the size of what is sent (`IMPORT_MAX_BYTES`). */
export const PACKAGE_LIMITS = { entries: 50_000, total: 8 * 1024 * 1024 * 1024 };

export interface PackageCategory {
  id: number;
  /** 0 at the top. */
  parent: number;
  name: string;
  order: number;
  /** The plugin gave it to some roles only. */
  limited: boolean;
}

export interface PackageFile {
  id: number;
  /** 0 in none. */
  category: number;
  title: string;
  /** When it was added there, as an ISO date; '' when unknown. */
  date: string;
  /** Offline, unpublished or hidden in the plugin. */
  hidden: boolean;
  limited: boolean;
  /** Its path in the package's `files/`: `reports/annual-2024.pdf`. */
  path: string;
  /** Its file name: `annual-2024.pdf`. */
  name: string;
  /** The addresses it was downloaded at on the old site, from its root: a path, with a query when that is what named it (`/?wpfb_dl=12`). */
  addresses: string[];
}

/** A package read, its files not unpacked until each is stored. */
export interface DocumentsPackage {
  /** The plugin it comes from. */
  source: string;
  /** The old site's address, or ''. */
  site: string;
  categories: PackageCategory[];
  files: PackageFile[];
  /** Files the list names that the ZIP does not hold, by path. */
  missing: string[];
  /** A file's bytes, by its path. */
  read(path: string): Uint8Array;
}

/** Whether these bytes are a ZIP: the only kind of file the import screen takes that starts so. */
export const isZip = (bytes: Uint8Array): boolean => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

const id = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

/** WordPress's date (`2024-03-01 10:00:00`, the site's own hours) as an ISO date, or ''. */
function isoDate(raw: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(str(raw, 40).trim());
  if (!m || m[1] === '0000') return '';
  const at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}Z`);
  return Number.isFinite(at.getTime()) ? at.toISOString() : '';
}

/** A path inside the package's folder, as written: relative, with no part that climbs. */
function cleanFilePath(raw: unknown): string {
  const path = str(raw, 500).replace(/\\/g, '/').replace(/^\/+/, '');
  return path && !path.split('/').some((part) => !part || part === '.' || part === '..') ? path : '';
}

/**
 * A file's old addresses, cleaned: each a path from the site's root, every
 * part written as an address holds it (`strictPath`), with a query only of
 * plain names and values; at most 10.
 */
function oldAddresses(raw: unknown): string[] {
  const out = new Set<string>();
  for (const value of Array.isArray(raw) ? raw.slice(0, 10) : []) {
    const given = str(value, 500).trim();
    if (!given.startsWith('/') || given.startsWith('//')) continue;
    const [path = '', query = ''] = given.split('#')[0]?.split('?') ?? [];
    if (path.split('/').some((part) => part === '..' || part === '.')) continue;
    if (query && !/^[A-Za-z0-9_.~-]+=[A-Za-z0-9_.~%-]*(&[A-Za-z0-9_.~-]+=[A-Za-z0-9_.~%-]*)*$/.test(query)) continue;
    out.add(`${strictPath(path) || '/'}${query ? `?${query}` : ''}`);
  }
  return [...out];
}

/**
 * A package's ZIP read and its list checked, before anything is written. A
 * file that is not one, or a list this program does not know, is refused.
 */
export function readDocumentsPackage(bytes: Uint8Array): DocumentsPackage {
  const entries = new Map<string, ZipEntry>(unzipFiles(bytes, PACKAGE_LIMITS).map((entry) => [entry.path, entry]));
  const index = entries.get(PACKAGE_INDEX);
  if (!index) throw new Error(`this ZIP is not a package of documents: it has no ${PACKAGE_INDEX} at its root`);
  if (index.size > 64 * 1024 * 1024) throw new Error(`${PACKAGE_INDEX} is too large`);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(index.read()));
  } catch {
    throw new Error(`${PACKAGE_INDEX} is not JSON`);
  }
  if (!isObject(raw) || raw.format !== 'uhlaka-documents') throw new Error(`${PACKAGE_INDEX} is not a list of documents for Uhlaka`);
  if (raw.version !== 1) throw new Error(`${PACKAGE_INDEX} was written for a newer Uhlaka (version ${str(raw.version, 10)}); update this site first`);
  const source = typeof raw.source === 'string' && SOURCE_NAME.test(raw.source) ? raw.source : '';
  if (!source) throw new Error(`${PACKAGE_INDEX} does not say which plugin it comes from`);
  let site = '';
  try {
    const url = new URL(str(raw.site, 400));
    if (url.protocol === 'https:' || url.protocol === 'http:') site = url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    site = '';
  }
  const categories: PackageCategory[] = [];
  const seenCategories = new Set<number>();
  for (const c of Array.isArray(raw.categories) ? raw.categories : []) {
    if (!isObject(c) || !id(c.id) || seenCategories.has(id(c.id))) continue;
    seenCategories.add(id(c.id));
    categories.push({ id: id(c.id), parent: id(c.parent), name: str(c.name, 100).replace(/\s+/g, ' ').trim() || `Category ${id(c.id)}`, order: Number.isFinite(Number(c.order)) ? Number(c.order) : 0, limited: c.limited === true });
  }
  // A parent the list does not have, or one that would hold itself, is the top.
  const byId = new Map(categories.map((c) => [c.id, c]));
  for (const c of categories) {
    const seen = new Set([c.id]);
    for (let up = byId.get(c.parent); up; up = byId.get(up.parent)) {
      if (seen.has(up.id)) {
        c.parent = 0;
        break;
      }
      seen.add(up.id);
    }
    if (!byId.has(c.parent)) c.parent = 0;
  }
  const files: PackageFile[] = [];
  const missing: string[] = [];
  const seenFiles = new Set<number>();
  for (const f of Array.isArray(raw.files) ? raw.files : []) {
    if (!isObject(f) || !id(f.id) || seenFiles.has(id(f.id))) continue;
    seenFiles.add(id(f.id));
    const path = cleanFilePath(f.path);
    if (!path) continue;
    if (!entries.has(FILES + path)) {
      missing.push(path);
      continue;
    }
    const name = str(f.name, 300).trim() || (path.split('/').pop() as string);
    files.push({
      id: id(f.id),
      category: byId.has(id(f.category)) ? id(f.category) : 0,
      title: str(f.title, 200).replace(/\s+/g, ' ').trim(),
      date: isoDate(f.date),
      hidden: f.hidden === true,
      limited: f.limited === true,
      path,
      name,
      addresses: oldAddresses(f.addresses),
    });
  }
  return {
    source,
    site,
    categories,
    files,
    missing,
    read(path) {
      const entry = entries.get(FILES + path);
      if (!entry) throw new Error(`${path} is not in the package`);
      return entry.read();
    },
  };
}

/** Whether a file or any category above it was limited to some roles (d6: then to visitors signed in). */
function limitedOf(pkg: DocumentsPackage): (file: PackageFile) => boolean {
  const byId = new Map(pkg.categories.map((c) => [c.id, c]));
  return (file) => {
    if (file.limited) return true;
    for (let c = byId.get(file.category); c; c = byId.get(c.parent)) if (c.limited) return true;
    return false;
  };
}

const names = (list: string[]): string => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;

/** What a package would bring, for the owner to look at before anything is written. */
export function packagePreview(pkg: DocumentsPackage) {
  const limited = limitedOf(pkg);
  const notes: string[] = [];
  const shut = pkg.files.filter(limited).length;
  if (shut) notes.push(`${shut === 1 ? 'One file was' : `${shut} files were`} for some roles only in ${labelOf(pkg.source)}: here ${shut === 1 ? 'it opens' : 'they open'} to visitors signed in. Visitor accounts must be on for anyone else to open ${shut === 1 ? 'it' : 'them'}; you can choose member levels instead in Media.`);
  const hidden = pkg.files.filter((f) => f.hidden).length;
  if (hidden) notes.push(`${hidden === 1 ? 'One file was' : `${hidden} files were`} hidden in ${labelOf(pkg.source)}, and ${hidden === 1 ? 'comes' : 'come'} withdrawn: no one can open ${hidden === 1 ? 'it' : 'them'} until you publish ${hidden === 1 ? 'it' : 'them'} in Media.`);
  if (pkg.missing.length) notes.push(`The list names files the package does not hold, which are left out: ${names(pkg.missing)}.`);
  notes.push('Descriptions and download counts are not kept here.');
  return {
    kind: 'documents' as const,
    site: { name: labelOf(pkg.source), url: pkg.site },
    pages: 0,
    posts: 0,
    types: [],
    others: [],
    categories: [],
    images: 0,
    redirects: pkg.files.reduce((n, f) => n + f.addresses.filter((a) => !a.includes('?')).length, 0),
    menu: false,
    library: { categories: pkg.categories.length, documents: pkg.files.length, limited: shut, hidden },
    notes,
  };
}


export interface PackageOptions {
  /** Called after each file, with how many are done. */
  onFile?: (done: number, total: number) => void;
  /** Who imports, for the versions' "brought by". */
  userId?: string;
}

/**
 * The package written into the site: categories first, each under its
 * parent, in the plugin's order; then the files, each a document, or a new
 * version of the one an earlier import made; then the old addresses as
 * redirects, and the blocks and links that waited for them.
 */
export async function runDocumentsPackage(store: Store, pkg: DocumentsPackage, options: PackageOptions = {}): Promise<ImportReport> {
  const notes: string[] = [];
  const categoryOf = new Map<number, string>();
  let madeCategories = 0;
  const placed = new Set<number>();
  // Parents before children; beside each other, in the plugin's order, then by name.
  const ordered = [...pkg.categories].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const tooMany: string[] = [];
  while (placed.size < ordered.length) {
    const ready = ordered.filter((c) => !placed.has(c.id) && (c.parent === 0 || placed.has(c.parent)));
    if (!ready.length) break;
    for (const c of ready) {
      placed.add(c.id);
      const known = await store.documentSource(pkg.source, 'category', String(c.id));
      if (known) {
        categoryOf.set(c.id, known);
        continue;
      }
      const parent = c.parent ? (categoryOf.get(c.parent) ?? '') : '';
      if (c.parent && !parent) continue;
      try {
        const made = await store.addDocumentCategory(c.name, parent);
        await store.setDocumentSource(pkg.source, 'category', String(c.id), made.id);
        categoryOf.set(c.id, made.id);
        madeCategories++;
      } catch (error) {
        tooMany.push(`"${c.name}" (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  }
  if (tooMany.length) notes.push(`These categories could not be made, and their files came in no category: ${names(tooMany)}.`);

  const limited = limitedOf(pkg);
  const nameOf = new Map<number, string>();
  let made = 0;
  let versions = 0;
  const refused: string[] = [];
  let done = 0;
  for (const file of pkg.files) {
    try {
      const bytes = pkg.read(file.path);
      const known = await store.documentSource(pkg.source, 'file', String(file.id));
      if (known) {
        // Imported before: a file that changed there is a new version here; what was changed here stays.
        const before = await store.libraryDocument(known);
        const after = await store.addDocumentVersion(known, bytes, options.userId ?? '');
        if (after.file !== before?.file) versions++;
        nameOf.set(file.id, after.name);
      } else {
        const category = categoryOf.get(file.category) ?? '';
        const limit = limited(file) ? { who: 'signed' as const } : null;
        let document = await store.addDocument(bytes, { label: file.name, title: file.title, category, published: !file.hidden, limit, at: file.date }, options.userId ?? '');
        // The same bytes were already a document, which the WordPress import may have copied from a page (d10): it takes its place in the library.
        if (!document.category && category) document = await store.setDocument(document.name, { category, ...(file.title ? { title: file.title } : {}), published: !file.hidden && document.published, limit: limit ?? document.limit });
        else made++;
        await store.setDocumentSource(pkg.source, 'file', String(file.id), document.name);
        nameOf.set(file.id, document.name);
      }
    } catch (error) {
      refused.push(`${file.path} (${error instanceof Error ? error.message : String(error)})`);
    }
    options.onFile?.(++done, pkg.files.length);
  }
  if (refused.length) notes.push(`These files were left out: ${names(refused)}. Media keeps PDF, Word, Excel, PowerPoint, OpenDocument, ZIP and EPUB files, up to 25 MB each.`);

  // The old addresses lead to the documents: each kept, for links in pages imported later, and as a redirect (ADR 0142)
  // where it is a path; one that already led somewhere is left as it was.
  const before = await store.redirects();
  const wanted: Redirect[] = [];
  for (const file of pkg.files) {
    const name = nameOf.get(file.id);
    if (!name) continue;
    for (const address of file.addresses) {
      await store.setDocumentSource(pkg.source, 'address', addressKey(address), name);
      if (!address.includes('?')) wanted.push({ from: address, to: documentPath(name) });
    }
  }
  const asked = normalizeRedirects(wanted);
  const kept = await store.setRedirects([...before, ...asked]);
  const redirects = kept.length - before.length;
  if (before.length + asked.length > MAX_REDIRECTS) notes.push(`A site keeps at most ${MAX_REDIRECTS} redirects, so some old download addresses do not lead anywhere. Links in the imported pages lead to the documents all the same.`);

  const filled = await fillWaiting(store, pkg.site);
  if (filled.waiting) notes.push(`${filled.waiting === 1 ? 'One Documents block still waits' : `${filled.waiting} Documents blocks still wait`} for a list or a file this package does not have.`);
  if (pkg.missing.length) notes.push(`The list names files the package does not hold, which were left out: ${names(pkg.missing)}.`);
  return {
    pages: 0,
    posts: 0,
    entries: 0,
    drafts: 0,
    images: 0,
    documents: made,
    categories: madeCategories,
    versions,
    filled: filled.blocks,
    redirects,
    menu: false,
    notes,
  };
}

/** An old address as it is kept and looked up: its path written strictly, without a slash at the end, and its query as it came. */
function addressKey(address: string): string {
  const [path = '/', query = ''] = address.split('?');
  const strict = strictPath(path);
  const trimmed = strict.length > 1 ? strict.replace(/\/+$/, '') : strict;
  return `${trimmed || '/'}${query ? `?${query}` : ''}`.slice(0, 255);
}

/**
 * Every Documents block that waits for a list or a file of a plugin (ADR
 * 0169 d11), filled from what an import of that plugin's package made; and
 * every link to one of its old addresses, on the old site or written from
 * its root, led to the document's fixed address. Run after a package and
 * after a WordPress import, whichever comes second. Says how many blocks were
 * filled, and how many still wait.
 */
export async function fillWaiting(store: Store, site: string): Promise<{ blocks: number; waiting: number }> {
  const addresses = await store.documentSourceTargets('address');
  let host = '';
  try {
    host = site ? new URL(site).host : '';
  } catch {
    host = '';
  }
  /** The document an address leads to now, or null for any other. */
  const linked = (value: string): string | null => {
    if (!addresses.size || value.length > 1000 || !(value.startsWith('/') || /^https?:\/\//i.test(value))) return null;
    let url: URL;
    try {
      url = new URL(value, 'http://here.invalid');
    } catch {
      return null;
    }
    if (url.host !== 'here.invalid' && url.host !== host) return null;
    const name = addresses.get(addressKey(`${url.pathname}${url.search}`));
    return name ? `${documentPath(name)}${url.hash}` : null;
  };
  // What each waiting block asks for, found first: `changeKept` changes in a plain function.
  const asked = new Map<string, WaitingValue>();
  const keyOf = (w: WaitingValue): string => `${w.from}:${w.kind}:${w.id}`;
  const each = (value: unknown, seen: (w: WaitingValue) => void): void => {
    if (Array.isArray(value)) value.forEach((v) => each(v, seen));
    else if (isObject(value)) {
      if (value.type === 'files' && isObject(value.content)) {
        const w = cleanWaiting(value.content.waiting);
        if (w) seen(w);
      }
      Object.values(value).forEach((v) => each(v, seen));
    }
  };
  await store.changeKept((value) => {
    each(value, (w) => asked.set(keyOf(w), w));
    return { value, count: 0 };
  });
  const found = new Map<string, Record<string, unknown>>();
  for (const [key, w] of asked) {
    if (w.kind === 'file') {
      const name = await store.documentSource(w.from, 'file', String(w.id));
      const document = name ? await store.libraryDocument(name) : null;
      if (document) found.set(key, { items: [{ file: { src: documentPath(document.name), label: document.title }, text: '' }] });
    } else {
      const id = await store.documentSource(w.from, 'category', String(w.id));
      if (id) found.set(key, { category: id, below: w.kind === 'tree' });
    }
  }
  await store.changeKept((value) => {
    let count = 0;
    const walk = (v: unknown): unknown => {
      if (typeof v === 'string') {
        const to = linked(v);
        if (to) count++;
        return to ?? v;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (!isObject(v)) return v;
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v)) out[k] = walk(inner);
      if (out.type === 'files' && isObject(out.content)) {
        const w = cleanWaiting(out.content.waiting);
        const fill = w ? found.get(keyOf(w)) : undefined;
        if (fill) {
          out.content = { ...out.content, ...fill, waiting: null };
          count++;
        }
      }
      return out;
    };
    return { value: walk(value), count };
  });
  const left = new Set<string>();
  for (const key of asked.keys()) if (!found.has(key)) left.add(key);
  return { blocks: found.size, waiting: left.size };
}

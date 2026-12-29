/**
 * A WP-Filebase library brought in as a package (ADR 0169 d11).
 *
 * WP-Filebase keeps its categories, files and rights in tables of its own
 * (`wp_wpfb_cats`, `wp_wpfb_files`) and its files in a folder of its own, so
 * WordPress's export file holds none of them. They come as a ZIP: a
 * `documents.json` at its root, which says what each category and file is,
 * and the files under `files/`, at their path in WP-Filebase's folder.
 *
 * ```json
 * { "format": "uhlaka-documents", "version": 1, "source": "wp-filebase", "site": "https://old.example",
 *   "categories": [{ "id": 3, "parent": 0, "name": "Reports", "path": "reports", "order": 0, "limited": false }],
 *   "files": [{ "id": 12, "category": 3, "title": "Annual report", "description": "", "date": "2024-03-01 10:00:00",
 *               "hidden": false, "limited": false, "downloads": 34, "path": "reports/annual-2024.pdf", "name": "annual-2024.pdf" }] }
 * ```
 *
 * The import makes the categories and the documents, remembers WP-Filebase's
 * ids (`document_sources`), so that a second import updates instead of
 * doubling and the shortcodes of pages can be read; fills every Documents
 * block a WordPress import left waiting for a list or a file; and leads the
 * old download addresses to the documents' fixed ones.
 */
import { cleanWaiting, documentPath, isObject, MAX_REDIRECTS, normalizeRedirects, type Redirect, str, strictPath, type WaitingValue } from '../core/index.ts';
import { type ZipEntry, unzipFiles } from '../site/zip.ts';
import type { Store } from '../site/store.ts';
import type { ImportReport } from './run.ts';

/** What the package is called inside, at its root. */
export const PACKAGE_INDEX = 'documents.json';
/** Where its files are, inside. */
const FILES = 'files/';
/** What `source` the import's ids are kept under. */
const SOURCE = 'wp-filebase';

/** The most a package may hold: files, and bytes unpacked. The admin takes less, by the size of what is sent (`IMPORT_MAX_BYTES`). */
export const PACKAGE_LIMITS = { entries: 50_000, total: 8 * 1024 * 1024 * 1024 };

export interface PackageCategory {
  id: number;
  /** 0 at the top. */
  parent: number;
  name: string;
  order: number;
  /** WP-Filebase gave it to some roles only. */
  limited: boolean;
}

export interface PackageFile {
  id: number;
  /** 0 in none. */
  category: number;
  title: string;
  /** When it was added there, as an ISO date; '' when unknown. */
  date: string;
  /** Offline in WP-Filebase. */
  hidden: boolean;
  limited: boolean;
  /** Its path in WP-Filebase's folder: `reports/annual-2024.pdf`. Its download address was `/download/<path>`. */
  path: string;
  /** Its file name: `annual-2024.pdf`. Its other address was `/wpfb-file/<name>`. */
  name: string;
}

/** A package read, its files not unpacked until each is stored. */
export interface DocumentsPackage {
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

/** A path inside WP-Filebase's folder, as written: relative, with no part that climbs. */
function cleanFilePath(raw: unknown): string {
  const path = str(raw, 500).replace(/\\/g, '/').replace(/^\/+/, '');
  return path && !path.split('/').some((part) => !part || part === '.' || part === '..') ? path : '';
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
  if (raw.source !== SOURCE) throw new Error(`${PACKAGE_INDEX} comes from ${str(raw.source, 40) || 'an unknown program'}; this version reads only WP-Filebase's`);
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
    });
  }
  return {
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
  if (shut) notes.push(`${shut === 1 ? 'One file was' : `${shut} files were`} for some roles only in WP-Filebase: here ${shut === 1 ? 'it opens' : 'they open'} to visitors signed in. Visitor accounts must be on for anyone else to open ${shut === 1 ? 'it' : 'them'}; you can choose member levels instead in Media.`);
  const hidden = pkg.files.filter((f) => f.hidden).length;
  if (hidden) notes.push(`${hidden === 1 ? 'One file was' : `${hidden} files were`} offline in WP-Filebase, and ${hidden === 1 ? 'comes' : 'come'} withdrawn: no one can open ${hidden === 1 ? 'it' : 'them'} until you publish ${hidden === 1 ? 'it' : 'them'} in Media.`);
  if (pkg.missing.length) notes.push(`The list names files the package does not hold, which are left out: ${names(pkg.missing)}.`);
  notes.push('Descriptions and download counts are not kept here.');
  return {
    kind: 'documents' as const,
    site: { name: 'WP-Filebase', url: pkg.site },
    pages: 0,
    posts: 0,
    types: [],
    others: [],
    categories: [],
    images: 0,
    redirects: pkg.files.length * 2,
    menu: false,
    library: { categories: pkg.categories.length, documents: pkg.files.length, limited: shut, hidden },
    notes,
  };
}

/** The two addresses WP-Filebase served a file at, with no slash at the end. */
const oldAddresses = (file: PackageFile): string[] => [strictPath(`/download/${file.path}`), strictPath(`/wpfb-file/${file.name}`)];

export interface PackageOptions {
  /** Called after each file, with how many are done. */
  onFile?: (done: number, total: number) => void;
  /** Who imports, for the versions' "brought by". */
  userId?: string;
}

/**
 * The package written into the site: categories first, each under its
 * parent, in WP-Filebase's order; then the files, each a document, or a new
 * version of the one an earlier import made; then the old addresses as
 * redirects, and the blocks and links that waited for them.
 */
export async function runDocumentsPackage(store: Store, pkg: DocumentsPackage, options: PackageOptions = {}): Promise<ImportReport> {
  const notes: string[] = [];
  const categoryOf = new Map<number, string>();
  let madeCategories = 0;
  const placed = new Set<number>();
  // Parents before children; beside each other, in WP-Filebase's order, then by name.
  const ordered = [...pkg.categories].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const tooMany: string[] = [];
  while (placed.size < ordered.length) {
    const ready = ordered.filter((c) => !placed.has(c.id) && (c.parent === 0 || placed.has(c.parent)));
    if (!ready.length) break;
    for (const c of ready) {
      placed.add(c.id);
      const known = await store.documentSource(SOURCE, 'category', String(c.id));
      if (known) {
        categoryOf.set(c.id, known);
        continue;
      }
      const parent = c.parent ? (categoryOf.get(c.parent) ?? '') : '';
      if (c.parent && !parent) continue;
      try {
        const made = await store.addDocumentCategory(c.name, parent);
        await store.setDocumentSource(SOURCE, 'category', String(c.id), made.id);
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
      const known = await store.documentSource(SOURCE, 'file', String(file.id));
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
        await store.setDocumentSource(SOURCE, 'file', String(file.id), document.name);
        nameOf.set(file.id, document.name);
      }
    } catch (error) {
      refused.push(`${file.path} (${error instanceof Error ? error.message : String(error)})`);
    }
    options.onFile?.(++done, pkg.files.length);
  }
  if (refused.length) notes.push(`These files were left out: ${names(refused)}. Media keeps PDF, Word, Excel, PowerPoint, OpenDocument, ZIP and EPUB files, up to 25 MB each.`);

  // The old download addresses lead to the documents (ADR 0142); one already led somewhere is left as it was.
  const before = await store.redirects();
  const wanted: Redirect[] = pkg.files.flatMap((file) => {
    const name = nameOf.get(file.id);
    return name ? oldAddresses(file).map((from) => ({ from, to: documentPath(name) })) : [];
  });
  const kept = await store.setRedirects([...before, ...normalizeRedirects(wanted)]);
  const redirects = kept.length - before.length;
  if (before.length + normalizeRedirects(wanted).length > MAX_REDIRECTS) notes.push(`A site keeps at most ${MAX_REDIRECTS} redirects, so some old download addresses do not lead anywhere. Links in the imported pages lead to the documents all the same.`);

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

/** The document an old address of the old site leads to, from the redirects an import of the package wrote. */
function oldLinks(redirects: readonly Redirect[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of redirects) {
    if (!/^\/(download|wpfb-file)\//.test(r.from) || !r.to.startsWith(documentPath(''))) continue;
    out.set(r.from.replace(/\/$/, ''), r.to);
  }
  return out;
}

/**
 * Every Documents block that waits for a WP-Filebase list or file (ADR 0169
 * d11), filled from what an import of the package made; and every link to an
 * old download address (`/download/…`, `/wpfb-file/…`, `?wpfb_dl=<id>`) on
 * the old site led to the document's fixed address. Run after a package and
 * after a WordPress import, whichever comes second. Says how many blocks were
 * filled, and how many still wait.
 */
export async function fillWaiting(store: Store, site: string): Promise<{ blocks: number; waiting: number }> {
  const categories = new Map<number, string | null>();
  const files = new Map<number, string | null>();
  const category = async (n: number): Promise<string | null> => {
    if (!categories.has(n)) categories.set(n, await store.documentSource(SOURCE, 'category', String(n)));
    return categories.get(n) ?? null;
  };
  const file = async (n: number): Promise<string | null> => {
    if (!files.has(n)) files.set(n, await store.documentSource(SOURCE, 'file', String(n)));
    return files.get(n) ?? null;
  };
  const links = oldLinks(await store.redirects());
  let host = '';
  try {
    host = site ? new URL(site).host : '';
  } catch {
    host = '';
  }
  // What each waiting block becomes, and each old address, found first: `changeKept` changes in a plain function.
  const found = new Map<string, Record<string, unknown> | null>();
  const keyOf = (w: WaitingValue): string => `${w.kind}:${w.id}`;
  const resolve = async (w: WaitingValue): Promise<void> => {
    const key = keyOf(w);
    if (found.has(key)) return;
    if (w.kind === 'file') {
      const name = await file(w.id);
      const document = name ? await store.libraryDocument(name) : null;
      found.set(key, document ? { items: [{ file: { src: documentPath(document.name), label: document.title }, text: '' }] } : null);
    } else {
      const id = await category(w.id);
      found.set(key, id ? { category: id, below: w.kind === 'tree' } : null);
    }
  };
  const ids = new Map<number, string | null>();
  /** The document an address leads to, or null for any other: an old download address on the old site, or a relative one. */
  const linked = (value: string): string | null => {
    if (!/\/download\/|\/wpfb-file\/|wpfb_dl=/.test(value)) return null;
    let url: URL;
    try {
      url = new URL(value, 'http://here.invalid');
    } catch {
      return null;
    }
    if (url.host !== 'here.invalid' && url.host !== host) return null;
    const dl = Number(url.searchParams.get('wpfb_dl'));
    if (dl) {
      const name = ids.get(dl);
      return name ? `${documentPath(name)}${url.hash}` : null;
    }
    const to = links.get(strictPath(url.pathname).replace(/\/$/, ''));
    return to ? `${to}${url.hash}` : null;
  };
  // First pass: what is asked for.
  const asked: WaitingValue[] = [];
  const dls = new Set<number>();
  const look = (value: unknown): void => {
    if (typeof value === 'string') {
      const m = /[?&]wpfb_dl=(\d+)/.exec(value);
      if (m) dls.add(Number(m[1]));
    } else if (Array.isArray(value)) value.forEach(look);
    else if (isObject(value)) {
      if (value.type === 'files' && isObject(value.content)) {
        const waiting = cleanWaiting(value.content.waiting);
        if (waiting) asked.push(waiting);
      }
      Object.values(value).forEach(look);
    }
  };
  await store.changeKept((value) => {
    look(value);
    return { value, count: 0 };
  });
  for (const w of asked) await resolve(w);
  for (const n of dls) ids.set(n, await file(n));
  let blocks = 0;
  let waiting = 0;
  const change = (value: unknown): { value: unknown; count: number } => {
    let count = 0;
    const walk = (v: unknown): unknown => {
      if (typeof v === 'string') {
        const to = linked(v);
        if (to) {
          count++;
          return to;
        }
        return v;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (!isObject(v)) return v;
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v)) out[k] = walk(inner);
      if (out.type === 'files' && isObject(out.content)) {
        const w = cleanWaiting(out.content.waiting);
        if (w) {
          const fill = found.get(keyOf(w));
          if (fill) {
            out.content = { ...out.content, ...fill, waiting: null };
            count++;
          }
        }
      }
      return out;
    };
    return { value: walk(value), count };
  };
  await store.changeKept(change);
  // Counted once more, as they now are: a block in a draft and the same in what visitors see are one.
  const left = new Set<string>();
  await store.changeKept((value) => {
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (isObject(v)) {
        if (v.type === 'files' && isObject(v.content)) {
          const w = cleanWaiting(v.content.waiting);
          if (w) left.add(String(v.id));
        }
        Object.values(v).forEach(walk);
      }
    };
    walk(value);
    return { value, count: 0 };
  });
  waiting = left.size;
  blocks = new Set(asked.map(keyOf)).size - new Set(asked.filter((w) => !found.get(keyOf(w))).map(keyOf)).size;
  return { blocks: Math.max(0, blocks), waiting };
}

/**
 * The library of documents (ADR 0169): every document of the media library
 * has a title, a category, earlier versions and an address that does not
 * change, `/media/documents/<name>`, which leads to its current version.
 *
 * What is said here is the same for the store, the server and the admin:
 * how a name is made, what an address is, how a category is cleaned.
 */
import { type Audience, normalizeAudience } from './audience.ts';
import { FILE_TYPES, MEDIA_PREFIX, mediaKindOf, type FileExt } from './media.ts';
import type { Block } from './blocks.ts';
import { isObject, slugify, str } from './util.ts';

/** Where a document is served (d3). `/media/` is the site's own, so no page loses its address. */
export const DOCUMENTS_PREFIX = `${MEDIA_PREFIX}documents/`;

/** How many earlier versions a document keeps (d4), besides the current one. */
export const DOCUMENT_VERSIONS_KEPT = 10;

/** The extensions of the files that are documents (d1): PDF, office files, archives. */
export const DOCUMENT_EXTS = (Object.keys(FILE_TYPES) as FileExt[]).filter((ext) => mediaKindOf(`x.${ext}`) === 'document');

const NAME = new RegExp(`^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\\.(${DOCUMENT_EXTS.join('|')})$`);

/** The longest name, its extension included. */
export const DOCUMENT_NAME_MAX = 120;

/** Whether this is a document's name, as its address ends: `price-list-2026.pdf`. */
export const isDocumentName = (v: unknown): v is string => typeof v === 'string' && v.length <= DOCUMENT_NAME_MAX && NAME.test(v);

/** A document's fixed address. */
export const documentPath = (name: string): string => `${DOCUMENTS_PREFIX}${name}`;

/** The document a link leads to by its fixed address, or null for any other address. A query or a fragment is not part of it. */
export function documentNameOf(src: string): string | null {
  if (!src.startsWith(DOCUMENTS_PREFIX)) return null;
  const name = (src.slice(DOCUMENTS_PREFIX.length).split(/[?#]/)[0] as string).toLowerCase();
  return isDocumentName(name) ? name : null;
}

/**
 * The name a file gets (d3): its file name, or the title, made safe for an
 * address, with the extension its bytes say it is. "Listă de prețuri 2026.PDF"
 * → `lista-de-preturi-2026.pdf`. Never empty: a name with nothing usable is
 * `document.<ext>`.
 */
export function documentName(label: unknown, ext: string): string {
  const raw = str(label, 300).trim();
  // The file's own extension goes: the bytes say what it is.
  const base = raw.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const parts = base
    .split('.')
    .map((part) => slugify(part))
    .filter(Boolean);
  const room = DOCUMENT_NAME_MAX - ext.length - 1;
  const stem = parts.join('.').slice(0, room).replace(/[.-]+$/, '') || 'document';
  return `${stem}.${ext}`;
}

/** The same name with a number before its extension, to tell it from one taken: `price-list-2.pdf`. */
export function numberedName(name: string, n: number): string {
  const at = name.lastIndexOf('.');
  const tail = `-${n}${name.slice(at)}`;
  return `${name.slice(0, at).slice(0, DOCUMENT_NAME_MAX - tail.length).replace(/[.-]+$/, '')}${tail}`;
}

/** A category of documents (d2): a tree, each named by the author, with an address part made from its name. */
export interface DocumentCategory {
  id: string;
  /** The category it sits in; '' at the top. */
  parent: string;
  name: string;
  slug: string;
  /** Its place among the categories beside it. */
  position: number;
}

/** Who may open a document (d6): everyone (null), visitors signed in, or members of chosen levels. */
export type DocumentLimit = Extract<Audience, { who: 'signed' } | { who: 'members' }> | null;

/** A limit from untrusted input; anything else is everyone. An extension's audience is not one a document takes. */
export function cleanDocumentLimit(raw: unknown): DocumentLimit {
  const audience = normalizeAudience(raw);
  return audience && audience.who !== 'extension' ? audience : null;
}

/** A version of a document (d4): the file, named by its bytes, with its size, date and who brought it. */
export interface DocumentVersion {
  file: string;
  size: number;
  at: string;
  /** Who brought it: a person's name, or '' when it was the program (an import, the move of d8). */
  by: string;
}

/** A document of the library, as the store lists it. */
export interface LibraryDocument {
  name: string;
  title: string;
  /** Its category's id; '' for none. */
  category: string;
  /** The current version's file, `<hash>.<ext>`. */
  file: string;
  size: number;
  type: string;
  published: boolean;
  limit: DocumentLimit;
  createdAt: string;
  updatedAt: string;
  /** When its current version came: the date a list of documents shows and sorts by (d9). */
  at: string;
  /** How many versions it has, the current one included. */
  versions: number;
  path: string;
}

/** What the admin may change of a document. Left out, a field stays as it is. */
export interface DocumentChange {
  title?: string;
  category?: string;
  published?: boolean;
  limit?: DocumentLimit;
  /** A new name: the old one keeps leading to it (d3). */
  name?: string;
}

/** A change from untrusted input. */
export function cleanDocumentChange(raw: unknown): DocumentChange {
  if (!isObject(raw)) return {};
  const out: DocumentChange = {};
  if (raw.title !== undefined) out.title = str(raw.title, 200).trim();
  if (raw.category !== undefined) out.category = str(raw.category, 40);
  if (typeof raw.published === 'boolean') out.published = raw.published;
  if (raw.limit !== undefined) out.limit = cleanDocumentLimit(raw.limit);
  if (raw.name !== undefined) out.name = str(raw.name, DOCUMENT_NAME_MAX * 2).trim().toLowerCase();
  return out;
}

/** A category's name, cleaned: one line, at most 100 characters. */
export const cleanCategoryName = (raw: unknown): string => str(raw, 100).replace(/\s+/g, ' ').trim();

/**
 * The ids of a category and of every category under it, in the tree given:
 * what a list "with its subcategories" shows (d9), and what moving a category
 * under itself would break.
 */
export function categoryAndBelow(categories: readonly DocumentCategory[], id: string): Set<string> {
  const found = new Set<string>([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of categories) {
      if (c.parent && found.has(c.parent) && !found.has(c.id)) {
        found.add(c.id);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * What a set of files dropped on Media will do (d5): for each, the name it
 * would have, and the document already holding that name, whose new version
 * it would be; or none, and it would be a new document.
 */
export interface DocumentPlan {
  label: string;
  name: string;
  /** The document that has this name, in any category: the file becomes its new version. */
  replaces: { name: string; title: string; category: string } | null;
}

/**
 * A value of a page, an entry or the settings with every link to one address
 * put on another (d3, d8): a link's or a file's address, exactly as it is
 * written. `count` says how many places changed; nothing else is touched.
 */
export function replaceLinkIn(value: unknown, from: string, to: string): { value: unknown; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (v === from) {
      count++;
      return to;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([key, inner]) => [key, walk(inner)]));
  };
  const next = walk(value);
  return { value: count ? next : value, count };
}

/** A document's title from the name its file was uploaded under: without its extension. */
export const titleFromLabel = (label: unknown): string => str(label, 200).trim().replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();

/** How a category's list is ordered (d9): by title or by date, each either way. '' is by title. */
export const DOCUMENT_SORTS = ['title', 'title-desc', 'date', 'date-desc'] as const;
export type DocumentSort = (typeof DOCUMENT_SORTS)[number];

/** How many documents a list shows at once with the site's script, and past which it offers a search (d9). */
export const DOCUMENT_PAGE = 25;

/** A document as a list on the site shows it: drawn when the page is, never kept in the page. */
export interface ListedDocument {
  title: string;
  /** Its fixed address (d3). */
  href: string;
  /** Its kind in letters: `pdf`, `docx`. */
  ext: string;
  /** When its current version came (`at`). */
  at: string;
  size: number;
}

/** What the lists of documents are drawn from: the library's documents and its categories. */
export interface DocumentLibrary {
  documents: readonly LibraryDocument[];
  categories: readonly DocumentCategory[];
}

/** A list's order from untrusted input; '' and anything unknown is by title. */
export const cleanDocumentSort = (raw: unknown): DocumentSort => (DOCUMENT_SORTS.includes(raw as DocumentSort) ? (raw as DocumentSort) : 'title');

const byTitle = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * The documents a Documents block shows for a category (d9): published, open
 * to everyone, in the category, or in it and every category under it, in the
 * order asked. A withdrawn document, or one only some visitors may open, is
 * never listed: the list is drawn once for every visitor. A category that is
 * no longer there lists nothing.
 */
export function documentsIn(library: DocumentLibrary, category: string, below: boolean, sort: unknown): ListedDocument[] {
  if (!category || !library.categories.some((c) => c.id === category)) return [];
  const within = below ? categoryAndBelow(library.categories, category) : new Set([category]);
  const order = cleanDocumentSort(sort);
  const listed = library.documents
    .filter((d) => d.published && !d.limit && within.has(d.category))
    .map((d): ListedDocument => ({ title: d.title, href: d.path, ext: d.name.slice(d.name.lastIndexOf('.') + 1), at: d.at, size: d.size }));
  const title = (a: ListedDocument, b: ListedDocument): number => byTitle.compare(a.title, b.title) || a.href.localeCompare(b.href);
  const date = (a: ListedDocument, b: ListedDocument): number => a.at.localeCompare(b.at);
  // The newest first keeps those of one day by title, A to Z, as the site's script does.
  const compare = { title, 'title-desc': (a: ListedDocument, b: ListedDocument) => title(b, a), date: (a: ListedDocument, b: ListedDocument) => date(a, b) || title(a, b), 'date-desc': (a: ListedDocument, b: ListedDocument) => date(b, a) || title(a, b) }[order];
  return listed.sort(compare);
}

/** Whether a Documents block shows a category rather than files chosen one by one. */
const showsCategory = (block: Block): boolean => block.type === 'files' && typeof block.content.category === 'string' && block.content.category !== '';

/**
 * The blocks with each Documents block that shows a category holding its
 * documents, as `content.listed` (d9), for drawing. The same array when no
 * block shows one, so what is kept by what it is drawn from stays kept
 * (ADR 0099); otherwise the page's inputs change with the list, and only the
 * pages that show it are drawn again.
 */
export function fillDocuments(blocks: Block[], library: DocumentLibrary | null | undefined): Block[] {
  if (!library || !blocks.some(function has(b: Block): boolean { return showsCategory(b) || (b.children ?? []).some(has); })) return blocks;
  const walk = (list: Block[]): Block[] =>
    list.map((block) => {
      if (showsCategory(block)) return { ...block, content: { ...block.content, listed: documentsIn(library, String(block.content.category), block.content.below === true, block.content.sort) } };
      return block.children ? { ...block, children: walk(block.children) } : block;
    });
  return walk(blocks);
}

/** A page or a section with its lists of documents filled, its translations' own blocks too. */
export function fillPageDocuments<T extends { blocks: Block[]; translations?: Record<string, { blocks?: Block[] | null | undefined } & object> | undefined }>(page: T, library: DocumentLibrary | null | undefined): T {
  if (!library) return page;
  const blocks = fillDocuments(page.blocks, library);
  let translations = page.translations;
  if (translations) {
    const next = Object.fromEntries(Object.entries(translations).map(([language, t]) => [language, t.blocks ? { ...t, blocks: fillDocuments(t.blocks, library) } : t]));
    if (Object.entries(next).some(([language, t]) => t !== translations?.[language])) translations = next as typeof translations;
  }
  return blocks === page.blocks && translations === page.translations ? page : { ...page, blocks, ...(translations ? { translations } : {}) };
}

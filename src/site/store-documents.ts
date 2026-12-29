import {
  categoryAndBelow,
  cleanCategoryName,
  cleanDocumentChange,
  DOCUMENT_VERSIONS_KEPT,
  type DocumentCategory,
  type DocumentLimit,
  type DocumentPlan,
  type DocumentVersion,
  documentName,
  documentNameOf,
  documentPath,
  fileExt,
  isDocumentName,
  isMediaName,
  type LibraryDocument,
  MAX_BYTES,
  MEDIA_TYPES,
  type MediaExt,
  mediaKindOf,
  mediaNameOf,
  mediaPath,
  mediaExt,
  numberedName,
  replaceLinkIn,
  slugify,
  str,
  titleFromLabel,
  cleanDocumentLimit,
} from '../core/index.ts';
import { type MediaItem, type TrashItem } from './store-base.ts';
import { StoreMedia } from './store-media.ts';

interface DocumentRow {
  name: string;
  title: string;
  category: string;
  file: string;
  published: number | string;
  audience: string;
  created_at: string;
  updated_at: string;
  size: number | string | null;
  versions: number | string | null;
  at: string | null;
}

const LIST = `SELECT d.name, d.title, d.category, d.file, d.published, d.audience, d.created_at, d.updated_at,
  (SELECT v.size FROM document_versions v WHERE v.document = d.name AND v.file = d.file) AS size,
  (SELECT COUNT(*) FROM document_versions v WHERE v.document = d.name) AS versions,
  (SELECT v.at FROM document_versions v WHERE v.document = d.name AND v.file = d.file) AS at
  FROM documents d`;

/** The trash's kind for a document (ADR 0155, ADR 0169 d12): no content type's id starts with `_`. */
export const DOCUMENT_TRASH = '_document';

/** The same office format before and after 2007: a file of one is taken as a new version of a document of the other (d5). */
const SIBLING_FORMATS: Record<string, string> = { doc: 'docx', docx: 'doc', xls: 'xlsx', xlsx: 'xls', ppt: 'pptx', pptx: 'ppt' };

/** `report.xls` for `report.xlsx`, and back; the name itself for any other kind. */
export function formatSibling(name: string): string {
  const dot = name.lastIndexOf('.');
  const other = SIBLING_FORMATS[name.slice(dot + 1)];
  return other ? `${name.slice(0, dot)}.${other}` : name;
}

/** A document not in the trash, for a query on `documents d`. */
const NOT_TRASHED = `NOT EXISTS (SELECT 1 FROM trash t WHERE t.kind = '${DOCUMENT_TRASH}' AND t.slug = d.name)`;

/** The most categories a site keeps: a library, not a file system. */
const CATEGORIES_MAX = 500;

/**
 * The library of documents (ADR 0169): every document of Media with its
 * title, category, versions and fixed address. The files are kept where the
 * files sold are (ADR 0163, d6), never at the public bucket's address, and
 * read only through `/media/documents/<name>`, which the runtime answers.
 *
 * Media still lists documents among its files (`media()`, below), each by its
 * current version's file and with its fixed address as `path`, so every
 * place that picks a file from the library links to that address.
 */
export abstract class StoreDocuments extends StoreMedia {
  /** Every category, by place, then name. */
  async documentCategories(): Promise<DocumentCategory[]> {
    const rows = await this.rows<{ id: string; parent: string; name: string; slug: string; position: number | string }>('SELECT id, parent, name, slug, position FROM document_categories ORDER BY position, name, id');
    return rows.map((r) => ({ id: r.id, parent: r.parent, name: r.name, slug: r.slug, position: Number(r.position) }));
  }

  /** A new category (d2), at the end of those beside it; its address part is made from its name, unique among them. */
  async addDocumentCategory(name: unknown, parent: unknown = ''): Promise<DocumentCategory> {
    const all = await this.documentCategories();
    if (all.length >= CATEGORIES_MAX) throw new Error(`a site has at most ${CATEGORIES_MAX} categories of documents`);
    const clean = cleanCategoryName(name);
    if (!clean) throw new Error('a category has a name');
    const under = str(parent, 40);
    if (under && !all.some((c) => c.id === under)) throw new Error('no such category');
    const id = `c_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const beside = all.filter((c) => c.parent === under);
    const slug = this.freeSlug(clean, beside);
    const position = beside.reduce((most, c) => Math.max(most, c.position + 1), 0);
    await this.run('INSERT INTO document_categories (id, parent, name, slug, position) VALUES (?, ?, ?, ?, ?)', [id, under, clean, slug, position]);
    return { id, parent: under, name: clean, slug, position };
  }

  /** A category renamed, moved under another (never under itself), or given another place among those beside it. */
  async setDocumentCategory(id: string, change: { name?: unknown; parent?: unknown; position?: unknown }): Promise<DocumentCategory> {
    const all = await this.documentCategories();
    const now = all.find((c) => c.id === id);
    if (!now) throw new Error('no such category');
    const next = { ...now };
    if (change.parent !== undefined) {
      const parent = str(change.parent, 40);
      if (parent && !all.some((c) => c.id === parent)) throw new Error('no such category');
      if (parent && categoryAndBelow(all, id).has(parent)) throw new Error('a category cannot sit inside itself');
      next.parent = parent;
    }
    if (change.name !== undefined) {
      const name = cleanCategoryName(change.name);
      if (!name) throw new Error('a category has a name');
      next.name = name;
    }
    if (next.name !== now.name || next.parent !== now.parent) next.slug = this.freeSlug(next.name, all.filter((c) => c.parent === next.parent && c.id !== id));
    if (change.position !== undefined && Number.isFinite(Number(change.position))) next.position = Math.max(0, Math.min(100_000, Math.floor(Number(change.position))));
    await this.run('UPDATE document_categories SET parent = ?, name = ?, slug = ?, position = ? WHERE id = ?', [next.parent, next.name, next.slug, next.position, id]);
    return next;
  }

  /** A category taken away; one that still holds documents or categories is not (d2). */
  async deleteDocumentCategory(id: string): Promise<void> {
    if (await this.row('SELECT id FROM document_categories WHERE parent = ?', [id])) throw new Error('this category holds other categories: move or delete them first');
    // One in the trash does not hold it: put back, it goes in no category.
    if (await this.row(`SELECT d.name FROM documents d WHERE d.category = ? AND ${NOT_TRASHED}`, [id])) throw new Error('this category holds documents: move or delete them first');
    await this.run('DELETE FROM document_categories WHERE id = ?', [id]);
  }

  private freeSlug(name: string, beside: DocumentCategory[]): string {
    const base = slugify(name) || 'category';
    let slug = base;
    for (let n = 2; beside.some((c) => c.slug === slug); n++) slug = `${base}-${n}`;
    return slug;
  }

  /** Every document of the library, by title; those in the trash are not (d12). */
  async libraryDocuments(): Promise<LibraryDocument[]> {
    return (await this.rows<DocumentRow>(`${LIST} WHERE ${NOT_TRASHED} ORDER BY d.title, d.name`)).map((r) => this.documentOf(r));
  }

  /** Whether a document is in the trash (d12). */
  async documentTrashed(name: string): Promise<boolean> {
    return !!(await this.row('SELECT id FROM trash WHERE kind = ? AND slug = ?', [DOCUMENT_TRASH, name]));
  }

  /** One document with its versions, newest first, and who brought each; null when there is none by that name. */
  async libraryDocument(name: string): Promise<(LibraryDocument & { history: DocumentVersion[] }) | null> {
    const row = isDocumentName(name) ? await this.row<DocumentRow>(`${LIST} WHERE d.name = ?`, [name]) : null;
    if (!row) return null;
    const versions = await this.rows<{ file: string; size: number | string; at: string; brought_by: string | null }>(
      'SELECT v.file, v.size, v.at, u.name AS brought_by FROM document_versions v LEFT JOIN users u ON u.id = v.user_id WHERE v.document = ? ORDER BY v.at DESC, v.file',
      [name],
    );
    return { ...this.documentOf(row), history: versions.map((v) => ({ file: v.file, size: Number(v.size), at: String(v.at), by: v.brought_by ? String(v.brought_by) : '' })) };
  }

  private documentOf(r: DocumentRow): LibraryDocument {
    let limit: DocumentLimit = null;
    try {
      limit = r.audience ? cleanDocumentLimit(JSON.parse(r.audience)) : null;
    } catch {
      limit = null;
    }
    return {
      name: r.name,
      title: r.title,
      category: r.category,
      file: r.file,
      size: Number(r.size ?? 0),
      type: MEDIA_TYPES[r.file.split('.').pop() as MediaExt] ?? 'application/octet-stream',
      published: Number(r.published) === 1,
      limit,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      at: String(r.at ?? r.updated_at),
      versions: Number(r.versions ?? 0),
      path: documentPath(r.name),
    };
  }

  /**
   * The document an address of it leads to now (d3, d8): its name, one it
   * had before, or the `<hash>.<ext>` it was served at before this library.
   * Returns the document's name now, or null.
   */
  async documentAt(address: string): Promise<string | null> {
    if (isDocumentName(address) && (await this.row('SELECT name FROM documents WHERE name = ?', [address]))) return address;
    if (!isDocumentName(address) && !isMediaName(address)) return null;
    return (await this.row<{ document: string }>('SELECT document FROM document_addresses WHERE address = ?', [address]))?.document ?? null;
  }

  /**
   * A document and its current version's file, read only as it is sent;
   * null when there is none by that name. Whether it is published, and who
   * may open it, is the caller's to decide (the runtime).
   */
  async documentFile(name: string): Promise<{ document: LibraryDocument; type: string; blob: Blob } | null> {
    const row = isDocumentName(name) ? await this.row<DocumentRow>(`${LIST} WHERE d.name = ?`, [name]) : null;
    if (!row) return null;
    const document = this.documentOf(row);
    const blob = await this.shopRead(document.file);
    return blob ? { document, type: document.type, blob } : null;
  }

  /**
   * What dropping these files on Media would do (d5): each file's name, and
   * the document already holding it, whose new version it would be.
   */
  async planDocuments(labels: unknown[]): Promise<DocumentPlan[]> {
    const out: DocumentPlan[] = [];
    for (const raw of labels.slice(0, 1000)) {
      const label = str(raw, 300).trim();
      const ext = /\.([A-Za-z0-9]{2,5})$/.exec(label)?.[1]?.toLowerCase() ?? '';
      const name = documentName(label, ext || 'pdf');
      const at = (await this.documentAt(name)) ?? (await this.documentAt(formatSibling(name)));
      // One in the trash is not given a new version: the file becomes a new document, numbered (d12).
      const found = at && !(await this.documentTrashed(at)) ? await this.row<{ name: string; title: string; category: string }>('SELECT name, title, category FROM documents WHERE name = ?', [at]) : null;
      out.push({ label, name, replaces: found ? { name: found.name, title: found.title, category: found.category } : null });
    }
    return out;
  }

  /** The bytes of a document checked as the library checks any file (ADR 0046): what they are, and how heavy. */
  private documentBytes(bytes: Uint8Array): { ext: string; file: string } {
    const ext = fileExt(bytes);
    if (!ext || mediaKindOf(`x.${ext}`) !== 'document') throw new Error('not a document this site takes: PDF, Word, Excel, PowerPoint (also from before 2007), OpenDocument, ZIP or EPUB');
    if (bytes.length > MAX_BYTES.document) throw new Error(`a document is at most ${MAX_BYTES.document / 1024 / 1024} MB`);
    return { ext, file: `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}` };
  }

  /** Keeps a version's bytes where files sold are (d6), and checks they arrived whole. */
  private async keepDocumentFile(file: string, bytes: Uint8Array): Promise<void> {
    if ((await this.shop.read(file))?.size === bytes.length) return;
    await this.shop.write(file, bytes);
    const back = await this.shop.read(file);
    if (!back || back.size !== bytes.length) throw new Error(`the document did not arrive whole in ${this.shop.where}`);
  }

  /** A name no document has, and no address of one: the one asked for, else numbered. */
  private async freeName(wanted: string): Promise<string> {
    let name = wanted;
    for (let n = 2; await this.documentAt(name); n++) name = numberedName(wanted, n);
    return name;
  }

  /**
   * A new document (d1): named from `label` (its file name) made safe for
   * an address, numbered when that name is taken, so a published document is
   * never replaced without being asked (d5 asks with {@link addDocumentVersion}).
   * The same bytes as a document's current version give that document back.
   */
  async addDocument(bytes: Uint8Array, given: { label?: unknown; title?: unknown; category?: unknown; published?: boolean; limit?: unknown; at?: string } = {}, userId = ''): Promise<LibraryDocument> {
    const { ext, file } = this.documentBytes(bytes);
    const same = await this.row<{ name: string }>(`SELECT d.name FROM documents d WHERE d.file = ? AND ${NOT_TRASHED} ORDER BY d.created_at, d.name`, [file]);
    if (same) return (await this.libraryDocument(same.name)) as LibraryDocument;
    const category = str(given.category, 40);
    if (category && !(await this.row('SELECT id FROM document_categories WHERE id = ?', [category]))) throw new Error('no such category');
    const label = str(given.label, 300).trim();
    const name = await this.freeName(documentName(label || str(given.title, 200), ext));
    const title = str(given.title, 200).trim() || titleFromLabel(label) || name;
    const limit = cleanDocumentLimit(given.limit);
    // An import gives the date the old site had (ADR 0169 d11), never one to come.
    const then = given.at ? new Date(given.at) : null;
    const now = then && Number.isFinite(then.getTime()) && then.getTime() <= Date.now() ? then.toISOString() : new Date().toISOString();
    // The file first, then the rows that name it: a row never names a file that is not there.
    await this.keepDocumentFile(file, bytes);
    await this.run('INSERT INTO documents (name, title, category, file, published, audience, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [name, title, category, file, given.published === false ? 0 : 1, limit ? JSON.stringify(limit) : '', now, now]);
    await this.run('INSERT INTO document_versions (document, file, size, at, user_id) VALUES (?, ?, ?, ?, ?)', [name, file, bytes.length, now, userId]);
    return (await this.libraryDocument(name)) as LibraryDocument;
  }

  /**
   * A new version of a document (d4): it becomes the current one, and the
   * earlier ones are kept, the last {@link DOCUMENT_VERSIONS_KEPT}. A version
   * of another kind (`.xls` to `.xlsx`) changes the name's extension; the old
   * name keeps leading to it (d3).
   */
  async addDocumentVersion(name: string, bytes: Uint8Array, userId = ''): Promise<LibraryDocument> {
    const now = await this.libraryDocument(name);
    if (!now) throw new Error('no such document');
    if (await this.documentTrashed(name)) throw new Error('this document is in the trash: put it back first');
    const { ext, file } = this.documentBytes(bytes);
    await this.keepDocumentFile(file, bytes);
    const at = new Date().toISOString();
    await this.run(this.dialect.upsert('document_versions', ['document', 'file', 'size', 'at', 'user_id'], ['document', 'file'], ['at', 'user_id']), [name, file, bytes.length, at, userId]);
    await this.run('UPDATE documents SET file = ?, updated_at = ? WHERE name = ?', [file, at, name]);
    await this.forgetOldVersions(name);
    const own = name.slice(name.lastIndexOf('.') + 1);
    if (own !== ext) return this.renameDocument(name, `${name.slice(0, name.lastIndexOf('.'))}.${ext}`);
    return (await this.libraryDocument(name)) as LibraryDocument;
  }

  /** An earlier version made the current one again (d4). */
  async restoreDocumentVersion(name: string, file: string): Promise<LibraryDocument> {
    const version = await this.row<{ file: string }>('SELECT file FROM document_versions WHERE document = ? AND file = ?', [name, file]);
    if (!version) throw new Error('no such version');
    const blob = await this.shopRead(file);
    if (!blob) throw new Error('the file of this version is missing');
    return this.addDocumentVersion(name, new Uint8Array(await blob.arrayBuffer()));
  }

  /** Keeps the current version and the last {@link DOCUMENT_VERSIONS_KEPT} before it; the files of the others go, unless something else keeps them. */
  private async forgetOldVersions(name: string): Promise<void> {
    const current = (await this.row<{ file: string }>('SELECT file FROM documents WHERE name = ?', [name]))?.file ?? '';
    const earlier = (await this.rows<{ file: string }>('SELECT file FROM document_versions WHERE document = ? ORDER BY at DESC, file', [name])).filter((v) => v.file !== current);
    for (const old of earlier.slice(DOCUMENT_VERSIONS_KEPT)) {
      await this.run('DELETE FROM document_versions WHERE document = ? AND file = ?', [name, old.file]);
      await this.forgetDocumentFile(old.file);
    }
  }

  /** A file no version, no file sold and no file of the library names any more is removed from where it is kept. */
  private async forgetDocumentFile(file: string): Promise<void> {
    if (await this.row('SELECT file FROM document_versions WHERE file = ?', [file])) return;
    if ((await this.hasTable('shop_files')) && (await this.row('SELECT name FROM shop_files WHERE name = ?', [file]))) return;
    await this.dropShopBytes(file);
  }

  /** Gives a document a new name; every address it had keeps leading to it (d3), and every page linking to it follows. */
  private async renameDocument(name: string, wanted: string): Promise<LibraryDocument> {
    if (!isDocumentName(wanted)) throw new Error('a name is letters, digits and dashes, then the extension, such as price-list-2026.pdf');
    if (wanted === name) return (await this.libraryDocument(name)) as LibraryDocument;
    const now = await this.row<{ file: string }>('SELECT file FROM documents WHERE name = ?', [name]);
    if (!now) throw new Error('no such document');
    if (wanted.slice(wanted.lastIndexOf('.')) !== now.file.slice(now.file.lastIndexOf('.'))) throw new Error('a name ends with the extension of its file');
    const taken = await this.documentAt(wanted);
    if (taken && taken !== name) throw new Error('another document has this name');
    // The name may have been one of its own before: it is its name again, not an address.
    await this.run('DELETE FROM document_addresses WHERE address = ?', [wanted]);
    await this.run('UPDATE documents SET name = ?, updated_at = ? WHERE name = ?', [wanted, new Date().toISOString(), name]);
    await this.run('UPDATE document_versions SET document = ? WHERE document = ?', [wanted, name]);
    await this.run('UPDATE document_addresses SET document = ? WHERE document = ?', [wanted, name]);
    await this.run(this.dialect.upsert('document_addresses', ['address', 'document'], ['address'], ['document']), [name, wanted]);
    await this.changeKept((value) => replaceLinkIn(value, documentPath(name), documentPath(wanted)));
    return (await this.libraryDocument(wanted)) as LibraryDocument;
  }

  /** A document's title, category, state, who may open it, or name, changed (d2, d3, d6). */
  async setDocument(name: string, raw: unknown): Promise<LibraryDocument> {
    const now = await this.libraryDocument(name);
    if (!now) throw new Error('no such document');
    if (await this.documentTrashed(name)) throw new Error('this document is in the trash: put it back first');
    const change = cleanDocumentChange(raw);
    if (change.title !== undefined && !change.title) throw new Error('a document has a title');
    if (change.category && !(await this.row('SELECT id FROM document_categories WHERE id = ?', [change.category]))) throw new Error('no such category');
    const title = change.title ?? now.title;
    const category = change.category ?? now.category;
    const published = change.published ?? now.published;
    const limit = change.limit !== undefined ? change.limit : now.limit;
    await this.run('UPDATE documents SET title = ?, category = ?, published = ?, audience = ?, updated_at = ? WHERE name = ?', [title, category, published ? 1 : 0, limit ? JSON.stringify(limit) : '', new Date().toISOString(), name]);
    if (change.name !== undefined && change.name !== name) return this.renameDocument(name, change.name);
    return (await this.libraryDocument(name)) as LibraryDocument;
  }

  /** Where a document is linked to, by its address or by one it had, as {@link mediaUsedBy} names the places. */
  async documentUsedBy(name: string): Promise<string[]> {
    const addresses = (await this.rows<{ address: string }>('SELECT address FROM document_addresses WHERE document = ?', [name])).map((r) => r.address);
    const names = new Set([name, ...addresses.filter(isDocumentName)]);
    const hashes = new Set(addresses.filter(isMediaName));
    return this.usedWhere((src) => names.has(documentNameOf(src) ?? '') || hashes.has(mediaNameOf(src) ?? ''), [documentPath(name), ...[...hashes].map(mediaPath)]);
  }

  /**
   * Puts a document in the trash (d12, ADR 0155): it leaves the site and
   * every list at once, its address answers 404, and its name and every
   * address it had stay its own, so nothing else takes them while it can come
   * back. One a page still links to is refused, with the page named.
   */
  async deleteDocument(name: string, userId = '', now = new Date()): Promise<TrashItem> {
    const document = await this.libraryDocument(name);
    if (!document || (await this.documentTrashed(name))) throw new Error('no such document');
    const used = await this.documentUsedBy(name);
    if (used.length) throw new Error(`this document is linked to on: ${used.join(', ')}`);
    const id = crypto.randomUUID();
    const item: TrashItem = { id, kind: DOCUMENT_TRASH, slug: name, title: document.title, published: document.published, userId, at: now.toISOString() };
    await this.run('INSERT INTO trash (id, kind, slug, title, doc, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, DOCUMENT_TRASH, name, item.title, JSON.stringify({ published: document.published ? {} : null }), userId, item.at]);
    // Withdrawn while it is there: the runtime answers 404 for it, as for any withdrawn document (d6).
    await this.run('UPDATE documents SET published = 0 WHERE name = ?', [name]);
    return item;
  }

  /** A document back from the trash as it was (d12): published again if it was, in no category if its own is gone. */
  override async putBack(id: string): Promise<{ kind: string; slug: string }> {
    const row = await this.row<{ slug: string; doc: string }>('SELECT slug, doc FROM trash WHERE id = ? AND kind = ?', [id, DOCUMENT_TRASH]);
    if (!row) return super.putBack(id);
    const name = String(row.slug);
    const now = await this.row<{ category: string }>('SELECT category FROM documents WHERE name = ?', [name]);
    if (!now) {
      await this.run('DELETE FROM trash WHERE id = ?', [id]);
      throw new Error('this document is no longer kept');
    }
    let published = false;
    try {
      published = (JSON.parse(String(row.doc)) as { published?: unknown }).published != null;
    } catch {
      published = false;
    }
    const category = now.category && (await this.row('SELECT id FROM document_categories WHERE id = ?', [now.category])) ? now.category : '';
    await this.run('UPDATE documents SET published = ?, category = ?, updated_at = ? WHERE name = ?', [published ? 1 : 0, category, new Date().toISOString(), name]);
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
    return { kind: DOCUMENT_TRASH, slug: name };
  }

  /** A document in the trash deleted for good, with its versions, addresses and files; anything else as before. */
  override async deleteForGood(id: string): Promise<void> {
    const row = await this.row<{ slug: string }>('SELECT slug FROM trash WHERE id = ? AND kind = ?', [id, DOCUMENT_TRASH]);
    if (!row) return super.deleteForGood(id);
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
    await this.eraseDocument(String(row.slug));
  }

  /** A document gone for good: its rows, then the files nothing else keeps. */
  private async eraseDocument(name: string): Promise<void> {
    const files = (await this.rows<{ file: string }>('SELECT file FROM document_versions WHERE document = ?', [name])).map((r) => r.file);
    await this.run('DELETE FROM documents WHERE name = ?', [name]);
    await this.run('DELETE FROM document_versions WHERE document = ?', [name]);
    await this.run('DELETE FROM document_addresses WHERE document = ?', [name]);
    // The rows first: a file left behind by a failure is only space.
    for (const file of files) await this.forgetDocumentFile(file);
  }

  /**
   * What an import made from something of another program (ADR 0169 d11):
   * the category's id, or the document's name now (it may have been renamed
   * since), for `kind` `category` or `file` and the other program's id; null
   * when nothing was made, or what was made is gone.
   */
  async documentSource(source: string, kind: 'category' | 'file' | 'address', id: string): Promise<string | null> {
    const target = (await this.row<{ target: string }>('SELECT target FROM document_sources WHERE source = ? AND kind = ? AND id = ?', [source, kind, id]))?.target;
    if (!target) return null;
    if (kind !== 'category') return this.documentAt(target);
    return (await this.row('SELECT id FROM document_categories WHERE id = ?', [target])) ? target : null;
  }

  /** Says what an import made from something of another program, so that the next import finds it: a category, a file, or an old address (`id`) of a file. */
  async setDocumentSource(source: string, kind: 'category' | 'file' | 'address', id: string, target: string): Promise<void> {
    await this.run(this.dialect.upsert('document_sources', ['source', 'kind', 'id', 'target'], ['source', 'kind', 'id'], ['target']), [str(source, 40), kind, str(id, 255), str(target, 255)]);
  }

  /** Every old address an import kept, of any program, with the document it leads to now; one whose document is gone is left out. */
  async documentSourceTargets(kind: 'address'): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const row of await this.rows<{ id: string; target: string }>('SELECT id, target FROM document_sources WHERE kind = ?', [kind])) {
      const name = await this.documentAt(row.target);
      if (name && !out.has(row.id)) out.set(row.id, name);
    }
    return out;
  }

  /** The document whose current version is this file, by name; null for a file of the library. */
  private async documentOfFile(file: string): Promise<string | null> {
    if (!isMediaName(file) || mediaKindOf(file) !== 'document') return null;
    return (await this.row<{ name: string }>(`SELECT d.name FROM documents d WHERE d.file = ? AND ${NOT_TRASHED} ORDER BY d.created_at, d.name`, [file]))?.name ?? null;
  }

  /** A document as Media lists it among its files (d1). */
  private documentItem(d: LibraryDocument): MediaItem {
    return {
      name: d.file,
      kind: 'document',
      path: d.path,
      type: d.type,
      size: d.size,
      label: d.title,
      alt: '',
      uploadedAt: d.createdAt,
      width: 0,
      height: 0,
      variants: [],
      document: { name: d.name, category: d.category, published: d.published, limit: d.limit, versions: d.versions },
    };
  }

  /** Every file of the library, the documents among them, newest first. */
  override async media(): Promise<MediaItem[]> {
    const files = await super.media();
    const documents = (await this.libraryDocuments()).map((d) => this.documentItem(d));
    if (!documents.length) return files;
    return [...files, ...documents].sort((a, b) => (a.uploadedAt === b.uploadedAt ? a.name.localeCompare(b.name) : a.uploadedAt < b.uploadedAt ? 1 : -1));
  }

  /**
   * A file stored: a document goes to the library of documents (d1), as a new
   * one; anything else to the library as before.
   */
  override async addMedia(bytes: Uint8Array, label: unknown = '', images = false): Promise<MediaItem> {
    const ext = images ? null : mediaExt(bytes);
    if (!ext || mediaKindOf(`x.${ext}`) !== 'document') return super.addMedia(bytes, label, images);
    return this.documentItem(await this.addDocument(bytes, { label }));
  }

  override async mediaUsedBy(name: string): Promise<string[]> {
    const document = await this.documentOfFile(name);
    return document ? this.documentUsedBy(document) : super.mediaUsedBy(name);
  }

  /** A document goes to the trash (d12); any other file is deleted as before. */
  override async deleteMedia(name: string, userId = ''): Promise<void> {
    const document = await this.documentOfFile(name);
    if (!document) return super.deleteMedia(name);
    await this.deleteDocument(document, userId);
  }

  /** A document renamed in Media is given that title; its address stays (d3). */
  override async setMediaTexts(name: string, texts: { label?: unknown; alt?: unknown }): Promise<MediaItem> {
    const document = await this.documentOfFile(name);
    if (!document) return super.setMediaTexts(name, texts);
    if (texts.alt !== undefined && str(texts.alt, 300).trim()) throw new Error('only a picture has words for people who cannot see it');
    return this.documentItem(texts.label === undefined ? ((await this.libraryDocument(document)) as LibraryDocument) : await this.setDocument(document, { title: texts.label }));
  }

  override async setMediaFocus(name: string, focus: unknown): Promise<MediaItem> {
    if (await this.documentOfFile(name)) throw new Error('only a picture has a point that stays in sight');
    return super.setMediaFocus(name, focus);
  }

  /** A document is never put in another's place by its file: a new version is dropped on it (d4). */
  override async replaceMedia(from: string, to: string): Promise<string[]> {
    if ((await this.documentOfFile(from)) || (await this.documentOfFile(to))) throw new Error('a document is replaced by giving it a new version, which keeps its address');
    return super.replaceMedia(from, to);
  }

  /** A document's current version too, by its file's name: what a content file carries (ADR 0046 d4). */
  override async mediaFile(name: string): Promise<{ type: string; bytes: Uint8Array; label: string } | null> {
    const document = await this.documentOfFile(name);
    if (!document) return super.mediaFile(name);
    const found = await this.documentFile(document);
    return found ? { type: found.type, bytes: new Uint8Array(await found.blob.arrayBuffer()), label: found.document.title } : null;
  }

  /**
   * Schema version 25 (d8): every document of the library becomes a library
   * document, in no category, named by its label, published. Its file goes
   * where files sold are; its old address keeps leading to it, and every
   * page that linked to that address links to the new one. Run again after
   * it was cut short, it goes on where it stopped.
   */
  async documentsFromMedia(log: (line: string) => void = () => {}): Promise<number> {
    let moved = 0;
    for (const row of await this.rows<{ name: string; label: string; size: number | string; created_at: string }>('SELECT name, label, size, created_at FROM media ORDER BY created_at, name')) {
      if (mediaKindOf(row.name) !== 'document') continue;
      let document = await this.documentAt(row.name);
      if (!document) {
        const blob = (await this.files.read(row.name)) ?? (await this.shop.read(row.name));
        // A row whose file is lost stays in the library, as broken as it was.
        if (!blob) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await this.keepDocumentFile(row.name, bytes);
        const ext = row.name.slice(row.name.lastIndexOf('.') + 1);
        document = await this.freeName(documentName(row.label || row.name, ext));
        const at = String(row.created_at);
        await this.run('INSERT INTO documents (name, title, category, file, published, audience, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [document, titleFromLabel(row.label) || document, '', row.name, 1, '', at, at]);
        await this.run(this.dialect.insertNew('document_versions', ['document', 'file', 'size', 'at', 'user_id']), [document, row.name, bytes.length, at, '']);
        await this.run(this.dialect.insertNew('document_addresses', ['address', 'document']), [row.name, document]);
      }
      await this.changeKept((value) => replaceLinkIn(value, mediaPath(row.name), documentPath(document)));
      await this.run('DELETE FROM media WHERE name = ?', [row.name]);
      await this.run('DELETE FROM media_texts WHERE name = ?', [row.name]);
      // Out of the public bucket, once nothing but the document names it (d6).
      if (this.files !== this.shop) await this.files.remove(row.name).catch(() => undefined);
      moved++;
    }
    if (moved) log(`${moved} documents of the library now have an address that does not change (ADR 0169).`);
    return moved;
  }
}

import { cleanFontFace, type FontFace, isSiteFont, siteFontFamily, CENTRE, cleanFocus, type Focus, withoutPlace, cleanPictureEdit, mediaSources, isMediaName, MAX_BYTES, fileLabel, PRODUCT_FILE_ID, MEDIA_TYPES, mediaExt, mediaKindOf, replaceMediaIn, type MediaExt, mediaNameOf, type MediaSize, normalizePage, normalizePost, variantOf, type Page, type Post, postImageSources, contentTypes, listed, str, SITE_PAGE_PATHS, SITE_PAGES } from '../core/index.ts';
import { editPicture } from './picture-edit.ts';
import { type MediaFiles, normalizeStorage, privateStorage, s3Files, type StorageSettings } from './media-files.ts';
import { type MediaItem, type SiteFont, MEDIA_STORAGE, samePlace } from './store-base.ts';
import { StoreContent } from './store-content.ts';



/** The media library, the site's typefaces, and the files the shop keeps apart (ADR 0163). */
export abstract class StoreMedia extends StoreContent {
  /** Each picture's size and smaller copies (ADR 0005 d8): what an exported page needs to offer the right one. */
  async mediaSizes(): Promise<Record<string, MediaSize>> {
    const sizes = await this.sizes();
    const variants = await this.variantWidths();
    const focus = await this.focusPoints();
    const all: Record<string, MediaSize> = {};
    for (const [name, size] of sizes) if (size.width > 0) all[name] = { ...size, variants: (variants.get(name) ?? []).map((v) => v.name), ...(focus.has(name) ? { focus: focus.get(name) as Focus } : {}) };
    return all;
  }

  /**
   * The fonts of the site's own (ADR 0085 d6): Google families it downloaded
   * and faces the owner uploaded, each by its name (`google:…`, `own:…`).
   */
  async siteFonts(): Promise<SiteFont[]> {
    const rows = await this.rows<{ name: string; label: string; faces: string; created_at: string }>('SELECT name, label, faces, created_at FROM fonts ORDER BY label');
    return rows
      .filter((r) => isSiteFont(r.name))
      .map((r) => ({ name: r.name, label: r.label, faces: (JSON.parse(r.faces) as unknown[]).map(cleanFontFace).filter((f): f is FontFace => f !== null), at: r.created_at }));
  }

  /** Every face of the site's own fonts, for its stylesheet. */
  async siteFaces(): Promise<FontFace[]> {
    return (await this.siteFonts()).flatMap((f) => f.faces);
  }

  /**
   * Keeps a font's files and faces. Given a name it has, its faces are added to
   * the ones it had (an uploaded family is given one file at a time), a face of
   * the same weight and style taking the old one's place.
   */
  async addSiteFont(name: string, label: string, faces: { face: Omit<FontFace, 'file' | 'family'>; bytes: Uint8Array }[]): Promise<SiteFont> {
    if (!isSiteFont(name)) throw new Error('not a font name');
    const family = siteFontFamily(name);
    const kept: FontFace[] = [];
    for (const { face, bytes } of faces) {
      const file = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.woff2`;
      if (!(await this.row('SELECT name FROM font_files WHERE name = ?', [file]))) await this.run(this.dialect.insertNew('font_files', ['name', 'bytes']), [file, bytes]);
      const clean = cleanFontFace({ ...face, family, file });
      if (!clean) throw new Error('not a face this site can declare');
      kept.push(clean);
    }
    const before = (await this.siteFonts()).find((f) => f.name === name);
    const same = (a: FontFace, b: FontFace): boolean => a.weight === b.weight && a.style === b.style && a.range === b.range;
    const all = [...(before?.faces ?? []).filter((old) => !kept.some((k) => same(k, old))), ...kept];
    await this.run(this.dialect.upsert('fonts', ['name', 'label', 'faces', 'created_at'], ['name'], ['label', 'faces']), [name, str(label, 120).trim() || name, JSON.stringify(all), new Date().toISOString()]);
    await this.forgetFontFiles();
    return (await this.siteFonts()).find((f) => f.name === name) as SiteFont;
  }

  /** A font of the site's own taken away, with its files; a style naming it falls back to the next face of its stack. */
  async deleteSiteFont(name: string): Promise<void> {
    await this.run('DELETE FROM fonts WHERE name = ?', [name]);
    await this.forgetFontFiles();
  }

  /** Takes away the files no font names any more. */
  protected async forgetFontFiles(): Promise<void> {
    const used = new Set((await this.siteFaces()).map((f) => f.file));
    for (const { name } of await this.rows<{ name: string }>('SELECT name FROM font_files')) if (!used.has(name)) await this.run('DELETE FROM font_files WHERE name = ?', [name]);
  }

  /** The bytes of a file of the site's own fonts, or null. */
  async fontFile(name: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{32}\.woff2$/.test(name)) return null;
    const row = await this.row<{ bytes: Uint8Array }>('SELECT bytes FROM font_files WHERE name = ?', [name]);
    return row ? new Uint8Array(row.bytes) : null;
  }

  /** Whether the library holds this file, or this smaller copy of a picture, without reading it. */
  async hasMedia(name: string): Promise<boolean> {
    if (variantOf(name)) return (await this.row<{ name: string }>('SELECT name FROM media_variants WHERE name = ?', [name])) !== null;
    return isMediaName(name) && (await this.row<{ name: string }>('SELECT name FROM media WHERE name = ?', [name])) !== null;
  }

  /**
   * Keeps a file a product gives its buyers (ADR 0126 d2): where the
   * library's files are kept and named as they are, by the hash of its bytes,
   * but listed in the shop's own table, never in the library, so no page
   * shows it and no address serves it. Any kind the library takes, at the
   * same limits. The shop's tables must exist: the shop is on.
   */
  async addShopFile(bytes: Uint8Array, label: unknown = ''): Promise<{ id: string; label: string; size: number }> {
    const ext = mediaExt(bytes);
    // A file of captions is a video's, not something sold (ADR 0152 d6).
    if (!ext || ext === 'vtt') throw new Error('not a file the shop takes: a document (PDF, Word, Excel, PowerPoint, OpenDocument, ZIP or EPUB), a picture, sound (MP3, M4A, OGG, WAV) or video (MP4, WebM)');
    const kind = mediaKindOf(`x.${ext}`);
    // Where a photo was taken goes before it is named or kept, whatever sent it (ADR 0149 d2).
    if (kind === 'image') bytes = withoutPlace(bytes, ext);
    const max = MAX_BYTES[kind];
    if (bytes.length > max) throw new Error(`${kind === 'image' ? 'a picture' : kind === 'document' ? 'a document' : kind === 'audio' ? 'a sound file' : 'a video'} is at most ${max / 1024 / 1024} MB`);
    const name = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
    const given = fileLabel(label) || name;
    // The file first, then the row that names it; never in a public bucket (ADR 0163).
    await this.shop.write(name, bytes);
    await this.run(this.dialect.insertNew('shop_files', ['name', 'label', 'size', 'created_at']), [name, given, bytes.length, new Date().toISOString()]);
    return { id: name, label: given, size: bytes.length };
  }

  /** A file a product gives (ADR 0126 d2), read only as it is sent; null when the shop keeps none by that name. */
  async shopFileBlob(name: string): Promise<{ type: string; blob: Blob } | null> {
    if (!PRODUCT_FILE_ID.test(name) || !(await this.hasTable('shop_files'))) return null;
    if (!(await this.row<{ name: string }>('SELECT name FROM shop_files WHERE name = ?', [name]))) return null;
    const blob = await this.shopRead(name);
    return blob ? { type: MEDIA_TYPES[name.split('.').pop() as MediaExt] ?? 'application/octet-stream', blob } : null;
  }

  /** The names of the files products give (ADR 0126 d2) and of the pictures in reviews: kept apart from a public bucket (ADR 0163), backed up with the library's. */
  protected async shopFileNames(): Promise<string[]> {
    // The versions of the library's documents are kept there too (ADR 0169 d6).
    const documents = (await this.rows<{ file: string }>('SELECT DISTINCT file FROM document_versions ORDER BY file')).map((r) => r.file);
    if (!(await this.hasTable('shop_files'))) return documents;
    const files = [...documents, ...(await this.rows<{ name: string }>('SELECT name FROM shop_files ORDER BY name')).map((r) => r.name)];
    // And the pictures in reviews (ADR 0135 d7), kept the same way.
    if (!(await this.hasTable('shop_review_pictures'))) return files;
    return [...files, ...(await this.rows<{ name: string }>('SELECT name FROM shop_review_pictures ORDER BY name')).map((r) => r.name)];
  }

  /** Keeps the bytes of a picture in a review (ADR 0135 d7) with the files sold (ADR 0163), named by them; never in the library. */
  async keepShopBytes(name: string, bytes: Uint8Array): Promise<void> {
    await this.shop.write(name, bytes);
  }

  /** The bytes kept by {@link keepShopBytes}; null when there are none. */
  async shopBytes(name: string): Promise<Blob | null> {
    return this.shopRead(name);
  }

  /** Forgets the bytes kept by {@link keepShopBytes}. */
  async dropShopBytes(name: string): Promise<void> {
    await this.shop.remove(name).catch(() => undefined);
    // Named by its bytes: the same bytes in the library stay.
    if (this.files !== this.shop && !(await this.inLibrary(name))) await this.files.remove(name).catch(() => undefined);
  }

  /**
   * A file sold or a picture in a review, from where they are kept (ADR 0163);
   * one an older program left with the library's files is still read there
   * until the move out of the public bucket reaches it.
   */
  protected async shopRead(name: string): Promise<Blob | null> {
    return (await this.shop.read(name)) ?? (this.files !== this.shop ? this.files.read(name) : null);
  }

  /** Whether the library itself keeps a file by this name (the same bytes, uploaded there too). */
  protected async inLibrary(name: string): Promise<boolean> {
    return !!((await this.row('SELECT name FROM media WHERE name = ?', [name])) ?? (await this.row('SELECT name FROM media_variants WHERE name = ?', [name])));
  }

  /**
   * Where the files sold are kept when the library's files are in `files`
   * (ADR 0163): beside them, unless that is an S3 storage, which visitors read
   * at its public address; then the private bucket named, or the folder on
   * the server.
   */
  protected shopPlace(files: MediaFiles, storage: StorageSettings | null): MediaFiles {
    if (files.kind !== 's3') return files;
    const hidden = privateStorage(storage);
    return hidden ? s3Files(hidden) : this.local;
  }

  /**
   * Moves the files sold and the pictures in reviews from one place to
   * another (ADR 0163): each is written there and read back whole, then the
   * old copies go, except a file the library keeps too. Returns how many
   * were written.
   */
  protected async moveShopFiles(from: MediaFiles, to: MediaFiles): Promise<number> {
    const names = await this.shopFileNames();
    let written = 0;
    for (const name of names) {
      if (await to.read(name)) continue;
      const file = (await from.read(name)) ?? (from !== this.files ? await this.files.read(name) : null);
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await to.write(name, bytes);
      const back = await to.read(name);
      if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${to.where}; the files sold stay in ${from.where}`);
      written++;
    }
    for (const name of names) if (from !== this.files || !(await this.inLibrary(name))) await from.remove(name).catch(() => {});
    return written;
  }

  /**
   * Moves out of the public bucket the files sold and the pictures in reviews
   * that an older program kept there with the library's (ADR 0163), to where
   * they are kept now. Run each time the site opens; with nothing left there
   * it only lists the bucket once. Returns how many were moved.
   */
  async keepShopFilesPrivate(): Promise<number> {
    if (this.files.kind !== 's3' || this.shop === this.files) return 0;
    const names = await this.shopFileNames();
    if (!names.length) return 0;
    const there = await this.files.names();
    let moved = 0;
    for (const name of names) {
      if (!there.has(name)) continue;
      if (!(await this.shop.read(name))) {
        const file = await this.files.read(name);
        if (!file) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        await this.shop.write(name, bytes);
        const back = await this.shop.read(name);
        if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${this.shop.where}`);
        moved++;
      }
      if (!(await this.inLibrary(name))) await this.files.remove(name);
    }
    return moved;
  }

  /** The move of {@link keepShopFilesPrivate} started when the site opened, for a test that waits for it. */
  shopFilesSwept(): Promise<number> {
    return this.sweep;
  }

  /**
   * Sets the point of a picture that stays in sight when a page crops it
   * (ADR 0100 d4); null puts it back in the middle.
   */
  async setMediaFocus(name: string, focus: unknown): Promise<MediaItem> {
    if (!(await this.hasMedia(name)) || variantOf(name)) throw new Error('no such file');
    if (mediaKindOf(name) !== 'image') throw new Error('only a picture has a point that stays in sight');
    const point = focus === null ? null : cleanFocus(focus);
    if (focus !== null && !point) throw new Error('a point is two numbers from 0 to 100: from the left and from the top');
    if (point && (point.x !== CENTRE.x || point.y !== CENTRE.y)) await this.run(this.dialect.upsert('media_focus', ['name', 'x', 'y'], ['name'], ['x', 'y']), [name, point.x, point.y]);
    else await this.run('DELETE FROM media_focus WHERE name = ?', [name]);
    return (await this.mediaItem(name)) as MediaItem;
  }

  /** Where this file is shown or linked to: the titles of pages (draft or published), and the header when it is the logo. */
  async mediaUsedBy(name: string): Promise<string[]> {
    return this.usedWhere((src) => mediaNameOf(src) === name, [name]);
  }

  /**
   * Where an address that `uses` matches is shown or linked to, as
   * {@link mediaUsedBy} names the places. What the trash and proposals keep
   * is searched as text, for any of `texts`.
   */
  protected async usedWhere(uses: (src: string) => boolean, texts: string[]): Promise<string[]> {
    const site = await this.site();
    const titles: string[] = uses(site.logo?.src ?? '') ? ['the header (logo)'] : [];
    if (uses(site.logoDark?.src ?? '')) titles.push('the header (logo for the dark)');
    if (uses(site.background?.src ?? '')) titles.push('the picture around the page, in Design');
    if (uses(site.shareImage?.src ?? '')) titles.push('the picture for sharing, in Settings');
    if (uses(site.icon?.src ?? '')) titles.push('the icon of the site, in Settings');
    for (const row of await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM pages ORDER BY position, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePage(JSON.parse(c)).page);
      if (copies.some((page) => [...mediaSources(page.blocks), page.shareImage?.src ?? ''].some((src) => uses(src)))) titles.push((copies[0] as Page).title);
    }
    const types = new Map(contentTypes(site).map((t) => [t.id, t]));
    for (const row of await this.rows<{ type: string; draft: string; published: string | null }>('SELECT type, draft, published FROM entries ORDER BY type, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePost(JSON.parse(c), undefined, types.get(row.type)).post);
      if (copies.some((post) => postImageSources(post).some((src) => uses(src)))) titles.push((copies[0] as Post).title);
    }
    for (const type of contentTypes(site)) {
      const copies = [await this.template(type.id), await this.publishedTemplate(type.id)];
      if (copies.some((blocks) => mediaSources(blocks ?? []).some((src) => uses(src)))) titles.push(`the page of "${type.name}"`);
      // And its categories' pages (ADR 0152 d4).
      const own = [await this.categoryTemplates(type.id), await this.categoryTemplates(type.id, true)];
      for (const category of new Set(own.flatMap((o) => Object.keys(o)))) if (own.some((o) => mediaSources(o[category] ?? []).some((src) => uses(src)))) titles.push(`the page of "${type.name}" in "${category}"`);
    }
    for (const id of SITE_PAGES) {
      const copies = [await this.sitePage(id), await this.publishedSitePage(id)];
      if (copies.some((blocks) => mediaSources(blocks ?? []).some((src) => uses(src)))) titles.push(`the page "${SITE_PAGE_PATHS[id]}", in Design → Templates`);
    }
    // A section (a header, a footer, a pop-up, a part shown on many pages) shows it wherever it is placed.
    for (const row of await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM sections ORDER BY position, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePage(JSON.parse(c)).page);
      if (copies.some((page) => mediaSources(page.blocks).some((src) => uses(src)))) titles.push(`the section "${(copies[0] as Page).title}"`);
    }
    // What is in the trash still shows it, once put back (ADR 0155 d4).
    for (const row of await this.rows<{ title: string; doc: string }>('SELECT title, doc FROM trash ORDER BY at DESC, id')) if (texts.some((text) => row.doc.includes(text))) titles.push(`"${row.title}", in the trash`);
    // So does a proposal, once it is accepted or taken back (ADR 0166).
    for (const text of texts) {
      for (const row of await this.rows<{ title: string }>(`SELECT title FROM proposals WHERE ${this.dialect.contains('put_back')} OR id IN (SELECT proposal FROM proposal_changes WHERE ${this.dialect.contains('doc')}) ORDER BY made_at, id`, [text, text])) {
        if (!titles.includes(`the proposal "${row.title}"`)) titles.push(`the proposal "${row.title}"`);
      }
    }
    return titles;
  }

  /**
   * A picture of the library edited by the server (ADR 0149 d6): a new
   * picture beside it, named `label` (else "<its name> (edited)"), with its
   * words for what it shows. The original is never changed.
   */
  async editMedia(name: string, raw: unknown, label = ''): Promise<MediaItem> {
    const item = isMediaName(name) && !variantOf(name) ? await this.mediaItem(name) : null;
    const file = item ? await this.mediaFile(name) : null;
    if (!item || !file || item.kind !== 'image') throw new Error('no such picture');
    const edited = await editPicture(file.bytes, cleanPictureEdit(raw, item.width, item.height));
    const made = await this.addMedia(edited, str(label, 200).trim() || `${item.label || name} (edited)`.slice(0, 200), true);
    return item.alt && !made.alt ? this.setMediaTexts(made.name, { alt: item.alt }) : made;
  }

  /**
   * Puts one file of the library in another's place everywhere it is shown or
   * linked to (ADR 0144 d1): pages, entries, sections, the types' pages, the
   * site's own pages, the settings and the kept parts, in the draft and in
   * what visitors see, at once. Both files stay in the library; the saved
   * versions of a page are left as they were. Returns the places changed, as
   * {@link mediaUsedBy} names them.
   */
  async replaceMedia(from: string, to: string): Promise<string[]> {
    if (!isMediaName(from) || !isMediaName(to) || variantOf(from) || variantOf(to) || !(await this.hasMedia(from)) || !(await this.hasMedia(to))) throw new Error('no such file');
    if (from === to) throw new Error('choose another file to put in its place');
    if (mediaKindOf(from) !== mediaKindOf(to)) throw new Error(mediaKindOf(from) === 'image' ? 'a picture is replaced by a picture' : 'a file is replaced by a file of the same kind');
    const places = await this.mediaUsedBy(from);
    const alt = async (name: string): Promise<string> => String((await this.row<{ alt: string }>('SELECT alt FROM media_texts WHERE name = ?', [name]))?.alt ?? '');
    const alts = { from: await alt(from), to: await alt(to) };
    await this.changeKept((value) => replaceMediaIn(value, from, to, alts));
    return places;
  }

  /**
   * One small change made in everything the site keeps that `change` finds it
   * in: pages, sections, entries, and, with `settings`, the settings, the kept
   * parts, the types' pages and the site's own pages. Made in the draft and in
   * what visitors see alike, so a draft's other changes stay a draft (ADR 0144
   * d1, ADR 0162 d4). `page` keeps it to one page. Returns how many places changed.
   */
  async changeKept(change: (value: unknown) => { value: unknown; count: number }, only: { settings?: boolean; page?: string } = {}): Promise<number> {
    let changed = 0;
    let seen = false;
    const swap = (json: string | null): string | null => {
      if (json === null) return null;
      const { value, count } = change(JSON.parse(json));
      return count ? JSON.stringify(value) : json;
    };
    const one = only.page;
    for (const table of one === undefined ? (['pages', 'sections'] as const) : (['pages'] as const)) {
      for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>(`SELECT slug, draft, published FROM ${table}${one === undefined ? '' : ' WHERE slug = ?'}`, one === undefined ? [] : [one])) {
        const draft = swap(row.draft) as string;
        const published = swap(row.published);
        if (draft === row.draft && published === row.published) continue;
        changed++;
        seen ||= published !== row.published;
        await this.run(`UPDATE ${table} SET draft = ?, published = ? WHERE slug = ?`, [draft, published, row.slug]);
      }
    }
    if (one === undefined) {
      for (const row of await this.rows<{ type: string; slug: string; draft: string; published: string | null }>('SELECT type, slug, draft, published FROM entries')) {
        const draft = swap(row.draft) as string;
        const published = swap(row.published);
        if (draft === row.draft && published === row.published) continue;
        changed++;
        seen ||= published !== row.published;
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [draft, published, row.type, row.slug]);
      }
    }
    if (one === undefined) {
      // What is in the trash follows too, but no one sees it, so it is not counted (ADR 0155 d4).
      for (const row of await this.rows<{ id: string; doc: string }>('SELECT id, doc FROM trash')) {
        const doc = swap(row.doc) as string;
        if (doc !== row.doc) await this.run('UPDATE trash SET doc = ? WHERE id = ?', [doc, row.id]);
      }
    }
    if (one === undefined) {
      // What a proposal holds follows too (ADR 0166), unseen until it is accepted.
      for (const row of await this.rows<{ proposal: string; what: string; doc: string }>('SELECT proposal, what, doc FROM proposal_changes')) {
        const doc = swap(row.doc) as string;
        if (doc !== row.doc) await this.run('UPDATE proposal_changes SET doc = ? WHERE proposal = ? AND what = ?', [doc, row.proposal, row.what]);
      }
    }
    if (one === undefined && only.settings !== false) {
      // The settings, the kept parts, the types' pages and the site's own pages live in `meta`; only what visitors see is a publication.
      const key = this.dialect.key;
      const kept = await this.rows<{ k: string; value: string }>(`SELECT ${key} AS k, value FROM meta WHERE ${key} = 'site' OR ${key} = 'kept_parts' OR ${key} LIKE 'template:%' OR ${key} LIKE 'sitepage:%'`);
      for (const row of kept) {
        const value = swap(row.value) as string;
        if (value === row.value) continue;
        changed++;
        seen ||= row.k === 'site' || row.k.endsWith(':published');
        await this.setMeta(row.k, JSON.parse(value));
      }
    }
    if (seen) await this.touch();
    return changed;
  }

  /**
   * Renames a file in the library and sets the words a picture is offered with
   * (ADR 0072). Neither changes a page that already shows it: a page keeps the
   * words it was given, and the file's address stays the same.
   */
  async setMediaTexts(name: string, texts: { label?: unknown; alt?: unknown }): Promise<MediaItem> {
    if (!(await this.hasMedia(name))) throw new Error('no such file');
    if (texts.label !== undefined) {
      const label = str(texts.label, 200).trim();
      if (!label) throw new Error('a file in the library has a name');
      await this.run('UPDATE media SET label = ? WHERE name = ?', [label, name]);
    }
    if (texts.alt !== undefined) {
      const alt = str(texts.alt, 300).trim();
      if (alt && mediaKindOf(name) !== 'image') throw new Error('only a picture has words for people who cannot see it');
      if (alt) await this.run(this.dialect.upsert('media_texts', ['name', 'alt'], ['name'], ['alt']), [name, alt]);
      else await this.run('DELETE FROM media_texts WHERE name = ?', [name]);
    }
    return (await this.media()).find((m) => m.name === name) as MediaItem;
  }

  /** Deletes a file nothing shows or links to. One that a page still uses is refused, with the page named. */
  async deleteMedia(name: string): Promise<void> {
    const used = await this.mediaUsedBy(name);
    if (used.length) throw new Error(`this ${mediaKindOf(name) === 'image' ? 'image' : 'file'} is used on: ${used.join(', ')}`);
    const variants = await this.rows<{ name: string }>('SELECT name FROM media_variants WHERE original = ?', [name]);
    await this.run('DELETE FROM media WHERE name = ?', [name]);
    await this.run('DELETE FROM media_sizes WHERE name = ?', [name]);
    await this.run('DELETE FROM media_texts WHERE name = ?', [name]);
    await this.run('DELETE FROM media_focus WHERE name = ?', [name]);
    await this.run('DELETE FROM media_variants WHERE original = ?', [name]);
    // The rows first: a file left behind by a failure is only space, a row without its file a broken picture.
    for (const one of [name, ...variants.map((v) => v.name)]) await this.files.remove(one);
  }

  /** Where the library's files are kept now (ADR 0100): the folder, or the bucket and its folder; and the folder on this computer. */
  mediaPlace(): { kind: MediaFiles['kind']; where: string; folder: string; shop: string } {
    return { kind: this.files.kind, where: this.files.where, folder: this.local.where, shop: this.shop.where };
  }

  /** The folder on this computer, where the files go back to from an S3 storage. */
  localFiles(): MediaFiles {
    return this.local;
  }

  /** The S3 storage the owner chose for the library's files (ADR 0100 d2), on or off; null for none ever set. */
  async mediaStorage(): Promise<StorageSettings | null> {
    return normalizeStorage(await this.getMeta(MEDIA_STORAGE));
  }

  /** Keeps the S3 storage's settings without moving anything: set before a move, or a key changed while in use. */
  async setMediaStorage(storage: StorageSettings): Promise<void> {
    const now = await this.mediaStorage();
    // The files are in that bucket: another bucket, folder or service would leave every picture behind.
    if (this.files.kind === 's3' && now && (now.endpoint !== storage.endpoint || now.bucket !== storage.bucket || now.prefix !== storage.prefix)) {
      throw new Error('the files are kept in this bucket now: move them back to the server first, then choose another storage');
    }
    if (storage.privateBucket && storage.privateBucket === storage.bucket) throw new Error('the bucket for files sold must be another bucket, one nobody can read without the key');
    if (this.files.kind === 's3') {
      // Another private bucket, or none: the files sold go there first, each checked (ADR 0163).
      const shop = this.shopPlace(this.files, storage);
      if (!samePlace(shop, this.shop)) {
        await this.moveShopFiles(this.shop, shop);
        this.shop = shop;
      } else if (shop.kind === 's3') this.shop = shop;
    }
    await this.setMeta(MEDIA_STORAGE, { ...storage, on: this.files.kind === 's3' });
    if (this.files.kind === 's3') this.files = s3Files(storage);
  }

  /**
   * Moves every file of the library to another place (ADR 0100 d2): each is
   * written there and read back before the site uses the new place; then the
   * old copies are removed. A move cut short leaves the site on the old place,
   * with every file still there, and can simply be made again. `storage` is
   * the S3 storage moved to, or null for the folder.
   */
  async moveMedia(to: MediaFiles, storage: StorageSettings | null, onstep: (done: number, of: number) => void = () => {}): Promise<number> {
    const from = this.files;
    // Files sold an older program left in the public bucket leave it first (ADR 0163).
    await this.keepShopFilesPrivate();
    // The files sold are not the library's: they go to their own place, below.
    const names = [
      ...(await this.rows<{ name: string }>('SELECT name FROM media ORDER BY name')).map((r) => r.name),
      ...(await this.rows<{ name: string }>('SELECT name FROM media_variants ORDER BY name')).map((r) => r.name),
    ];
    const there = await to.names();
    for (const [i, name] of names.entries()) {
      onstep(i, names.length);
      if (there.has(name)) continue;
      const file = await from.read(name);
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await to.write(name, bytes);
      const back = await to.read(name);
      if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${to.where}; the site still keeps its files in ${from.where}`);
    }
    onstep(names.length, names.length);
    // The files sold go where they belong beside the new place: the folder, or the private bucket (ADR 0163).
    const shop = this.shopPlace(to, storage ?? (await this.mediaStorage()));
    if (!samePlace(shop, this.shop)) await this.moveShopFiles(this.shop, shop);
    this.shop = shop;
    if (storage) await this.setMeta(MEDIA_STORAGE, { ...storage, on: true });
    else {
      const kept = await this.mediaStorage();
      if (kept) await this.setMeta(MEDIA_STORAGE, { ...kept, on: false });
    }
    this.files = to;
    // The old copies go once nothing reads them; in a bucket, only the names the library gives.
    for (const name of names) await from.remove(name).catch(() => {});
    await this.touch();
    return names.length;
  }

  /** Removes from where files are kept every file of the library that no row names. */
  protected async forgetMediaFiles(): Promise<number> {
    const named = new Set([
      ...(await this.rows<{ name: string }>('SELECT name FROM media')).map((r) => r.name),
      ...(await this.rows<{ name: string }>('SELECT name FROM media_variants')).map((r) => r.name),
      ...(await this.shopFileNames()),
    ]);
    let removed = 0;
    for (const name of await this.files.names()) {
      if (named.has(name)) continue;
      await this.files.remove(name);
      removed++;
    }
    return removed;
  }

  /**
   * Schema version 3 (ADR 0100 d1): the library's files leave the database
   * for the place they are kept now, a few at a time, each read back before
   * the next; then the `bytes` columns go, and a SQLite file gives the space
   * back. Run again after it was cut short, it writes the same files again
   * (a file is named by its bytes) and goes on.
   */
  async moveMediaOut(log: (line: string) => void = () => {}): Promise<number> {
    let moved = 0;
    for (const table of ['media', 'media_variants'] as const) {
      if (!(await this.hasColumn(table, 'bytes'))) continue;
      const total = Number((await this.row<{ n: number | string }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0);
      for (let offset = 0; offset < total; offset += 20) {
        for (const row of await this.rows<{ name: string; bytes: Uint8Array }>(`SELECT name, bytes FROM ${table} ORDER BY name LIMIT 20 OFFSET ${offset}`)) {
          const bytes = new Uint8Array(row.bytes);
          await this.files.write(row.name, bytes);
          const back = await this.files.read(row.name);
          if (!back || back.size !== bytes.length) throw new Error(`${row.name} could not be written to ${this.files.where}; the files stay in the database`);
          moved++;
        }
      }
      log(`${total} ${table === 'media' ? 'files' : 'smaller copies'} moved to ${this.files.where}.`);
      await this.run(`ALTER TABLE ${table} DROP COLUMN bytes`);
    }
    if (moved && this.kind === 'sqlite') await this.sql.unsafe('VACUUM');
    return moved;
  }

  /** Whether a table has a column: what a step of the schema asks before it changes one. */
  async hasColumn(table: string, column: string): Promise<boolean> {
    if (this.kind === 'sqlite') return (await this.rows<{ name: string }>(`PRAGMA table_info(${table})`)).some((c) => c.name === column);
    const query =
      this.kind === 'postgres'
        ? 'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?'
        : 'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?';
    return (await this.rows(query, [table, column])).length > 0;
  }
}

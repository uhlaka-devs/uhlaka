import { entrySlugProblem, entryIn, entrySlugIn, missingEntryWords, type SlugsIn, slugsIn, typeIn, type Block, fillTranslation, areaBlock, addRedirect, pageSlug, type MenuNode, LAYOUT_AREAS, READY_LAYOUTS, parseExtension, normalizePage, normalizePost, normalizeAudience, normalizeAudiences, type Audiences, type Words, type Page, type Post, contentTypes, reservedSlugs, languageName, prefixOf, slugProblem, baseSlug, keepWords, languageOf, localizeBlocks, missingWords, newTranslation, type PageTranslation, placePages, type PlacedPage, translatedPage, wordsFrom, sectionsIn, MAX_SECTIONS, isObject, pagePath, entryPath, listPath, typeById, linkFields, unlinked, type ContentType, listed, type Site, str, SITE_PAGE_PATHS, SITE_PAGES, checkEntryFields, FieldRulesError, fieldValueRows, isEmptyValue, type TypeField } from '../core/index.ts';
import { signatureOf } from './signature.ts';
import { outsideRange } from './update.ts';
import { ENTRY_LOCK, entryLockKey } from './store-schema.ts';
import { VERSIONS_KEPT, PROPOSAL_DAYS } from './store-types.ts';
import { type Kept, type InstalledExtension, type Scheduled, type Row, type TrashItem, type ProposalRow, type ProposalChangeRow, type PageRow, type TrashDoc, packWords, mergeWords, newSecret, AUDIENCES, TRASH_DAYS, trashKey } from './store-base.ts';
import { StoreBase } from './store-base.ts';



/** Pages: saved, published and scheduled, proposals, passwords and audiences, with what they need of sections and entries. */
export abstract class StorePages extends StoreBase {
  /** A page as it may be kept: cleaned, with a title, at an address a page may have. Asked by a save, and by a proposal's (ADR 0166). */
  async pageToKeep(input: unknown): Promise<Page> {
    const { page } = normalizePage(input);
    if (!page.title) throw new Error('a page has a title');
    // Words kept for a block the page no longer has are words of nothing.
    for (const translation of Object.values(page.translations ?? {})) translation.fields = keepWords(page.blocks, translation.fields);
    const site = await this.site();
    const problem = slugProblem(site, page.slug, reservedSlugs(site));
    if (problem) throw new Error(problem);
    return page;
  }

  /** Saves a page's draft. The published copy, if any, is left as it is. */
  async savePage(input: unknown): Promise<Page> {
    const page = await this.pageToKeep(input);
    const next = await this.row<{ n: number | string }>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM pages');
    await this.run(this.dialect.upsert('pages', ['slug', 'position', 'draft', 'updated_at'], ['slug'], ['draft', 'updated_at']), [
      page.slug,
      Number(next?.n ?? 1),
      JSON.stringify(page),
      new Date().toISOString(),
    ]);
    return page;
  }

  /** Freezes the current draft as what visitors see. */
  async publish(where: string, now = new Date()): Promise<void> {
    // A translation is published with its page (ADR 0032 d5).
    const found = await this.locate(where);
    const slug = found?.translated ? found.of : where;
    // Asked before, not counted after: MySQL counts a row that already held these values as unchanged.
    if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    const before = await this.liveAddresses(slug);
    const at = now.toISOString();
    await this.run('UPDATE pages SET published = draft, published_at = ? WHERE slug = ?', [at, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM pages WHERE slug = ?', [slug]);
    await this.keepVersion('page', slug, String(row?.published), at);
    // A translation published at a new address leaves a way from the old one (ADR 0036).
    await this.followMoves(before, await this.liveAddresses(slug));
    this.emit('page.published', { slug, title: String((JSON.parse(String(row?.published)) as { title?: unknown }).title ?? '') });
  }

  /**
   * Publishes a page or an entry at a set time (ADR 0039): what its draft is
   * then is what is published. One time for each; set again, it moves.
   */
  async schedule(kind: string, slug: string, at: string, now = new Date()): Promise<Scheduled[]> {
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) throw new Error('give the date and hour to publish at');
    if (when.getTime() <= now.getTime()) throw new Error('that time has passed; publish it now instead');
    if (when.getTime() > now.getTime() + 2 * 365 * 24 * 3600 * 1000) throw new Error('a publication is set at most two years ahead');
    if (kind === 'page') {
      if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    } else {
      await this.type(kind);
      if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [kind, slug]))) throw new Error(`no entry "${slug}"`);
    }
    await this.run(this.dialect.upsert('schedule', ['kind', 'slug', 'at'], ['kind', 'slug'], ['at']), [kind, slug, when.toISOString()]);
    return this.scheduled();
  }

  async unschedule(kind: string, slug: string): Promise<Scheduled[]> {
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', [kind, slug]);
    return this.scheduled();
  }

  /** Every publication set for later, soonest first. */
  async scheduled(): Promise<Scheduled[]> {
    return this.rows<Scheduled>('SELECT kind, slug, at FROM schedule ORDER BY at, kind, slug');
  }

  /**
   * Publishes what is due. Each one is claimed by deleting it first, so two
   * processes with a clock (the editor and the runtime) never both publish it.
   */
  async publishDue(now = new Date()): Promise<Scheduled[]> {
    const done: Scheduled[] = [];
    for (const due of await this.rows<Scheduled>('SELECT kind, slug, at FROM schedule WHERE at <= ? ORDER BY at', [now.toISOString()])) {
      if ((await this.changed('DELETE FROM schedule WHERE kind = ? AND slug = ? AND at = ?', [due.kind, due.slug, due.at])) !== 1) continue;
      if (due.kind === 'page') await this.publish(due.slug, now);
      else {
        // An entry whose fields break their rules stays a draft (ADR 0109 d1): the editor says why when it is opened.
        try {
          await this.publishEntry(due.kind, due.slug, now);
        } catch (error) {
          if (error instanceof FieldRulesError) continue;
          throw error;
        }
      }
      done.push(due);
    }
    return done;
  }

  /** Where a page and each of its translations are published, by language. */
  protected async liveAddresses(of: string): Promise<Map<string, string>> {
    return new Map((await this.published()).filter((p) => p.of === of).map((p) => [p.language, p.slug]));
  }

  /** Each address visitors knew that moved, kept as a redirect to where it went (ADR 0036). */
  protected async followMoves(before: Map<string, string>, after: Map<string, string>): Promise<void> {
    let redirects = await this.redirects();
    const start = JSON.stringify(redirects);
    for (const [language, old] of before) {
      const now = after.get(language);
      if (now !== undefined && now !== old) redirects = addRedirect(redirects, pagePath(old), pagePath(now));
    }
    if (JSON.stringify(redirects) !== start) await this.setRedirects(redirects);
  }

  /**
   * Gives a page another address (ADR 0036): its draft, what is published,
   * its versions and the menu go with it, and every address of it visitors
   * knew leads to the new one.
   */
  async movePage(from: string, input: string): Promise<Page> {
    const site = await this.site();
    const to = pageSlug(input);
    const page = await this.draft(from);
    if (!page) throw new Error(`no page "${from}"`);
    if (from === '') throw new Error('the home page stays at /');
    if (!to || to === from) throw new Error('a page moves to another address');
    if (languageOf(site, to) !== languageOf(site, from)) throw new Error(`a page in ${languageName(languageOf(site, from))} stays under its language`);
    const problem = slugProblem(site, to, reservedSlugs(site));
    if (problem) throw new Error(problem);
    const moved = { ...page, slug: to };
    const others = (await this.draftPages()).filter((p) => p.slug !== from);
    const taken = placePages(site, others).find((p) => placePages(site, [moved]).some((m) => m.slug === p.slug));
    if (taken) throw new Error(`"/${taken.slug}/" is already the address of "${taken.title}"`);
    const before = await this.liveAddresses(from);
    const row = await this.row<{ published: string | null }>('SELECT published FROM pages WHERE slug = ?', [from]);
    const published = row?.published ? JSON.stringify({ ...JSON.parse(row.published), slug: to }) : null;
    await this.run('UPDATE pages SET slug = ?, draft = ?, published = ?, updated_at = ? WHERE slug = ?', [to, JSON.stringify(moved), published, new Date().toISOString(), from]);
    await this.run('UPDATE versions SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    await this.run('UPDATE page_locks SET slug = ? WHERE slug = ?', [to, from]);
    await this.run('UPDATE schedule SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    await this.run('UPDATE notes SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    // Who sees it goes with the page (ADR 0064 d4).
    const audiences = await this.audiences();
    if (audiences.pages[from]) {
      audiences.pages[to] = audiences.pages[from];
      delete audiences.pages[from];
      await this.setMeta(AUDIENCES, audiences);
    }
    // The menu names a page by its address: it follows the page.
    if (site.menu) {
      const follow = (nodes: MenuNode[]): MenuNode[] => nodes.map((n) => ({ ...n, target: n.target.kind === 'page' && n.target.slug === from ? { kind: 'page', slug: to } : n.target, children: follow(n.children) }));
      await this.setMeta('site', { ...site, menu: follow(site.menu) });
    }
    await this.followMoves(before, await this.liveAddresses(to));
    return moved;
  }

  /** The page at an address, as it is being written: a page kept there, or a translation of one (ADR 0032). */
  async locate(slug: string): Promise<PlacedPage | null> {
    return placePages(await this.site(), await this.draftPages()).find((p) => p.slug === slug) ?? null;
  }

  /** Every page as it is kept, its draft and what is published, in menu order. */
  async pageRows(): Promise<PageRow[]> {
    return this.rows<PageRow>('SELECT slug, position, draft, published, published_at, updated_at FROM pages ORDER BY position, slug');
  }

  /**
   * Every page at its address, in menu order, with whether its draft differs
   * from what is published. A translation is listed at its own address, with
   * the page it is of and how much of it still shows the main language.
   */
  async pages(): Promise<{ slug: string; title: string; inMenu: boolean; published: boolean; changed: boolean; of: string; language: string; translated: boolean; split: boolean; missing: number }[]> {
    const site = await this.site();
    const rows = await this.pageRows();
    const drafts = rows.map((row) => normalizePage(JSON.parse(row.draft)).page);
    const live = new Set(placePages(site, rows.flatMap((row) => (row.published === null ? [] : [normalizePage(JSON.parse(row.published)).page]))).map((p) => p.slug));
    const changed = new Map(rows.map((row) => [String(row.slug), row.published !== row.draft]));
    const byslug = new Map(drafts.map((page) => [page.slug, page]));
    return placePages(site, drafts).map((p) => {
      const owner = p.translated ? byslug.get(p.of) : undefined;
      const translation = owner?.translations?.[p.language];
      return {
        slug: p.slug,
        title: p.title,
        inMenu: p.inMenu,
        published: live.has(p.slug),
        changed: changed.get(p.translated ? p.of : p.slug) ?? true,
        of: p.of,
        language: p.language,
        translated: p.translated,
        split: p.split,
        missing: owner && translation ? missingWords(owner, translation).length : 0,
      };
    });
  }

  /** A page's or a section's translation into a language, changed by `change` and kept in its draft (ADR 0032 d5). */
  protected async withTranslation(of: string, language: string, change: (page: Page, translation: PageTranslation | undefined) => PageTranslation | null, kind: Kept = 'page'): Promise<PlacedPage | null> {
    const site = await this.site();
    if (!site.languages.includes(language)) throw new Error(`${languageName(language)} is not one of the site's languages`);
    const page = kind === 'page' ? await this.draft(of) : await this.sectionDraft(of);
    if (!page || (kind === 'page' && languageOf(site, of) !== site.language)) throw new Error(`no ${kind} "${of}"`);
    const next = change(page, page.translations?.[language]);
    const translations = { ...page.translations };
    if (next) translations[language] = next;
    else delete translations[language];
    const changed = { ...page, translations };
    if (next && kind === 'page') {
      const at = translatedPage(site, changed, language) as PlacedPage;
      const taken = placePages(site, await this.draftPages()).find((p) => p.slug === at.slug && !(p.of === of && p.language === language));
      if (taken) throw new Error(`"/${at.slug}/" is already the address of "${taken.title}"`);
      const problem = slugProblem(site, at.slug, reservedSlugs(site));
      if (problem) throw new Error(problem);
    }
    if (kind === 'page') await this.savePage(changed);
    else await this.saveSection(changed);
    return next ? translatedPage(site, changed, language) : null;
  }

  /** Starts a page (or a section) in another language: all in the main language's words until they are written. */
  async translate(of: string, language: string, kind: Kept = 'page'): Promise<PlacedPage> {
    return (await this.withTranslation(
      of,
      language,
      (_page, had) => {
        if (had) throw new Error(`this ${kind} is already in that language`);
        return newTranslation();
      },
      kind,
    )) as PlacedPage;
  }

  /**
   * Keeps a translation as written in the builder: its address, title and
   * description, and its words, or its blocks when it is split. A translation
   * that is not split keeps the main blocks (ADR 0032 d3).
   */
  async saveTranslation(of: string, language: string, input: unknown, kind: Kept = 'page'): Promise<PlacedPage> {
    const site = await this.site();
    const { page: written } = normalizePage(input);
    if (!written.title) throw new Error('a page has a title');
    if (languageOf(site, written.slug) !== language) throw new Error(`a page in ${languageName(language)} stays under /${prefixOf(language)}/`);
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had) throw new Error(`this ${kind} is not in that language yet`);
        const address = of === '' || kind === 'section' ? '' : baseSlug(site, written.slug);
        const next: PageTranslation = {
          slug: address === of ? '' : address,
          title: written.title === page.title ? '' : written.title,
          description: written.description === page.description ? '' : written.description,
          ...(written.seoTitle && written.seoTitle !== page.seoTitle ? { seoTitle: written.seoTitle } : {}),
          fields: {},
          blocks: had.blocks ? written.blocks : null,
        };
        if (!had.blocks) {
          const { fields, problem } = wordsFrom(page.blocks, written.blocks);
          if (problem) throw new Error(problem);
          next.fields = fields;
        }
        return next;
      },
      kind,
    )) as PlacedPage;
  }

  /** Fills in what a translation does not say yet from a page written in that language (ADR 0034); words already written stay. */
  async fillTranslation(of: string, language: string, input: unknown, kind: Kept = 'page'): Promise<PlacedPage> {
    const { page: written } = normalizePage(input);
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had || had.blocks) throw new Error(`this ${kind} has no translation into that language to fill in`);
        return fillTranslation(page, had, written);
      },
      kind,
    )) as PlacedPage;
  }

  /** Splits a page (or a section) for one language (ADR 0032 d4): the translation keeps its own blocks, as they show now. */
  async splitTranslation(of: string, language: string, kind: Kept = 'page'): Promise<PlacedPage> {
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had) throw new Error(`this ${kind} is not in that language yet`);
        return had.blocks ? had : { ...had, fields: {}, blocks: localizeBlocks(page.blocks, had.fields) };
      },
      kind,
    )) as PlacedPage;
  }

  /** Takes a page (or a section) out of one language. What is published stays until it is published again. */
  async deleteTranslation(of: string, language: string, kind: Kept = 'page'): Promise<void> {
    await this.withTranslation(of, language, () => null, kind);
  }

  async deletePage(at: string): Promise<void> {
    const found = await this.locate(at);
    if (found?.translated) return this.deleteTranslation(found.of, found.language);
    const slug = at;
    if (slug === '') throw new Error('the home page cannot be deleted');
    await this.run('DELETE FROM pages WHERE slug = ?', [slug]);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM page_locks WHERE slug = ?', [slug]);
    await this.forgetAudience('pages', slug);
  }

  // The trash (ADR 0155): what was deleted, kept TRASH_DAYS days, to be put back as it was.

  /**
   * Puts a page, a section or an entry in the trash (ADR 0155 d1): it leaves
   * the site and every list at once. Its draft, what is published, its place,
   * password and audience are kept in one row; its versions, notes, author,
   * comments and conversation stay in their own tables under {@link trashKey}, which no
   * address can be, so erasing what a person wrote reaches them there too.
   */
  async putInTrash(kind: string, slug: string, userId = '', now = new Date()): Promise<TrashItem> {
    const page = kind === 'page';
    const section = kind === 'section';
    if (page && slug === '') throw new Error('the home page cannot be deleted');
    if (section) {
      const used = (await this.sectionUses()).get(slug) ?? [];
      if (used.length) throw new Error(`this section is shown on ${used.join(', ')}; take it off there first`);
    }
    const row =
      page || section
        ? await this.row<Row>(`SELECT position, draft, published, published_at FROM ${page ? 'pages' : 'sections'} WHERE slug = ?`, [slug])
        : await this.row<Row>('SELECT draft, published, published_at FROM entries WHERE type = ? AND slug = ?', [kind, slug]);
    if (!row) throw new Error(`no ${page || section ? kind : 'entry'} "${slug}"`);
    const draft = JSON.parse(String(row.draft)) as Record<string, unknown>;
    const audiences = await this.audiences();
    const audience = page ? audiences.pages[slug] : section ? undefined : audiences.entries[`${kind}/${slug}`];
    const lock = section ? null : await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [page ? slug : entryLockKey(kind, slug)]);
    const doc: TrashDoc = {
      draft,
      published: typeof row.published === 'string' ? JSON.parse(row.published) : null,
      ...(typeof row.published_at === 'string' ? { publishedAt: row.published_at } : {}),
      ...(page || section ? { position: Number(row.position) } : {}),
      ...(lock ? { lock: String(lock.hash) } : {}),
      ...(audience ? { audience } : {}),
    };
    const id = crypto.randomUUID();
    const item: TrashItem = { id, kind, slug, title: str(draft.title, 300) || slug, published: doc.published !== null, userId, at: now.toISOString() };
    await this.run('INSERT INTO trash (id, kind, slug, title, doc, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, kind, slug, item.title, JSON.stringify(doc), userId, item.at]);
    await this.moveBeside(kind, slug, trashKey(id));
    if (page) await this.deletePage(slug);
    else if (section) await this.deleteSection(slug);
    else await this.deleteEntry(kind, slug);
    return item;
  }

  /** What is kept beside a page, a section or an entry, named by another address: into the trash and out of it. */
  protected async moveBeside(kind: string, from: string, to: string): Promise<void> {
    await this.run('UPDATE versions SET slug = ? WHERE kind = ? AND slug = ?', [to, kind, from]);
    await this.run('UPDATE notes SET slug = ? WHERE kind = ? AND slug = ?', [to, kind === 'section' ? '_section' : kind, from]);
    if (kind === 'page' || kind === 'section') return;
    for (const table of ['entry_authors', 'conversations', 'conversation_summaries']) await this.run(`UPDATE ${table} SET slug = ? WHERE type = ? AND slug = ?`, [to, kind, from]);
    await this.run('UPDATE comments SET entry = ? WHERE type = ? AND entry = ?', [to, kind, from]);
    await this.run('UPDATE reactions SET target = ? WHERE target = ?', [`${kind}/${to}`, `${kind}/${from}`]);
  }

  /** What is in the trash, the newest first; all of it, or what one person deleted. */
  async trash(userId?: string): Promise<TrashItem[]> {
    const rows = await this.rows<Row>(`SELECT id, kind, slug, title, doc, user_id, at FROM trash${userId === undefined ? '' : ' WHERE user_id = ?'} ORDER BY at DESC, id`, userId === undefined ? [] : [userId]);
    return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), slug: String(r.slug), title: String(r.title), published: (JSON.parse(String(r.doc)) as TrashDoc).published !== null, userId: String(r.user_id), at: String(r.at) }));
  }

  /**
   * Puts something back from the trash as it was (ADR 0155 d2), what was
   * published published again. Refused, and nothing changed, when its address
   * is taken or its content type is gone.
   */
  async putBack(id: string): Promise<{ kind: string; slug: string }> {
    const row = await this.row<Row>('SELECT kind, slug, doc FROM trash WHERE id = ?', [id]);
    if (!row) throw new Error('this is no longer in the trash');
    const kind = String(row.kind);
    const slug = String(row.slug);
    const doc = JSON.parse(String(row.doc)) as TrashDoc;
    const published = doc.published === null ? null : JSON.stringify(doc.published);
    const values = [JSON.stringify(doc.draft), published, doc.publishedAt ?? null, new Date().toISOString()];
    if (kind === 'page' || kind === 'section') {
      const table = kind === 'page' ? 'pages' : 'sections';
      if (await this.row(`SELECT 1 AS found FROM ${table} WHERE slug = ?`, [slug])) throw new Error(kind === 'page' ? `another page is at "/${slug}/" now; give that one another address first` : `another section is named "${slug}" now`);
      if (kind === 'page') {
        const site = await this.site();
        const problem = slugProblem(site, slug, reservedSlugs(site));
        if (problem) throw new Error(problem);
        const mine = placePages(site, [normalizePage(doc.draft).page]);
        const taken = placePages(site, await this.draftPages()).find((p) => mine.some((m) => m.slug === p.slug));
        if (taken) throw new Error(`"/${taken.slug}/" is the address of "${taken.title}" now; give that one another address first`);
      }
      await this.run(`INSERT INTO ${table} (slug, position, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [slug, doc.position ?? 0, ...values]);
    } else {
      const type = typeById(await this.site(), kind);
      if (!type) throw new Error(`its content type "${kind}" is gone; make it again first`);
      const problem = entrySlugProblem(type, slug);
      if (problem) throw new Error(problem);
      if (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [kind, slug])) throw new Error(`another entry of "${type.name}" is at "${slug}" now; give that one another address first`);
      await this.run('INSERT INTO entries (type, slug, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [kind, slug, ...values]);
      if (published !== null) await this.keepValues(type, slug);
    }
    await this.moveBeside(kind, trashKey(id), slug);
    if (doc.lock) await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [kind === 'page' ? slug : entryLockKey(kind, slug), doc.lock]);
    if (doc.audience) {
      const audiences = await this.audiences();
      if (kind === 'page') audiences.pages[slug] = doc.audience;
      else audiences.entries[`${kind}/${slug}`] = doc.audience;
      await this.setMeta(AUDIENCES, audiences);
    }
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
    return { kind, slug };
  }

  /** Deletes something in the trash for good, with all that was kept beside it. */
  async deleteForGood(id: string): Promise<void> {
    const row = await this.row<Row>('SELECT kind FROM trash WHERE id = ?', [id]);
    if (!row) return;
    const kind = String(row.kind);
    if (kind === 'page' || kind === 'section') {
      await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', [kind, trashKey(id)]);
      await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', [kind === 'section' ? '_section' : kind, trashKey(id)]);
      await this.forgetTakenAway(id);
    } else await this.deleteEntry(kind, trashKey(id));
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
  }

  /**
   * A page an accepted proposal took away keeps a copy in the proposal, to
   * come back if it is taken back (ADR 0166 d5). Deleted for good, the copy
   * goes too (ADR 0155 d3): taking the proposal back then leaves it out.
   */
  protected async forgetTakenAway(trash: string): Promise<void> {
    for (const row of await this.rows<{ id: string; put_back: string }>(`SELECT id, put_back FROM proposals WHERE ${this.dialect.contains('put_back')}`, [trash])) {
      let undo: { pages?: { before: unknown; trash?: string }[] };
      try {
        undo = JSON.parse(row.put_back);
      } catch {
        continue;
      }
      if (!Array.isArray(undo.pages) || !undo.pages.some((p) => p.trash === trash)) continue;
      for (const page of undo.pages) if (page.trash === trash) page.before = null;
      await this.run('UPDATE proposals SET put_back = ? WHERE id = ?', [JSON.stringify(undo), row.id]);
    }
  }

  /** Deletes for good what has been in the trash longer than TRASH_DAYS (ADR 0155 d3). */
  async forgetOldTrash(now = new Date()): Promise<void> {
    const old = await this.rows<Row>('SELECT id FROM trash WHERE at < ?', [new Date(now.getTime() - TRASH_DAYS * 86_400_000).toISOString()]);
    for (const r of old) await this.deleteForGood(String(r.id));
  }

  /**
   * Many pages, settings and the style changed for visitors at once (ADR
   * 0166 d4, d5): all in one transaction, so nobody is shown half of it, with
   * the row of the proposal that says so. Each page is written whole, or taken
   * away when `row` is null. A page newly published is kept among its versions
   * and told to whoever listens; `also` is anything else that goes with it.
   */
  async changeAtOnce(change: { pages: { slug: string; row: Omit<PageRow, 'slug'> | null; version?: boolean }[]; meta: Record<string, unknown>; also?: [string, unknown[]][] }): Promise<void> {
    const before = new Map<string, Map<string, string>>();
    for (const { slug } of change.pages) before.set(slug, await this.liveAddresses(slug));
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[]) => tx.unsafe(this.dialect.params(query), params);
      for (const { slug, row, version } of change.pages) {
        if (!row) {
          await run('DELETE FROM pages WHERE slug = ?', [slug]);
          continue;
        }
        await run(this.dialect.upsert('pages', ['slug', 'position', 'draft', 'published', 'published_at', 'updated_at'], ['slug'], ['position', 'draft', 'published', 'published_at', 'updated_at']), [slug, Number(row.position), row.draft, row.published, row.published_at, row.updated_at]);
      }
      for (const [key, value] of Object.entries(change.meta)) await run(this.dialect.upsert('meta', [this.dialect.key, 'value'], [this.dialect.key], ['value']), [key, JSON.stringify(value)]);
      for (const [query, params] of change.also ?? []) await run(query, params);
    });
    for (const { slug, row, version } of change.pages) if (version && row?.published && row.published_at) await this.keepVersion('page', slug, row.published, row.published_at);
    // A translation published at a new address leaves a way from the old one (ADR 0036).
    for (const [slug, live] of before) await this.followMoves(live, await this.liveAddresses(slug));
    await this.touch();
    for (const { slug, row, version } of change.pages) if (version && row?.published) this.emit('page.published', { slug, title: String((JSON.parse(row.published) as { title?: unknown }).title ?? '') });
  }

  // Proposals (ADR 0166): changes kept apart from the site until they are accepted. What they do is in proposals.ts.

  /** Every proposal, the newest first. */
  async proposals(): Promise<ProposalRow[]> {
    return this.rows<ProposalRow>('SELECT id, title, note, state, user_id, via, answer, made_at, updated_at, decided_by, decided_at FROM proposals ORDER BY made_at DESC, id');
  }

  /** How many wait for the owner's answer. */
  async proposalsWaiting(): Promise<number> {
    return Number((await this.row<{ n: number | string }>("SELECT COUNT(*) AS n FROM proposals WHERE state = 'sent'"))?.n ?? 0);
  }

  /** One proposal, with what taking it back would write. */
  async proposal(id: string): Promise<(ProposalRow & { put_back: string }) | null> {
    return this.row('SELECT id, title, note, state, user_id, via, answer, put_back, made_at, updated_at, decided_by, decided_at FROM proposals WHERE id = ?', [id]);
  }

  async makeProposal(row: ProposalRow): Promise<void> {
    await this.run('INSERT INTO proposals (id, title, note, state, user_id, via, answer, put_back, made_at, updated_at, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [row.id, row.title, row.note, row.state, row.user_id, row.via, row.answer, '', row.made_at, row.updated_at, row.decided_by, row.decided_at]);
  }

  /** Changes a proposal while it is in one of `states`; false when it no longer is. */
  async setProposal(id: string, set: Partial<Omit<ProposalRow, 'id'>>, states: string[]): Promise<boolean> {
    const fields = Object.entries(set);
    // Asked before, not counted after: MySQL counts a row that already held these values as unchanged.
    const held = await this.row<{ state: string }>('SELECT state FROM proposals WHERE id = ?', [id]);
    if (!held || !states.includes(held.state)) return false;
    await this.run(`UPDATE proposals SET ${fields.map(([name]) => `${name} = ?`).join(', ')} WHERE id = ? AND state IN (${states.map(() => '?').join(', ')})`, [...fields.map(([, value]) => value), id, ...states]);
    return true;
  }

  async deleteProposal(id: string): Promise<void> {
    await this.run('DELETE FROM proposal_changes WHERE proposal = ?', [id]);
    await this.run('DELETE FROM proposals WHERE id = ?', [id]);
  }

  /** What each proposal changes, in the order it was first changed. */
  async proposalChanges(id: string): Promise<ProposalChangeRow[]> {
    return this.rows<ProposalChangeRow>('SELECT what, doc, base, at FROM proposal_changes WHERE proposal = ? ORDER BY what', [id]);
  }

  /** One change of a proposal, kept or, with null, taken out of it. One row each, so two people working in it do not lose each other's pages. */
  async setProposalChange(id: string, what: string, change: { doc: string; base: string } | null, now = new Date()): Promise<void> {
    if (change) await this.run(this.dialect.upsert('proposal_changes', ['proposal', 'what', 'doc', 'base', 'at'], ['proposal', 'what'], ['doc', 'base', 'at']), [id, what, change.doc, change.base, now.toISOString()]);
    else await this.run('DELETE FROM proposal_changes WHERE proposal = ? AND what = ?', [id, what]);
    // A refused one that is worked on again is being written again.
    await this.run("UPDATE proposals SET updated_at = ?, state = CASE WHEN state = 'refused' THEN 'open' ELSE state END WHERE id = ?", [now.toISOString(), id]);
  }

  /** Deletes for good the proposals decided longer than PROPOSAL_DAYS ago: what they would take back goes with them. */
  async forgetOldProposals(now = new Date()): Promise<void> {
    const before = new Date(now.getTime() - PROPOSAL_DAYS * 86_400_000).toISOString();
    for (const row of await this.rows<{ id: string }>("SELECT id FROM proposals WHERE state IN ('accepted', 'refused', 'back') AND decided_at < ?", [before])) await this.deleteProposal(String(row.id));
  }

  // Pages behind a password (ADR 0043).

  /**
   * Puts a page, with each of its translations, behind a password, or takes
   * it away (null). The password is kept only as its hash.
   */
  async lockPage(at: string, password: string | null): Promise<string[]> {
    const found = await this.locate(at);
    const slug = found?.translated ? found.of : at;
    if (slug === '') throw new Error('the home page is open to everyone');
    if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    if (password === null) await this.run('DELETE FROM page_locks WHERE slug = ?', [slug]);
    else {
      if (password.length < 4 || password.length > 200) throw new Error('a password has 4 to 200 characters');
      await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [slug, await Bun.password.hash(password, { algorithm: 'argon2id' })]);
    }
    return this.lockedPages();
  }

  // Who sees a page, an entry or a whole type (ADR 0064 d4). Kept beside the content, not in it:
  // it applies at once to what is published, as a password does.

  /** Each page, entry and type that is not for everyone, with who sees it. */
  async audiences(): Promise<Audiences> {
    return normalizeAudiences(await this.getMeta(AUDIENCES));
  }

  /**
   * Who sees a page (by any of its addresses: it goes with each translation),
   * an entry (`type/entry`) or a type (its id); null is everyone. The home
   * page is for everyone.
   */
  async setAudience(kind: 'page' | 'entry' | 'type', key: string, audience: unknown): Promise<Audiences> {
    const all = await this.audiences();
    const clean = normalizeAudience(audience);
    let at = key;
    let part: keyof Audiences;
    if (kind === 'page') {
      const found = await this.locate(key);
      at = found?.translated ? found.of : key;
      if (at === '') throw new Error('the home page is for everyone');
      if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [at]))) throw new Error(`no page "${at}"`);
      part = 'pages';
    } else if (kind === 'entry') {
      const [typeId = '', slug = ''] = key.split('/');
      if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${key}"`);
      part = 'entries';
    } else {
      await this.type(key);
      part = 'types';
    }
    // Those an extension lets in (ADR 0089 d7): only on what has one of its traits, while it answers.
    if (clean?.who === 'extension') {
      const typeId = kind === 'type' ? key : (key.split('/')[0] ?? '');
      const trait = (await this.site()).types.find((t) => t.id === typeId)?.trait ?? '';
      const installed = await this.extension(clean.extension);
      if (kind === 'page' || !trait.startsWith(`${clean.extension}/`) || !installed?.manifest.answers.some((a) => a.question === 'access.check')) throw new Error(`"${clean.extension}" decides who sees only entries of the types it brought`);
    }
    if (clean) all[part][at] = clean;
    else delete all[part][at];
    await this.setMeta(AUDIENCES, all);
    return all;
  }

  protected async forgetAudience(part: keyof Audiences, key: string): Promise<void> {
    const all = await this.audiences();
    if (!all[part][key]) return;
    delete all[part][key];
    await this.setMeta(AUDIENCES, all);
  }

  /** The pages behind a password, by the address of their main language. */
  async lockedPages(): Promise<string[]> {
    return (await this.rows<{ slug: string }>('SELECT slug FROM page_locks ORDER BY slug')).map((r) => String(r.slug)).filter((slug) => !slug.startsWith(ENTRY_LOCK));
  }

  /**
   * Puts an entry, with each of its translations, behind a password, or takes
   * it away (null), as a page (ADR 0152 d2). Kept beside the pages' own, under
   * `entry:<type>/<address>`, which no page's address can be.
   */
  async lockEntry(typeId: string, at: string, password: string | null): Promise<string[]> {
    await this.type(typeId);
    const slug = (await this.locateEntry(typeId, at))?.of ?? at;
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    const key = entryLockKey(typeId, slug);
    if (password === null) await this.run('DELETE FROM page_locks WHERE slug = ?', [key]);
    else {
      if (password.length < 4 || password.length > 200) throw new Error('a password has 4 to 200 characters');
      await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [key, await Bun.password.hash(password, { algorithm: 'argon2id' })]);
    }
    return this.lockedEntries();
  }

  /** The entries behind a password, as `<type>/<address in the main language>`. */
  async lockedEntries(): Promise<string[]> {
    return (await this.rows<{ slug: string }>('SELECT slug FROM page_locks ORDER BY slug')).map((r) => String(r.slug)).filter((slug) => slug.startsWith(ENTRY_LOCK)).map((slug) => slug.slice(ENTRY_LOCK.length));
  }

  /**
   * Is this the page's password? When it is, the key a visitor keeps to see
   * it: it changes with the password, so a new password shuts out everyone
   * who had the old one. Null otherwise.
   */
  async unlockPage(slug: string, password: string): Promise<string | null> {
    const row = await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [slug]);
    if (!row || !(await Bun.password.verify(password, String(row.hash)))) return null;
    return this.pageKey(slug);
  }

  /** The key that opens a page for a visitor who gave its password, or null for a page that has none. */
  async pageKey(slug: string): Promise<string | null> {
    const row = await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [slug]);
    if (!row) return null;
    let secret = (await this.getMeta('unlock')) as string | null;
    if (!secret) {
      secret = newSecret();
      await this.setMeta('unlock', secret);
    }
    return new Bun.CryptoHasher('sha256', secret).update(`${slug}\n${String(row.hash)}`).digest('base64url');
  }

  /** Every published page at its address, translations with them, in menu order (ADR 0032). */
  async published(): Promise<PlacedPage[]> {
    const pages = (await this.rows<{ published: string }>('SELECT published FROM pages WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
    return placePages(await this.site(), pages);
  }

  /** When each published page and entry was last published (ADR 0058 d3): the sitemap's dates. */
  async publishedTimes(withEntries = true): Promise<{ pages: Record<string, string>; entries: Record<string, string> }> {
    const pages = await this.rows<{ slug: string; published_at: string | null }>('SELECT slug, published_at FROM pages WHERE published IS NOT NULL');
    const entries = withEntries ? await this.rows<{ type: string; slug: string; published_at: string | null }>('SELECT type, slug, published_at FROM entries WHERE published IS NOT NULL') : [];
    return {
      pages: Object.fromEntries(pages.filter((row) => row.published_at).map((row) => [row.slug, String(row.published_at)])),
      entries: Object.fromEntries(entries.filter((row) => row.published_at).map((row) => [`${row.type}/${row.slug}`, String(row.published_at)])),
    };
  }

  /** What each published translation still shows in the main language, by its address (ADR 0032 d6). */
  async untranslated(): Promise<{ slug: string; language: string; missing: number }[]> {
    const site = await this.site();
    const pages = (await this.rows<{ published: string }>('SELECT published FROM pages WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
    const byslug = new Map(pages.map((page) => [page.slug, page]));
    return placePages(site, pages).flatMap((p) => {
      const owner = p.translated ? byslug.get(p.of) : undefined;
      const translation = owner?.translations?.[p.language];
      const missing = owner && translation ? missingWords(owner, translation).length : 0;
      return missing ? [{ slug: p.slug, language: p.language, missing }] : [];
    }).concat(await this.untranslatedEntries(site));
  }

  /** The same for each published entry's translations (ADR 0054 d7): by its address on the site. */
  protected async untranslatedEntries(site: Site): Promise<{ slug: string; language: string; missing: number }[]> {
    const out: { slug: string; language: string; missing: number }[] = [];
    for (const type of contentTypes(site)) {
      for (const post of await this.publishedEntries(type.id)) {
        for (const [language, translation] of Object.entries(post.translations ?? {})) {
          const missing = site.languages.includes(language) ? missingEntryWords(type, post, translation).length : 0;
          if (missing) out.push({ slug: entryPath(typeIn(site, type, language), entrySlugIn(post, language)).slice(1, -1), language, missing });
        }
      }
    }
    return out;
  }

  /** A section as it is being written (ADR 0033). */
  async sectionDraft(slug: string): Promise<Page | null> {
    const row = await this.row<{ draft: string }>('SELECT draft FROM sections WHERE slug = ?', [slug]);
    return row ? normalizePage(JSON.parse(row.draft)).page : null;
  }

  /** Every section as it is being written, in order. */
  async draftSections(): Promise<Page[]> {
    return (await this.rows<{ draft: string }>('SELECT draft FROM sections ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.draft)).page);
  }

  /** A section's translation as the builder edits it: by its name under the language's prefix, as a page's would be. */
  async locateSection(slug: string): Promise<PlacedPage | null> {
    return placePages(await this.site(), await this.draftSections()).find((p) => p.slug === slug) ?? null;
  }

  /** Saves a section's draft. It has a name and a title, and holds no section of its own. */
  async saveSection(input: unknown): Promise<Page> {
    const { page } = normalizePage({ ...(isObject(input) ? input : {}), inMenu: false });
    if (!page.title) throw new Error('a section has a title');
    if (!page.slug || page.slug.includes('/')) throw new Error('a section has a name');
    if (sectionsIn(page.blocks).length) throw new Error('a section holds no other section');
    for (const translation of Object.values(page.translations ?? {})) translation.fields = keepWords(page.blocks, translation.fields);
    const exists = await this.row('SELECT 1 AS found FROM sections WHERE slug = ?', [page.slug]);
    if (!exists && Number((await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM sections'))?.n ?? 0) >= MAX_SECTIONS) throw new Error(`a site keeps at most ${MAX_SECTIONS} sections`);
    const next = await this.row<{ n: number | string }>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM sections');
    await this.run(this.dialect.upsert('sections', ['slug', 'position', 'draft', 'updated_at'], ['slug'], ['draft', 'updated_at']), [
      page.slug,
      Number(next?.n ?? 1),
      JSON.stringify(page),
      new Date().toISOString(),
    ]);
    return page;
  }

  /** Where each section is shown: the title and address of every page, entry or type's page that has it, drafts and published alike. */
  async sectionUses(): Promise<Map<string, string[]>> {
    const uses = new Map<string, Set<string>>();
    const add = (blocks: Block[], where: string): void => {
      for (const name of sectionsIn(blocks)) uses.set(name, (uses.get(name) ?? new Set()).add(where));
    };
    for (const { blocks, where } of await this.placedBlocks()) add(blocks, where);
    // A layout's places show sections too (ADR 0035).
    for (const layout of (await this.site()).layouts ?? READY_LAYOUTS) add(LAYOUT_AREAS.map((area) => layout[area]).filter(Boolean).map(areaBlock), `the layout "${layout.name}"`);
    return new Map([...uses].map(([name, at]) => [name, [...at].sort()]));
  }

  /** The blocks of every page, entry and type's page, in their drafts and as published, with where each is. */
  protected async placedBlocks(): Promise<{ blocks: Block[]; where: string }[]> {
    const out: { blocks: Block[]; where: string }[] = [];
    for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM pages ORDER BY position, slug')) {
      for (const doc of [row.draft, row.published]) if (doc) out.push({ blocks: normalizePage(JSON.parse(doc)).page.blocks, where: pagePath(String(row.slug)) });
    }
    const site = await this.site();
    for (const type of contentTypes(site)) {
      for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [type.id])) {
        for (const doc of [row.draft, row.published]) if (doc) out.push({ blocks: normalizePost(JSON.parse(doc), undefined, type).post.blocks, where: entryPath(type, String(row.slug)) });
      }
      out.push({ blocks: [...((await this.template(type.id)) ?? []), ...((await this.publishedTemplate(type.id)) ?? [])], where: listPath(type) });
    }
    // The pages of the site the owner designed (ADR 0089 d5), at the addresses they are drawn at.
    for (const id of SITE_PAGES) out.push({ blocks: [...((await this.sitePage(id)) ?? []), ...((await this.publishedSitePage(id)) ?? [])], where: SITE_PAGE_PATHS[id] });
    return out;
  }

  // Forms (ADR 0049).

  /** Deletes a section no page shows (ADR 0033); one still shown is kept, with where. */
  async deleteSection(at: string): Promise<void> {
    const found = await this.locateSection(at);
    if (found?.translated) return this.deleteTranslation(found.of, found.language, 'section');
    const used = (await this.sectionUses()).get(at) ?? [];
    if (used.length) throw new Error(`this section is shown on ${used.join(', ')}; take it off there first`);
    await this.run('DELETE FROM sections WHERE slug = ?', [at]);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', ['section', at]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', ['_section', at]);
  }

  async publishEntry(typeId: string, where: string, now = new Date()): Promise<void> {
    // A translation is published with its entry (ADR 0054 d4).
    const slug = (await this.locateEntry(typeId, where))?.of ?? where;
    const draft = await this.row<{ draft: string }>('SELECT draft FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    if (!draft) throw new Error(`no entry "${slug}"`);
    // Its fields keep their rules before it is published (ADR 0109 d1); a draft is never refused.
    const type = await this.type(typeId);
    const issues = await this.fieldIssues(type, slug, normalizePost(JSON.parse(draft.draft), undefined, type).post.fields);
    if (issues.length) throw new FieldRulesError(issues);
    const at = now.toISOString();
    await this.run('UPDATE entries SET published = draft, published_at = ? WHERE type = ? AND slug = ?', [at, typeId, slug]);
    await this.keepValues(type, slug);
    // Published, its review is over (ADR 0055 d4).
    await this.run('DELETE FROM entry_reviews WHERE type = ? AND slug = ?', [typeId, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.keepVersion(typeId, slug, String(row?.published), at);
    this.emit('entry.published', { type: typeId, slug, title: String((JSON.parse(String(row?.published)) as { title?: unknown }).title ?? '') });
  }

  /** What an entry's values break of its type's rules (ADR 0109 d1), uniqueness asked of the other published entries. */
  async fieldIssues(type: ContentType, slug: string, values: Record<string, unknown>) {
    const unique = type.fields.filter((f) => f.unique && !isEmptyValue(f, values[f.key]));
    const taken = new Set<string>();
    for (const field of unique) if (await this.valueTaken(type.id, slug, field, values[field.key])) taken.add(field.key);
    return checkEntryFields(type, values, (field) => taken.has(field.key));
  }

  /** Another published entry of the type holds this value in this field. */
  protected async valueTaken(typeId: string, slug: string, field: TypeField, value: unknown): Promise<boolean> {
    const row = fieldValueRows({ id: typeId, fields: [field] } as ContentType, { [field.key]: value })[0];
    if (!row) return false;
    const found = row.num !== null
      ? await this.row('SELECT 1 AS found FROM entry_values WHERE type = ? AND field = ? AND num = ? AND slug <> ?', [typeId, field.key, row.num, slug])
      : await this.row('SELECT 1 AS found FROM entry_values WHERE type = ? AND field = ? AND text = ? AND slug <> ?', [typeId, field.key, row.text, slug]);
    return found !== null;
  }

  /** An entry's row in the table of field values, made again from what is published (ADR 0109 d3); none when nothing is. */
  protected async keepValues(type: ContentType, slug: string): Promise<void> {
    await this.run('DELETE FROM entry_values WHERE type = ? AND slug = ?', [type.id, slug]);
    const row = await this.row<{ published: string | null }>('SELECT published FROM entries WHERE type = ? AND slug = ?', [type.id, slug]);
    if (!row?.published) return;
    const fields = normalizePost(JSON.parse(String(row.published)), undefined, type).post.fields;
    for (const one of fieldValueRows(type, fields)) await this.run('INSERT INTO entry_values (type, slug, field, text, num) VALUES (?, ?, ?, ?, ?)', [type.id, slug, one.field, one.text, one.num]);
  }

  /**
   * What was published, kept: each publication of a page (kind `page`) or of
   * an entry (kind: its type), the newest {@link VERSIONS_KEPT}. The owner
   * can bring one back into the editor, as a change to look at before saving.
   */
  protected async keepVersion(kind: string, slug: string, doc: string, at: string): Promise<void> {
    await this.run(this.dialect.insertNew('versions', ['kind', 'slug', 'at', 'doc']), [kind, slug, at, doc]);
    const kept = await this.rows<{ at: string }>('SELECT at FROM versions WHERE kind = ? AND slug = ? ORDER BY at DESC', [kind, slug]);
    const oldest = kept[VERSIONS_KEPT - 1];
    if (kept.length > VERSIONS_KEPT && oldest) await this.run('DELETE FROM versions WHERE kind = ? AND slug = ? AND at < ?', [kind, slug, oldest.at]);
  }

  /**
   * The entry at an address in the editor, as it is being written: an entry
   * of the main language, or a translation of one at `ro/<its address>`
   * (ADR 0054), with the entry it is of, its language and whether it is split.
   */
  async locateEntry(typeId: string, at: string): Promise<{ post: Post; of: string; language: string; split: boolean } | null> {
    const site = await this.site();
    const language = languageOf(site, at);
    if (language === site.language) return null;
    const type = await this.type(typeId);
    const slug = at.slice(prefixOf(language).length + 1);
    const drafts = await this.draftEntries(typeId);
    const main = drafts.find((p) => p.translations?.[language] && entrySlugIn(p, language) === slug);
    if (!main) return null;
    const post = entryIn(site, type, main, language, await this.draftSlugs(language)) as Post;
    return { post: { ...post, slug: at }, of: main.slug, language, split: main.translations?.[language]?.blocks != null };
  }

  /** Where each draft entry is in a language, for the links between them there. */
  protected async draftSlugs(language: string): Promise<SlugsIn> {
    const all: Record<string, Post[]> = {};
    for (const type of contentTypes(await this.site())) all[type.id] = await this.draftEntries(type.id);
    return slugsIn(language, all);
  }

  /** Every entry of a type as the author last left it, in the order its list shows them: what the editor's canvas lists. */
  async draftEntries(typeId: string): Promise<Post[]> {
    const type = await this.type(typeId);
    const rows = await this.rows<{ draft: string }>('SELECT draft FROM entries WHERE type = ?', [typeId]);
    return listed(type, rows.map((row) => normalizePost(JSON.parse(row.draft), undefined, type).post));
  }

  async deleteEntry(typeId: string, slug: string): Promise<void> {
    await this.run('DELETE FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_values WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_reviews WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.unlink(typeId, slug);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM comments WHERE type = ? AND entry = ?', [typeId, slug]);
    await this.run('DELETE FROM conversations WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM conversation_summaries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM reactions WHERE target = ?', [`${typeId}/${slug}`]);
    await this.forgetLooseComments();
    await this.forgetAudience('entries', `${typeId}/${slug}`);
    await this.run('DELETE FROM page_locks WHERE slug = ?', [entryLockKey(typeId, slug)]);
  }

  /**
   * Takes a deleted entry out of every entry that links to it (ADR 0052 d4),
   * in the draft and in what is published, so nothing is left pointing
   * nowhere, and a later entry at the same address is not linked by mistake.
   */
  protected async unlink(typeId: string, slug: string): Promise<void> {
    for (const type of contentTypes(await this.site())) {
      if (!linkFields(type, typeId).length) continue;
      const rows = await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [type.id]);
      for (const row of rows) {
        const draft = this.without(type, row.draft, typeId, slug);
        const published = row.published === null ? null : this.without(type, row.published, typeId, slug);
        if (draft === null && published === null) continue;
        // A draft that was what is published stays so: both are written the same.
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [draft ?? row.draft, published ?? row.published, type.id, row.slug]);
        if (published !== null) await this.keepValues(type, String(row.slug));
      }
    }
  }

  /** A stored entry without the link to `typeId/slug`, as stored again; null when it had none. */
  protected without(type: ContentType, doc: string, typeId: string, slug: string): string | null {
    const raw = JSON.parse(doc) as Record<string, unknown>;
    const fields = unlinked(type, isObject(raw.fields) ? raw.fields : {}, typeId, slug);
    return fields ? JSON.stringify({ ...raw, fields }) : null;
  }

  /** Every published entry of a type, in the order its list shows them. */
  async publishedEntries(typeId: string): Promise<Post[]> {
    const type = await this.type(typeId);
    const rows = await this.rows<{ published: string }>('SELECT published FROM entries WHERE type = ? AND published IS NOT NULL', [typeId]);
    return listed(type, rows.map((row) => normalizePost(JSON.parse(row.published), undefined, type).post));
  }

  /** What was kept beside comments goes with them; a reply to a comment that is gone goes too. */
  protected async forgetLooseComments(): Promise<void> {
    // Found first, then deleted: MySQL deletes from no table a query of it is also reading.
    const loose = await this.rows<Row>("SELECT t.id FROM comment_threads t LEFT JOIN comments c ON c.id = t.parent WHERE t.parent <> '' AND c.id IS NULL");
    for (const r of loose) await this.run('DELETE FROM comments WHERE id = ?', [String(r.id)]);
    await this.run('DELETE FROM comment_languages WHERE id NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_threads WHERE id NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_votes WHERE comment NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_reports WHERE comment NOT IN (SELECT id FROM comments)');
    await this.run("DELETE FROM reactions WHERE target NOT LIKE '%/%' AND target NOT IN (SELECT id FROM comments)");
    await this.run("UPDATE conversations SET answer = '' WHERE answer <> '' AND answer NOT IN (SELECT id FROM comments)");
  }

  /** The extensions installed (ADR 0026), each with the package it was installed from. */
  async extensions(): Promise<InstalledExtension[]> {
    const rows = await this.rows<{ name: string; sha256: string; package: string; enabled: number | string; installed_at: string }>('SELECT name, sha256, package, enabled, installed_at FROM extensions ORDER BY name');
    return rows.flatMap((row) => {
      const raw: unknown = JSON.parse(row.package);
      const { pkg } = parseExtension(raw);
      if (!pkg) return [];
      const switchedOn = Number(row.enabled) === 1;
      const outside = outsideRange(pkg.manifest);
      // A downloaded pack's words come before what the package carries (ADR 0137 d5); the signature was over the package as it is.
      const packed = packWords(pkg.manifest.name);
      const messages = Object.keys(packed).length ? mergeWords(pkg.manifest.messages, packed) : pkg.manifest.messages;
      return [{ ...pkg, manifest: { ...pkg.manifest, messages }, sha256: row.sha256, enabled: switchedOn && !outside, switchedOn, outside, signature: signatureOf(raw), installedAt: row.installed_at }];
    });
  }

  async extension(name: string): Promise<InstalledExtension | null> {
    return (await this.extensions()).find((e) => e.manifest.name === name) ?? null;
  }
}

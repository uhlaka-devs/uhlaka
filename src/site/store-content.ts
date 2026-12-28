import { authorSlugs, entrySlugProblem, type Byline, type EntryTranslation, entryIn, entrySlugIn, entryTranslationFrom, fillEntryTranslation, missingEntryWords, newEntryTranslation, typeIn, contactForm, type Form, formBlocks, normalizeForms, formulaProblem, FormulaError, type Block, addRedirect, canVary, type Focus, imageExt, withoutPlace, imageSize, isMediaName, MAX_BYTES, MEDIA_TYPES, mediaExt, mediaKindOf, type MediaExt, mediaPath, normalizePage, normalizePost, type Audience, slugify, type Words, variantName, variantOf, wantedWidths, type Page, type Post, POSTS_TYPE, contentTypes, languageName, prefixOf, keepWords, languageOf, localizeBlocks, isObject, entryPath, linkFields, linkedSlugs, type ContentType, listed, type Popup, str, type ListOrder, type ListWhere, orderFor, whereFor } from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { makeSizes, pictureSize } from './media-files.ts';
import { entryLockKey } from './store-schema.ts';
import { type Review, type ColleagueNote, type User, cleanRole, NOTE_MAX, COLLEAGUE_NOTE_MAX, COLLEAGUE_NOTES_KEPT, EDITING_SEEN } from './store-types.ts';
import { type Kept, type MediaItem, type Row, colleagueNoteOf, PREVIEW_SECRET, AUDIENCES, TRASHED } from './store-base.ts';
import { StorePages } from './store-pages.ts';



/** Sections, entries, translations, versions, authors and the rest of what the builder edits. */
export abstract class StoreContent extends StorePages {
  /** Every published section, in order: what the export draws. */
  async publishedSections(): Promise<Page[]> {
    return (await this.rows<{ published: string }>('SELECT published FROM sections WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
  }

  /** Publishes a section: every page that shows it shows this, from the next export. */
  async publishSection(where: string, now = new Date()): Promise<void> {
    const found = await this.locateSection(where);
    const slug = found?.translated ? found.of : where;
    if (!(await this.row('SELECT 1 AS found FROM sections WHERE slug = ?', [slug]))) throw new Error(`no section "${slug}"`);
    const at = now.toISOString();
    await this.run('UPDATE sections SET published = draft, published_at = ? WHERE slug = ?', [at, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM sections WHERE slug = ?', [slug]);
    await this.keepVersion('section', slug, String(row?.published), at);
  }

  /** The site's forms. A site that never saved any has the ready contact form, in its language. */
  async forms(): Promise<Form[]> {
    const site = await this.site();
    const words = wordsFor(site.language);
    const raw = await this.getMeta('forms');
    return raw === null ? [contactForm(words)] : normalizeForms(raw, words);
  }

  /** The forms, by name: what a page is drawn with. */
  async formsByName(): Promise<Record<string, Form>> {
    return Object.fromEntries((await this.forms()).map((form) => [form.name, form]));
  }

  /** Where each form is shown (ADR 0049 d1): pages, entries, types' pages and sections, drafts and published. */
  async formUses(): Promise<Map<string, string[]>> {
    const uses = new Map<string, Set<string>>();
    const add = (blocks: Block[], where: string): void => {
      for (const { form } of formBlocks(blocks)) uses.set(form, (uses.get(form) ?? new Set()).add(where));
    };
    for (const { blocks, where } of await this.placedBlocks()) add(blocks, where);
    for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM sections ORDER BY position, slug')) {
      for (const doc of [row.draft, row.published]) if (doc) add(normalizePage(JSON.parse(doc)).page.blocks, `the section "${row.slug}"`);
    }
    return new Map([...uses].map(([name, at]) => [name, [...at].sort()]));
  }

  /** Keeps the forms. One a page shows is not taken away: the reason says where it is shown. */
  async setForms(input: unknown): Promise<Form[]> {
    const forms = normalizeForms(input, wordsFor((await this.site()).language));
    // A formula that does not read is refused, saying why, rather than dropped (ADR 0153 d4).
    for (const raw of Array.isArray(input) ? input : []) {
      if (!isObject(raw) || typeof raw.formula !== 'string' || !raw.formula.trim()) continue;
      const form = forms.find((f) => f.name === slugify(raw.name).slice(0, 60));
      const problem = form ? formulaProblem(raw.formula.trim(), form.fields) : null;
      if (form && problem) throw new FormulaError(`the formula of the form "${form.title}": ${problem}`, 0);
    }
    const kept = new Set(forms.map((f) => f.name));
    for (const [name, where] of await this.formUses()) {
      if (!kept.has(name)) throw new Error(`the form "${name}" is shown on ${where.join(', ')}; take it off there first`);
    }
    const before = JSON.stringify(await this.getMeta('forms'));
    await this.setMeta('forms', forms);
    // The pages that show a form are drawn with it: a change reaches the site at once, as the admin says.
    if (before !== JSON.stringify(forms)) await this.touch();
    return forms;
  }

  /** Every section, with whether it differs from what is published, where it is shown, and its translations. */
  async sections(): Promise<{ slug: string; title: string; published: boolean; changed: boolean; usedOn: string[]; languages: string[]; popup?: Popup }[]> {
    const uses = await this.sectionUses();
    return (await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM sections ORDER BY position, slug')).map((row) => {
      const page = normalizePage(JSON.parse(row.draft)).page;
      return { slug: page.slug, title: page.title, published: row.published !== null, changed: row.published !== row.draft, usedOn: uses.get(page.slug) ?? [], languages: Object.keys(page.translations ?? {}), ...(page.popup ? { popup: page.popup } : {}) };
    });
  }

  /** Saves an entry's draft. Like a page, what is published is left as it is. An entry with no valid date is dated today. */
  async saveEntry(typeId: string, input: unknown, author = ''): Promise<Post> {
    const type = await this.type(typeId);
    const { post } = normalizePost(input, new Date().toISOString().slice(0, 10), type);
    if (!post.title) throw new Error('an entry has a title');
    if (!post.slug) throw new Error('an entry has an address');
    const problem = entrySlugProblem(type, post.slug) || Object.values(post.translations ?? {}).map((t) => (t.slug ? entrySlugProblem(type, t.slug) : '')).find(Boolean);
    if (problem) throw new Error(problem);
    // Words kept for a block the entry no longer has are words of nothing (ADR 0032).
    for (const translation of Object.values(post.translations ?? {})) translation.fields = keepWords(post.blocks, translation.fields);
    // Whoever creates an entry is its author (ADR 0055 d2); saving it again changes nothing of that.
    const created = author !== '' && !(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [type.id, post.slug]));
    await this.run(this.dialect.upsert('entries', ['type', 'slug', 'draft', 'updated_at'], ['type', 'slug'], ['draft', 'updated_at']), [
      type.id,
      post.slug,
      JSON.stringify(post),
      new Date().toISOString(),
    ]);
    if (created) await this.run(this.dialect.insertNew('entry_authors', ['type', 'slug', 'user_id']), [type.id, post.slug, author]);
    return post;
  }

  // Authors and review (ADR 0055).

  /** Who wrote each entry, by `type/slug`: their account's id. An entry made before ADR 0055 has none. */
  async entryAuthors(): Promise<Map<string, string>> {
    return new Map((await this.rows<Row>(`SELECT type, slug, user_id FROM entry_authors WHERE slug NOT LIKE '${TRASHED}%'`)).map((r) => [`${r.type}/${r.slug}`, String(r.user_id)]));
  }

  /** The id of whoever wrote an entry, '' when nobody is named. */
  async entryAuthor(typeId: string, slug: string): Promise<string> {
    return String((await this.row<Row>('SELECT user_id FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]))?.user_id ?? '');
  }

  /** Gives an entry to someone who has an account (ADR 0055 d2); '' leaves it without one. */
  async setEntryAuthor(typeId: string, slug: string, userId: string): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    if (!userId) {
      await this.run('DELETE FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]);
      await this.touch();
      return;
    }
    if (!(await this.user(userId))) throw new Error('nobody has that account');
    await this.run(this.dialect.upsert('entry_authors', ['type', 'slug', 'user_id'], ['type', 'slug'], ['user_id']), [typeId, slug, userId]);
    await this.touch();
  }

  /** Who wrote each entry, as the site shows them, by `type/slug`: only those with a name. */
  async bylines(): Promise<Record<string, Byline>> {
    const users = await this.users();
    const people = new Map(users.map((u) => [u.id, u]));
    const slugs = authorSlugs(users);
    const out: Record<string, Byline> = {};
    for (const [key, id] of await this.entryAuthors()) {
      const who = people.get(id);
      if (who?.name) out[key] = { name: who.name, bio: who.bio ?? '', slug: slugs.get(id) ?? '', ...(who.picture ? { picture: { src: who.picture, alt: who.name } } : {}) };
    }
    return out;
  }

  /** Whether an entry was ever published: then a contributor's part in it is over (ADR 0055 d1). */
  async entryPublished(typeId: string, slug: string): Promise<boolean> {
    return (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [typeId, slug])) !== null;
  }

  /** Whether a page (by its main address) or an entry (by its type and main address) has a draft that is not what visitors see (ADR 0075). */
  async draftChanged(kind: string, slug: string): Promise<boolean> {
    const row =
      kind === 'page'
        ? await this.row<Row>('SELECT draft, published FROM pages WHERE slug = ?', [slug])
        : await this.row<Row>('SELECT draft, published FROM entries WHERE type = ? AND slug = ?', [kind, slug]);
    return row !== null && row.published !== null && row.published !== undefined && row.published !== row.draft;
  }

  /** What waits for the owner and the editors, as numbers for the admin bar (ADR 0075): comments to approve, entries sent for review, orders to see to. */
  async waiting(shop: boolean): Promise<{ comments: number; review: number; orders: number }> {
    const count = async (query: string, params: unknown[] = []): Promise<number> => Number((await this.row<{ n: number | string }>(query, params))?.n ?? 0);
    return {
      // Conversations to see to (ADR 0120 d9): comments and topics waiting, and what was reported.
      comments:
        (await count(`SELECT COUNT(*) AS n FROM comments WHERE approved = 0 AND entry NOT LIKE '${TRASHED}%'`)) +
        (await count("SELECT COUNT(*) AS n FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor <> '' AND e.published IS NULL")) +
        (await count(`SELECT COUNT(DISTINCT comment) AS n FROM comment_reports WHERE comment NOT IN (SELECT id FROM comments WHERE entry LIKE '${TRASHED}%')`)) +
        // And a summary to approve (d7).
        (await count(`SELECT COUNT(*) AS n FROM conversation_summaries WHERE waiting <> '' AND slug NOT LIKE '${TRASHED}%'`)),
      review: await count("SELECT COUNT(*) AS n FROM entry_reviews WHERE state = 'waiting'"),
      // The shop's tables are there only once it was turned on (ADR 0065 d10).
      // With the reviews waiting for approval (ADR 0126 d1), the shop's other work.
      orders: shop ? (await count("SELECT COUNT(*) AS n FROM shop_orders WHERE state IN ('waiting', 'paid')").catch(() => 0)) + (await count("SELECT COUNT(*) AS n FROM shop_reviews WHERE state = 'waiting'").catch(() => 0)) : 0,
    };
  }

  /** Every entry in review, the oldest sent first. */
  async reviews(): Promise<Review[]> {
    return (await this.rows<Row>('SELECT type, slug, state, note, at FROM entry_reviews ORDER BY at, type, slug')).map((r) => ({
      type: String(r.type),
      slug: String(r.slug),
      state: r.state === 'returned' ? 'returned' : 'waiting',
      note: String(r.note),
      at: String(r.at),
    }));
  }

  /** A contributor's entry, sent to be read and published (ADR 0055 d4). */
  async askReview(typeId: string, slug: string, now = new Date()): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    await this.run(this.dialect.upsert('entry_reviews', ['type', 'slug', 'state', 'note', 'at'], ['type', 'slug'], ['state', 'note', 'at']), [typeId, slug, 'waiting', '', now.toISOString()]);
  }

  /** Sent back to its contributor, with a note on what to change. */
  async returnReview(typeId: string, slug: string, note: unknown, now = new Date()): Promise<void> {
    if (!(await this.row("SELECT 1 AS found FROM entry_reviews WHERE type = ? AND slug = ? AND state = 'waiting'", [typeId, slug]))) throw new Error('this entry is not waiting for review');
    await this.run('UPDATE entry_reviews SET state = ?, note = ?, at = ? WHERE type = ? AND slug = ?', ['returned', str(note, NOTE_MAX).trim(), now.toISOString(), typeId, slug]);
  }

  // Notes between colleagues (ADR 0160).

  /** The notes on one page, section or entry, or, without one, every note of a conversation still open, but on what is in the trash; the oldest first. */
  async colleagueNotes(at?: { kind: string; slug: string }): Promise<ColleagueNote[]> {
    const rows = at
      ? await this.rows<Row>('SELECT * FROM notes WHERE kind = ? AND slug = ? ORDER BY at, id', [at.kind, at.slug])
      : await this.rows<Row>(`SELECT * FROM notes WHERE slug NOT LIKE '${TRASHED}%' AND ((parent = '' AND done_at = '') OR parent IN (SELECT id FROM notes WHERE parent = '' AND done_at = '')) ORDER BY at, id`);
    return rows.map(colleagueNoteOf);
  }

  /** One note; none for one on what is in the trash, which nobody answers or changes there. */
  async colleagueNote(id: string): Promise<ColleagueNote | null> {
    const row = await this.row<Row>(`SELECT * FROM notes WHERE id = ? AND slug NOT LIKE '${TRASHED}%'`, [id]);
    return row ? colleagueNoteOf(row) : null;
  }

  /** Says whether the notes on a page changed since they were read: a builder that has it open asks (ADR 0160 d4). */
  async colleagueNotesMark(kind: string, slug: string): Promise<string> {
    const row = await this.row<{ n: number | string; at: string | null }>('SELECT COUNT(*) AS n, MAX(changed_at) AS at FROM notes WHERE kind = ? AND slug = ?', [kind, slug]);
    return `${Number(row?.n ?? 0)} ${row?.at ?? ''}`;
  }

  /** Adds a note. An answer is on what its note is on, and opens a conversation that was done. */
  async addColleagueNote(input: Pick<ColleagueNote, 'kind' | 'slug' | 'userId' | 'name' | 'text'> & Partial<Pick<ColleagueNote, 'block' | 'language' | 'parent' | 'via' | 'forId'>>, now = new Date()): Promise<ColleagueNote> {
    const text = str(input.text, COLLEAGUE_NOTE_MAX).trim();
    if (!text) throw new Error('a note says something');
    if (Number((await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM notes WHERE kind = ? AND slug = ?', [input.kind, input.slug]))?.n ?? 0) >= COLLEAGUE_NOTES_KEPT) throw new Error(`a page holds at most ${COLLEAGUE_NOTES_KEPT} notes; delete some that are done`);
    const id = crypto.randomUUID();
    const at = now.toISOString();
    await this.run('INSERT INTO notes (id, kind, slug, block, language, parent, user_id, name, via, for_id, body, at, edited_at, done_at, done_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id, input.kind, input.slug, str(input.block, 64), str(input.language, 20), str(input.parent, 40), input.userId, str(input.name, 255), str(input.via, 255), str(input.forId, 40), text, at, '', '', '', at,
    ]);
    if (input.parent) await this.run("UPDATE notes SET done_at = '', done_by = '', changed_at = ? WHERE id = ?", [at, input.parent]);
    return (await this.colleagueNote(id)) as ColleagueNote;
  }

  async editColleagueNote(id: string, words: unknown, now = new Date()): Promise<void> {
    const text = str(words, COLLEAGUE_NOTE_MAX).trim();
    if (!text) throw new Error('a note says something');
    await this.run('UPDATE notes SET body = ?, edited_at = ?, changed_at = ? WHERE id = ?', [text, now.toISOString(), now.toISOString(), id]);
  }

  /** Marks a conversation done, or opens it again. */
  async settleColleagueNote(id: string, done: boolean, userId: string, now = new Date()): Promise<void> {
    await this.run('UPDATE notes SET done_at = ?, done_by = ?, changed_at = ? WHERE id = ?', [done ? now.toISOString() : '', done ? userId : '', now.toISOString(), id]);
  }

  /** Deletes a note, with its answers. */
  async deleteColleagueNote(id: string): Promise<void> {
    await this.run('DELETE FROM notes WHERE id = ? OR parent = ?', [id, id]);
  }

  /**
   * Which published entries of a type hold what a list asks (ADR 0109 d3),
   * answered from the table of field values, and the value each holds in the
   * field it is ordered by. Conditions the type cannot answer are left out,
   * as `queryEntries` leaves them out.
   */
  async entriesWhere(type: ContentType, where: ListWhere[], order?: ListOrder): Promise<{ slugs: Set<string> | null; values: Map<string, string | number> | null }> {
    let slugs = null as Set<string> | null;
    // "Today" is the site's day, in the owner's time zone (ADR 0109 d3, amended).
    let today = new Date().toISOString().slice(0, 10);
    try {
      today = new Intl.DateTimeFormat('en-CA', { timeZone: await this.statsZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());
    } catch {
      // A zone that is not one: the day in UTC.
    }
    for (const one of whereFor(type, where, today)) {
      const column = typeof one.value === 'number' ? 'num' : 'text';
      const compare = one.op === 'from' ? '>=' : one.op === 'to' ? '<=' : '=';
      const holding = one.op === 'set' || one.op === 'empty'
        ? await this.rows<{ slug: string }>('SELECT DISTINCT slug FROM entry_values WHERE type = ? AND field = ?', [type.id, one.field.key])
        : await this.rows<{ slug: string }>(`SELECT DISTINCT slug FROM entry_values WHERE type = ? AND field = ? AND ${column} ${compare} ?`, [type.id, one.field.key, one.value]);
      const found = new Set(holding.map((row) => String(row.slug)));
      if (one.op === 'not' || one.op === 'empty') {
        const all = await this.rows<{ slug: string }>('SELECT slug FROM entries WHERE type = ? AND published IS NOT NULL', [type.id]);
        const others = new Set(all.map((row) => String(row.slug)).filter((slug) => !found.has(slug)));
        slugs = slugs ? new Set([...(slugs as Set<string>)].filter((slug) => others.has(slug))) : others;
      } else slugs = slugs ? new Set([...(slugs as Set<string>)].filter((slug) => found.has(slug))) : found;
    }
    const by = orderFor(type, order);
    let values: Map<string, string | number> | null = null;
    if (by) {
      const rows = await this.rows<{ slug: string; text: string; num: number | null }>('SELECT slug, text, num FROM entry_values WHERE type = ? AND field = ?', [type.id, by.field.key]);
      values = new Map(rows.map((row) => [String(row.slug), row.num === null || row.num === undefined ? String(row.text) : Number(row.num)]));
    }
    return { slugs, values };
  }

  /**
   * The row a page, a section or an entry is kept in (ADR 0098 d1): a
   * translation is kept in its page's or its entry's. `kind` is `page`,
   * `_section` or a content type.
   */
  protected where(kind: string): { table: 'pages' | 'sections' | 'entries'; key: string; params: (slug: string) => string[] } {
    if (kind === 'page') return { table: 'pages', key: 'slug = ?', params: (slug) => [slug] };
    if (kind === '_section') return { table: 'sections', key: 'slug = ?', params: (slug) => [slug] };
    return { table: 'entries', key: 'type = ? AND slug = ?', params: (slug) => [kind, slug] };
  }

  /** When a page, a section or an entry was last saved: what an editor compares before saving over it (ADR 0098 d1). Null when it is not there. */
  async revision(kind: string, slug: string): Promise<string | null> {
    const { table, key, params } = this.where(kind);
    const row = await this.row<{ updated_at: string }>(`SELECT updated_at FROM ${table} WHERE ${key}`, params(slug));
    return row ? String(row.updated_at) : null;
  }

  /** Who saved it last, and when (ADR 0098 d1); null when nobody has since ADR 0098, or it was saved on one's own computer. */
  async savedBy(kind: string, slug: string): Promise<{ userId: string; at: string } | null> {
    const row = await this.row<{ user_id: string; at: string }>('SELECT user_id, at FROM saved_by WHERE kind = ? AND slug = ?', [kind, slug]);
    return row ? { userId: String(row.user_id), at: String(row.at) } : null;
  }

  async setSavedBy(kind: string, slug: string, userId: string): Promise<void> {
    await this.run(this.dialect.upsert('saved_by', ['kind', 'slug', 'user_id', 'at'], ['kind', 'slug'], ['user_id', 'at']), [kind, slug, userId, (await this.revision(kind, slug)) ?? new Date().toISOString()]);
  }

  /**
   * Keeps a draft someone else saved among the versions before it is saved
   * over (ADR 0098 d1): "Keep mine" throws nothing away. Kept at the time it
   * was saved, beside the publications.
   */
  async keepDraft(kind: string, slug: string): Promise<void> {
    const { table, key, params } = this.where(kind);
    const row = await this.row<{ draft: string; updated_at: string }>(`SELECT draft, updated_at FROM ${table} WHERE ${key}`, params(slug));
    if (row) await this.keepVersion(kind === '_section' ? 'section' : kind, slug, String(row.draft), String(row.updated_at));
  }

  /** Keeps a page, a section or an entry someone wrote and did not save among its versions (ADR 0098 d1): "Take theirs" throws nothing away either. */
  async keepAside(kind: string, slug: string, doc: unknown, now = new Date()): Promise<void> {
    await this.keepVersion(kind === '_section' ? 'section' : kind, slug, JSON.stringify(doc), now.toISOString());
  }

  /**
   * Says that someone has a page, a section or an entry open (ADR 0098 d2),
   * and gives the others who said so within `EDITING_SEEN` seconds. The
   * editor says it every 20 seconds while it is open; nothing is pushed.
   */
  async seeEditing(kind: string, slug: string, userId: string, now = new Date()): Promise<string[]> {
    const at = now.toISOString();
    await this.run(this.dialect.upsert('editing', ['kind', 'slug', 'user_id', 'seen_at'], ['kind', 'slug', 'user_id'], ['seen_at']), [kind, slug, userId, at]);
    // Rows nobody renewed for an hour are of editors long gone.
    await this.run('DELETE FROM editing WHERE seen_at < ?', [new Date(now.getTime() - 3_600_000).toISOString()]);
    const since = new Date(now.getTime() - EDITING_SEEN * 1000).toISOString();
    const rows = await this.rows<{ user_id: string }>('SELECT user_id FROM editing WHERE kind = ? AND slug = ? AND seen_at >= ? AND user_id <> ? ORDER BY seen_at DESC', [kind, slug, since, userId]);
    return rows.map((row) => String(row.user_id));
  }

  /** Someone closed it, or went to another page: the others stop seeing them at once. */
  async leaveEditing(userId: string, kind?: string, slug?: string): Promise<void> {
    if (kind === undefined || slug === undefined) await this.run('DELETE FROM editing WHERE user_id = ?', [userId]);
    else await this.run('DELETE FROM editing WHERE kind = ? AND slug = ? AND user_id = ?', [kind, slug, userId]);
  }

  /** The key that signs links to preview a draft (ADR 0098 d3), made the first time one is asked for. */
  async previewSecret(): Promise<string> {
    return (await this.keptPreviewSecret()) ?? this.resetPreviewSecret();
  }

  /** The key, if one was ever made: a visitor's request never makes one. */
  async keptPreviewSecret(): Promise<string | null> {
    const kept = await this.getMeta(PREVIEW_SECRET);
    return typeof kept === 'string' && kept.length >= 32 ? kept : null;
  }

  /** A new key: every preview link made before stops opening. */
  async resetPreviewSecret(): Promise<string> {
    const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    await this.setMeta(PREVIEW_SECRET, secret);
    return secret;
  }

  /** The kept publications of a page or an entry, newest first: when, and the title it had. */
  async versions(kind: string, at: string): Promise<{ at: string; title: string }[]> {
    const found = kind === 'page' ? await this.locate(at) : null;
    const slug = found?.translated ? found.of : at;
    const rows = await this.rows<{ at: string; doc: string }>('SELECT at, doc FROM versions WHERE kind = ? AND slug = ? ORDER BY at DESC', [kind, slug]);
    return rows.map((row) => ({ at: row.at, title: String((JSON.parse(row.doc) as { title?: unknown }).title ?? '') }));
  }

  /** One kept publication, as it was saved; the caller cleans it as a page or an entry. */
  async version(kind: string, where: string, at: string): Promise<unknown> {
    const found = kind === 'page' ? await this.locate(where) : null;
    const slug = found?.translated ? found.of : where;
    const row = await this.row<{ doc: string }>('SELECT doc FROM versions WHERE kind = ? AND slug = ? AND at = ?', [kind, slug, at]);
    return row ? JSON.parse(row.doc) : null;
  }

  /** An entry's translation into a language, changed by `change` and kept in its draft (ADR 0054). */
  protected async withEntryTranslation(typeId: string, of: string, language: string, change: (post: Post, translation: EntryTranslation | undefined) => EntryTranslation | null): Promise<{ post: Post; of: string; language: string; split: boolean } | null> {
    const site = await this.site();
    if (!site.languages.includes(language)) throw new Error(`${languageName(language)} is not one of the site's languages`);
    const type = await this.type(typeId);
    const post = await this.entryDraft(typeId, of);
    if (!post) throw new Error(`no entry "${of}"`);
    const next = change(post, post.translations?.[language]);
    const translations = { ...post.translations };
    if (next) translations[language] = next;
    else delete translations[language];
    if (next) {
      const slug = next.slug || post.slug;
      const taken = (await this.draftEntries(typeId)).find((p) => p.slug !== post.slug && p.translations?.[language] && entrySlugIn(p, language) === slug);
      if (taken) throw new Error(`"${entryPath(typeIn(site, type, language), slug)}" is already the address of "${taken.title}"`);
    }
    await this.saveEntry(typeId, { ...post, translations });
    return next ? this.locateEntry(typeId, `${prefixOf(language)}/${next.slug || post.slug}`) : null;
  }

  /** Starts an entry in another language: all in the main language's words until they are written (ADR 0054 d1). */
  async translateEntry(typeId: string, of: string, language: string): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (had) throw new Error('this entry is already in that language');
      if (post.only) throw new Error('this entry is written only in one language (ADR 0117 d6)');
      return newEntryTranslation();
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Keeps a translation as written in the editor: its address, its words, or its blocks when it is split. */
  async saveEntryTranslation(typeId: string, of: string, language: string, input: unknown): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    const site = await this.site();
    const type = await this.type(typeId);
    const raw = isObject(input) ? input : {};
    const at = String(raw.slug ?? '');
    const own = languageOf(site, at) === language ? at.slice(prefixOf(language).length + 1) : at;
    const { post: written } = normalizePost({ ...raw, slug: own }, undefined, type);
    if (!written.title) throw new Error('an entry has a title');
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had) throw new Error('this entry is not in that language yet');
      const { translation, problem } = entryTranslationFrom(type, post, had, { ...written, slug: written.slug || post.slug });
      if (problem || entrySlugProblem(type, translation.slug)) throw new Error(problem || entrySlugProblem(type, translation.slug));
      return translation;
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Fills in what a translation does not say yet from the entry written in that language (ADR 0034); words already written stay. */
  async fillEntryTranslation(typeId: string, of: string, language: string, input: unknown): Promise<void> {
    const type = await this.type(typeId);
    const { post: written } = normalizePost(input, undefined, type);
    await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had || had.blocks) throw new Error('this entry has no translation into that language to fill in');
      return fillEntryTranslation(type, post, had, written);
    });
  }

  /** Splits an entry for one language (ADR 0032 d4): its translation keeps its own blocks, as they show now. */
  async splitEntryTranslation(typeId: string, of: string, language: string): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had) throw new Error('this entry is not in that language yet');
      return had.blocks ? had : { ...had, fields: {}, blocks: localizeBlocks(post.blocks, had.fields) };
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Takes an entry out of one language. What is published stays until the entry is published again. */
  async deleteEntryTranslation(typeId: string, of: string, language: string): Promise<void> {
    await this.withEntryTranslation(typeId, of, language, () => null);
  }

  /** Where an entry is published, by language, at its full address. */
  protected async entryAddresses(type: ContentType, slug: string): Promise<Map<string, string>> {
    const row = await this.row<{ published: string | null }>('SELECT published FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [type.id, slug]);
    if (!row?.published) return new Map();
    const site = await this.site();
    const post = normalizePost(JSON.parse(String(row.published)), undefined, type).post;
    const out = new Map<string, string>();
    for (const language of [site.language, ...site.languages.filter((l) => l !== site.language)]) {
      const shown = entryIn(site, type, post, language);
      if (shown) out.set(language, entryPath(typeIn(site, type, language), shown.slug));
    }
    return out;
  }

  /**
   * Gives an entry another address (ADR 0152 d1), as a page moves (ADR 0036):
   * its draft, what is published, its versions, comments, conversation,
   * password and who sees it go with it, entries that link to it follow, and
   * every address of it visitors knew leads to the new one. A product keeps
   * its address: carts, orders, stock and reviews name it.
   */
  async moveEntry(typeId: string, from: string, input: string): Promise<Post> {
    const type = await this.type(typeId);
    const to = slugify(input);
    const draft = await this.entryDraft(typeId, from);
    if (!draft) throw new Error(`no entry "${from}"`);
    if (type.sells) throw new Error('a product keeps its address: carts, orders and stock name it');
    if (!to || to === from) throw new Error('an entry moves to another address');
    const problem = entrySlugProblem(type, to);
    if (problem) throw new Error(problem);
    if (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, to])) throw new Error(`another entry of "${type.name}" is at "${to}"`);
    const before = await this.entryAddresses(type, from);
    const row = await this.row<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ? AND slug = ?', [typeId, from]);
    const moved = (doc: string | null): string | null => (doc === null ? null : JSON.stringify({ ...JSON.parse(doc), slug: to }));
    await this.run('UPDATE entries SET slug = ?, draft = ?, published = ?, updated_at = ? WHERE type = ? AND slug = ?', [to, moved(String(row?.draft)), moved(row?.published ?? null), new Date().toISOString(), typeId, from]);
    for (const table of ['entry_values', 'entry_authors', 'entry_reviews', 'conversations', 'conversation_summaries']) await this.run(`UPDATE ${table} SET slug = ? WHERE type = ? AND slug = ?`, [to, typeId, from]);
    for (const table of ['versions', 'schedule', 'saved_by', 'editing', 'notes']) await this.run(`UPDATE ${table} SET slug = ? WHERE kind = ? AND slug = ?`, [to, typeId, from]);
    await this.run('UPDATE comments SET entry = ? WHERE type = ? AND entry = ?', [to, typeId, from]);
    await this.run('UPDATE reactions SET target = ? WHERE target = ?', [`${typeId}/${to}`, `${typeId}/${from}`]);
    await this.run('UPDATE follows SET what = ? WHERE what = ?', [`entry:${typeId}/${to}`, `entry:${typeId}/${from}`]);
    await this.run('UPDATE page_locks SET slug = ? WHERE slug = ?', [entryLockKey(typeId, to), entryLockKey(typeId, from)]);
    const audiences = await this.audiences();
    if (audiences.entries[`${typeId}/${from}`]) {
      audiences.entries[`${typeId}/${to}`] = audiences.entries[`${typeId}/${from}`] as Audience;
      delete audiences.entries[`${typeId}/${from}`];
      await this.setMeta(AUDIENCES, audiences);
    }
    // Entries that link to it name it by its address (ADR 0052): they follow it.
    for (const other of contentTypes(await this.site())) {
      if (!linkFields(other, typeId).length) continue;
      for (const linking of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [other.id])) {
        const follow = (doc: string): string | null => {
          const raw = JSON.parse(doc) as Record<string, unknown>;
          const fields = isObject(raw.fields) ? { ...raw.fields } : {};
          let changed = false;
          for (const field of linkFields(other, typeId)) {
            const value = fields[field.key];
            if (Array.isArray(value) && value.includes(from)) {
              fields[field.key] = value.map((v) => (v === from ? to : v));
              changed = true;
            }
          }
          return changed ? JSON.stringify({ ...raw, fields }) : null;
        };
        const d = follow(linking.draft);
        const p = linking.published === null ? null : follow(linking.published);
        if (d === null && p === null) continue;
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [d ?? linking.draft, p ?? linking.published, other.id, linking.slug]);
      }
    }
    const after = await this.entryAddresses(type, to);
    let redirects = await this.redirects();
    const start = JSON.stringify(redirects);
    for (const [language, old] of before) {
      const now = after.get(language);
      if (now !== undefined && now !== old) redirects = addRedirect(redirects, old, now);
    }
    if (JSON.stringify(redirects) !== start) await this.setRedirects(redirects);
    await this.touch();
    return { ...draft, slug: to };
  }

  async entryDraft(typeId: string, slug: string): Promise<Post | null> {
    const type = await this.type(typeId);
    const row = await this.row<{ draft: string }>('SELECT draft FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    return row ? normalizePost(JSON.parse(row.draft), undefined, type).post : null;
  }

  /** Every entry of a type whole, as its draft, by address (ADR 0158): with whether it is published, and whether the draft has changes visitors do not see. */
  async entryDrafts(typeId: string): Promise<{ post: Post; published: boolean; changed: boolean }[]> {
    const type = await this.type(typeId);
    return (await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ? ORDER BY slug', [typeId])).map((row) => ({
      post: normalizePost(JSON.parse(row.draft), undefined, type).post,
      published: row.published !== null,
      changed: row.published !== null && row.published !== row.draft,
    }));
  }

  /** Every entry of a type, in the order its list shows them, with whether its draft differs from what is published. */
  async entries(typeId: string): Promise<{ slug: string; title: string; date: string; published: boolean; changed: boolean; translations?: { language: string; slug: string; missing: number; split: boolean }[]; terms?: string[]; categories?: string[]; only?: string }[]> {
    const type = await this.type(typeId);
    const rows = (await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ?', [typeId])).map((row) => ({
      post: normalizePost(JSON.parse(row.draft), undefined, type).post,
      published: row.published !== null,
      changed: row.published !== row.draft,
    }));
    const state = new Map(rows.map((row) => [row.post.slug, row]));
    return listed(type, rows.map((row) => row.post)).map((post) => {
      const { published, changed } = state.get(post.slug) as { published: boolean; changed: boolean };
      // Each language it is in, at its address in the editor, with how much still shows the main language (ADR 0054).
      const translations = Object.entries(post.translations ?? {}).map(([language, t]) => ({ language, slug: `${prefixOf(language)}/${t.slug || post.slug}`, ...(t.title ? { title: t.title } : {}), missing: missingEntryWords(type, post, t).length, split: t.blocks !== null }));
      const terms = [...post.categories, ...post.tags];
      return { slug: post.slug, title: post.title, date: post.date, published, changed, ...(translations.length ? { translations } : {}), ...(terms.length ? { terms } : {}), ...(post.categories.length ? { categories: post.categories } : {}), ...(post.only ? { only: post.only } : {}) };
    });
  }

  /** Which entries link to which (ADR 0052 d4): by `type/slug`, the titles of the drafts that link to it. */
  async linkedFrom(): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const type of contentTypes(await this.site())) {
      const fields = linkFields(type);
      if (!fields.length) continue;
      for (const post of await this.draftEntries(type.id)) {
        for (const field of fields) {
          for (const target of linkedSlugs(post, field)) {
            const key = `${field.to}/${target}`;
            const titles = out.get(key) ?? [];
            if (!titles.includes(post.title)) titles.push(post.title);
            out.set(key, titles);
          }
        }
      }
    }
    return out;
  }

  /** What each entry of a type published, as it is kept: the built site reads only those that changed since it last read them (ADR 0099 d8). */
  publishedTexts(typeId: string): Promise<{ slug: string; published: string; published_at: string | null }[]> {
    return this.rows<{ slug: string; published: string; published_at: string | null }>('SELECT slug, published, published_at FROM entries WHERE type = ? AND published IS NOT NULL', [typeId]);
  }

  /** One entry as visitors see it: what was last published, or null. The shop reads a product's price here (ADR 0065 d3). */
  async publishedEntry(typeId: string, slug: string): Promise<Post | null> {
    const type = await this.type(typeId);
    const row = await this.row('SELECT published FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [typeId, slug]);
    return row ? normalizePost(JSON.parse(String(row.published)), undefined, type).post : null;
  }

  // Posts are the content type every site has; these say so by name.
  savePost(input: unknown): Promise<Post> {
    return this.saveEntry(POSTS_TYPE, input);
  }
  publishPost(slug: string): Promise<void> {
    return this.publishEntry(POSTS_TYPE, slug);
  }
  postDraft(slug: string): Promise<Post | null> {
    return this.entryDraft(POSTS_TYPE, slug);
  }
  posts(): Promise<{ slug: string; title: string; date: string; published: boolean; changed: boolean }[]> {
    return this.entries(POSTS_TYPE);
  }
  deletePost(slug: string): Promise<void> {
    return this.deleteEntry(POSTS_TYPE, slug);
  }
  publishedPosts(): Promise<Post[]> {
    return this.publishedEntries(POSTS_TYPE);
  }

  /**
   * Stores a file and returns where a page points to show it or link to it.
   * The name is the hash of the bytes, so the same file uploaded twice is
   * stored once and a name never comes to mean another file. What it is, is
   * read from its bytes (ADR 0046). `images`: only an image is taken, as
   * where a picture is expected.
   */
  async addMedia(bytes: Uint8Array, label: unknown = '', images = false): Promise<MediaItem> {
    const ext = images ? imageExt(bytes) : mediaExt(bytes);
    if (!ext && images) throw new Error('not an image this site can show (PNG, JPEG, GIF, WebP or AVIF)');
    if (!ext) throw new Error('not a file this site takes: an image (PNG, JPEG, GIF, WebP, AVIF), a document (PDF, Word, Excel, PowerPoint, OpenDocument, ZIP), sound (MP3, M4A, OGG, WAV) or video (MP4, WebM) and its captions (WebVTT)');
    const kind = mediaKindOf(`x.${ext}`);
    // Where a photo was taken goes before it is named or kept, whatever sent it (ADR 0149 d2).
    if (kind === 'image') bytes = withoutPlace(bytes, ext);
    const max = MAX_BYTES[kind];
    if (bytes.length > max) throw new Error(`${kind === 'image' ? 'an image' : kind === 'document' ? 'a document' : kind === 'audio' ? 'a sound file' : kind === 'captions' ? 'a file of captions' : 'a video'} is at most ${max / 1024 / 1024} MB${kind === 'video' ? '; a longer film goes on a video service, and the page shows it from there' : ''}`);
    const name = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
    // The file first, then the row that names it: a row never names a file that is not there.
    await this.files.write(name, bytes);
    await this.run(this.dialect.insertNew('media', ['name', 'label', 'size', 'created_at']), [name, str(label, 200).trim(), bytes.length, new Date().toISOString()]);
    if (kind === 'image') {
      const size = await this.recordSize(name, bytes);
      await this.makeVariants(name, bytes, size.width);
    }
    return (await this.mediaItem(name)) as MediaItem;
  }

  /** Keeps how wide and high a picture is, as it is shown (ADR 0100 d3): Bun reads it, turned as it was taken; the bytes' own header when Bun cannot read them. */
  protected async recordSize(name: string, bytes: Uint8Array): Promise<{ width: number; height: number }> {
    const size = (await pictureSize(bytes)) ?? imageSize(bytes) ?? { width: 0, height: 0 };
    await this.run(this.dialect.upsert('media_sizes', ['name', 'width', 'height'], ['name'], ['width', 'height']), [name, size.width, size.height]);
    return size;
  }

  /**
   * Makes the smaller copies a picture lacks (ADR 0100 d3), on the server, as
   * WebP. A copy made before, by a browser, is kept. Returns how many it made.
   */
  protected async makeVariants(name: string, bytes: Uint8Array, width: number): Promise<number> {
    const have = new Set((await this.rows<{ width: number | string }>('SELECT width FROM media_variants WHERE original = ?', [name])).map((r) => Number(r.width)));
    if (!canVary(name) || wantedWidths(width).every((w) => have.has(w))) return 0;
    let made = 0;
    for (const copy of await makeSizes(name, bytes, width)) {
      if (have.has(copy.width)) continue;
      const variant = variantName(name, copy.width, 'webp');
      await this.files.write(variant, copy.bytes);
      await this.run(this.dialect.insertNew('media_variants', ['name', 'original', 'width']), [variant, name, copy.width]);
      made++;
    }
    return made;
  }

  /**
   * Makes the smaller copies every picture lacks (ADR 0100 d3): pictures
   * stored before the server made them, or by a browser that could not. One
   * picture at a time; `onstep` says how far it is. Returns how many pictures
   * got copies.
   */
  async fillVariants(onstep: (done: number, of: number) => void = () => {}): Promise<number> {
    const variants = await this.variantWidths();
    const todo = (await this.media()).filter((m) => m.kind === 'image' && canVary(m.name) && wantedWidths(m.width).some((w) => !(variants.get(m.name) ?? []).some((v) => v.width === w)));
    let filled = 0;
    for (const [i, item] of todo.entries()) {
      onstep(i, todo.length);
      const blob = await this.files.read(item.name);
      if (blob && (await this.makeVariants(item.name, new Uint8Array(await blob.arrayBuffer()), item.width)) > 0) filled++;
    }
    onstep(todo.length, todo.length);
    if (filled) await this.touch();
    return filled;
  }

  /** How wide and high each stored picture is, read once from its bytes for a picture stored before this was kept. */
  protected async sizes(): Promise<Map<string, { width: number; height: number }>> {
    const known = new Map(
      (await this.rows<{ name: string; width: number | string; height: number | string }>('SELECT name, width, height FROM media_sizes')).map((r) => [r.name, { width: Number(r.width), height: Number(r.height) }]),
    );
    for (const { name } of await this.rows<{ name: string }>('SELECT name FROM media')) {
      if (known.has(name) || mediaKindOf(name) !== 'image') continue;
      const file = await this.mediaFile(name);
      if (file) known.set(name, await this.recordSize(name, file.bytes));
    }
    return known;
  }

  /** The widths of each picture's smaller copies, by the picture's name. */
  protected async variantWidths(): Promise<Map<string, { name: string; width: number }[]>> {
    const all = new Map<string, { name: string; width: number }[]>();
    for (const row of await this.rows<{ name: string; original: string; width: number | string }>('SELECT name, original, width FROM media_variants ORDER BY width')) {
      all.set(row.original, [...(all.get(row.original) ?? []), { name: row.name, width: Number(row.width) }]);
    }
    return all;
  }

  /** Every stored image, newest first. */
  async media(): Promise<MediaItem[]> {
    const sizes = await this.sizes();
    const variants = await this.variantWidths();
    const texts = new Map((await this.rows<{ name: string; alt: string }>('SELECT name, alt FROM media_texts')).map((r) => [r.name, r.alt]));
    const focus = await this.focusPoints();
    return (await this.rows<{ name: string; label: string; size: number | string; created_at: string }>('SELECT name, label, size, created_at FROM media ORDER BY created_at DESC, name')).map((row) => ({
      name: row.name,
      kind: mediaKindOf(row.name),
      label: row.label,
      alt: texts.get(row.name) ?? '',
      uploadedAt: String(row.created_at),
      size: Number(row.size),
      path: mediaPath(row.name),
      type: MEDIA_TYPES[row.name.split('.').pop() as MediaExt],
      width: sizes.get(row.name)?.width ?? 0,
      height: sizes.get(row.name)?.height ?? 0,
      variants: (variants.get(row.name) ?? []).map((v) => v.width),
      ...(focus.has(row.name) ? { focus: focus.get(row.name) as Focus } : {}),
    }));
  }

  /** One file of the library, as `media()` lists it; null when there is none. */
  protected async mediaItem(name: string): Promise<MediaItem | null> {
    return (await this.media()).find((m) => m.name === name) ?? null;
  }

  /** Each picture's point that stays in sight when a page crops it (ADR 0100 d4), by name. */
  protected async focusPoints(): Promise<Map<string, Focus>> {
    return new Map((await this.rows<{ name: string; x: number | string; y: number | string }>('SELECT name, x, y FROM media_focus')).map((r) => [r.name, { x: Number(r.x), y: Number(r.y) }]));
  }

  /**
   * A stored file, or a smaller copy of a picture, as it is sent (ADR 0100):
   * its type, the name it was uploaded under, and the file itself, read only
   * as it is sent, so a film is never all in memory.
   */
  async mediaBlob(name: string): Promise<{ type: string; blob: Blob; label: string } | null> {
    const variant = variantOf(name);
    const row = variant
      ? await this.row<{ name: string }>('SELECT name FROM media_variants WHERE name = ?', [name])
      : isMediaName(name)
        ? await this.row<{ name: string; label: string }>('SELECT name, label FROM media WHERE name = ?', [name])
        : null;
    if (!row) return null;
    const blob = await this.files.read(name);
    return blob ? { type: MEDIA_TYPES[name.split('.').pop() as MediaExt], blob, label: String((row as { label?: string }).label ?? '') } : null;
  }

  /** A stored file, or a smaller copy of a picture: its type, its bytes, and the name it was uploaded under. */
  async mediaFile(name: string): Promise<{ type: string; bytes: Uint8Array; label: string } | null> {
    const found = await this.mediaBlob(name);
    return found ? { type: found.type, bytes: new Uint8Array(await found.blob.arrayBuffer()), label: found.label } : null;
  }

  async users(): Promise<User[]> {
    const rows = await this.rows<Row>(
      'SELECT u.id, u.email, u.name, u.role, u.password, u.created_at, b.bio, p.src, ub.shown, tf.id AS tf, (SELECT COUNT(*) FROM passkeys pk WHERE pk.user_id = u.id) AS pk FROM users u LEFT JOIN user_bios b ON b.id = u.id LEFT JOIN user_pictures p ON p.id = u.id LEFT JOIN user_bar ub ON ub.id = u.id LEFT JOIN two_factor tf ON tf.id = u.id ORDER BY u.created_at, u.email',
    );
    return rows.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: cleanRole(r.role),
      active: String(r.password) !== '',
      createdAt: String(r.created_at),
      bio: r.bio ? String(r.bio) : '',
      picture: r.src ? String(r.src) : '',
      bar: r.shown === null || r.shown === undefined || Number(r.shown) !== 0,
      twoFactor: r.tf !== null && r.tf !== undefined,
      passkeys: Number(r.pk ?? 0),
    }));
  }

  async user(id: string): Promise<User | null> {
    return (await this.users()).find((u) => u.id === id) ?? null;
  }

  /** The owner's time zone, in which the statistics' days begin (ADR 0053 d3); UTC until the owner opens them. */
  async statsZone(): Promise<string> {
    const zone = await this.getMeta('stats:zone');
    return typeof zone === 'string' ? zone : 'UTC';
  }
}

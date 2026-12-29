/**
 * A Uhlaka content file brought back in (ADR 0057 d2), from the same screen
 * and with the same rules as a WordPress export (ADR 0009, ADR 0012): read
 * and shown first, then written; nothing already in the site is replaced,
 * and what was left as it was is said. The one exception is asked for by name
 * (ADR 0092): the entries of the content types in `replace` take the file's
 * version, for a site whose entries are written somewhere else.
 */
import { type Audience, cleanFocus, cleanServices, FieldRulesError, type Coupon, type Focus, fromOldName, isObject, isDocumentName, mediaKindOf, normalizeShopSettings, OLD_NAME, normalizeAudience, normalizeLevels, normalizePost, normalizeTypes, POSTS_TYPE, READY_LAYOUTS, reservedSlugs, type ContentType, type Layout, type Site, type SiteStyle, SITE_PAGES } from '../core/index.ts';
import { CONTENT_FORMAT, type ContentDoc, type ContentFile } from '../site/transfer.ts';
import { cleanEmail, type Store } from '../site/store.ts';
import { normalizeVisitorSettings } from '../parts/visitors/gate.ts';
import type { ContentVisitor } from '../parts/visitors/transfer.ts';
import type { ContentOrder, ContentShop } from '../parts/shop/transfer.ts';
import type { ImportReport } from './run.ts';

/** Whether a file's text is a Uhlaka content file rather than a WordPress export. */
export const isContentFile = (text: string): boolean => /^\s*\{/.test(text) && (text.includes(CONTENT_FORMAT) || text.includes(`${OLD_NAME}.content/1`));

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
/** Who sees it; a file of before the levels went in the file said only that it was for members, which is kept as "signed in". */
const audienceOf = (d: Record<string, unknown>): { audience: Audience } | Record<string, never> => {
  const audience = normalizeAudience(d.audience) ?? (d.members === true ? { who: 'signed' as const } : null);
  return audience ? { audience } : {};
};
const visitors = (value: unknown): ContentVisitor[] =>
  list<unknown>(value)
    .filter(isObject)
    .filter((v) => typeof v.email === 'string')
    .map((v) => ({
      email: String(v.email),
      name: String(v.name ?? ''),
      language: String(v.language ?? ''),
      createdAt: String(v.createdAt ?? ''),
      confirmedAt: String(v.confirmedAt ?? ''),
      levels: list<unknown>(v.levels).filter((l): l is string => typeof l === 'string'),
    }));
/** The shop's part as the file gives it: the settings cleaned now, the stock and coupons as they are brought. */
const shopOf = (value: Record<string, unknown>): ContentShop => ({
  settings: normalizeShopSettings(value.settings),
  stock: list<unknown>(value.stock)
    .filter(isObject)
    .map((s) => ({ product: String(s.product ?? ''), variant: String(s.variant ?? ''), quantity: Number(s.quantity) })),
  coupons: list<unknown>(value.coupons).filter(isObject) as unknown as Coupon[],
});
const ordersOf = (value: unknown): ContentOrder[] =>
  list<unknown>(value)
    .filter(isObject)
    .filter((o) => isObject(o.data) && Array.isArray(o.data.lines))
    .map((o) => ({
      number: Number(o.number),
      state: String(o.state ?? '') as ContentOrder['state'],
      email: String(o.email ?? ''),
      language: String(o.language ?? ''),
      total: Number(o.total),
      createdAt: String(o.createdAt ?? ''),
      updatedAt: String(o.updatedAt ?? ''),
      data: o.data as unknown as ContentOrder['data'],
    }));
const docs = (value: unknown): ContentDoc[] =>
  list<unknown>(value)
    .filter(isObject)
    .filter((d) => typeof d.slug === 'string' && isObject(d.draft))
    .map((d) => ({
      slug: d.slug as string,
      draft: d.draft,
      published: isObject(d.published) ? d.published : null,
      ...(typeof d.scheduled === 'string' ? { scheduled: d.scheduled } : {}),
      ...(d.locked === true ? { locked: true as const } : {}),
      ...audienceOf(d),
      ...(typeof d.author === 'string' ? { author: d.author } : {}),
    }));

/** The pages of the site a file brings (ADR 0089 d5): those it names, each a draft and a published copy, or null. */
const sitePagesOf = (raw: Record<string, unknown>): NonNullable<ContentFile['sitePages']> => {
  const out: NonNullable<ContentFile['sitePages']> = {};
  for (const id of SITE_PAGES) {
    const one = raw[id];
    if (isObject(one)) out[id] = { draft: Array.isArray(one.draft) ? one.draft : null, published: Array.isArray(one.published) ? one.published : null };
  }
  return out;
};

/** The file read, checked for its shape. Throws, with a reason a person can read, when it is not one. */
/** A content file's style: its draft and its published copy, each an object or nothing. */
const styleOfFile = (raw: Record<string, unknown>): NonNullable<ContentFile['style']> => ({
  draft: isObject(raw.draft) ? (raw.draft as unknown as SiteStyle) : null,
  published: isObject(raw.published) ? (raw.published as unknown as SiteStyle) : null,
});

export function readContentFile(text: string): ContentFile {
  let raw: unknown;
  try {
    // A file made before the rename is read as it would be written now (ADR 0066).
    raw = fromOldName(JSON.parse(text));
  } catch {
    throw new Error('this file is not a Uhlaka content export: it is not JSON that can be read');
  }
  if (!isObject(raw) || raw.format !== CONTENT_FORMAT) throw new Error(`this file is not a Uhlaka content export (${CONTENT_FORMAT})`);
  const from = isObject(raw.from) ? raw.from : {};
  return {
    format: CONTENT_FORMAT,
    program: String(raw.program ?? ''),
    madeAt: String(raw.madeAt ?? ''),
    parts: list<unknown>(raw.parts).map(String),
    from: { name: String(from.name ?? ''), url: String(from.url ?? ''), language: String(from.language ?? ''), languages: list<unknown>(from.languages).map(String) },
    ...(Array.isArray(raw.layouts) ? { layouts: raw.layouts as Layout[] } : {}),
    ...(isObject(raw.settings) ? { settings: raw.settings as unknown as Site } : {}),
    // `theme` is what a file made before ADR 0121 calls its style.
    ...(isObject(raw.style ?? raw.theme) ? { style: styleOfFile((raw.style ?? raw.theme) as Record<string, unknown>) } : {}),
    ...(isObject(raw.sitePages) ? { sitePages: sitePagesOf(raw.sitePages) } : {}),
    ...(Array.isArray(raw.redirects) ? { redirects: raw.redirects } : {}),
    ...(Array.isArray(raw.pages) ? { pages: docs(raw.pages) } : {}),
    ...(Array.isArray(raw.sections) ? { sections: docs(raw.sections) } : {}),
    ...(Array.isArray(raw.forms) ? { forms: raw.forms } : {}),
    ...(Array.isArray(raw.levels) ? { levels: normalizeLevels(raw.levels) } : {}),
    ...(Array.isArray(raw.visitors) ? { visitors: visitors(raw.visitors) } : {}),
    ...(isObject(raw.shop) ? { shop: shopOf(raw.shop) } : {}),
    ...(Array.isArray(raw.orders) ? { orders: ordersOf(raw.orders) } : {}),
    types: list<unknown>(raw.types)
      .filter(isObject)
      .flatMap((t) => {
        const type = normalizeTypes([t.type])[0];
        const template = isObject(t.template) ? t.template : {};
        // Its categories' pages (ADR 0152 d4), each a draft and a published copy.
        const categoryTemplates = Object.fromEntries(
          Object.entries(isObject(t.categoryTemplates) ? t.categoryTemplates : {})
            .slice(0, 200)
            .filter((pair): pair is [string, Record<string, unknown>] => isObject(pair[1]))
            .map(([category, kept]) => [category, { draft: Array.isArray(kept.draft) ? kept.draft : null, published: Array.isArray(kept.published) ? kept.published : null }]),
        );
        return type ? [{ type, template: { draft: Array.isArray(template.draft) ? template.draft : null, published: Array.isArray(template.published) ? template.published : null, ...(isObject(template.words) ? { words: template.words } : {}) }, ...(Object.keys(categoryTemplates).length ? { categoryTemplates } : {}), ...audienceOf(t), entries: docs(t.entries) }] : [];
      }),
    people: list<unknown>(raw.people)
      .filter(isObject)
      .map((p) => ({ key: String(p.key ?? ''), email: String(p.email ?? ''), name: String(p.name ?? ''), bio: String(p.bio ?? ''), picture: String(p.picture ?? '') })),
    comments: list<unknown>(raw.comments)
      .filter(isObject)
      .map((c) => ({
        type: String(c.type ?? ''),
        entry: String(c.entry ?? ''),
        name: String(c.name ?? ''),
        body: String(c.body ?? ''),
        at: String(c.at ?? ''),
        ...(typeof c.language === 'string' ? { language: c.language } : {}),
        ...(typeof c.id === 'string' && c.id ? { id: c.id.slice(0, 64) } : {}),
        ...(typeof c.parent === 'string' && c.parent ? { parent: c.parent.slice(0, 64) } : {}),
      })),
    media: list<unknown>(raw.media)
      .filter(isObject)
      .filter((m) => typeof m.data === 'string')
      .map((m) => ({ name: String(m.name ?? ''), label: String(m.label ?? ''), ...(typeof m.alt === 'string' && m.alt ? { alt: m.alt } : {}), data: m.data as string, variants: [], ...(cleanFocus(m.focus) ? { focus: cleanFocus(m.focus) as Focus } : {}) })),
  };
}

/** What a content file would bring, counted, in the shape the import screen shows for a WordPress export. */
export function contentPreview(file: ContentFile) {
  const posts = file.types.find((t) => t.type.id === POSTS_TYPE)?.entries.length ?? 0;
  const notes: string[] = [`A Uhlaka content export of "${file.from.name}", made ${file.madeAt.slice(0, 10)} by ${file.program}.`];
  const locked = (file.pages ?? []).filter((p) => p.locked).length;
  if (locked) notes.push(`${locked === 1 ? 'One page was' : `${locked} pages were`} behind a password there. The password is not in the file, so ${locked === 1 ? 'it comes' : 'they come'} as a draft; give a password again, then publish.`);
  // An entry too (ADR 0152 d2).
  const lockedEntries = file.types.reduce((n, t) => n + t.entries.filter((e) => e.locked).length, 0);
  if (lockedEntries) notes.push(`${lockedEntries === 1 ? 'One entry was' : `${lockedEntries} entries were`} behind a password there. The password is not in the file, so ${lockedEntries === 1 ? 'it comes' : 'they come'} as a draft; give a password again, then publish.`);
  const forMembers = forMembersCount(file);
  if (forMembers) notes.push(`${forMembers === 1 ? 'One page, entry or type is' : `${forMembers} pages, entries or types are`} for visitors signed in or for members, and stay${forMembers === 1 ? 's' : ''} so here: closed to everyone but you while visitor accounts are off.`);
  if (file.visitors?.length)
    notes.push(`${file.visitors.length === 1 ? 'One visitor account' : `${file.visitors.length} visitor accounts`}, without passwords: they come only if visitor accounts are on here, and each visitor chooses a new password with "Forgot your password?". No message is sent.`);
  if (file.shop) {
    const { stock, coupons } = file.shop;
    notes.push(
      `The shop's settings${stock.length ? `, the stock of ${stock.length === 1 ? 'one product' : `${stock.length} products and variants`}` : ''}${coupons.length ? ` and ${coupons.length === 1 ? 'one coupon' : `${coupons.length} coupons`}` : ''}: the settings come only with the old site's settings; the stock and coupons only if the shop is on here, never in place of what it has.`,
    );
  }
  if (file.orders?.length)
    notes.push(`${file.orders.length === 1 ? 'One order' : `${file.orders.length} orders`}, with their buyers: they come only if the shop is on here, each with its number. No message is sent and no stock is taken.`);
  return {
    kind: 'uhlaka' as const,
    site: { name: file.from.name, url: file.from.url },
    pages: file.pages?.length ?? 0,
    posts,
    types: file.types.filter((t) => t.type.id !== POSTS_TYPE).map((t) => ({ id: t.type.id, name: t.type.name, count: t.entries.length })),
    others: [],
    categories: [],
    images: file.media.length,
    redirects: file.redirects?.length ?? 0,
    menu: !!file.settings,
    sections: file.sections?.length ?? 0,
    forms: file.forms?.length ?? 0,
    notes,
  };
}

/** The pages, entries and types the file keeps for visitors signed in or for members. */
const forMembersCount = (file: ContentFile): number =>
  [...(file.pages ?? []), ...file.types.flatMap((t) => t.entries)].filter((d) => d.audience).length + file.types.filter((t) => t.audience).length;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A type with the names, addresses and words `from` has for these languages, where the type itself says nothing. */
function withNamesOf(type: ContentType, from: ContentType, languages: string[]): ContentType {
  const translations = { ...type.translations };
  for (const language of languages) {
    const theirs = from.translations?.[language];
    if (!theirs) continue;
    const own = translations[language];
    translations[language] = { name: own?.name || theirs.name, singular: own?.singular || theirs.singular, path: own?.path || theirs.path, words: { ...own?.words, ...theirs.words, ...own?.words } };
  }
  return Object.keys(translations).length ? { ...type, translations } : type;
}

/**
 * Writes what the file holds into the site. `fresh`: take the old site's
 * settings, menu, layouts and style too, in place of this one's. `replace`:
 * the content types whose entries already here take the file's version (ADR 0092).
 */
export async function runContentImport(store: Store, file: ContentFile, options: { fresh: boolean; replace?: string[]; onImage?: (done: number, total: number) => void }): Promise<ImportReport> {
  const replace = new Set(options.replace ?? []);
  const notes: string[] = [];
  const kept: string[] = [];
  const failed: string[] = [];

  // The files first: each keeps its name, which is made from its bytes.
  let images = 0;
  for (const [i, item] of file.media.entries()) {
    try {
      const bytes = new Uint8Array(Buffer.from(item.data, 'base64'));
      // A document carried under its name keeps it, so the pages linking to its address find it (ADR 0169 d3).
      if (isDocumentName(item.name) && mediaKindOf(item.name) === 'document') {
        await store.addDocument(bytes, { label: item.name, title: item.label });
        images++;
        options.onImage?.(i + 1, file.media.length);
        continue;
      }
      const stored = await store.addMedia(bytes, item.label);
      if (item.alt) await store.setMediaTexts(stored.name, { alt: item.alt }).catch(() => undefined);
      if (item.focus) await store.setMediaFocus(stored.name, item.focus).catch(() => undefined);
      images++;
    } catch (error) {
      failed.push(`the file "${item.label || item.name}" (${reason(error)})`);
    }
    options.onImage?.(i + 1, file.media.length);
  }

  // The settings, when asked for: the old site's, with what this one has that the file does not.
  let menu = false;
  if (options.fresh && file.settings) {
    const here = await store.site();
    const types = [...list<ContentType>(file.settings.types), ...here.types.filter((t) => !list<ContentType>(file.settings?.types).some((o) => o.id === t.id))];
    const layouts = [...(file.settings.layouts ?? READY_LAYOUTS)];
    for (const l of here.layouts ?? READY_LAYOUTS) if (!layouts.some((o) => o.id === l.id)) layouts.push(l);
    try {
      // Whose statistics and adverts a site's visitors are counted in is never a file's to say (ADR 0156 d1): this site's stay.
      await store.setSite({ ...file.settings, types, layouts, services: here.services });
      if (cleanServices(file.settings.services)) notes.push('The ids of outside services (statistics, adverts, chat) were not taken: write your own in Settings → Site.');
      menu = file.settings.menu !== null;
    } catch (error) {
      notes.push(`The old site's settings were not taken: ${reason(error)}.`);
    }
  } else if (file.settings) notes.push('The site already had its settings, so its name, menu, layouts and style were left alone.');

  // The layouts a page or a type is drawn in, where this site lacks them.
  const site = await store.site();
  const layouts = [...(site.layouts ?? READY_LAYOUTS)];
  const missing = (file.layouts ?? []).filter((l) => isObject(l) && !layouts.some((o) => o.id === l.id));
  if (missing.length) await store.setSite({ ...site, layouts: [...layouts, ...missing] }).catch((error: unknown) => notes.push(`The layouts were not added: ${reason(error)}.`));

  // The member levels who sees something or a visitor names, where this site lacks them (ADR 0064 d3).
  if (file.levels?.length) {
    const settings = normalizeVisitorSettings(await store.visitorSettings());
    const missing = file.levels.filter((l) => !settings.levels.some((o) => o.id === l.id));
    if (missing.length) {
      const levels = normalizeLevels([...settings.levels, ...missing]);
      await store.setVisitorSettings({ ...settings, levels });
      const left = missing.filter((l) => !levels.some((o) => o.id === l.id));
      if (left.length) notes.push(`A site has at most ${levels.length} member levels, so ${left.map((l) => `"${l.name}"`).join(', ')} ${left.length === 1 ? 'was' : 'were'} not added; what is only for ${left.length === 1 ? 'it' : 'them'} stays closed.`);
    }
  }
  /** Who sees what was brought, as on the site it came from: never opened to everyone by coming here. */
  const keepAudience = async (kind: 'page' | 'entry' | 'type', key: string, audience: Audience | undefined): Promise<void> => {
    if (audience) await store.setAudience(kind, key, audience);
  };

  // Each kind of entry, added where this site lacks it, with who sees it.
  const brought: string[] = [];
  for (const { type, audience } of file.types) {
    const now = await store.site();
    if (!now.types.some((t) => t.id === type.id)) {
      try {
        await store.setSite({ ...now, types: [...now.types, type] });
        await keepAudience('type', type.id, audience);
      } catch (error) {
        notes.push(`The content type "${type.name}" was not added, and its entries were not brought: ${reason(error)}.`);
        continue;
      }
    } else if (replace.has(type.id)) {
      // What the type is called in a language this site gained, from the file that also brings its entries in it (ADR 0092 d3).
      const types = now.types.map((t) => (t.id === type.id ? withNamesOf(t, type, now.languages) : t));
      if (!same(types, now.types)) await store.setSite({ ...now, types }).catch((error: unknown) => notes.push(`The names of "${type.name}" in other languages were not taken: ${reason(error)}.`));
    }
    brought.push(type.id);
  }

  // Words in a language this site does not have stay behind.
  const languages = new Set((await store.site()).languages);
  const dropped = new Set<string>();
  const local = (doc: unknown): unknown => {
    if (!isObject(doc) || !isObject(doc.translations)) return doc;
    const translations = Object.fromEntries(Object.entries(doc.translations).filter(([language]) => languages.has(language) || !dropped.add(language)));
    return { ...doc, translations };
  };

  if (file.forms?.length) {
    const forms = await store.forms();
    const added = file.forms.filter((f) => isObject(f) && !forms.some((o) => o.name === f.name));
    if (added.length) await store.setForms([...forms, ...added]).catch((error: unknown) => notes.push(`The forms were not added: ${reason(error)}.`));
    for (const form of file.forms) if (!added.includes(form)) kept.push(`the form "${String((form as { name?: unknown }).name ?? '')}"`);
  }

  /**
   * One document: what is published first, then the draft when it differs; then its time to be
   * published, when that is still to come. Says whether it was published.
   */
  const bring = async (kind: string, doc: ContentDoc, save: (doc: unknown) => Promise<{ slug: string }>, publish: (slug: string) => Promise<void>, open = true): Promise<boolean> => {
    const draft = local({ ...(doc.draft as object), slug: doc.slug });
    // Who sees it is set before it is published, so it is never shown to everyone in between.
    const audienced = async (slug: string): Promise<string> => {
      if (kind === 'page') await keepAudience('page', slug, doc.audience);
      else if (kind !== 'section') await keepAudience('entry', `${kind}/${slug}`, doc.audience);
      return slug;
    };
    let slug: string;
    if (doc.published && open) {
      const published = local({ ...(doc.published as object), slug: doc.slug });
      slug = await audienced((await save(published)).slug);
      await publish(slug);
      if (!same(draft, published)) await save(draft);
    } else slug = await audienced((await save(draft)).slug);
    if (doc.scheduled && Date.parse(doc.scheduled) > Date.now()) await store.schedule(kind, slug, doc.scheduled).catch(() => undefined);
    return !!(doc.published && open);
  };

  let drafts = 0;
  for (const doc of file.sections ?? []) {
    if (await store.sectionDraft(doc.slug)) {
      kept.push(`the section "${doc.slug}"`);
      continue;
    }
    try {
      if (!(await bring('section', doc, (d) => store.saveSection(d), (slug) => store.publishSection(slug)))) drafts++;
    } catch (error) {
      failed.push(`the section "${doc.slug}" (${reason(error)})`);
    }
  }

  let pages = 0;
  const reserved = new Set(reservedSlugs(await store.site()));
  for (const doc of file.pages ?? []) {
    const title = String((doc.draft as { title?: unknown }).title ?? doc.slug);
    if ((await store.draft(doc.slug)) || reserved.has(doc.slug)) {
      kept.push(`the page "${title}"`);
      continue;
    }
    try {
      // A page behind a password comes without it, so it is not shown to everyone until it has one again.
      if (!(await bring('page', doc, (d) => store.savePage(d), (slug) => store.publish(slug), !doc.locked))) drafts++;
      pages++;
    } catch (error) {
      failed.push(`the page "${title}" (${reason(error)})`);
    }
  }

  // Who wrote what: the person here with the same address, or someone added without access (as from WordPress, ADR 0056 d6).
  const people = new Map<string, string>();
  let addedPeople = 0;
  for (const person of file.people) {
    const email = cleanEmail(person.email);
    if (!email) continue;
    const found = (await store.users()).find((u) => u.email === email);
    if (found) people.set(person.key, found.id);
    else {
      const user = await store.addUser({ email, name: person.name, role: 'author' });
      await store.setProfile(user.id, person.name, person.bio, person.picture || undefined).catch(() => undefined);
      people.set(person.key, user.id);
      addedPeople++;
    }
  }

  let posts = 0;
  let entries = 0;
  let updated = 0;
  const arrived = new Set<string>();
  const left: string[] = [];
  for (const { type, template, categoryTemplates, entries: own } of file.types) {
    if (!brought.includes(type.id)) continue;
    if ((template.draft || template.published) && (await store.template(type.id)) === null) {
      // Its words in the languages this site has (ADR 0152 d5), set on each copy before it is kept.
      const words = async (): Promise<void> => {
        for (const [language, said] of Object.entries(template.words ?? {})) await store.setTemplateWords(type.id, language, said).catch(() => null);
      };
      if (template.published) {
        await store.setTemplate(type.id, template.published);
        await words();
        await store.publishTemplate(type.id);
      }
      await store.setTemplate(type.id, template.draft);
      await words();
    }
    // A category's page, where this site has none for it (ADR 0152 d4).
    if (type.categories) {
      const here = await store.categoryTemplates(type.id);
      for (const [category, kept] of Object.entries(categoryTemplates ?? {})) {
        if (here[category] || !(kept.draft || kept.published)) continue;
        await store.setTemplate(`${type.id}@${category}`, kept.published ?? kept.draft).catch(() => null);
        if (kept.published) await store.publishTemplate(`${type.id}@${category}`).catch(() => null);
        await store.setTemplate(`${type.id}@${category}`, kept.draft).catch(() => null);
      }
    }
    // Replaced, the file is where these entries are written: what is here takes its version, the one before kept in History.
    const replaced = replace.has(type.id);
    for (const doc of own) {
      const title = String((doc.draft as { title?: unknown }).title ?? doc.slug);
      const draft = await store.entryDraft(type.id, doc.slug);
      const here = !!draft;
      if (here && !replaced) {
        kept.push(`"${title}" (${type.name})`);
        continue;
      }
      // An entry kept here as a draft stays one: replacing brings its words, never publishes it (ADR 0092 d1).
      const held = !!draft && !(await store.publishedEntry(type.id, doc.slug));
      // An entry the file has as it is here is left alone, so bringing the same file again adds nothing to its History.
      if (draft) {
        const as = (d: unknown): string => JSON.stringify(d && normalizePost(local({ ...(d as object), slug: doc.slug }), draft.date, type).post);
        const published = await store.publishedEntry(type.id, doc.slug);
        if (as(doc.draft) === JSON.stringify(draft) && (held || (doc.published ? as(doc.published) : 'null') === JSON.stringify(published))) continue;
      }
      try {
        const author = people.get(doc.author ?? '') ?? '';
        if (!(await bring(type.id, doc, (d) => store.saveEntry(type.id, d, author), async (slug) => {
          // An entry whose fields break their type's rules comes as a draft, and the report says why (ADR 0109 d1).
          await store.publishEntry(type.id, slug).catch((error: unknown) => {
            if (!(error instanceof FieldRulesError)) throw error;
            failed.push(`"${title}" (${type.name}: kept as a draft, ${error.message})`);
          });
        }, !held && !doc.locked))) drafts++;
        // A comment is brought with its entry only once, when the entry arrives.
        if (here) updated++;
        else {
          arrived.add(`${type.id}/${doc.slug}`);
          if (type.id === POSTS_TYPE) posts++;
          else entries++;
        }
      } catch (error) {
        failed.push(`"${title}" (${type.name}: ${reason(error)})`);
      }
    }
    // What the file no longer has is not removed: it is named, for the owner to remove or keep.
    if (replaced) {
      const inFile = new Set(own.map((d) => d.slug));
      for (const entry of await store.entries(type.id)) if (!inFile.has(entry.slug)) left.push(`"${entry.title}" (${type.name})`);
    }
  }
  let comments = 0;
  // A reply comes after the comment it answers, in the order the file keeps; it is kept under that comment's new id (ADR 0120 d1).
  const keptIds = new Map<string, string>();
  for (const comment of file.comments) {
    if (!arrived.has(`${comment.type}/${comment.entry}`)) continue;
    const parent = comment.parent ? keptIds.get(comment.parent) : undefined;
    if (comment.parent && !parent) continue;
    const id = await store.keepShownComment({ ...comment, ...(parent ? { parent } : { parent: undefined }) });
    if (comment.id) keptIds.set(comment.id, id);
    comments++;
  }

  let redirects = 0;
  if (file.redirects?.length) {
    const before = await store.redirects();
    redirects = (await store.setRedirects([...before, ...file.redirects])).length - before.length;
  }
  if (options.fresh && file.style) {
    try {
      if (file.style.published) {
        await store.setSiteStyle(file.style.published);
        await store.publishSiteStyle();
      }
      if (file.style.draft) await store.setSiteStyle(file.style.draft);
    } catch (error) {
      notes.push(`The old site's style was not taken: ${reason(error)}.`);
    }
  }

  // The pages of the site the owner designed (ADR 0089 d5), with the style: into a new site, never over one designed here.
  if (options.fresh && file.sitePages) {
    for (const id of SITE_PAGES) {
      const one = file.sitePages[id];
      if (!one || (await store.sitePage(id)) !== null) continue;
      if (one.published) {
        await store.setSitePage(id, one.published);
        await store.publishSitePage(id);
      }
      await store.setSitePage(id, one.draft);
    }
  }

  // The visitors, last: only into a site whose accounts are on, and without passwords (ADR 0064 d6).
  if (file.visitors?.length) {
    const { importVisitors } = await import('../parts/visitors/transfer.ts');
    const came = await importVisitors(store, file.visitors);
    if (came.off) notes.push(`The file holds ${file.visitors.length === 1 ? 'one visitor account' : `${file.visitors.length} visitor accounts`}, and visitor accounts are off here, so none was brought. Turn them on in Settings → Visitor accounts and import the file again.`);
    else {
      if (came.added) notes.push(`${came.added === 1 ? 'One visitor account was' : `${came.added} visitor accounts were`} brought, with ${came.added === 1 ? 'its' : 'their'} levels and without a password: each visitor chooses one with "Forgot your password?". No message was sent.`);
      if (came.kept) notes.push(`${came.kept === 1 ? 'One visitor already had' : `${came.kept} visitors already had`} an account here under the same address, left as it was.`);
    }
  }

  // The shop, after the products it counts: its settings with the old site's, its stock and coupons into a shop that is on (ADR 0065).
  if (file.shop) {
    const { importShop } = await import('../parts/shop/transfer.ts');
    const came = await importShop(store, file.shop, options.fresh);
    if (came.settings) notes.push("The old site's shop settings were taken.");
    if (came.off && (file.shop.stock.length || file.shop.coupons.length)) notes.push('The shop is off here, so its stock and coupons were not brought. Turn it on in Settings → Shop and import the file again.');
    if (came.stock) notes.push(`The stock of ${came.stock === 1 ? 'one product was' : `${came.stock} products and variants was`} brought.`);
    if (came.coupons) notes.push(`${came.coupons === 1 ? 'One coupon was' : `${came.coupons} coupons were`} brought.`);
    if (came.kept.length) notes.push(`This shop already has the coupons ${came.kept.join(', ')}: left as they were.`);
  }
  if (file.orders?.length) {
    const { importOrders } = await import('../parts/shop/transfer.ts');
    const came = await importOrders(store, file.orders);
    if (came.off) notes.push(`The file holds ${file.orders.length === 1 ? 'one order' : `${file.orders.length} orders`}, and the shop is off here, so none was brought. Turn it on in Settings → Shop and import the file again.`);
    else {
      if (came.added) notes.push(`${came.added === 1 ? 'One order was' : `${came.added} orders were`} brought, with ${came.added === 1 ? 'its number' : 'their numbers'}; no message was sent and no stock was taken.`);
      if (came.kept.length) notes.push(`This shop already has orders numbered ${came.kept.slice(0, 10).join(', ')}${came.kept.length > 10 ? ` and ${came.kept.length - 10} more` : ''}: those of the file were left behind.`);
    }
  }

  if (comments) notes.push(`${comments === 1 ? 'One comment came' : `${comments} comments came`} with the entries, approved, without the addresses they were sent from.`);
  if (addedPeople) notes.push(`${addedPeople === 1 ? 'One person who wrote there was' : `${addedPeople} people who wrote there were`} added under People, without access, so their entries keep their names. Invite them from there if they should write here again.`);
  if (dropped.size) notes.push(`This site does not have ${[...dropped].join(', ')}, so the translations into ${dropped.size === 1 ? 'it' : 'them'} stayed behind. Add the language in Settings and import again to bring them.`);
  if (updated) notes.push(`${updated === 1 ? 'One entry already here was' : `${updated} entries already here were`} replaced by the file's version; the one before is in its History.`);
  if (left.length) notes.push(`Here but no longer in the file, and left as they were: ${left.slice(0, 10).join(', ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}.`);
  if (kept.length) notes.push(`Already in this site under the same address, and left as they were: ${kept.slice(0, 10).join(', ')}${kept.length > 10 ? ` and ${kept.length - 10} more` : ''}.`);
  if (failed.length) notes.push(`Could not be brought: ${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ` and ${failed.length - 10} more` : ''}.`);
  return { pages, posts, entries, updated, drafts, images, redirects, menu, notes };
}

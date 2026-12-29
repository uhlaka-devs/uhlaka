/**
 * The site's content in one open file (ADR 0057 d1): what WordPress gives
 * from Tools → Export, and what another Uhlaka site takes back in from its
 * import screen. A backup (ADR 0051) puts a whole site back as it was; this
 * moves content between sites, so it holds the content and never the people
 * who sign in, their passwords, the messages visitors sent or the counts.
 * The visitors are a part of their own, chosen apart from the whole site
 * (ADR 0064 d6), and even then without anything to sign in with; so are the
 * shop's orders, which name their buyers (ADR 0065).
 */
import { type Audience, type ContentType, type Focus, type Form, type Layout, type Level, mediaNameOf, documentNameOf, normalizeShopSettings, type Redirect, type Site, SITE_PAGES, type SitePage, slugify, type SiteStyle } from '../core/index.ts';
import type { Store } from './store.ts';
import { normalizeVisitorSettings } from '../parts/visitors/gate.ts';
import type { ContentVisitor } from '../parts/visitors/transfer.ts';
import type { ContentOrder, ContentShop } from '../parts/shop/transfer.ts';
import { VERSION } from './version.ts';

export const CONTENT_FORMAT = 'uhlaka.content/1';
export const CONTENT_SUFFIX = '.uhlaka.json';

/** A page, a section or an entry, as kept: what is being written and what visitors see. */
export interface ContentDoc {
  slug: string;
  draft: unknown;
  /** Null: never published. */
  published: unknown;
  /** Set to be published at this time (ADR 0039). */
  scheduled?: string;
  /** Behind a password on the site it came from (ADR 0043). The password is never in the file. */
  locked?: true;
  /** Who sees it on the site it came from (ADR 0064 d4): visitors signed in, or members of some levels. Absent: everyone. */
  audience?: Audience;
  /** Who wrote it: a key into `people`. */
  author?: string;
}

/** Someone who wrote entries, as the site shows them (ADR 0055 d3): never an account, never a password. */
export interface ContentPerson {
  key: string;
  email: string;
  name: string;
  bio: string;
  picture: string;
}

/** A comment the site showed (ADR 0040), without the address it was sent from. */
export interface ContentComment {
  type: string;
  entry: string;
  name: string;
  body: string;
  at: string;
  language?: string;
  /** Its id in the file, given when another comment answers it (ADR 0120 d1). */
  id?: string;
  /** The id in the file of the comment it answers. */
  parent?: string;
}

export interface ContentMedia {
  name: string;
  label: string;
  /** The words a picture is offered with (ADR 0072 d3); left out when it has none. */
  alt?: string;
  /** The file's bytes, in base64. */
  data: string;
  /** Left empty: the site that imports the file makes a picture's smaller copies itself (ADR 0100 d3). A file from before carries them, and they are not read. */
  variants: string[];
  /** The point of a picture that stays in sight when a page crops it (ADR 0100 d4); left out for the middle. */
  focus?: Focus;
}

export interface TypePart {
  type: ContentType;
  /** The type's own page (ADR 0015); null: the default one. */
  /** Its own page; `words`: its words in the site's other languages, by language (ADR 0152 d5). */
  template: { draft: unknown; published: unknown; words?: Record<string, unknown> };
  /** Its categories' own pages (ADR 0152 d4), by the category's address. */
  categoryTemplates?: Record<string, { draft: unknown; published: unknown }>;
  /** Who sees the whole type and each of its entries (ADR 0064 d4). Absent: everyone. */
  audience?: Audience;
  entries: ContentDoc[];
}

export interface ContentFile {
  format: typeof CONTENT_FORMAT;
  /** The program that wrote it, and when. */
  program: string;
  madeAt: string;
  /** What was asked for (`pages`, `sections`, `forms`, `design`, `type:<id>`, `shop`, `visitors`, `orders`). */
  parts: string[];
  /** Which site it came from, to be shown before it is brought in. */
  from: { name: string; url: string; language: string; languages: string[] };
  /** The site's layouts (ADR 0035), always: a page or a type names one. Absent: the ready ones. */
  layouts?: Layout[];
  /** With `design`: the site's settings, menu included, its style and its old addresses. */
  settings?: Site;
  style?: { draft: SiteStyle | null; published: SiteStyle | null };
  /** With `design`: the pages of the site the owner designed (ADR 0089 d5), the cart, checkout, an order and My account. */
  sitePages?: Partial<Record<SitePage, { draft: unknown; published: unknown }>>;
  redirects?: Redirect[];
  pages?: ContentDoc[];
  sections?: ContentDoc[];
  forms?: Form[];
  /** The member levels (ADR 0064 d3), when who sees something or a visitor names one. */
  levels?: Level[];
  /** With `visitors`: each visitor whose address was confirmed, without a password (ADR 0064 d6). */
  visitors?: ContentVisitor[];
  /** With `shop`: the shop's settings, what is left of each product and the coupons (ADR 0065). */
  shop?: ContentShop;
  /** With `orders`: every order, with its buyer, without the secret of their link (ADR 0065). */
  orders?: ContentOrder[];
  types: TypePart[];
  people: ContentPerson[];
  comments: ContentComment[];
  media: ContentMedia[];
}

/** The part of the people who sign in: never in the whole site, only when chosen by itself (ADR 0064 d6). */
export const VISITORS_PART = 'visitors';
/** The shop's part, with the whole site; and its orders, which name their buyers, only when chosen by themselves (ADR 0065). */
export const SHOP_PART = 'shop';
export const ORDERS_PART = 'orders';

/**
 * Every part a site has, in the order the admin offers them. The visitors
 * are offered once the site has had accounts, `apart` from the whole site.
 */
export async function contentParts(store: Store): Promise<{ id: string; name: string; apart?: true }[]> {
  const site = await store.site();
  const accounts = normalizeVisitorSettings(await store.visitorSettings()).on || (await store.hasTable('visitors'));
  const shop = normalizeShopSettings(await store.shopSettings()).on || (await store.hasTable('shop_orders'));
  return [
    { id: 'pages', name: 'pages' },
    ...site.types.map((t) => ({ id: `type:${t.id}`, name: t.name })),
    { id: 'sections', name: 'sections' },
    { id: 'forms', name: 'forms' },
    { id: 'design', name: 'design' },
    ...(shop ? [{ id: SHOP_PART, name: 'shop' }] : []),
    ...(accounts ? [{ id: VISITORS_PART, name: 'visitors', apart: true as const }] : []),
    ...(shop ? [{ id: ORDERS_PART, name: 'orders', apart: true as const }] : []),
  ];
}

/** Every `/media/…` a value names, anywhere inside it. */
function mediaIn(value: unknown, into: Set<string>): Set<string> {
  if (typeof value === 'string') {
    // A document by its fixed address (ADR 0169 d3), named so in the file.
    const name = mediaNameOf(value) ?? documentNameOf(value);
    if (name) into.add(name);
  } else if (Array.isArray(value)) for (const inner of value) mediaIn(inner, into);
  else if (value && typeof value === 'object') for (const inner of Object.values(value)) mediaIn(inner, into);
  return into;
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

/**
 * The content file for the parts asked for; every part of the content when
 * none is named, and the visitors only when they are named. The whole site
 * carries its whole media library; a part carries only the files it shows
 * or links to.
 */
export async function exportContent(store: Store, asked: string[] = [], now = new Date()): Promise<ContentFile> {
  const offered = await contentParts(store);
  const all = offered.filter((p) => !p.apart).map((p) => p.id);
  const parts = asked.length ? offered.map((p) => p.id).filter((id) => asked.includes(id)) : all;
  if (parts.length === 0) throw new Error(`choose what to export: ${offered.map((p) => p.id).join(', ')}`);
  const whole = all.every((id) => parts.includes(id));
  const site = await store.site();
  const scheduled = new Map((await store.scheduled()).map((s) => [`${s.kind}/${s.slug}`, s.at]));
  const locked = new Set(await store.lockedPages());
  const lockedEntries = new Set(await store.lockedEntries());
  const audiences = await store.audiences();
  const audienceOf = (kind: string, slug: string): Audience | undefined => (kind === 'page' ? audiences.pages[slug] : kind === 'section' ? undefined : audiences.entries[`${kind}/${slug}`]);
  const doc = (kind: string, row: { slug: string; draft: unknown; published: unknown }): ContentDoc => {
    const audience = audienceOf(kind, row.slug);
    return {
      slug: row.slug,
      draft: row.draft,
      published: row.published,
      ...(scheduled.has(`${kind}/${row.slug}`) ? { scheduled: scheduled.get(`${kind}/${row.slug}`) as string } : {}),
      ...((kind === 'page' && locked.has(row.slug)) || lockedEntries.has(`${kind}/${row.slug}`) ? { locked: true as const } : {}),
      ...(audience ? { audience } : {}),
    };
  };

  const file: ContentFile = {
    format: CONTENT_FORMAT,
    program: `uhlaka ${VERSION}`,
    madeAt: now.toISOString(),
    parts,
    from: { name: site.name, url: site.url, language: site.language, languages: site.languages },
    ...(site.layouts ? { layouts: site.layouts } : {}),
    types: [],
    people: [],
    comments: [],
    media: [],
  };
  if (parts.includes('design')) {
    file.settings = site;
    file.style = { draft: await store.siteStyle(), published: await store.publishedSiteStyle() };
    const designed: NonNullable<ContentFile['sitePages']> = {};
    for (const id of SITE_PAGES) {
      const draft = await store.sitePage(id);
      const published = await store.publishedSitePage(id);
      if (draft || published) designed[id] = { draft, published };
    }
    if (Object.keys(designed).length) file.sitePages = designed;
    file.redirects = await store.redirects();
  }
  if (parts.includes('pages')) file.pages = (await store.documents('pages')).map((row) => doc('page', row));
  if (parts.includes('sections')) file.sections = (await store.documents('sections')).map((row) => doc('section', row));
  if (parts.includes('forms')) file.forms = await store.forms();

  const chosen = site.types.filter((t) => parts.includes(`type:${t.id}`));
  if (chosen.length) {
    const authors = await store.entryAuthors();
    const users = new Map((await store.users()).map((u) => [u.id, u]));
    const people = new Map<string, ContentPerson>();
    const entries = await store.documents('entries');
    for (const type of chosen) {
      const own = entries.filter((row) => row.type === type.id).map((row) => {
        const one = doc(type.id, row);
        const who = users.get(authors.get(`${type.id}/${row.slug}`) ?? '');
        if (who) {
          people.set(who.id, { key: who.id, email: who.email, name: who.name, bio: who.bio ?? '', picture: who.picture ?? '' });
          one.author = who.id;
        }
        return one;
      });
      const audience = audiences.types[type.id];
      const [drafts, live] = [await store.categoryTemplates(type.id), await store.categoryTemplates(type.id, true)];
      const words = await store.templateWords(type.id);
      const categoryTemplates = Object.fromEntries([...new Set([...Object.keys(drafts), ...Object.keys(live)])].map((c) => [c, { draft: drafts[c] ?? null, published: live[c] ?? null }]));
      file.types.push({ type, template: { draft: await store.template(type.id), published: await store.publishedTemplate(type.id), ...(Object.keys(words).length ? { words } : {}) }, ...(Object.keys(categoryTemplates).length ? { categoryTemplates } : {}), ...(audience ? { audience } : {}), entries: own });
    }
    file.people = [...people.values()];
    const ids = new Set(chosen.map((t) => t.id));
    const approved = (await store.comments()).filter((c) => c.approved && ids.has(c.type));
    // A comment's id is written only when a reply names it; a reply whose comment is not written is not either.
    const answered = new Set(approved.flatMap((c) => (c.parent ? [c.parent] : [])));
    file.comments = approved
      .filter((c) => !c.parent || approved.some((one) => one.id === c.parent))
      .sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at < b.at ? -1 : 1))
      .map((c) => ({ type: c.type, entry: c.entry, name: c.name, body: c.body, at: c.at, ...(c.language ? { language: c.language } : {}), ...(answered.has(c.id) ? { id: c.id } : {}), ...(c.parent ? { parent: c.parent } : {}) }));
  }

  // The visitors, only when chosen by themselves; and the levels, when who sees something or a visitor names one.
  if (parts.includes(VISITORS_PART)) file.visitors = await (await import('../parts/visitors/transfer.ts')).exportVisitors(store);
  // The shop: its settings, stock and coupons with the site; its orders only when chosen by themselves.
  if (parts.includes(SHOP_PART)) file.shop = await (await import('../parts/shop/transfer.ts')).exportShop(store);
  if (parts.includes(ORDERS_PART)) file.orders = await (await import('../parts/shop/transfer.ts')).exportOrders(store);
  const { levels } = normalizeVisitorSettings(await store.visitorSettings());
  const audienced = [...(file.pages ?? []), ...file.types.flatMap((t) => t.entries)].some((d) => d.audience) || file.types.some((t) => t.audience);
  if (levels.length && (audienced || file.visitors)) file.levels = levels;

  // The files themselves, last: those the parts name, or the whole library with the whole site.
  const library = await store.media();
  const wanted = whole ? new Set(library.map((m) => m.name)) : mediaIn(file, new Set());
  for (const item of library) {
    // A document is carried under its name, so the pages linking to its address find it again (ADR 0169 d3).
    const named = item.document?.name ?? item.name;
    if (!wanted.has(named)) continue;
    const kept = await store.mediaFile(item.name);
    if (!kept) continue;
    file.media.push({ name: named, label: item.label, ...(item.alt ? { alt: item.alt } : {}), data: base64(kept.bytes), variants: [], ...(item.focus ? { focus: item.focus } : {}) });
  }
  return file;
}

/** The file's name: the site's, and the day. */
export const contentFileName = (site: Pick<Site, 'name'>, now = new Date()): string =>
  `${slugify(site.name).slice(0, 40).replace(/-+$/, '') || 'site'}-${now.toISOString().slice(0, 10)}${CONTENT_SUFFIX}`;

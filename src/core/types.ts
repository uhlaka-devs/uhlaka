/**
 * Content types (ADR 0010): the kinds of entry a site keeps besides pages.
 *
 * A type is a name, an address and a few choices: whether its entries are
 * dated, grouped by category, offered as a feed, and which extra fields each
 * one carries. None is built in (ADR 0025): a blog, products, articles or a
 * vlog are all types the owner names, shapes and may remove. A new site starts
 * with a blog as an example.
 *
 * An entry of any type is the same document: a title, blocks, and the fields
 * its type asks for. So the editor, the store and the export treat every type
 * alike, and a type is data, not code.
 */
import { cleanFile, cleanImage, cleanLink } from './blocks.ts';
import { cleanListOrder, cleanListWhere, type ListOrder, type ListWhere } from './fields.ts';
import { isObject, slugify, str } from './util.ts';

/** What a type's field may hold (ADR 0010 d4, ADR 0052 d1 and d5). */
export const TYPE_FIELD_KINDS = ['text', 'longtext', 'number', 'date', 'yesno', 'choice', 'image', 'file', 'link', 'entries', 'group'] as const;
export type TypeFieldKind = (typeof TYPE_FIELD_KINDS)[number];
/** What a field inside a repeating group may hold (ADR 0109 d2): no links to entries and no group in a group, so a beginner still follows it. */
export const GROUP_FIELD_KINDS = ['text', 'longtext', 'number', 'date', 'yesno', 'choice', 'image', 'file', 'link'] as const;
/** The most fields a repeating group's items have, and the most items it holds (ADR 0109 d2). */
export const MAX_GROUP_FIELDS = 8;
export const MAX_GROUP_ITEMS = 50;
/** What a short text must look like (ADR 0109 d1): an e-mail address, a phone number, a web address, a code (letters, digits, dashes). */
export const FIELD_FORMATS = ['email', 'phone', 'url', 'code'] as const;
export type FieldFormat = (typeof FIELD_FORMATS)[number];
/** How long text of each kind may be at most: what the entry keeps, and the highest "longest" a rule may set. */
export const TEXT_LIMITS = { text: 300, longtext: 2000 } as const;

/** The most entries one link field holds (ADR 0052 d1). */
export const MAX_LINKED = 20;
/** The most choices a choice field offers (ADR 0052 d5). */
export const MAX_CHOICES = 30;

export interface TypeField {
  /** How the value is stored in an entry. Made from the label once, then kept, so renaming a field loses nothing. */
  key: string;
  label: string;
  kind: TypeFieldKind;
  /** A choice field's choices, in the order offered. */
  options?: string[];
  /** A link field's type: the entries it links to (ADR 0052 d1). */
  to?: string;
  /** A link field holds several entries, up to {@link MAX_LINKED}; otherwise one. */
  many?: true;
  /** What the field is, said to search engines, when its type's entries are events or products (ADR 0061 d3). */
  means?: FieldMeaning;
  /** Added by an extension's trait (ADR 0089 step 4): `<extension>/<trait>`. Shown in a section of its own, and kept while the extension is there. */
  trait?: string;
  /** Rules (ADR 0109 d1), checked when the entry is published, never when its draft is saved. Must be filled in. */
  required?: true;
  /** Text: the fewest and most characters; a number: the smallest and largest; a group: the fewest and most items. */
  min?: number;
  max?: number;
  /** A short text: what it must look like. */
  format?: FieldFormat;
  /** A short text or a number: no two published entries of the type hold the same. */
  unique?: true;
  /**
   * A number or a date: never below what another field of the type, of the
   * same kind, holds (ADR 0154 d8): an end not before its start, a highest
   * price not below the lowest. Checked when both hold a value.
   */
  notBefore?: string;
  /** Shown, drawn and checked only when another field of the type, a yes-or-no or a choice, holds this value: `yes`, `no` or one of its choices (ADR 0109 d1). */
  when?: { field: string; is: string };
  /** A repeating group's fields (ADR 0109 d2): each item of the list holds one of each. */
  fields?: TypeField[];
  /**
   * A trait's number field (ADR 0112 d1): an entry of this type, sold by the
   * shop, renews every so many months as this field holds (1 to 36). Only an
   * extension's trait marks a field so; the owner fills it in like any field.
   */
  renews?: true;
  /**
   * A trait's choice field of two options (ADR 0151 d4): what the field that
   * `renews` counts, months for the first option, weeks for the second.
   */
  renewsIn?: true;
  /** A trait's number field (ADR 0151 d4): the days an entry sold that renews is free first, 0 to 90. */
  trial?: true;
  /**
   * A trait's long text field of a type that sells (ADR 0153 d1): its prices
   * by day of the week or by season, one rule a line, read by `parsePriceRules`
   * (`sdk/prices.ts`) when an extension's order names the days it is for.
   */
  prices?: true;
}
/**
 * What a part of the entry a trait adds shows, from a closed set: the
 * entries one of its link fields leads to, as a list (`links`, "Lessons of
 * this course"); the previous and the next among the entries of the one it
 * links to (`siblings`, "Previous and next lesson"), in that entry's order;
 * or what the extension gives the visitor signed in (`visitor`, "Your
 * progress", ADR 0089 d5), drawn by the site as a section of My account and
 * only in the answer to that visitor.
 */
export const TRAIT_PART_SHOWS = ['links', 'siblings', 'visitor'] as const;
export type TraitPartShows = (typeof TRAIT_PART_SHOWS)[number];
/** Where a part sits on an entry's ready-made page, a choice of its template: before the entry's own blocks, after them, or not at all. */
export const TRAIT_PART_PLACES = ['before', 'after', 'off'] as const;
export type TraitPartPlace = (typeof TRAIT_PART_PLACES)[number];

export interface TraitPart {
  id: string;
  label: string;
  shows: TraitPartShows;
  /** The trait's link field it is drawn from; empty for `visitor`. */
  field: string;
  /** Where it sits unless the owner moves it. */
  place: TraitPartPlace;
  /** In a manifest, for `visitor`: the action that gives it. The site finds it there, by the part's id. */
  action?: string;
}

/** A part of the entry on a type, as the site keeps it: the trait's part, with the mark of the trait that added it. */
export type TypePart = TraitPart & { trait: string };


/**
 * What a type's entries are, said to search engines (ADR 0061 d3): events or
 * products. A dated type is already an article (ADR 0030).
 */
export const ENTRY_SCHEMAS = ['event', 'product'] as const;
export type EntrySchema = (typeof ENTRY_SCHEMAS)[number];

/** What a field may mean, for each kind of entry, and which kinds of field can say it. */
export const FIELD_MEANINGS = {
  event: { start: ['date'], end: ['date'], place: ['text', 'longtext'], price: ['number'] },
  product: { price: ['number'], sku: ['text'], brand: ['text'], inStock: ['yesno'] },
} as const satisfies Record<EntrySchema, Record<string, readonly TypeFieldKind[]>>;
export type FieldMeaning = keyof (typeof FIELD_MEANINGS)['event'] | keyof (typeof FIELD_MEANINGS)['product'];

/** The meanings a field of this kind can have on entries of this schema. */
export function meaningsFor(schema: EntrySchema | undefined, kind: TypeFieldKind): FieldMeaning[] {
  if (!schema) return [];
  return Object.entries(FIELD_MEANINGS[schema])
    .filter(([, kinds]) => (kinds as readonly TypeFieldKind[]).includes(kind))
    .map(([meaning]) => meaning as FieldMeaning);
}

/** The field of a type that means this, if one does. */
export const fieldMeaning = (type: ContentType, meaning: FieldMeaning): TypeField | undefined => type.fields.find((f) => f.means === meaning);

/** A list of entries (ADR 0085 d7, a type's template since ADR 0088): one under another (as before), the picture beside, a grid, a grid of boxes; the first large and the others in a row of three, and date and title only (ADR 0090 d4). */
export const LIST_LOOKS = ['stack', 'side', 'grid', 'cards', 'magazine', 'titles', 'sections'] as const;
export type ListLook = (typeof LIST_LOOKS)[number];
/** What a card may leave out; absent: it shows all of them. */
export const CARD_PARTS = ['picture', 'meta', 'excerpt'] as const;
export type CardPart = (typeof CARD_PARTS)[number];
/** The excerpt's length: as before, or two lines. */
export const EXCERPT_LENGTHS = ['long', 'short'] as const;
/** Where an entry's picture sits: under its title (as before), above it, behind it, or not at all. */
export const ENTRY_COVERS = ['below', 'above', 'behind', 'none'] as const;
export type EntryCover = (typeof ENTRY_COVERS)[number];

export interface ContentType {
  /** Stable name entries are stored under. */
  id: string;
  /** "Projects": the heading of the list, the section in the admin, the label in the menu. */
  name: string;
  /** "Project". */
  singular: string;
  /** Where it lives: `/projects/`, and each entry at `/projects/<slug>/`. */
  path: string;
  /** Entries carry a date and are listed newest first. Otherwise they are listed by title. */
  dated: boolean;
  categories: boolean;
  feed: boolean;
  fields: TypeField[];
  /** The layout its entries and lists are drawn in (ADR 0035); absent: the standard one. */
  layout?: string;
  /** Visitors may comment on its entries, and what the owner approves is shown under each (ADR 0040). */
  comments?: true;
  /**
   * Who may write there (ADR 0120 d1): absent, anyone, with a name and an
   * e-mail; `signed`, visitors signed in; `members`, members of
   * `commentLevels`. Only with `comments`.
   */
  commentsBy?: CommentWriters;
  /** With `commentsBy: 'members'`: the levels' ids, any of which lets a visitor write. */
  commentLevels?: string[];
  /**
   * Visitors may start a conversation of their own here (ADR 0120 d2): a
   * topic, kept as an entry of the type. Only with `commentsBy`.
   */
  topics?: true;
  /** The categories a visitor chooses a topic's from; none, and a topic has no category. */
  topicCategories?: string[];
  /** Its name, address and words in the site's other languages (ADR 0054 d3). */
  translations?: Record<string, TypeTranslation>;
  /** What its entries are, said to search engines (ADR 0061 d3); absent: articles when dated, nothing more otherwise. */
  schema?: EntrySchema;
  /** Its entries are products the shop sells (ADR 0065 d1): said to search engines as products, priced by the shop. */
  sells?: true;
  /** Buyers may review its products, with stars, and what the owner approves is shown on each (ADR 0126 d1). Only with `sells`. */
  reviews?: true;
  /** Brought by an extension (ADR 0089 d1): `<extension>/<trait>`. The type is the owner's all the same; the mark says which extension's it is. */
  trait?: string;
  /** How its list looks (its template, ADR 0088); absent: one under another, every part of a card shown. */
  list?: ListTemplate;
  /** What an entry shows besides its words and where its picture sits (ADR 0085 d7, ADR 0088); absent: the author's box only, the picture under the title. */
  entry?: EntryExtras;
  /** The parts of the entry an extension's trait adds (ADR 0089 step 4), each where the owner put it on the ready-made page. */
  parts?: TypePart[];
}

/** A list of a type's entries (ADR 0088): its look, what a card leaves out, the excerpt's length, a "Read more". */
export interface ListTemplate {
  look?: Exclude<ListLook, 'stack'>;
  hide?: CardPart[];
  excerpt?: 'short';
  more?: true;
  /** Only the entries where these hold, on the list and its categories and tags (ADR 0109 d3); every entry keeps its own page. */
  where?: ListWhere[];
  /** Ordered by a field instead of by date or the order given (ADR 0109 d3). */
  order?: ListOrder;
}

/** A type's list, cleaned: only what differs from one under another with every part shown is kept. */
export function cleanListTemplate(raw: unknown): { list?: ListTemplate } {
  if (!isObject(raw)) return {};
  const list: ListTemplate = {};
  if (typeof raw.look === 'string' && raw.look !== LIST_LOOKS[0] && (LIST_LOOKS as readonly string[]).includes(raw.look)) list.look = raw.look as ListTemplate['look'];
  const hide = Array.isArray(raw.hide) ? CARD_PARTS.filter((p) => (raw.hide as unknown[]).includes(p)) : [];
  if (hide.length) list.hide = hide;
  if (raw.excerpt === 'short') list.excerpt = 'short';
  if (raw.more === true) list.more = true;
  const where = cleanListWhere(raw.where);
  if (where.length) list.where = where;
  const order = cleanListOrder(raw.order);
  if (order) list.order = order;
  return Object.keys(list).length ? { list } : {};
}

/** The extras of an entry of a type, each on only when set (the author's box: off only when set). */
export interface EntryExtras {
  readingTime?: true;
  author?: false;
  nextPrev?: true;
  share?: true;
  contents?: true;
  /** The type's entries beside it, in sections, its contents on the other side (ADR 0097 d3). */
  nav?: true;
  /** Where its picture sits (ADR 0088); absent: under the title. */
  cover?: Exclude<EntryCover, 'below'>;
  /** A section drawn after each entry's blocks (ADR 0085 d8): a sign-up, "Call us". Absent: none. */
  section?: string;
}
export const ENTRY_EXTRAS = ['readingTime', 'author', 'nextPrev', 'share', 'contents', 'nav'] as const;

/** A type's extras, cleaned: only what differs from before is kept. */
export function cleanEntryExtras(raw: unknown): { entry?: EntryExtras } {
  if (!isObject(raw)) return {};
  const entry: EntryExtras = {};
  for (const key of ['readingTime', 'nextPrev', 'share', 'contents', 'nav'] as const) if (raw[key] === true) entry[key] = true;
  if (raw.author === false) entry.author = false;
  if (typeof raw.cover === 'string' && raw.cover !== ENTRY_COVERS[0] && (ENTRY_COVERS as readonly string[]).includes(raw.cover)) entry.cover = raw.cover as EntryExtras['cover'];
  if (slugify(raw.section)) entry.section = slugify(raw.section);
  return Object.keys(entry).length ? { entry } : {};
}

const TYPE_LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** A type's name, address and words in each language, cleaned (ADR 0054 d3). */
export function normalizeTypeTranslations(input: unknown): Record<string, TypeTranslation> {
  const out: Record<string, TypeTranslation> = {};
  for (const [language, raw] of Object.entries(isObject(input) ? input : {}).slice(0, 60)) {
    if (!TYPE_LANGUAGE.test(language) || !isObject(raw)) continue;
    const words: Record<string, string> = {};
    for (const [from, to] of Object.entries(isObject(raw.words) ? raw.words : {}).slice(0, 500)) {
      const key = str(from, 60).replace(/\s+/g, ' ').trim();
      const value = str(to, 60).replace(/\s+/g, ' ').trim();
      if (key && value && value !== key) words[key] = value;
    }
    out[language] = {
      name: str(raw.name, 60).replace(/\s+/g, ' ').trim(),
      singular: str(raw.singular, 60).replace(/\s+/g, ' ').trim(),
      path: slugify(raw.path),
      words,
    };
  }
  return out;
}

/** A content type in one other language (ADR 0054 d3). Empty: the main language's. */
export interface TypeTranslation {
  name: string;
  singular: string;
  /** Its address after the language's prefix: `jurnal`, at `/ro/jurnal/`. */
  path: string;
  /** Its categories, tags and choices in that language, by how the main language writes them: `Restoration` → `Restaurare`. */
  words: Record<string, string>;
}

/** The type a site made before ADR 0025 kept its posts in, and the one a WordPress import puts its posts in. A new site has no type at all (ADR 0093). */
export const POSTS_TYPE = 'posts';
/** Where that type lives. */
export const BLOG_SLUG = 'blog';
/** Addresses the site itself uses, whatever types it has. */
export const RESERVED_SLUGS: readonly string[] = ['media', 'assets', 'admin', 'author'];

export const MAX_TYPES = 12;
export const MAX_TYPE_FIELDS = 12;
/**
 * The fields an extension's trait may add to a type, counted apart from the
 * owner's own {@link MAX_TYPE_FIELDS} (ADR 0153 d1): a service with prices
 * by day, a series and added services needs all sixteen.
 */
export const MAX_TRAIT_FIELDS = 16;

/** The blog of an old site or of a WordPress import: dated, with categories and a feed. A type like any other, which the owner may rename or remove; never made for a new site (ADR 0093). */
export const postsType = (name = 'Blog'): ContentType => ({
  id: POSTS_TYPE,
  name,
  singular: 'Post',
  path: BLOG_SLUG,
  dated: true,
  categories: true,
  feed: true,
  fields: [],
});

const isKind = (v: unknown): v is TypeFieldKind => TYPE_FIELD_KINDS.includes(v as TypeFieldKind);
/** `Client name` → `client_name`. */
const keyOf = (value: unknown): string => slugify(value).replace(/-/g, '_').slice(0, 40);

function cleanFields(input: unknown, inGroup = false): TypeField[] {
  const out: TypeField[] = [];
  const seen = new Set<string>();
  const kinds: readonly string[] = inGroup ? GROUP_FIELD_KINDS : TYPE_FIELD_KINDS;
  /** What each kept field asked for as "shown only when", at the same place. */
  const whens: unknown[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw)) continue;
    // A trait's fields are counted apart from the owner's (ADR 0153 d1).
    const marked = !inGroup && typeof raw.trait === 'string' && TRAIT.test(raw.trait);
    if (out.filter((f) => !!f.trait === marked).length >= (inGroup ? MAX_GROUP_FIELDS : marked ? MAX_TRAIT_FIELDS : MAX_TYPE_FIELDS)) continue;
    const label = str(raw.label, 60).replace(/\s+/g, ' ').trim();
    const key = keyOf(raw.key) || keyOf(label);
    if (!label || !key || seen.has(key)) continue;
    seen.add(key);
    const kind = isKind(raw.kind) && kinds.includes(raw.kind) ? raw.kind : 'text';
    const field: TypeField = { key, label, kind };
    if (!inGroup && typeof raw.means === 'string' && raw.means) field.means = raw.means as FieldMeaning;
    if (!inGroup && typeof raw.trait === 'string' && TRAIT.test(raw.trait)) field.trait = raw.trait;
    if (field.trait && kind === 'number' && raw.renews === true) field.renews = true;
    if (field.trait && kind === 'choice' && raw.renewsIn === true) field.renewsIn = true;
    if (field.trait && kind === 'number' && raw.trial === true) field.trial = true;
    if (field.trait && kind === 'longtext' && raw.prices === true) field.prices = true;
    if (kind === 'choice') field.options = choicesOf(raw.options);
    if (kind === 'entries') {
      field.to = slugify(raw.to);
      if (raw.many === true) field.many = true;
    }
    if (kind === 'group') field.fields = cleanFields(raw.fields, true);
    Object.assign(field, rulesOf(raw, kind, inGroup));
    // A group without fields holds nothing: it is not kept.
    if (kind === 'group' && !field.fields?.length) continue;
    out.push(field);
    whens.push(raw.when);
  }
  // "Shown only when" names another field of the same list: a yes-or-no or a choice that is itself always shown, and a value it can hold.
  if (!inGroup) {
    const asked = new Map<string, Record<string, unknown>>();
    for (const [i, field] of out.entries()) if (isObject(whens[i])) asked.set(field.key, whens[i] as Record<string, unknown>);
    for (const field of out) {
      const when = asked.get(field.key);
      if (!when) continue;
      const on = out.find((f) => f.key === when.field && f.key !== field.key && !asked.has(f.key));
      const is = str(when.is, 60).trim();
      const holds = on?.kind === 'yesno' ? is === 'yes' || is === 'no' : on?.kind === 'choice' ? (on.options ?? []).includes(is) : false;
      if (on && holds) field.when = { field: on.key, is };
    }
    // "Not before" names another field of the same kind, a number or a date (ADR 0154 d8).
    for (const [i, field] of out.entries()) {
      const raw = (Array.isArray(input) ? input : []).filter(isObject).find((r) => (keyOf(r.key) || keyOf(str(r.label, 60))) === field.key);
      const asked = raw && typeof raw.notBefore === 'string' ? keyOf(raw.notBefore) : '';
      const other = asked ? out.find((f) => f.key === asked && f.key !== field.key) : undefined;
      if (other && (field.kind === 'number' || field.kind === 'date') && other.kind === field.kind) out[i] = { ...field, notBefore: other.key };
    }
  }
  return out;
}

/** A finite number, or undefined. */
const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** A field's rules, as its kind allows them (ADR 0109 d1); anything else is dropped. */
function rulesOf(raw: Record<string, unknown>, kind: TypeFieldKind, inGroup: boolean): Partial<TypeField> {
  const rules: Partial<TypeField> = {};
  if (raw.required === true) rules.required = true;
  let min = finite(raw.min);
  let max = finite(raw.max);
  if (kind === 'text' || kind === 'longtext' || kind === 'group') {
    const top = kind === 'group' ? MAX_GROUP_ITEMS : TEXT_LIMITS[kind];
    min = min === undefined ? undefined : Math.min(top, Math.max(0, Math.round(min)));
    max = max === undefined ? undefined : Math.min(top, Math.max(1, Math.round(max)));
  } else if (kind !== 'number') min = max = undefined;
  if (min !== undefined && max !== undefined && min > max) max = undefined;
  if (min !== undefined && (min > 0 || kind === 'number')) rules.min = min;
  if (max !== undefined) rules.max = max;
  if (kind === 'text' && FIELD_FORMATS.includes(raw.format as FieldFormat)) rules.format = raw.format as FieldFormat;
  if (!inGroup && (kind === 'text' || kind === 'number') && raw.unique === true) rules.unique = true;
  return rules;
}

/** A choice field's choices: one per line or one per item, each once, none empty. */
function choicesOf(input: unknown): string[] {
  const given = Array.isArray(input) ? input : typeof input === 'string' ? input.split('\n') : [];
  const out: string[] = [];
  for (const raw of given) {
    const choice = str(raw, 60).replace(/\s+/g, ' ').trim();
    if (choice && !out.includes(choice) && out.length < MAX_CHOICES) out.push(choice);
  }
  return out;
}

/**
 * Untrusted input as the types an owner added. One whose name or address is
 * taken (by the site, by posts, by an earlier type) is left out: two types
 * can never answer at one address.
 */
/** An extension's mark on a type: its name and the trait, `courses/course` (ADR 0089 d1). */
const TRAIT = /^[a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9_]{0,39}$/;

/** Who may write under a type's entries, besides anyone (ADR 0120 d1). */
export const COMMENT_WRITERS = ['signed', 'members'] as const;
export type CommentWriters = (typeof COMMENT_WRITERS)[number];

/** A type's `commentsBy` and `commentLevels`, cleaned: members with no level are visitors signed in. */
function commentWriters(raw: Record<string, unknown>): { commentsBy?: CommentWriters; commentLevels?: string[] } {
  if (raw.commentsBy === 'signed') return { commentsBy: 'signed' };
  if (raw.commentsBy !== 'members') return {};
  const levels = [...new Set((Array.isArray(raw.commentLevels) ? raw.commentLevels : []).map((l) => slugify(l)).filter(Boolean))].slice(0, 20);
  return levels.length ? { commentsBy: 'members', commentLevels: levels } : { commentsBy: 'signed' };
}

/** At most this many categories a visitor chooses a topic's from. */
export const MAX_TOPIC_CATEGORIES = 20;

/** Whether visitors may start topics, and in which categories (ADR 0120 d2): only where those who write are known. */
function topicsOf(raw: Record<string, unknown>, writers: { commentsBy?: CommentWriters }): { topics?: true; topicCategories?: string[] } {
  if (raw.topics !== true || !writers.commentsBy) return {};
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const one of Array.isArray(raw.topicCategories) ? raw.topicCategories : []) {
    const name = str(one, 60).replace(/\s+/g, ' ').trim();
    if (!name || !slugify(name) || seen.has(slugify(name)) || categories.length >= MAX_TOPIC_CATEGORIES) continue;
    seen.add(slugify(name));
    categories.push(name);
  }
  return { topics: true, ...(categories.length && raw.categories === true ? { topicCategories: categories } : {}) };
}

/** Who writes, and whether they may start topics, for a type that takes comments. */
function conversationOf(raw: Record<string, unknown>): Partial<ContentType> {
  const writers = commentWriters(raw);
  return { comments: true, ...writers, ...topicsOf(raw, writers) };
}

export function normalizeTypes(input: unknown): ContentType[] {
  const out: ContentType[] = [];
  const ids = new Set<string>(['page', 'post']);
  const paths = new Set<string>(RESERVED_SLUGS);
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_TYPES) continue;
    const name = str(raw.name, 60).replace(/\s+/g, ' ').trim();
    const id = slugify(raw.id) || slugify(name);
    const path = slugify(raw.path) || slugify(name);
    if (!name || !id || !path || ids.has(id) || paths.has(path)) continue;
    ids.add(id);
    paths.add(path);
    out.push({
      id,
      name,
      singular: str(raw.singular, 60).replace(/\s+/g, ' ').trim() || name,
      path,
      dated: raw.dated === true,
      categories: raw.categories === true,
      feed: raw.feed === true && raw.dated === true,
      fields: cleanFields(raw.fields),
      ...(slugify(raw.layout) ? { layout: slugify(raw.layout) } : {}),
      ...(raw.comments === true ? conversationOf(raw) : {}),
      ...cleanListTemplate(raw.list),
      ...cleanEntryExtras(raw.entry),
      ...(isObject(raw.translations) && Object.keys(raw.translations).length ? { translations: normalizeTypeTranslations(raw.translations) } : {}),
      ...(typeof raw.trait === 'string' && TRAIT.test(raw.trait) ? { trait: raw.trait } : {}),
      ...cleanTypeParts(raw.parts, raw.fields),
      // A type that sells is one of products (ADR 0065 d1).
      ...(raw.sells === true ? { schema: 'product' as const, sells: true as const, ...(raw.reviews === true ? { reviews: true as const } : {}) } : ENTRY_SCHEMAS.includes(raw.schema as EntrySchema) ? { schema: raw.schema as EntrySchema } : {}),
    });
    // A field means something only on a type whose entries are events or products, and each meaning once.
    const added = out[out.length - 1] as ContentType;
    const meant = new Set<string>();
    added.fields = added.fields.map((field) => {
      const { means, ...rest } = field;
      if (!means || meant.has(means) || !meaningsFor(added.schema, field.kind).includes(means)) return rest;
      meant.add(means);
      return field;
    });
  }
  // A link field leads to a type the site has; one whose type is gone goes with it (ADR 0052 d1).
  for (const type of out) {
    type.fields = type.fields.filter((field) => field.kind !== 'entries' || ids.has(field.to ?? ''));
    // A part goes with the field it is drawn from.
    if (type.parts) {
      type.parts = type.parts.filter((part) => part.shows === 'visitor' || type.fields.some((f) => f.key === part.field));
      if (!type.parts.length) delete type.parts;
    }
  }
  return out;
}

/**
 * A type's parts from traits, cleaned: each names a link field the type has
 * (`siblings`: one that links to one entry), once, with a place of the
 * closed list.
 */
function cleanTypeParts(input: unknown, rawFields: unknown): { parts?: TypePart[] } {
  const fields = cleanFields(rawFields);
  const parts: TypePart[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || parts.length >= 12) continue;
    const id = str(raw.id, 40);
    const shows = TRAIT_PART_SHOWS.find((x) => x === raw.shows);
    const field = shows === 'visitor' ? { key: '', many: undefined } : fields.find((f) => f.key === raw.field && f.kind === 'entries');
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(id) || !shows || !field || (shows === 'siblings' && field.many) || typeof raw.trait !== 'string' || !TRAIT.test(raw.trait)) continue;
    if (parts.some((p) => p.id === id)) continue;
    const place = TRAIT_PART_PLACES.find((x) => x === raw.place) ?? 'after';
    parts.push({ id, label: str(raw.label, 60).trim() || id, shows, field: field.key, place, trait: raw.trait });
  }
  return parts.length ? { parts } : {};
}

/** What an entry holds for its type's extra fields: each value checked as its kind, nothing the type does not ask for. */
export function cleanTypeFields(type: ContentType, input: unknown, isDate: (v: unknown) => boolean): Record<string, unknown> {
  return cleanValues(type.fields, input, isDate);
}

function cleanValues(fields: TypeField[], input: unknown, isDate: (v: unknown) => boolean): Record<string, unknown> {
  const raw = isObject(input) ? input : {};
  const out: Record<string, unknown> = {};
  for (const field of fields) out[field.key] = cleanValue(field, raw[field.key], isDate);
  return out;
}

function cleanValue(field: TypeField, value: unknown, isDate: (v: unknown) => boolean): unknown {
  switch (field.kind) {
    case 'text':
      return str(value, TEXT_LIMITS.text).replace(/\s*\n\s*/g, ' ').trim();
    case 'longtext':
      return str(value, TEXT_LIMITS.longtext).trim();
    case 'date':
      return isDate(value) ? value : '';
    case 'number':
      return numberOf(value);
    case 'yesno':
      return typeof value === 'boolean' ? value : null;
    case 'choice':
      return typeof value === 'string' && field.options?.includes(value) ? value : '';
    case 'image':
      return cleanImage(value);
    case 'file':
      return cleanFile('document', value);
    case 'entries':
      return linkedOf(value, field.many ? MAX_LINKED : 1);
    case 'group':
      // A repeating group (ADR 0109 d2): its items in the order given, each with one of each of its fields.
      return (Array.isArray(value) ? value : []).slice(0, MAX_GROUP_ITEMS).map((item) => cleanValues(field.fields ?? [], item, isDate));
    default:
      return cleanLink(value);
  }
}

/** A number as typed or stored, or null: `12,5` is read as `12.5`, as many languages write it. */
function numberOf(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim().replace(',', '.')) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

/** The addresses of linked entries: each once, in the order given, at most `max`. */
function linkedOf(value: unknown, max: number): string[] {
  const out: string[] = [];
  for (const raw of Array.isArray(value) ? value : []) {
    const slug = slugify(raw);
    if (slug && !out.includes(slug) && out.length < max) out.push(slug);
  }
  return out;
}

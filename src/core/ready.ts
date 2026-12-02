/**
 * Ready-made templates (ADR 0090): a named set of the choices one tab of a
 * type's template already has. Applying one copies its choices into the type;
 * nothing follows it afterwards (d2). They are named by how they look, never
 * by what the type holds (d4), and carry no colours, typefaces or CSS (d1).
 */
import { type ContentType, cleanEntryExtras, cleanListTemplate, ENTRY_EXTRAS, type EntryExtras, type ListTemplate } from './types.ts';

export interface ReadyList {
  id: string;
  /** Everything the list tab sets; what is absent is the default (one under another, every part shown). */
  list: ListTemplate;
}
export interface ReadyEntry {
  id: string;
  /** Where the picture sits and the five extras; never the section after each entry, the layout or the type's own page (d1). */
  entry: EntryExtras;
}

/** The list tab's, in the order shown; the first is the one a new type starts with (d3). */
export const READY_LISTS: readonly ReadyList[] = [
  { id: 'classic', list: {} },
  { id: 'magazine', list: { look: 'magazine', excerpt: 'short' } },
  { id: 'gallery', list: { look: 'grid', hide: ['meta', 'excerpt'] } },
  { id: 'boxes', list: { look: 'cards', excerpt: 'short', more: true } },
  { id: 'beside', list: { look: 'side', excerpt: 'short' } },
  { id: 'titles', list: { look: 'titles', hide: ['picture', 'excerpt'] } },
  { id: 'sections', list: { look: 'sections' } },
];

/** The entry tab's, in the order shown; the first is the one a new type starts with (d3). */
export const READY_ENTRIES: readonly ReadyEntry[] = [
  { id: 'reading', entry: { readingTime: true, contents: true, nextPrev: true } },
  { id: 'cover', entry: { cover: 'behind', author: false, share: true } },
  { id: 'showcase', entry: { cover: 'above', author: false, nextPrev: true } },
  { id: 'plain', entry: { cover: 'none', author: false } },
  { id: 'columns', entry: { nav: true, contents: true, nextPrev: true, cover: 'none', author: false } },
];

/** The choices of an entry a ready-made template sets: its picture and its extras (not the section after it). */
const ENTRY_KEYS = ['cover', ...ENTRY_EXTRAS] as const;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const listOf = (type: ContentType): ListTemplate => cleanListTemplate(type.list).list ?? {};
const entryChoices = (entry: EntryExtras | undefined): Record<string, unknown> => {
  const clean = cleanEntryExtras(entry).entry ?? {};
  return Object.fromEntries(ENTRY_KEYS.filter((k) => clean[k] !== undefined).map((k) => [k, clean[k]]));
};

/** The ready-made list template the type's list matches exactly, if one does (d2: "In use"). */
export const readyListOf = (type: ContentType): ReadyList | undefined => {
  const list = listOf(type);
  return READY_LISTS.find((r) => same(cleanListTemplate(r.list).list ?? {}, list));
};
/** The ready-made entry template the type's entry matches exactly, if one does. */
export const readyEntryOf = (type: ContentType): ReadyEntry | undefined => {
  const entry = entryChoices(type.entry);
  return READY_ENTRIES.find((r) => same(entryChoices(r.entry), entry));
};

/** The type with a ready-made list template's choices copied in: its list replaced whole, nothing else touched. */
export function applyReadyList(type: ContentType, ready: ReadyList): ContentType {
  const { list: _old, ...rest } = type;
  return { ...rest, ...cleanListTemplate(ready.list) };
}
/** The type with a ready-made entry template's choices copied in; the section after each entry stays the owner's. */
export function applyReadyEntry(type: ContentType, ready: ReadyEntry): ContentType {
  const { entry: _old, ...rest } = type;
  const section = type.entry?.section;
  return { ...rest, ...cleanEntryExtras({ ...ready.entry, ...(section ? { section } : {}) }) };
}

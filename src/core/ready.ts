/**
 * Ready-made templates (ADR 0090): a named set of the choices one tab of a
 * type's template already has. Applying one copies its choices into the type;
 * nothing follows it afterwards (d2). They are named by how they look, never
 * by what the type holds (d4), and carry no colours, typefaces or CSS (d1).
 */
import { type ContentType, cleanEntryExtras, cleanListTemplate, ENTRY_EXTRAS, type EntryExtras, type ListTemplate, TRAIT_PART_PLACES, type TraitPartPlace } from './types.ts';

export interface ReadyList {
  id: string;
  /** Everything the list tab sets; what is absent is the default (one under another, every part shown). */
  list: ListTemplate;
}
export interface ReadyEntry {
  id: string;
  /** Where the picture sits and the five extras; never the section after each entry, the layout or the type's own page (d1). */
  entry: EntryExtras;
  /** Where the parts its trait adds sit (ADR 0090 d5, ADR 0089 d5), by the part's id: only an extension's own carry them. */
  parts?: Record<string, TraitPartPlace>;
}

/**
 * The ready-made templates an extension brings for one of its types
 * (ADR 0090 d5), as the admin offers them after the program's: `trait` is
 * the site's mark (`<extension>/<trait>`), `from` the extension's name, and
 * each template has its own name and line, in the admin's language.
 */
export interface BroughtReady {
  trait: string;
  from: string;
  list: (ReadyList & { name: string; line: string })[];
  entry: (ReadyEntry & { name: string; line: string })[];
}

/** A list template an extension brings, cleaned: only the choices of d1 (its look, what a card leaves out, the excerpt, "Read more"). */
export function cleanReadyList(raw: unknown): ListTemplate {
  const { where: _where, order: _order, ...list } = cleanListTemplate(raw).list ?? {};
  return list;
}
/** An entry template an extension brings, cleaned: its picture and extras, never the section after it; the places of its own parts only. */
export function cleanReadyEntry(raw: unknown, parts: readonly string[], rawParts: unknown): Pick<ReadyEntry, 'entry' | 'parts'> {
  const { section: _section, ...entry } = cleanEntryExtras(raw).entry ?? {};
  const places: Record<string, TraitPartPlace> = {};
  if (rawParts && typeof rawParts === 'object' && !Array.isArray(rawParts))
    for (const [id, place] of Object.entries(rawParts as Record<string, unknown>)) {
      const known = TRAIT_PART_PLACES.find((p) => p === place);
      if (parts.includes(id) && known) places[id] = known;
    }
  return { entry, ...(Object.keys(places).length ? { parts: places } : {}) };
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

/** The ready-made list template the type's list matches exactly, if one does (d2: "In use"): the program's, then those an extension brought. */
export const readyListOf = (type: ContentType, brought: readonly ReadyList[] = []): ReadyList | undefined => {
  const list = listOf(type);
  return [...READY_LISTS, ...brought].find((r) => same(cleanListTemplate(r.list).list ?? {}, list));
};
/** The ready-made entry template the type's entry matches exactly, if one does; one that places the trait's parts must find them so. */
export const readyEntryOf = (type: ContentType, brought: readonly ReadyEntry[] = []): ReadyEntry | undefined => {
  const entry = entryChoices(type.entry);
  const placed = new Map((type.parts ?? []).map((p) => [p.id, p.place]));
  return [...brought.filter((r) => r.parts), ...READY_ENTRIES, ...brought.filter((r) => !r.parts)].find(
    (r) => same(entryChoices(r.entry), entry) && Object.entries(r.parts ?? {}).every(([id, place]) => placed.get(id) === place),
  );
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
  const parts = ready.parts && type.parts ? { parts: type.parts.map((p) => (ready.parts?.[p.id] ? { ...p, place: ready.parts[p.id] as TraitPartPlace } : p)) } : {};
  return { ...rest, ...cleanEntryExtras({ ...ready.entry, ...(section ? { section } : {}) }), ...parts };
}

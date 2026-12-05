/**
 * Links between entries (ADR 0052): a type's field of the kind `entries`
 * holds the addresses of entries of another type, or of its own. These say
 * which entries one links to, which link to it, and what is left when one is
 * deleted. Every one works on lists already read, so the site, the editor and
 * the store draw from the same answer.
 */
import type { Block, FileValue, ImageValue, LinkValue } from './blocks.ts';
import { isLink } from './blocks.ts';
import type { Post } from './post.ts';
import type { ContentType, TypeField } from './types.ts';

/** Entries of a type, as drawn: published ones for a visitor, drafts in the editor. */
export interface ListedEntries {
  type: ContentType;
  entries: Post[];
}

/** A type's fields that link to entries, of any type or of `to` alone. */
export const linkFields = (type: ContentType, to?: string): TypeField[] =>
  type.fields.filter((field) => field.kind === 'entries' && (to === undefined || field.to === to));

/** The addresses an entry's link field holds. */
export const linkedSlugs = (post: Post, field: TypeField): string[] => {
  const value = post.fields[field.key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
};

/** The entries a link field leads to that are there to be drawn, in the order the author put them. */
export function linkedEntries(post: Post, field: TypeField, lists: Record<string, ListedEntries>): Post[] {
  const list = lists[field.to ?? ''];
  if (!list) return [];
  const bySlug = new Map(list.entries.map((entry) => [entry.slug, entry]));
  return linkedSlugs(post, field).flatMap((slug) => bySlug.get(slug) ?? []);
}

/** One group of entries that link to an entry: a type, the field they link through, and those entries. */
export interface Backlinks {
  type: ContentType;
  field: TypeField;
  entries: Post[];
  /** The type has more than one field linking here, so the field's name is said too. */
  named: boolean;
}

/** The entries that link to this one (ADR 0052 d3), by type and field, in the order each type lists them. */
export function backlinks(type: ContentType, post: Post, lists: Record<string, ListedEntries>): Backlinks[] {
  const out: Backlinks[] = [];
  for (const list of Object.values(lists)) {
    const fields = linkFields(list.type, type.id);
    for (const field of fields) {
      const entries = list.entries.filter((entry) => !(list.type.id === type.id && entry.slug === post.slug) && linkedSlugs(entry, field).includes(post.slug));
      if (entries.length) out.push({ type: list.type, field, entries, named: fields.length > 1 });
    }
  }
  return out;
}

/**
 * The entries of a list linked to this one, either way: those it links to and
 * those that link to it, in the list's own order, never itself. What the block
 * that lists entries shows with "only those linked to the entry shown".
 */
export function relatedIn(list: ListedEntries, type: ContentType, post: Post): Post[] {
  const outward = new Set(linkFields(type, list.type.id).flatMap((field) => linkedSlugs(post, field)));
  const inward = linkFields(list.type, type.id);
  return list.entries.filter(
    (entry) => !(list.type.id === type.id && entry.slug === post.slug) && (outward.has(entry.slug) || inward.some((field) => linkedSlugs(entry, field).includes(post.slug))),
  );
}

/** The fields of an entry with the address `slug` of type `to` taken out of each link (ADR 0052 d4); null when it held none. */
export function unlinked(type: ContentType, fields: Record<string, unknown>, to: string, slug: string): Record<string, unknown> | null {
  let changed = false;
  const out = { ...fields };
  for (const field of linkFields(type, to)) {
    const value = out[field.key];
    if (Array.isArray(value) && value.includes(slug)) {
      out[field.key] = value.filter((v) => v !== slug);
      changed = true;
    }
  }
  return changed ? out : null;
}

/** Whether an entry's field has something to draw: an empty one is left out, and so is a link to entries none of which is there. */
export function fieldShown(field: TypeField, post: Post, lists: Record<string, ListedEntries>): boolean {
  const value = post.fields[field.key];
  switch (field.kind) {
    case 'link':
      return isLink(value as LinkValue | null);
    case 'image':
    case 'file':
      return !!(value as ImageValue | FileValue | null)?.src;
    case 'number':
      return typeof value === 'number';
    case 'yesno':
      return typeof value === 'boolean';
    case 'entries':
      return linkedEntries(post, field, lists).length > 0;
    case 'group':
      // A repeating group (ADR 0109 d2): drawn when one of its items holds something.
      return Array.isArray(value) && value.some((item) => groupItemShown(field, item));
    default:
      return !!value;
  }
}

/** Whether an item of a repeating group holds anything to draw. */
export function groupItemShown(group: TypeField, item: unknown): boolean {
  const values = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
  return (group.fields ?? []).some((inner) => fieldShown(inner, { fields: values } as unknown as Post, {}));
}

/** Whether a type's page puts the entries linked to its entry somewhere; if not, they are drawn after it (ADR 0052 d3). */
export const placesRelated = (blocks: Block[]): boolean =>
  blocks.some((block) => (block.type === 'entry' && block.content.part === 'related') || placesRelated(block.children ?? []));

/** What a trait's part of the entry draws (ADR 0089 step 4): the entries it lists, or the one before and after. */
export interface TraitPartShown {
  /** The type of the entries it leads to. */
  type: ContentType;
  /** `links`: the entries the field leads to, in the author's order. */
  entries: Post[];
  /** `siblings`: the one before and after this entry among those of the entry the field leads to. */
  previous: Post | null;
  next: Post | null;
}

/**
 * What a part a trait adds to a type's entries shows, from the lists already
 * read: the entries one of its link fields leads to (`links`, the lessons of
 * a course), or the one before and after this one among the entries of the
 * one it links to (`siblings`, a lesson's previous and next). Their
 * order is the one the parent keeps in a field that links back to many
 * (the course's "Lessons"); with none, the order its type lists them in.
 * Each side may be filled alone: a course whose "Lessons" is empty lists the
 * lessons that name it, and a lesson that names no course has the one whose
 * "Lessons" hold it. Null when there is nothing to draw.
 */
export function traitPartShown(part: { shows: string; field: string }, type: ContentType, post: Post, lists: Record<string, ListedEntries>): TraitPartShown | null {
  const field = type.fields.find((f) => f.key === part.field && f.kind === 'entries');
  const target = lists[field?.to ?? ''];
  if (!field || !target) return null;
  const back = linkFields(target.type, type.id).find((f) => f.many);
  if (part.shows === 'links') {
    // Left empty, the field is filled by the other side (ADR 0089 step 6): the lessons that name this course.
    const given = linkedEntries(post, field, lists);
    const inward = linkFields(target.type, type.id);
    const entries = given.length ? given : target.entries.filter((entry) => inward.some((f) => linkedSlugs(entry, f).includes(post.slug)));
    return entries.length ? { type: target.type, entries, previous: null, next: null } : null;
  }
  // Likewise the parent: the course whose "Lessons" list this lesson, when the lesson names none.
  const parent = linkedEntries(post, field, lists)[0] ?? (back ? target.entries.find((entry) => linkedSlugs(entry, back).includes(post.slug)) : undefined);
  if (!parent) return null;
  const own = lists[type.id]?.entries ?? [];
  const bySlug = new Map(own.map((entry) => [entry.slug, entry]));
  const order = back
    ? linkedSlugs(parent, back).flatMap((slug) => bySlug.get(slug) ?? [])
    : own.filter((entry) => linkedSlugs(entry, field).includes(parent.slug));
  const at = order.findIndex((entry) => entry.slug === post.slug);
  return { type: target.type, entries: [], previous: at > 0 ? (order[at - 1] ?? null) : null, next: at >= 0 ? (order[at + 1] ?? null) : null };
}

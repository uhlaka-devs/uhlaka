/**
 * Fields with rules, and lists filtered and ordered by a field (ADR 0109).
 *
 * A type's field may carry rules from a closed list (required, shortest and
 * longest, smallest and largest, what a text must look like, unique in its
 * type) and be shown only when another field holds a value. The rules are
 * checked here, once, for everything that publishes: the editor, the public
 * API, MCP, the import, a scheduled publish. A draft is never refused: an
 * author may save half a thing and come back.
 *
 * A list of entries (the block that lists them, a type's own list) may keep
 * only those where a field holds a value and order them by a field. The same
 * function answers for the site that is drawn and for the editor's canvas;
 * the public API asks the database's table of field values, which keeps the
 * same values, folded the same way.
 */
import type { Post } from './post.ts';
import { type ContentType, type FieldFormat, MAX_GROUP_ITEMS, type TypeField, type TypeFieldKind } from './types.ts';
import { isObject, slugify, str } from './util.ts';

/** Words compared without minding case or accents, as the site's search does. */
export const foldValue = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** What each format accepts: plain patterns, no lookup anywhere. */
const FORMATS: Record<FieldFormat, (value: string) => boolean> = {
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v),
  // Digits, spaces and the signs people write a number with; at least six digits.
  phone: (v) => /^\+?[0-9 ().\-/]{6,24}$/.test(v) && (v.match(/\d/g) ?? []).length >= 6,
  url: (v) => /^https?:\/\/[^\s/?#]+\.[^\s/?#]+(\/\S*)?$/i.test(v),
  code: (v) => /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(v),
};

/** A value the field holds nothing in: empty text, no number, no choice, no picture, no link, no entries, no items. */
export function isEmptyValue(field: TypeField, value: unknown): boolean {
  switch (field.kind) {
    case 'number':
      return typeof value !== 'number';
    case 'yesno':
      return typeof value !== 'boolean';
    case 'image':
    case 'file':
      return !(isObject(value) && typeof value.src === 'string' && value.src);
    case 'link':
      return !(isObject(value) && typeof value.href === 'string' && value.href.trim());
    case 'entries':
    case 'group':
      return !Array.isArray(value) || value.length === 0;
    default:
      return typeof value !== 'string' || !value.trim();
  }
}

/**
 * Whether a field is in play for an entry holding these values (ADR 0109 d1):
 * always, unless it is shown only when another field holds a value it does
 * not. A field out of play is hidden in the editor, not drawn on the site and
 * not checked; what it held is kept, so ticking back loses nothing.
 */
export function fieldApplies(type: ContentType, field: TypeField, values: Record<string, unknown>): boolean {
  if (!field.when) return true;
  const on = type.fields.find((f) => f.key === field.when?.field);
  if (!on) return true;
  const value = values[on.key];
  if (on.kind === 'yesno') return field.when.is === 'yes' ? value === true : value === false;
  return value === field.when.is;
}

/** The rule an entry's value breaks. */
export type FieldRule = 'required' | 'min' | 'max' | 'format' | 'unique' | 'notBefore';

export interface FieldIssue {
  /** Where: `price`, or `dates.2.day` for a field of a group's third item. */
  path: string;
  /** The field's name, as the owner wrote it (the group's, then the item's field's). */
  label: string;
  rule: FieldRule;
  /** For `min` and `max`: the limit; for `format`: what it should look like; for `notBefore`: the other field's name. */
  limit?: number | string;
  /** What `min` and `max` count: characters, the value itself, or items. */
  counts?: 'characters' | 'value' | 'items';
  /** Said in English, for the API and the report of a content file brought in. The admin words it itself, in its own language. */
  message: string;
}

const counted = (kind: TypeFieldKind): FieldIssue['counts'] => (kind === 'group' ? 'items' : kind === 'number' ? 'value' : 'characters');

function said(issue: Omit<FieldIssue, 'message'>): FieldIssue {
  const name = `"${issue.label}"`;
  const what = issue.counts === 'items' ? 'items' : 'characters';
  const message =
    issue.rule === 'required'
      ? `${name} must be filled in`
      : issue.rule === 'notBefore'
        ? `${name} must not be before "${issue.limit}"`
      : issue.rule === 'unique'
        ? `${name} is already used by another entry`
        : issue.rule === 'format'
          ? `${name} is not ${issue.limit === 'email' ? 'an e-mail address' : issue.limit === 'phone' ? 'a phone number' : issue.limit === 'url' ? 'a web address (https://…)' : 'a code (letters, digits and dashes)'}`
          : issue.counts === 'value'
            ? `${name} must be ${issue.rule === 'min' ? 'at least' : 'at most'} ${issue.limit}`
            : `${name} must have ${issue.rule === 'min' ? 'at least' : 'at most'} ${issue.limit} ${what}`;
  return { ...issue, message };
}

/** What one value breaks of its field's own rules; uniqueness is asked separately. */
function valueIssues(field: TypeField, value: unknown, path: string, label: string): FieldIssue[] {
  const out: FieldIssue[] = [];
  if (isEmptyValue(field, value)) {
    if (field.required || (field.kind === 'group' && (field.min ?? 0) > 0)) out.push(said({ path, label, rule: 'required' }));
    return out;
  }
  const counts = counted(field.kind);
  const size = field.kind === 'number' ? (value as number) : field.kind === 'group' ? (value as unknown[]).length : typeof value === 'string' ? [...value.trim()].length : null;
  if (size !== null && field.min !== undefined && size < field.min) out.push(said({ path, label, rule: 'min', limit: field.min, counts }));
  if (size !== null && field.max !== undefined && size > field.max) out.push(said({ path, label, rule: 'max', limit: field.max, counts }));
  if (field.format && typeof value === 'string' && !FORMATS[field.format](value.trim())) out.push(said({ path, label, rule: 'format', limit: field.format }));
  if (field.kind === 'group') {
    for (const [i, item] of (value as unknown[]).slice(0, MAX_GROUP_ITEMS).entries()) {
      const one = isObject(item) ? item : {};
      for (const inner of field.fields ?? []) out.push(...valueIssues(inner, one[inner.key], `${path}.${i}.${inner.key}`, `${label} ${i + 1}: ${inner.label}`));
    }
  }
  return out;
}

/**
 * What an entry's values break of its type's rules (ADR 0109 d1), in the
 * order of the fields; nothing when it may be published. `taken` says
 * whether another published entry of the type holds a value already, for
 * the fields that are unique; left out, uniqueness is not asked.
 */
export function checkEntryFields(type: ContentType, values: Record<string, unknown>, taken?: (field: TypeField, value: unknown) => boolean): FieldIssue[] {
  const out: FieldIssue[] = [];
  for (const field of type.fields) {
    if (!fieldApplies(type, field, values)) continue;
    const value = values[field.key];
    out.push(...valueIssues(field, value, field.key, field.label));
    if (field.unique && taken && !isEmptyValue(field, value) && taken(field, value)) out.push(said({ path: field.key, label: field.label, rule: 'unique' }));
    // Not before another field (ADR 0154 d8): compared only when both hold a value of their kind.
    const other = field.notBefore ? type.fields.find((f) => f.key === field.notBefore) : undefined;
    if (other && fieldApplies(type, other, values) && !isEmptyValue(field, value) && !isEmptyValue(other, values[other.key])) {
      const a = values[field.key];
      const b = values[other.key];
      const before = field.kind === 'number' ? typeof a === 'number' && typeof b === 'number' && a < b : typeof a === 'string' && typeof b === 'string' && a < b;
      if (before) out.push(said({ path: field.key, label: field.label, rule: 'notBefore', limit: other.label }));
    }
  }
  return out;
}

/** Refused because its fields break their rules: the publish that was asked is not done (ADR 0109 d1). */
export class FieldRulesError extends Error {
  readonly issues: FieldIssue[];
  constructor(issues: FieldIssue[]) {
    super(`it cannot be published yet: ${issues.map((i) => i.message).join('; ')}`);
    this.name = 'FieldRulesError';
    this.issues = issues;
  }
}

// ── Lists filtered and ordered by a field (ADR 0109 d3) ─────────────────────

/** How a list keeps only some entries: the field is, is not, is at least, is at most, holds something, holds nothing. */
export const LIST_WHERE_OPS = ['is', 'not', `from`, 'to', 'set', 'empty'] as const;
export type ListWhereOp = (typeof LIST_WHERE_OPS)[number];
/** The most conditions one list keeps; all of them must hold. */
export const MAX_LIST_WHERE = 3;

export interface ListWhere {
  field: string;
  op: ListWhereOp;
  /** What it is compared with: a text, a number, a day `YYYY-MM-DD`, `yes` or `no`, a choice, an entry's address. Empty for `set` and `empty`. */
  value: string;
}
export interface ListOrder {
  field: string;
  /** Largest, latest or last in the alphabet first. */
  desc?: true;
}

/** The kinds of field a list can keep entries by, and order them by. */
export const FILTER_KINDS: readonly TypeFieldKind[] = ['text', 'number', 'date', 'yesno', 'choice', 'entries'];
export const ORDER_KINDS: readonly TypeFieldKind[] = ['text', 'number', 'date', 'choice'];

/** The comparisons a field of this kind offers. */
export function whereOpsFor(kind: TypeFieldKind): ListWhereOp[] {
  if (kind === 'number' || kind === 'date') return ['is', 'not', `from`, 'to', 'set', 'empty'];
  if (kind === 'yesno') return ['is', 'set', 'empty'];
  return ['is', 'not', 'set', 'empty'];
}

/** Conditions as written in a block, a template or a query, cleaned as far as they can be without the type: the shape and the lengths. */
export function cleanListWhere(input: unknown): ListWhere[] {
  const out: ListWhere[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw) || out.length >= MAX_LIST_WHERE) continue;
    const field = slugify(raw.field).replace(/-/g, '_').slice(0, 40);
    const op = LIST_WHERE_OPS.find((o) => o === raw.op);
    if (!field || !op) continue;
    out.push({ field, op, value: op === 'set' || op === 'empty' ? '' : str(raw.value, 120).trim() });
  }
  return out;
}

export function cleanListOrder(input: unknown): ListOrder | undefined {
  if (!isObject(input)) return undefined;
  const field = slugify(input.field).replace(/-/g, '_').slice(0, 40);
  return field ? { field, ...(input.desc === true ? { desc: true as const } : {}) } : undefined;
}

/** The value of a date condition that means the day the list is drawn (ADR 0109 d3, amended 2026-12-22). */
export const TODAY = 'today';
let drawnOn: string | null = null;
/**
 * The day "today" in a list's condition stands for: the site's day, set by
 * whatever draws the site (in the owner's time zone), else the day in UTC.
 */
export const listToday = (): string => drawnOn ?? new Date().toISOString().slice(0, 10);
/** Sets the day "today" stands for while the site is drawn; null goes back to the day in UTC. */
export const setListToday = (day: string | null): void => {
  drawnOn = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};
/** Whether a list's conditions name "today", so that it changes by itself when the day does. */
export const namesToday = (where: unknown): boolean => Array.isArray(where) && where.some((one) => isObject(one) && one.value === TODAY);

/** A condition that can be asked of this type: its field is one it has, of a kind a list keeps by, with a comparison and a value the kind takes. */
export function whereFor(type: ContentType, where: ListWhere[], today: string = listToday()): { field: TypeField; op: ListWhereOp; value: string | number }[] {
  const out: { field: TypeField; op: ListWhereOp; value: string | number }[] = [];
  for (const one of where) {
    const field = type.fields.find((f) => f.key === one.field);
    if (!field || !FILTER_KINDS.includes(field.kind) || !whereOpsFor(field.kind).includes(one.op)) continue;
    if (one.op === 'set' || one.op === 'empty') out.push({ field, op: one.op, value: '' });
    else if (field.kind === 'number') {
      const n = Number(one.value.replace(',', '.'));
      if (one.value && Number.isFinite(n)) out.push({ field, op: one.op, value: n });
    } else if (field.kind === 'date') {
      // "Today": the day the list is drawn, so "from today" keeps what is still to come.
      if (one.value === TODAY) out.push({ field, op: one.op, value: today });
      else if (/^\d{4}-\d{2}-\d{2}$/.test(one.value)) out.push({ field, op: one.op, value: one.value });
    } else if (field.kind === 'yesno') {
      if (one.value === 'yes' || one.value === 'no') out.push({ field, op: one.op, value: one.value });
    } else if (one.value) out.push({ field, op: one.op, value: field.kind === 'entries' ? slugify(one.value) : foldValue(one.value) });
  }
  return out;
}

/** The order that can be asked of this type: by one of its fields of a kind a list orders by. */
export function orderFor(type: ContentType, order: ListOrder | undefined): { field: TypeField; desc: boolean } | null {
  const field = order ? type.fields.find((f) => f.key === order.field) : undefined;
  return field && ORDER_KINDS.includes(field.kind) ? { field, desc: order?.desc === true } : null;
}

/**
 * An entry's values as the table of field values keeps them (ADR 0109 d3),
 * one row for each value: text and choices folded, a day as written, yes or
 * no as `yes` and `no`, a number as itself, each linked entry by its address.
 * Fields out of play and empty ones have no row; neither have pictures,
 * files, links and groups, which a list neither keeps nor orders by.
 */
export function fieldValueRows(type: ContentType, values: Record<string, unknown>): { field: string; text: string; num: number | null }[] {
  const out: { field: string; text: string; num: number | null }[] = [];
  for (const field of type.fields) {
    if (!FILTER_KINDS.includes(field.kind) || !fieldApplies(type, field, values)) continue;
    const value = values[field.key];
    if (isEmptyValue(field, value)) continue;
    if (field.kind === 'number') out.push({ field: field.key, text: '', num: value as number });
    else if (field.kind === 'yesno') out.push({ field: field.key, text: value ? 'yes' : 'no', num: null });
    else if (field.kind === 'entries') for (const slug of value as string[]) out.push({ field: field.key, text: slug, num: null });
    else if (field.kind === 'date') out.push({ field: field.key, text: value as string, num: null });
    else out.push({ field: field.key, text: foldValue(value as string).slice(0, 300), num: null });
  }
  return out;
}

/** What an entry holds in a field, as a list compares it: the rows' values. */
function comparable(type: ContentType, post: Post, field: TypeField): (string | number)[] {
  return fieldValueRows(type, post.mainFields ?? post.fields)
    .filter((row) => row.field === field.key)
    .map((row) => (row.num ?? row.text) as string | number);
}

function holds(values: (string | number)[], op: ListWhereOp, value: string | number): boolean {
  switch (op) {
    case 'set':
      return values.length > 0;
    case 'empty':
      return values.length === 0;
    case 'is':
      return values.includes(value);
    case 'not':
      return !values.includes(value);
    case `from`:
      return values.some((v) => v >= value);
    case 'to':
      return values.some((v) => v <= value);
  }
}

/**
 * Entries of a type, kept where every condition holds and ordered by a field
 * (ADR 0109 d3). `entries` come in the type's own order, which stays the
 * order among those that hold the same value; an entry without the value
 * comes after those that have it, whichever way the list runs. A condition
 * or an order the type cannot answer (its field gone, or of another kind) is
 * left out, so a list is never emptied by a field renamed.
 */
export function queryEntries(type: ContentType, entries: Post[], where: ListWhere[] = [], order?: ListOrder, today: string = listToday()): Post[] {
  const asked = whereFor(type, where, today);
  const kept = asked.length ? entries.filter((post) => asked.every((one) => holds(comparable(type, post, one.field), one.op, one.value))) : entries;
  const by = orderFor(type, order);
  if (!by) return kept;
  const keyed = kept.map((post, at) => ({ post, at, value: comparable(type, post, by.field)[0] }));
  keyed.sort((a, b) => {
    if (a.value === undefined || b.value === undefined) return a.value === b.value ? a.at - b.at : a.value === undefined ? 1 : -1;
    const diff = typeof a.value === 'number' && typeof b.value === 'number' ? a.value - b.value : String(a.value).localeCompare(String(b.value));
    return (by.desc ? -diff : diff) || a.at - b.at;
  });
  return keyed.map((one) => one.post);
}

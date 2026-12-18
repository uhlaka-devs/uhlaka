// SPDX-License-Identifier: MIT
/**
 * What every front end does the same way when it draws a `uhlaka.view/1`
 * screen (ADR 0031), so that a front end only draws: which fields, which rows
 * and in what order, which buttons for a row, what a button sends, and what
 * an action's answer asks of the screen.
 */
import type { Button, Condition, FieldRef, Literal, Tone, Value, View, ViewDocument } from './spec.ts';

export interface ShownField {
  key: string;
  /** The view's label, or none: the collection's own is used. */
  label?: string;
  display: 'text' | 'badge';
  tones: Record<string, Tone>;
}

/** How many of a collection's fields a list shows when the view names none. */
const DEFAULT_FIELDS = 6;

/** The fields a view shows: those it names, or the collection's first. */
export function shownFields(fields: FieldRef[] | undefined, declared: { key: string }[]): ShownField[] {
  const named = fields ?? declared.slice(0, DEFAULT_FIELDS).map((f) => f.key);
  return named.map((f) => (typeof f === 'string' ? { key: f, display: 'text', tones: {} } : { key: f.field, ...(f.label ? { label: f.label } : {}), display: f.display ?? 'text', tones: f.tones ?? {} }));
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** Where a view is drawn: on an order's page, the order's id. */
export interface ViewContext {
  order?: string;
}

/** A value with its references filled from a row and the place: unresolved (undefined) when there is nothing to read. */
export function resolveValue(value: Value, row: Record<string, unknown> | null, context: ViewContext = {}): unknown {
  if (value !== null && typeof value === 'object') {
    if ('$record' in value) return row ? (row[value.$record] ?? null) : undefined;
    if ('$order' in value) return context.order;
    return today();
  }
  return value;
}

/** A button's input, filled from the row it is on. */
export function resolveInput(input: Record<string, Value> | undefined, row: Record<string, unknown> | null, context: ViewContext = {}): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input ?? {}).map(([key, value]) => [key, resolveValue(value, row, context)]));
}

const compare = (a: unknown, b: unknown): number => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));

/** Whether a row meets every condition. */
export function matches(row: Record<string, unknown>, conditions: Condition[] | undefined, context: ViewContext = {}): boolean {
  return (conditions ?? []).every(({ field, op, value }) => {
    const have = row[field] ?? null;
    if (op === 'null') return have === null || have === '';
    if (op === 'not_null') return have !== null && have !== '';
    if (op === 'in' || op === 'not_in') return (value as Literal[]).some((v) => v === have) === (op === 'in');
    const want = resolveValue(value as Value, row, context);
    // A place not known here (no order open) keeps nothing, rather than everything.
    if (want === undefined) return false;
    const order = compare(have, want);
    return { eq: have === want, neq: have !== want, lt: order < 0, lte: order <= 0, gt: order > 0, gte: order >= 0 }[op];
  });
}

/** A list's rows: those its filter keeps, in its order. */
export function listRows<T extends Record<string, unknown>>(rows: T[], filter: Condition[] | undefined, sort: string | undefined, context: ViewContext = {}): T[] {
  const kept = rows.filter((row) => matches(row, filter, context));
  if (!sort) return kept;
  const [key, way] = sort.startsWith('-') ? [sort.slice(1), -1] : [sort, 1];
  return [...kept].sort((a, b) => way * compare(a[key], b[key]));
}

/** The buttons drawn for a row: those whose `when` it meets. */
export const buttonsFor = (buttons: Button[] | undefined, row: Record<string, unknown> | null): Button[] => (buttons ?? []).filter((b) => !b.when || (row !== null && matches(row, b.when)));

/** Every view in a screen, the tabs' too. */
export function allViews(views: readonly View[]): View[] {
  return views.flatMap((v) => (v.type === 'tabs' ? [v, ...allViews(v.views)] : [v]));
}

/** The screen that holds the view with this id, and the view. */
export function findView(docs: readonly ViewDocument[], id: string): { doc: ViewDocument; view: View } | null {
  for (const doc of docs) {
    const view = allViews([doc]).find((v) => v.id === id);
    if (view) return { doc, view };
  }
  return null;
}

/**
 * The actions an extension's reports run (ADR 0062 d8): its screens of the
 * kind `report`, which an editor opens as the owner does. A report inside tabs
 * is the owner's, with the rest of its tabs.
 */
export function reportsOf(manifest: { views: readonly ViewDocument[] }): string[] {
  return manifest.views.flatMap((v) => (v.type === 'report' ? [v.action] : []));
}

/**
 * What the screens let a person do to a collection's rows directly. The
 * program allows these writes, and no others, through the rows of the data
 * API; everything else an extension does goes through its actions.
 */
export function rowWrites(docs: readonly ViewDocument[], collection: string): { read: boolean; create: boolean; edit: boolean; delete: boolean } {
  const views = allViews(docs).filter((v) => 'collection' in v && v.collection === collection);
  const any = (test: (v: View) => boolean): boolean => views.some(test);
  const single = (v: View): boolean => v.type === 'form' && 'singleton' in v;
  return {
    read: views.length > 0,
    create: any((v) => ((v.type === 'list' || v.type === 'calendar') && v.create !== false) || single(v)),
    edit: any((v) => ((v.type === 'list' || v.type === 'calendar') && v.edit !== false) || single(v)),
    delete: any((v) => v.type === 'list' && v.delete !== false),
  };
}

/** What an action's answer asks of the screen. */
export type ActionResult = { kind: 'reveal'; text: string } | { kind: 'navigate'; view: string } | { kind: 'say'; text: string; open: string } | { kind: 'values'; value: unknown };

/** A page an answer offers to open: an `https://` address, nothing else. */
const openable = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
};

/**
 * An answer `{reveal}` is shown once (a key); `{view}` opens that view;
 * `{say}` is words shown to the owner, and with `{open}` a link to an
 * `https://` page they open themselves (ADR 0122, the e-Factura extension:
 * signing in at a tax authority); anything else is values.
 */
export function readActionResult(value: unknown): ActionResult {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const v = value as Record<string, unknown>;
    if (keys.length === 1 && typeof v.reveal === 'string') return { kind: 'reveal', text: v.reveal };
    if (keys.length === 1 && typeof v.view === 'string') return { kind: 'navigate', view: v.view };
    const said = typeof v.say === 'string' ? v.say.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    const open = openable(v.open);
    if ((said || open) && keys.every((k) => k === 'say' || k === 'open')) return { kind: 'say', text: said, open };
  }
  return { kind: 'values', value };
}

/** What a report's action answers (ADR 0062 d7), as it is drawn: what does not fit is left out. */
export interface ReportAnswer {
  totals: { label: string; value: number }[];
  chart: { labels: string[]; series: { label: string; values: number[] }[] } | null;
  lists: { title: string; rows: { label: string; value: number }[] }[];
}

const label = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : typeof v === 'number' ? String(v) : '');
const amount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const many = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const pairs = (v: unknown, max: number): { label: string; value: number }[] =>
  many(v, max).flatMap((x) => (x !== null && typeof x === 'object' ? [{ label: label((x as Record<string, unknown>).label), value: amount((x as Record<string, unknown>).value) }] : []));

/** A report's answer, read as `{ totals, chart, lists }`: at most 12 totals, 400 points in 6 series, 12 lists of 100 rows. */
export function readReport(value: unknown): ReportAnswer {
  const v = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const chart = v.chart !== null && typeof v.chart === 'object' ? (v.chart as Record<string, unknown>) : null;
  const labels = chart ? many(chart.labels, 400).map(label) : [];
  const series = chart
    ? many(chart.series, 6).flatMap((x) => (x !== null && typeof x === 'object' ? [{ label: label((x as Record<string, unknown>).label), values: labels.map((_, i) => amount(many((x as Record<string, unknown>).values, 400)[i])) }] : []))
    : [];
  return {
    totals: pairs(v.totals, 12),
    chart: labels.length && series.length ? { labels, series } : null,
    lists: many(v.lists, 12).flatMap((x) => (x !== null && typeof x === 'object' ? [{ title: label((x as Record<string, unknown>).title), rows: pairs((x as Record<string, unknown>).rows, 100) }] : [])),
  };
}

/** The day a date or a date and time is on, `YYYY-MM-DD`; '' when it is neither. */
export const dayOf = (value: unknown): string => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(value) ? value.slice(0, 10) : '');

/**
 * A month as a calendar draws it: its weeks, Monday first, each day
 * `YYYY-MM-DD` or '' outside the month, and the rows on each day, in order.
 */
export function monthOf<T extends Record<string, unknown>>(month: string, rows: T[], field: string, until?: string): { weeks: string[][]; on: Record<string, T[]> } {
  const [year, index] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, index - 1, 1)).getUTCDay() + 6) % 7;
  const cells = [...Array<string>(lead).fill(''), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push('');
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const on: Record<string, T[]> = {};
  for (const row of [...rows].sort((a, b) => compare(a[field], b[field]))) {
    const day = dayOf(row[field]);
    // Drawn on every day up to its `until` (ADR 0147 d4): a stay, from the day it arrives to the day it leaves, at most 62 days.
    const last = until ? dayOf(row[until]) : '';
    if (!last || last <= day) {
      if (day.startsWith(`${month}-`)) (on[day] ??= []).push(row);
      continue;
    }
    for (let at = day, n = 0; at && at <= last && n < 62; at = dayAfter(at), n++) if (at.startsWith(`${month}-`)) (on[at] ??= []).push(row);
  }
  return { weeks, on };
}

/** The day after `YYYY-MM-DD`; '' for anything else. */
const dayAfter = (day: string): string => {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? '' : new Date(at + 86_400_000).toISOString().slice(0, 10);
};

/** Whose calendar is shown (ADR 0147 d4): every value its `by` field takes in the rows, in order; '' (no one named) left out. */
export const calendarPeople = (rows: Record<string, unknown>[], by: string): string[] =>
  [...new Set(rows.map((r) => (typeof r[by] === 'string' ? (r[by] as string).trim() : '')).filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** The month before or after, `YYYY-MM`. */
export function nextMonth(month: string, by: number): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  const at = new Date(Date.UTC(year, index - 1 + by, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

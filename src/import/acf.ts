/**
 * The custom fields of Advanced Custom Fields read from a WordPress export
 * (ADR 0147): each field a type's entries were given there becomes one of the
 * type's fields here, and each entry keeps its values.
 *
 * ACF keeps a value in the post's meta under the field's name (`client`), and
 * beside it, under `_client`, the field's key (`field_5f1a…`): that pair is
 * how its fields are told from any other plugin's meta. The field itself (its
 * label, its kind, a choice's options) is an item of the kind `acf-field`,
 * which the export carries when ACF lets it; when it does not, the field is
 * read from its values, its label from its name.
 *
 * Like the rest of the plan, this touches no database and no network.
 */
import {
  type ContentType,
  GROUP_FIELD_KINDS,
  isDate,
  MAX_CHOICES,
  MAX_GROUP_FIELDS,
  MAX_GROUP_ITEMS,
  MAX_LINKED,
  MAX_TYPE_FIELDS,
  slugify,
  TEXT_LIMITS,
  type TypeField,
  type TypeFieldKind,
} from '../core/index.ts';
import { decodeHtml, parseHtml, plainText } from './html.ts';
import { type PhpValue, phpGet, phpList, unserialize } from './php.ts';

/** An item as `wxr.ts` reads it, with what the fields need. */
export interface AcfItem {
  id: string;
  type: string;
  title: string;
  /** For an `acf-field`: its key (`field_…`). */
  name: string;
  parent: string;
  order: number;
  /** For an `acf-field`: its name, the meta key its values are kept under. */
  excerpt: string;
  /** For an `acf-field`: its settings, as PHP's `serialize()` wrote them. */
  content: string;
  meta: Map<string, string>;
}

/** A field as ACF defined it, or as its values say it was. */
interface Def {
  key: string;
  name: string;
  label: string;
  /** ACF's kind: `text`, `image`, `repeater`… */
  type: string;
  /** A choice's options: what is stored, and what is shown. */
  choices: [string, string][];
  multiple: boolean;
  /** A repeater's or a group's own fields. */
  sub: Def[];
}

/** What ACF holds that is not a value: a tab, an accordion, a message. */
const SILENT = new Set(['tab', 'accordion', 'message']);
/** What has no field here; named for the owner. */
const LEFT_OUT: Record<string, string> = {
  flexible_content: 'flexible content',
  clone: 'a clone of other fields',
  google_map: 'a map',
  user: 'a person of the old site',
  taxonomy: 'terms of a taxonomy',
  password: 'a password',
};

const isFieldKey = (value: string | undefined): boolean => /^field_[0-9a-z]+$/i.test(value ?? '');
const keyFor = (name: string): string => slugify(name).replace(/-/g, '_').slice(0, 40);
const labelFor = (name: string): string => name.replace(/[-_]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
const choice = (value: string): string => value.slice(0, 60).replace(/\s+/g, ' ').trim();
const isImage = (src: string): boolean => /\.(jpe?g|png|gif|webp|avif)$/i.test(src.split('?')[0] ?? '');
const esc = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const numeric = (value: string): boolean => /^-?\d+(\.\d+)?$/.test(value.trim());
/** A value that is a PHP array: a checkbox's choices, a gallery's pictures, a link. */
const arrayOf = (value: string): PhpValue => (value.startsWith('a:') ? unserialize(value) : null);

/** The fields ACF defined, by key, from the `acf-field` items of the export. */
function readDefs(items: AcfItem[]): Map<string, Def> {
  const fields = items.filter((i) => i.type === 'acf-field');
  const byId = new Map(fields.map((i) => [i.id, i]));
  const defs = new Map<string, Def>();
  const made = new Map<string, Def>();
  for (const item of fields) {
    const settings = unserialize(item.content);
    const choices = phpGet(settings, 'choices');
    const def: Def = {
      key: item.name,
      name: decodeHtml(plainText(parseHtml(item.excerpt))) || item.name,
      label: decodeHtml(item.title).trim() || labelFor(item.excerpt),
      type: String(phpGet(settings, 'type') ?? 'text'),
      choices: choices instanceof Map ? [...choices].map(([k, v]) => [k, decodeHtml(String(v ?? k))]) : [],
      multiple: String(phpGet(settings, 'multiple') ?? '') === '1' || phpGet(settings, 'multiple') === true,
      sub: [],
    };
    made.set(item.id, def);
    if (isFieldKey(def.key)) defs.set(def.key, def);
  }
  for (const item of [...fields].sort((a, b) => a.order - b.order)) {
    const parent = byId.has(item.parent) ? made.get(item.parent) : undefined;
    if (parent) parent.sub.push(made.get(item.id) as Def);
  }
  return defs;
}

/** A field read from its values, for an export that does not carry ACF's own items. */
function guess(name: string, values: string[], attachment: (id: string) => { src: string } | null, sub: Def[], target: (id: string) => Target | null = () => null): Def {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  const def: Def = { key: '', name, label: labelFor(name), type: 'text', choices: [], multiple: false, sub };
  if (sub.length) return { ...def, type: 'repeater' };
  if (!filled.length) return def;
  const all = (test: (v: string) => boolean): boolean => filled.every(test);
  if (all((v) => phpList(arrayOf(v)).length > 0 && phpList(arrayOf(v)).every((id) => attachment(String(id)) !== null))) return { ...def, type: 'gallery' };
  if (all((v) => phpList(arrayOf(v)).length > 0 && phpList(arrayOf(v)).every((id) => /^\d+$/.test(String(id)) && target(String(id))?.type !== undefined))) return { ...def, type: 'relationship' };
  if (all((v) => typeof phpGet(arrayOf(v), 'url') === 'string')) return { ...def, type: 'link' };
  if (all((v) => arrayOf(v) instanceof Map)) return { ...def, type: 'checkbox' };
  if (all((v) => /^\d+$/.test(v) && attachment(v) !== null)) return { ...def, type: all((v) => isImage(attachment(v)?.src ?? '')) ? 'image' : 'file' };
  if (all((v) => /^\d{8}$/.test(v) && isDate(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`))) return { ...def, type: 'date_picker' };
  if (all((v) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v))) return { ...def, type: 'date_time_picker' };
  if (all((v) => v === '0' || v === '1')) return { ...def, type: 'true_false' };
  if (all(numeric)) return { ...def, type: 'number' };
  if (all((v) => /^https?:\/\/\S+$/.test(v))) return { ...def, type: 'url' };
  if (filled.some((v) => /<\/?(p|br|strong|em|a|ul|li)\b/i.test(v))) return { ...def, type: 'wysiwyg' };
  if (filled.some((v) => v.includes('\n') || v.length > TEXT_LIMITS.text)) return { ...def, type: 'textarea' };
  return def;
}

/** Text written in ACF's editor, as lines of plain text. */
const wysiwygText = (html: string): string =>
  html
    .replace(/<\/(p|h[1-6]|li|div|blockquote)>|<br\s*\/?>/gi, '\n')
    .split('\n')
    .map((line) => plainText(parseHtml(line)))
    .filter(Boolean)
    .join('\n');

/** What an old post's number became here: its address, its title, and the type and address name when it is an entry. */
export interface Target {
  path: string;
  title: string;
  type?: string;
  slug?: string;
}

export interface AcfInput {
  /** Every item of the file: the fields' definitions are among them. */
  items: AcfItem[];
  /** Each type the import fills, with the items that become its entries and the fields it has already. */
  types: { type: ContentType; items: AcfItem[]; have: TypeField[] }[];
  /** An attachment, by its number. */
  attachment: (id: string) => { src: string; alt: string; title: string } | null;
  /** A picture's address as the import keeps it (and copies it). */
  image: (src: string) => string;
  /** An address as it is here. */
  link: (href: string) => string;
  /** What an old post's number became here. */
  target: (id: string) => Target | null;
}

export interface AcfPlan {
  /** The fields to add to each type, by its id. */
  fields: Map<string, TypeField[]>;
  /** Each entry's values, by the item it comes from. */
  values: Map<AcfItem, Record<string, unknown>>;
  /** A translation's words for its type's text fields, where they differ from the main entry's (ADR 0054). */
  words: (type: string, main: AcfItem, translated: AcfItem) => Record<string, string>;
  /** Whether the file holds any field of ACF at all. */
  any: boolean;
  notes: string[];
}

/** Reads ACF's fields and values for the types the import fills (ADR 0147). */
export function planAcf(input: AcfInput): AcfPlan {
  const defs = readDefs(input.items);
  const notes: string[] = [];
  const fields = new Map<string, TypeField[]>();
  const values = new Map<AcfItem, Record<string, unknown>>();
  /** For each type, each field here with the ACF field it reads. */
  const read = new Map<string, { field: TypeField; def: Def }[]>();
  const lost = new Map<string, Set<string>>();
  const loses = (what: string, label: string): void => {
    if (!lost.has(what)) lost.set(what, new Set());
    lost.get(what)?.add(label);
  };
  const cut: string[] = [];
  const timed = new Set<string>();
  const many = new Set<string>();
  const any = defs.size > 0 || input.items.some((item) => [...item.meta].some(([key, value]) => key.startsWith('_') && isFieldKey(value)));

  for (const { type, items, have } of input.types) {
    // The fields this type's entries hold: by name, top level only (a repeater's rows are its own).
    const names = new Map<string, string>();
    for (const item of items) {
      for (const [key, value] of item.meta) {
        if (!key.startsWith('_') || !isFieldKey(value)) continue;
        const name = key.slice(1);
        if (!names.has(name)) names.set(name, value);
      }
    }
    const rows = (name: string): boolean => items.some((item) => numeric(item.meta.get(name) ?? '') && [...item.meta.keys()].some((k) => k.startsWith(`${name}_0_`)));
    const repeaters = [...names.keys()].filter((name) => defs.get(names.get(name) ?? '')?.type === 'repeater' || (!defs.has(names.get(name) ?? '') && rows(name)));
    const groups = [...names.keys()].filter((name) => defs.get(names.get(name) ?? '')?.type === 'group');
    const tops: Def[] = [];
    for (const [name, key] of names) {
      // A repeater's or a group's own fields are kept as `<name>_<row>_<field>` and `<name>_<field>`.
      if (repeaters.some((r) => r !== name && new RegExp(`^${esc(r)}_\\d+_`).test(name))) continue;
      if (groups.some((g) => g !== name && name.startsWith(`${g}_`))) continue;
      const def = defs.get(key);
      if (def) {
        tops.push({ ...def, name });
        continue;
      }
      const sub = repeaters.includes(name)
        ? [...new Set(items.flatMap((item) => [...item.meta.keys()].map((k) => new RegExp(`^${esc(name)}_\\d+_(.+)$`).exec(k)?.[1] ?? '').filter((s) => s && !s.startsWith('_'))))].map((s) =>
            guess(s, items.flatMap((item) => [...item.meta].filter(([k]) => new RegExp(`^${esc(name)}_\\d+_${esc(s)}$`).test(k)).map(([, v]) => v)), input.attachment, []),
          )
        : [];
      tops.push(guess(name, items.map((item) => item.meta.get(name) ?? ''), input.attachment, sub, input.target));
    }
    // A group's fields stand beside the others, each named after the group.
    const flat = tops.flatMap((def) => (def.type === 'group' ? def.sub.map((s) => ({ ...s, name: `${def.name}_${s.name}`, label: `${def.label}: ${s.label}` })) : [def]));

    const taken = new Set(have.map((f) => f.key));
    const added: TypeField[] = [];
    const pairs: { field: TypeField; def: Def }[] = [];
    for (const def of flat) {
      if (SILENT.has(def.type)) continue;
      const made = fieldOf(def, input, items, loses);
      if (!made) continue;
      // A field the type has already, by its key or its label and of the same kind, takes the value.
      const same = have.find((f) => (f.key === made.key || f.label.toLowerCase() === made.label.toLowerCase()) && f.kind === made.kind);
      if (same) {
        pairs.push({ field: same, def });
        continue;
      }
      if (have.length + added.length >= MAX_TYPE_FIELDS) {
        cut.push(`${def.label} (${type.name})`);
        continue;
      }
      let key = made.key;
      for (let n = 2; taken.has(key); n++) key = `${made.key.slice(0, 37)}_${n}`;
      taken.add(key);
      const field = { ...made, key };
      added.push(field);
      pairs.push({ field, def });
    }
    if (added.length) fields.set(type.id, added);
    read.set(type.id, pairs);
  }

  const valueOf = (field: TypeField, def: Def, item: AcfItem, name: string): unknown => {
    const raw = item.meta.get(name) ?? '';
    if (field.kind === 'group') {
      const count = Math.min(MAX_GROUP_ITEMS, Math.max(0, Math.trunc(Number(raw)) || 0));
      // A gallery field: one picture for each item.
      if (def.type === 'gallery') return phpList(arrayOf(raw)).slice(0, MAX_GROUP_ITEMS).flatMap((id) => {
        const found = input.attachment(String(id));
        return found ? [{ picture: { src: input.image(found.src), alt: found.alt } }] : [];
      });
      if (Number(raw) > MAX_GROUP_ITEMS) cut.push(`${def.label}: ${MAX_GROUP_ITEMS} of ${Math.trunc(Number(raw))} rows`);
      return Array.from({ length: count }, (_, row) =>
        Object.fromEntries((field.fields ?? []).map((inner) => {
          const innerDef = def.sub.find((s) => (keyFor(s.name) || 'field') === inner.key);
          return [inner.key, innerDef ? valueOf(inner, innerDef, item, `${name}_${row}_${innerDef.name}`) : null];
        })),
      );
    }
    return convert(field, def, raw, input, () => {
      many.add(def.label);
    });
  };

  for (const { type, items } of input.types) {
    const pairs = read.get(type.id) ?? [];
    if (!pairs.length) continue;
    for (const item of items) {
      const own: Record<string, unknown> = {};
      for (const { field, def } of pairs) {
        if (!item.meta.has(def.name)) continue;
        own[field.key] = valueOf(field, def, item, def.name);
        if (def.type === 'date_time_picker' && /\d{2}:\d{2}/.test(item.meta.get(def.name) ?? '')) timed.add(def.label);
      }
      values.set(item, own);
    }
  }

  const words = (typeId: string, main: AcfItem, translated: AcfItem): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const { field, def } of read.get(typeId) ?? []) {
      if (field.kind !== 'text' && field.kind !== 'longtext') continue;
      const mine = convert(field, def, translated.meta.get(def.name) ?? '', input, () => {});
      const theirs = convert(field, def, main.meta.get(def.name) ?? '', input, () => {});
      if (typeof mine === 'string' && mine && mine !== theirs) out[field.key] = mine;
    }
    return out;
  };

  const all = [...input.types].map(({ type }) => [type, fields.get(type.id) ?? []] as const).filter(([, list]) => list.length);
  if (all.length) notes.push(`Fields of Advanced Custom Fields came as the type's own fields: ${all.map(([type, list]) => `${type.name} (${list.map((f) => f.label).join(', ')})`).join('; ')}.`);
  for (const [what, labels] of lost) notes.push(`Fields of Advanced Custom Fields that have no field here were left out (${what}): ${[...labels].slice(0, 8).join(', ')}.`);
  if (cut.length) notes.push(`More than a type here holds (${MAX_TYPE_FIELDS} fields, ${MAX_GROUP_ITEMS} rows in a list, ${MAX_GROUP_FIELDS} fields in a row) was left out: ${cut.slice(0, 8).join(', ')}.`);
  if (timed.size) notes.push(`A date field here holds the day, not the hour, so the hours were left out: ${[...timed].join(', ')}.`);
  if (many.size) notes.push(`These fields held several entries, more than ${MAX_LINKED}, or entries that did not come; only those that came are linked: ${[...many].join(', ')}.`);
  return { fields, values, words, any, notes };
}

/** The field here for a field of ACF; null, and named, when it has none. */
function fieldOf(def: Def, input: AcfInput, items: AcfItem[], loses: (what: string, label: string) => void): TypeField | null {
  const base = { key: keyFor(def.name) || 'field', label: def.label.slice(0, 60) || labelFor(def.name) };
  const kind = (k: TypeFieldKind): TypeField => ({ ...base, kind: k });
  switch (def.type) {
    case 'text':
    case 'email':
    case 'color_picker':
    case 'time_picker':
      return kind('text');
    case 'textarea':
    case 'wysiwyg':
      return kind('longtext');
    case 'number':
    case 'range':
      return kind('number');
    case 'date_picker':
    case 'date_time_picker':
      return kind('date');
    case 'true_false':
      return kind('yesno');
    case 'image':
      return kind('image');
    case 'file':
      return kind('file');
    case 'url':
    case 'link':
    case 'oembed':
    case 'page_link':
      return kind('link');
    case 'select':
    case 'radio':
    case 'button_group': {
      const options = [...new Set(def.choices.map(([, label]) => choice(label)).filter(Boolean))];
      if (def.multiple || !options.length || options.length > MAX_CHOICES) return kind('text');
      return { ...kind('choice'), options };
    }
    case 'checkbox':
      return kind('text');
    case 'gallery':
      return { ...kind('group'), fields: [{ key: 'picture', label: 'Picture', kind: 'image' }] };
    case 'post_object':
    case 'relationship': {
      // Entries of one type brought here: a link to them; anything else has no field.
      const types = new Set<string>();
      for (const item of items) for (const id of idsOf(item.meta.get(def.name) ?? '')) {
        const found = input.target(id);
        types.add(found?.type ?? '');
      }
      types.delete('');
      if (types.size !== 1) {
        loses('links to pages or entries of several kinds, or of none brought', def.label);
        return null;
      }
      const to = [...types][0] as string;
      return { ...kind('entries'), to, ...(def.type === 'relationship' || def.multiple ? { many: true as const } : {}) };
    }
    case 'repeater': {
      const inner: TypeField[] = [];
      for (const sub of def.sub) {
        if (SILENT.has(sub.type)) continue;
        // Named with its list, if it is left out ("Team: Projects").
        const named = fieldOf({ ...sub, label: `${def.label}: ${sub.label}` }, input, [], loses);
        const made = named && { ...named, label: sub.label.slice(0, 60) || named.label };
        if (!made || !(GROUP_FIELD_KINDS as readonly string[]).includes(made.kind)) {
          if (made) loses('a list inside a list, or links to entries inside a list', `${def.label}: ${sub.label}`);
          continue;
        }
        if (inner.length >= MAX_GROUP_FIELDS || inner.some((f) => f.key === made.key)) continue;
        inner.push(made);
      }
      if (!inner.length) {
        loses('a list without fields that can come', def.label);
        return null;
      }
      return { ...kind('group'), fields: inner };
    }
    default:
      loses(LEFT_OUT[def.type] ?? def.type, def.label);
      return null;
  }
}

/** The numbers of the posts a field links to: one, or a PHP array of them. */
function idsOf(raw: string): string[] {
  const value = raw.trim();
  if (/^\d+$/.test(value)) return [value];
  return phpList(arrayOf(value)).map(String).filter((id) => /^\d+$/.test(id));
}

/** A value as ACF kept it, as the field here keeps it. */
function convert(field: TypeField, def: Def, raw: string, input: AcfInput, tooMany: () => void): unknown {
  const value = raw.trim();
  const label = (stored: string): string => choice(def.choices.find(([k]) => k === stored)?.[1] ?? stored);
  switch (field.kind) {
    case 'text': {
      const list = phpList(arrayOf(value));
      if (list.length) return list.map((v) => label(String(v))).join(', ').slice(0, TEXT_LIMITS.text);
      return decodeHtml(def.choices.length ? label(value) : value).replace(/\s*\n\s*/g, ' ').slice(0, TEXT_LIMITS.text);
    }
    case 'longtext':
      return (def.type === 'wysiwyg' || /<\/?(p|br)\b/i.test(value) ? wysiwygText(value) : decodeHtml(value)).slice(0, TEXT_LIMITS.longtext);
    case 'number':
      return numeric(value) ? Number(value) : null;
    case 'date': {
      const day = /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value.slice(0, 10);
      return isDate(day) ? day : '';
    }
    case 'yesno':
      return value === '1' ? true : value === '0' ? false : null;
    case 'choice':
      return value ? label(value) : '';
    case 'image': {
      const found = /^\d+$/.test(value) ? input.attachment(value) : null;
      return found ? { src: input.image(found.src), alt: found.alt } : null;
    }
    case 'file': {
      const found = /^\d+$/.test(value) ? input.attachment(value) : null;
      return found ? { src: found.src, label: found.title.slice(0, 200) } : null;
    }
    case 'link': {
      const array = arrayOf(value);
      if (array instanceof Map) {
        const href = String(phpGet(array, 'url') ?? '').trim();
        return href ? { label: decodeHtml(String(phpGet(array, 'title') ?? '')).trim().slice(0, 80) || shortOf(href), href: input.link(href) } : null;
      }
      // A page link keeps the page's number.
      if (/^\d+$/.test(value)) {
        const found = input.target(value);
        return found ? { label: found.title.slice(0, 80), href: found.path } : null;
      }
      return /^https?:\/\//i.test(value) ? { label: shortOf(value), href: input.link(value) } : null;
    }
    case 'entries': {
      const ids = idsOf(value);
      const slugs = ids.map((id) => input.target(id)).filter((t) => t?.type === field.to && !!t?.slug).map((t) => t?.slug as string);
      const max = field.many ? MAX_LINKED : 1;
      if (slugs.length < ids.length || slugs.length > max) tooMany();
      return slugs.slice(0, max);
    }
    default:
      return null;
  }
}

/** An address as words for a link that has none: its host and path. */
const shortOf = (href: string): string => href.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').slice(0, 80);

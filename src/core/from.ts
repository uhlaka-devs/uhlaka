/**
 * An entry's fields inside ordinary blocks (ADR 0107 d7). On a type's own
 * page, and in a section shown in an entry, a field of a block may be filled
 * from the entry: a hero's title from the entry's title, its picture from a
 * picture field, a button's address from a link field, a text from a text
 * field. On every page a field may be filled from the site's own values (its
 * name, phone, e-mail, address), so a footer or a contact band changes in one
 * place.
 *
 * It is kept beside the block's content, by the field's name, as a name and
 * never a formula: `{ title: 'field:title', image: 'field:photo', phone:
 * 'site:phone' }`. The content keeps what was written, which shows where
 * nothing fills it (in the editor of an ordinary page, say). An empty value
 * leaves the block's part out, as an empty picture does.
 */
import type { Block, BlockType, Field, ImageValue, LinkValue } from './blocks.ts';
import type { Post } from './post.ts';
import type { RichText } from './richtext.ts';
import type { Business } from './seo.ts';
import type { ContentType, TypeField } from './types.ts';
import { isObject } from './util.ts';

/** What the site gives every page. */
export const SITE_VALUES = ['name', 'phone', 'email', 'address'] as const;
export type SiteValue = (typeof SITE_VALUES)[number];
/** What every entry has, beside its type's fields. */
export const ENTRY_VALUES = ['title', 'excerpt', 'date', 'cover'] as const;

/** The kinds of a block's field that may be filled: words, rich text, a picture, a link's address. */
export const FILLABLE = ['text', 'richtext', 'image', 'link'] as const;
type Fillable = (typeof FILLABLE)[number];

/** A block's fields filled from elsewhere, by the field's name: `field:<key>` or `site:<value>`. */
export type From = Record<string, string>;

const SOURCE = /^(field:[a-z][a-z0-9_-]{0,59}|site:(name|phone|email|address))$/;

/** Which of a block's fields may be filled, by name, with their kind: never code. */
export function fillableFields(fields: Record<string, Field>): Record<string, Fillable> {
  const out: Record<string, Fillable> = {};
  for (const [name, field] of Object.entries(fields)) {
    if (field.kind === 'text' && field.code) continue;
    if ((FILLABLE as readonly string[]).includes(field.kind)) out[name] = field.kind as Fillable;
  }
  return out;
}

/** A block's `from`, cleaned against its fields; null when it fills nothing. */
export function normalizeFrom(raw: unknown, fields: Record<string, Field>): From | null {
  if (!isObject(raw)) return null;
  const fill = fillableFields(fields);
  const out: From = {};
  for (const [name, source] of Object.entries(raw)) {
    const kind = fill[name];
    if (!kind || typeof source !== 'string' || !SOURCE.test(source)) continue;
    // A picture comes only from a picture; a site's value is never one.
    if (kind === 'image' && source.startsWith('site:')) continue;
    out[name] = source;
  }
  return Object.keys(out).length ? out : null;
}

/** The kinds of an entry's field that fit a block's field of this kind (ADR 0107 d7: only a picture field for a picture). */
export const FITS: Record<Fillable, readonly string[]> = {
  text: ['text', 'longtext', 'number', 'date', 'choice'],
  richtext: ['text', 'longtext'],
  image: ['image'],
  link: ['link', 'file'],
};

/** What an entry offers a block's field of this kind: its own values, then its type's fields that fit. */
export function entryChoices(kind: Fillable, types: ContentType[]): { source: string; label: string; type?: string }[] {
  const own: Record<Fillable, string[]> = { text: ['title', 'excerpt', 'date'], richtext: ['title', 'excerpt'], image: ['cover'], link: [] };
  const out: { source: string; label: string; type?: string }[] = own[kind].map((key) => ({ source: `field:${key}`, label: key }));
  for (const type of types) for (const field of type.fields ?? []) if (FITS[kind].includes(field.kind) && !(ENTRY_VALUES as readonly string[]).includes(field.key)) out.push({ source: `field:${field.key}`, label: field.label, type: type.id });
  return out;
}

/** What the site offers a block's field of this kind. */
export const siteChoices = (kind: Fillable): SiteValue[] => (kind === 'image' ? [] : kind === 'link' ? ['phone', 'email'] : [...SITE_VALUES]);

/** The site's own values, as a block is filled from them. */
export function siteValues(site: { name: string; business?: Business }): Record<SiteValue, string> {
  const b = site.business ?? {};
  const address = [b.street, [b.postalCode, b.city].filter(Boolean).join(' '), b.region].filter(Boolean).join(', ');
  return { name: site.name ?? '', phone: b.phone ?? '', email: b.email ?? '', address };
}

const paragraphs = (text: string): RichText => text.split(/\n\s*\n|\n/).map((line) => line.trim()).filter(Boolean).map((line) => ({ type: 'paragraph', children: [{ text: line }] }) as RichText[number]);

/**
 * A block with its filled fields given their values: from the entry it is
 * drawn for, when there is one, and from the site. A field filled from an
 * entry where there is none, or from a value that is empty, is empty.
 */
export function filledBlock(block: Block, at: { entry?: { post: Post; type: ContentType } | null; site: { name: string; business?: Business } }, fields: Record<string, Field>): Block {
  if (!block.from) return block;
  const fill = fillableFields(fields);
  const content = { ...block.content };
  const site = siteValues(at.site);
  for (const [name, source] of Object.entries(block.from)) {
    const kind = fill[name];
    if (!kind) continue;
    let value: unknown = '';
    let typeField: TypeField | undefined;
    if (source.startsWith('site:')) {
      value = site[source.slice(5) as SiteValue] ?? '';
    } else if (at.entry) {
      const key = source.slice(6);
      const post = at.entry.post;
      typeField = (at.entry.type.fields ?? []).find((f) => f.key === key);
      value = key === 'title' ? post.title : key === 'excerpt' ? post.excerpt || post.description : key === 'date' ? post.date : key === 'cover' ? post.cover : post.fields?.[key];
    }
    content[name] = valueFor(kind, value, source, typeField, content[name]);
  }
  return { ...block, content };
}

function valueFor(kind: Fillable, value: unknown, source: string, field: TypeField | undefined, written: unknown): unknown {
  const words = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  switch (kind) {
    case 'text':
      return words.replace(/\s*\n\s*/g, ' ').trim();
    case 'richtext':
      return paragraphs(words);
    case 'image':
      return isObject(value) && typeof value.src === 'string' && value.src ? ({ src: value.src, alt: typeof value.alt === 'string' ? value.alt : '' } satisfies ImageValue) : null;
    case 'link': {
      const label = isObject(written) && typeof written.label === 'string' ? written.label : '';
      let href = '';
      if (source === 'site:email' && words) href = `mailto:${words}`;
      else if (source === 'site:phone' && words) href = `tel:${words.replace(/[^\d+]/g, '')}`;
      else if (field?.kind === 'link' && isObject(value) && typeof value.href === 'string') href = value.href;
      else if (field?.kind === 'file' && isObject(value) && typeof value.src === 'string') href = value.src;
      // No address: no link, so the button is left out.
      return href ? ({ label: label || (isObject(value) && typeof value.label === 'string' ? value.label : '') || words, href } satisfies LinkValue) : null;
    }
  }
}

/** Whether a block of this type has a field that may be filled. */
export const canFill = (type: BlockType, fields: Record<string, Field>): boolean => type !== 'code' && Object.keys(fillableFields(fields)).length > 0;

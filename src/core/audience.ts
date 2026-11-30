/**
 * Who sees a page, an entry or a whole content type (ADR 0064 d3, d4):
 * everyone, visitors signed in, or members of chosen levels. A level is named
 * by the owner ("Member", "Premium") and known by its id.
 */
import { isObject, slugify, str } from './util.ts';

export interface Level {
  id: string;
  name: string;
}

/**
 * Only for those signed in, for members of one of the levels, or for those
 * an extension lets in (ADR 0089 d7: "those enrolled in this course"), asked
 * of it for each visitor and entry. Everyone sees what has none.
 */
export type Audience = { who: 'signed' } | { who: 'members'; levels: string[] } | { who: 'extension'; extension: string; entry?: string };

/** An extension's name, as an audience names it. */
const EXTENSION_NAME = /^[a-z][a-z0-9-]{1,39}$/;
/** An entry, as the runtime asks an extension about it: `<type>/<entry>`. */
const ENTRY_KEY = /^[a-z0-9-]{1,60}\/[a-z0-9-]{1,200}$/;

/** What has an audience: pages by the address of their main language, entries by `type/entry`, types by their id. */
export interface Audiences {
  pages: Record<string, Audience>;
  entries: Record<string, Audience>;
  types: Record<string, Audience>;
}

export const NO_AUDIENCES: Audiences = { pages: {}, entries: {}, types: {} };

/** As many levels as a site needs, and a name a person reads. */
export const LEVELS_MAX = 20;

export function normalizeLevels(input: unknown): Level[] {
  const seen = new Set<string>();
  const out: Level[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw)) continue;
    const name = str(raw.name, 60).replace(/\s+/g, ' ').trim();
    const id = slugify(typeof raw.id === 'string' && raw.id ? raw.id : name).slice(0, 40);
    if (!name || !id || seen.has(id) || out.length >= LEVELS_MAX) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

/** An audience from untrusted input; null is everyone. Members of no level are nobody, so that is not one. */
export function normalizeAudience(input: unknown): Audience | null {
  if (!isObject(input)) return null;
  if (input.who === 'signed') return { who: 'signed' };
  if (input.who === 'extension') return typeof input.extension === 'string' && EXTENSION_NAME.test(input.extension) ? { who: 'extension', extension: input.extension } : null;
  if (input.who !== 'members') return null;
  const levels = [...new Set((Array.isArray(input.levels) ? input.levels : []).map((l) => slugify(l).slice(0, 40)).filter(Boolean))].slice(0, LEVELS_MAX);
  return levels.length ? { who: 'members', levels } : null;
}

export function normalizeAudiences(input: unknown): Audiences {
  const raw = isObject(input) ? input : {};
  const part = (value: unknown): Record<string, Audience> => {
    const out: Record<string, Audience> = {};
    if (!isObject(value)) return out;
    for (const [key, one] of Object.entries(value)) {
      const audience = normalizeAudience(one);
      if (audience && key.length <= 300) out[key] = audience;
    }
    return out;
  };
  return { pages: part(raw.pages), entries: part(raw.entries), types: part(raw.types) };
}

/**
 * Whether a visitor holding these levels (null: not signed in) may see what
 * has this audience. What an extension decides is not known here: such a
 * page is closed until the extension is asked.
 */
export const mayView = (audience: Audience | null, levels: string[] | null): boolean =>
  audience === null || (levels !== null && (audience.who === 'signed' || (audience.who === 'members' && audience.levels.some((l) => levels.includes(l)))));

/** How a built page carries its audience for the runtime: `signed`, `members:` and the levels, or `extension:` with its name and the entry it is asked about. */
export const audienceWord = (audience: Audience): string =>
  audience.who === 'signed' ? 'signed' : audience.who === 'members' ? `members:${audience.levels.join(' ')}` : `extension:${audience.extension}${audience.entry ? ` ${audience.entry}` : ''}`;

export function audienceFromWord(word: string): Audience | null {
  if (word === 'signed') return { who: 'signed' };
  if (word.startsWith('extension:')) {
    const [name = '', entry = ''] = word.slice(10).split(' ');
    const found = normalizeAudience({ who: 'extension', extension: name });
    return found?.who === 'extension' && ENTRY_KEY.test(entry) ? { ...found, entry } : found;
  }
  return word.startsWith('members:') ? normalizeAudience({ who: 'members', levels: word.slice(8).split(' ') }) : null;
}

/**
 * Where a page shows the visitor signed in a part an extension fills (ADR
 * 0089 d5): a mark the runtime replaces, never seen by anyone else. `what`
 * is `part:<id>` (a part of the entry) or `block:<name>` (a block); `entry`
 * is `<type>/<entry>`, or empty on a page that is not an entry's.
 */
export const visitorMark = (extension: string, what: string, entry = ''): string => `<!--uhlaka:visitor ${extension}/${what} ${entry || '-'}-->`;
export const VISITOR_MARKS = /<!--uhlaka:visitor [a-z][a-z0-9-]{1,39}\/(?:part|block):[a-z][a-z0-9_-]{0,39} (?:-|[a-z0-9-]{1,60}\/[a-z0-9-]{1,200})-->/g;

export function visitorMarkOf(mark: string): { extension: string; what: string; entry: string } | null {
  const found = /^<!--uhlaka:visitor ([a-z][a-z0-9-]{1,39})\/((?:part|block):[a-z][a-z0-9_-]{0,39}) (-|[a-z0-9-]{1,60}\/[a-z0-9-]{1,200})-->$/.exec(mark);
  return found ? { extension: found[1] as string, what: found[2] as string, entry: found[3] === '-' ? '' : (found[3] as string) } : null;
}

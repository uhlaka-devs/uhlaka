/**
 * Ready-made sites (ADR 0123): a whole site for one kind of business, ready
 * to be made one's own. Each is a content file (ADR 0057) with a `ready`
 * part that says what it is, what it needs, and its words in other languages.
 *
 * Its words are written in English in the file; `ready.words` gives each
 * other language as English → that language. A site in a language the file
 * has gets them in it; in any other, English (David, 2026-12-11). The words
 * travel with the file, so a ready-made site an extension brings carries its
 * own languages, as the program's do.
 */
import { isObject, slugify, str } from './util.ts';

export interface ReadySiteHead {
  /** Its name in the program or in its extension: `restaurant`. */
  id: string;
  name: string;
  /** One sentence of what it has. */
  line: string;
  /** The media name, in the file, of the picture its card shows. */
  picture: string;
  /** The extensions it is better with, by name (`bookings`): offered, never turned on alone (q6). */
  needs: string[];
  /** Its words in each other language: English → that language. */
  words: Record<string, Record<string, string>>;
}

/** What a ready-made site may hold (ADR 0123 p3): six an extension, 8 MB in all, a picture at most 400 KB a site. */
export const READY_SITE_LIMITS = { perExtension: 6, extensionBytes: 8 * 1024 * 1024, siteBytes: 1024 * 1024, languages: 24, words: 1500, needs: 4 } as const;

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

/** The `ready` part of a content file, cleaned; null when it is not one. */
export function cleanReadyHead(raw: unknown): ReadySiteHead | null {
  if (!isObject(raw)) return null;
  const id = slugify(raw.id).slice(0, 40);
  const name = str(raw.name, 80).trim();
  if (!id || !name) return null;
  const words: Record<string, Record<string, string>> = {};
  if (isObject(raw.words)) {
    for (const [language, given] of Object.entries(raw.words).slice(0, READY_SITE_LIMITS.languages)) {
      if (!LANGUAGE.test(language) || language === 'en' || !isObject(given)) continue;
      const pairs = Object.entries(given)
        .filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[0].length > 0 && pair[1].length > 0)
        .slice(0, READY_SITE_LIMITS.words)
        .map(([english, told]) => [english.slice(0, 2000), told.slice(0, 2000)]);
      if (pairs.length) words[language] = Object.fromEntries(pairs);
    }
  }
  return {
    id,
    name,
    line: str(raw.line, 200).trim(),
    picture: str(raw.picture, 80).trim(),
    needs: (Array.isArray(raw.needs) ? raw.needs : [])
      .map((n) => slugify(n).slice(0, 40))
      .filter(Boolean)
      .slice(0, READY_SITE_LIMITS.needs),
    words,
  };
}

/** The words of a language the file has: the language itself, else the one it belongs to (`pt` for `pt-BR`), else none (English). */
export function readyWordsFor(head: Pick<ReadySiteHead, 'words'>, language: string): Record<string, string> {
  return head.words[language] ?? head.words[language.split('-')[0] ?? ''] ?? {};
}

/**
 * Fields whose words are names a program reads, never words a person reads:
 * left as they are when the site is told in another language. `style` (a
 * style's own names), `from` (where a field is filled from), `who` and the
 * media's data are left whole.
 */
const UNTOLD = new Set(['type', 'slug', 'id', 'src', 'href', 'form', 'source', 'variant', 'layout', 'icon', 'block', 'kind', 'name', 'path', 'trait', 'zone', 'at', 'columns', 'data', 'format', 'program', 'madeAt', 'parts', 'language', 'languages', 'url', 'until', 'currency', 'sku', 'country', 'look', 'email', 'phone', 'schema']);
/** A content type's `name` and a price plan's are words a person reads, unlike a form's or a person's `name`. */
const untold = (key: string, within: Record<string, unknown> | null): boolean => UNTOLD.has(key) && !(key === 'name' && within !== null && ('singular' in within || 'price' in within));
const WHOLE = new Set(['style', 'from', 'who', 'ready', 'media']);

/** A copy of a value with each of its words told in the words given; what they do not have stays in English. */
export function tellReady<T>(value: T, words: Record<string, string>): T {
  if (!Object.keys(words).length) return structuredClone(value);
  const tell = (v: unknown, key = '', within: Record<string, unknown> | null = null): unknown => {
    if (typeof v === 'string') return untold(key, within) ? v : (words[v] ?? v);
    if (Array.isArray(v)) return v.map((item) => tell(item, key === 'options' || key === 'items' ? '' : key));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, WHOLE.has(k) ? structuredClone(inner) : tell(inner, k, v)]));
    return v;
  };
  return tell(value) as T;
}

/**
 * Every word of a value a person reads, as `tellReady` would tell it: the
 * list a language's words are checked against.
 */
export function readyWordsIn(value: unknown): string[] {
  const found = new Set<string>();
  const look = (v: unknown, key = '', within: Record<string, unknown> | null = null): void => {
    if (typeof v === 'string') {
      if (!untold(key, within) && /\p{L}/u.test(v)) found.add(v);
    } else if (Array.isArray(v)) v.forEach((item) => look(item, key === 'options' || key === 'items' ? '' : key));
    else if (isObject(v)) for (const [k, inner] of Object.entries(v)) if (!WHOLE.has(k)) look(inner, k, v);
  };
  look(value);
  return [...found];
}

/**
 * New addresses for pages whose own is taken on a site that already has
 * pages (q3: a page is never replaced): `menu` becomes `menu-2`. The map
 * holds only the addresses that move.
 */
export function roomFor(slugs: readonly string[], taken: ReadonlySet<string>): Map<string, string> {
  const moves = new Map<string, string>();
  const used = new Set(taken);
  for (const slug of slugs) {
    if (!used.has(slug)) {
      used.add(slug);
      continue;
    }
    const base = slug || 'home';
    let n = 2;
    while (used.has(`${base}-${n}`)) n++;
    moves.set(slug, `${base}-${n}`);
    used.add(`${base}-${n}`);
  }
  return moves;
}

/** A copy of a value whose links to pages that moved lead to their new addresses (`/menu/` → `/menu-2/`, with an anchor kept). */
export function moveLinks<T>(value: T, moves: ReadonlyMap<string, string>): T {
  if (!moves.size) return structuredClone(value);
  const to = (href: string): string => {
    const match = /^\/([^?#]*?)\/?([?#].*)?$/.exec(href);
    if (!match) return href;
    const moved = moves.get(match[1] ?? '');
    return moved === undefined ? href : `/${moved}/${match[2] ?? ''}`;
  };
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return key === 'href' ? to(v) : v;
    if (Array.isArray(v)) return v.map((item) => walk(item));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, walk(inner, k)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * Keys for the public API (ADR 0101 d2): what a key may do, and the sites
 * whose pages may call the API from a browser (d4). Kept apart from the store
 * so the API, the admin and the tests read the same lists.
 */

/** What a key may do, each a word: read drafts, write drafts, publish, add to the media library. */
export const SCOPES = ['read', 'write', 'publish', 'media'] as const;
export type Scope = (typeof SCOPES)[number];

/** A key as the admin lists it: never its secret, which is shown once when it is made. */
export interface ApiKey {
  id: string;
  userId: string;
  name: string;
  scopes: Scope[];
  /** Everything it writes waits for review: it acts as a contributor, whatever its person's role (d3). */
  review: boolean;
  createdAt: string;
  /** When it was last used, to the minute; '' for never. */
  usedAt: string;
}

/** How a key begins: a person who finds one in a file knows what it is. */
export const API_KEY_PREFIX = 'uhk_';
/** Enough for every program a person connects, few enough to see at a glance. */
export const API_KEYS_MAX = 20;
/** Where the meta table keeps the origins. */
export const API_ORIGINS = 'api:origins';
export const API_ORIGINS_MAX = 20;

/** The scopes asked for, known ones only, each once, in their own order. */
export function cleanScopes(input: unknown): Scope[] {
  const asked = new Set(Array.isArray(input) ? input.map(String) : []);
  return SCOPES.filter((scope) => asked.has(scope));
}

/**
 * The origins a browser may call from: `https://` (or `http://` on this
 * machine), with nothing after the host, each once; `*` for any site, which
 * the owner chooses knowingly. A list, or text with one on each line.
 */
export function cleanOrigins(input: unknown): string[] {
  const asked = Array.isArray(input) ? input.map(String) : typeof input === 'string' ? input.split(/[\s,]+/) : [];
  const out: string[] = [];
  for (const raw of asked) {
    const value = raw.trim();
    if (!value) continue;
    if (value === '*') {
      if (!out.includes('*')) out.push('*');
      continue;
    }
    try {
      const url = new URL(value);
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) continue;
      if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) continue;
      if (!out.includes(url.origin)) out.push(url.origin);
    } catch {
      // Not an address: left out.
    }
  }
  return out.slice(0, API_ORIGINS_MAX);
}

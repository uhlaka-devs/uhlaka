/**
 * Keys for the public API (ADR 0101 d2): what a key may do, and the sites
 * whose pages may call the API from a browser (d4). Kept apart from the store
 * so the API, the admin and the tests read the same lists.
 */

/**
 * What a key may do, each a word: read drafts, write drafts, publish, add to
 * the media library, and read the activity log (ADR 0108 d2, the owner's keys
 * only).
 */
export const SCOPES = ['read', 'write', 'publish', 'media', 'activity', 'metrics'] as const;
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
  /** When its person or the owner paused it (ADR 0108 d3); '' while it works. A paused key is refused. */
  pausedAt?: string;
  /** When it stops working (ADR 0133 d4); '' for never. A key past it is refused, as a paused one is. */
  endsAt?: string;
}

/** How a key begins: a person who finds one in a file knows what it is. */
export const API_KEY_PREFIX = 'uhk_';
/** Enough for every program a person connects, few enough to see at a glance. */
export const API_KEYS_MAX = 20;
/** The lengths a key may be given (ADR 0133 d4), in days; a key may also have no end. */
export const API_KEY_DAYS = [30, 90, 365] as const;
/** What a key past its end is answered (ADR 0133 d4). */
export const ENDED = 'this key has run out: its person makes a new one under Me → API keys';
/** Whether a key is past its end. */
export const keyEnded = (key: Pick<ApiKey, 'endsAt'>, now = new Date()): boolean => Boolean(key.endsAt) && Date.parse(key.endsAt as string) <= now.getTime();
/** Where the meta table keeps the origins. */
export const API_ORIGINS = 'api:origins';
/** Where the meta table keeps the address of a front end of the site's own, for previews (ADR 0104 d3). */
export const API_PREVIEW = 'api:preview';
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

/**
 * The address a draft is previewed at on a front end of the site's own
 * (ADR 0104 d3): https (or http on this computer), with `{token}` where the
 * preview token goes, and `{slug}` and `{type}` where it wants them. ''
 * clears it; anything else that is not one is refused with why.
 */
export function cleanPreviewUrl(input: unknown): string {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!value) return '';
  if (value.length > 500) throw new Error('the preview address is too long');
  if (!value.includes('{token}')) throw new Error('the preview address needs {token}, where the preview token goes');
  let url: URL;
  try {
    url = new URL(value.replace(/\{(token|slug|type)\}/g, 'x'));
  } catch {
    throw new Error('the preview address is not an address');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('the preview address starts with https:// (or http:// on this computer)');
  if (url.username || url.password) throw new Error('the preview address carries no name or password');
  return value;
}

/** The preview address with what it opens: the token, the address and the type (`page`, or a content type's id), each encoded. */
export const fillPreviewUrl = (template: string, kind: string, slug: string, token: string): string =>
  template.replace(/\{(token|slug|type)\}/g, (_m, name: string) => encodeURIComponent(name === 'token' ? token : name === 'slug' ? slug : kind));

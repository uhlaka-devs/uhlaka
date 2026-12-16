/**
 * How often the public API may be called (ADR 0140).
 *
 * Without a key a call is counted by the caller's address, with one by the
 * key; a key's writes have a smaller count of their own. The counts are kept
 * where the site's processes share what they count (ADR 0044 d4), in windows
 * of a minute that start with the first call. The admin's own page and
 * `uhlaka mcp` on one's own computer are not counted (d2). The numbers are
 * the owner's to change, under Me → API keys; these are the defaults (d4).
 */
import { createHash } from 'node:crypto';
import type { Shared } from './shared.ts';

/** The window, in seconds and in milliseconds. */
export const LIMIT_WINDOW_S = 60;
const WINDOW_MS = LIMIT_WINDOW_S * 1000;
/** Calls a minute from one address without a key, by default (d1). */
export const ADDRESS_LIMIT = 120;
/** Calls a minute with one key, by default (d1). */
export const KEY_LIMIT = 600;
/** Writes (PUT, POST) a minute with one key, by default (d1). */
export const WRITE_LIMIT = 60;

/** How many calls a minute: without a key, by address; with one; and of those, writes. */
export interface ApiLimitNumbers {
  address: number;
  key: number;
  writes: number;
}

/** Where the owner's numbers are kept, in the site's meta. */
export const API_LIMITS = 'api:limits';

export const DEFAULT_LIMITS: ApiLimitNumbers = { address: ADDRESS_LIMIT, key: KEY_LIMIT, writes: WRITE_LIMIT };
/** The bounds an owner may set them within (d4): never so low the API stops, never past what a minute can mean. */
export const LIMIT_BOUNDS: Record<keyof ApiLimitNumbers, [number, number]> = { address: [10, 100_000], key: [10, 100_000], writes: [1, 100_000] };

/** The numbers as kept: whole, within their bounds; what is missing or not a number is the default. */
export function cleanLimits(input: unknown): ApiLimitNumbers {
  const given = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const one = (name: keyof ApiLimitNumbers): number => {
    const n = Math.floor(Number(given[name]));
    if (given[name] === undefined || given[name] === null || given[name] === '' || !Number.isFinite(n)) return DEFAULT_LIMITS[name];
    const [low, high] = LIMIT_BOUNDS[name];
    return Math.min(high, Math.max(low, n));
  };
  return { address: one('address'), key: one('key'), writes: one('writes') };
}

/** The keys that are not counted: the admin's own page and `uhlaka mcp` (d2). */
const NOT_COUNTED = new Set(['session', 'local']);

export type LimitedBy = 'address' | 'key' | 'writes';

/** What the count said: the fields every counted answer carries, and the refusal when it is over. */
export interface Counted {
  headers: Record<string, string>;
  refused: { by: LimitedBy; retryAfter: number; limit: number } | null;
}

const hashed = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 32);

/** The two fields of the IETF draft (draft-ietf-httpapi-ratelimit-headers). */
function fields(name: string, quota: number, used: number, resetS: number): Record<string, string> {
  return { 'ratelimit-policy': `"${name}";q=${quota};w=${LIMIT_WINDOW_S}`, ratelimit: `"${name}";r=${Math.max(0, quota - used)};t=${resetS}` };
}

export function apiLimits(shared: Pick<Shared, 'hit'>, options: { numbers?: () => Promise<ApiLimitNumbers>; now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const numbers = options.numbers ?? (async () => DEFAULT_LIMITS);
  /**
   * When each window started, as this process saw it, for how long to wait. A
   * window another process started is taken to start now: the wait said is
   * then at most a minute too long, never too short.
   */
  const started = new Map<string, number>();
  const secondsLeft = (key: string, count: number): number => {
    const at = now();
    let from = started.get(key);
    if (count === 1 || from === undefined || at - from >= WINDOW_MS) {
      from = at;
      started.delete(key);
      started.set(key, from);
      if (started.size > 20_000) started.delete(started.keys().next().value as string);
    }
    return Math.max(1, Math.ceil((from + WINDOW_MS - at) / 1000));
  };

  /**
   * Counts one call: by `keyId` when a key of the site was sent, else by `address`.
   * Returns null for what is not counted.
   */
  async function count(call: { keyId?: string; address: string; write: boolean }): Promise<Counted | null> {
    if (call.keyId && NOT_COUNTED.has(call.keyId)) return null;
    const limits = await numbers();
    if (!call.keyId) {
      const key = `api:a:${hashed(call.address || 'unknown')}`;
      const used = await shared.hit(key, WINDOW_MS);
      const left = secondsLeft(key, used);
      return { headers: fields('address', limits.address, used, left), refused: used > limits.address ? { by: 'address', retryAfter: left, limit: limits.address } : null };
    }
    const key = `api:k:${call.keyId}`;
    const used = await shared.hit(key, WINDOW_MS);
    const left = secondsLeft(key, used);
    if (used > limits.key) return { headers: fields('key', limits.key, used, left), refused: { by: 'key', retryAfter: left, limit: limits.key } };
    if (call.write) {
      const wkey = `api:w:${call.keyId}`;
      const written = await shared.hit(wkey, WINDOW_MS);
      const wleft = secondsLeft(wkey, written);
      if (written > limits.writes) return { headers: fields('writes', limits.writes, written, wleft), refused: { by: 'writes', retryAfter: wleft, limit: limits.writes } };
      return { headers: fields('writes', limits.writes, written, wleft), refused: null };
    }
    return { headers: fields('key', limits.key, used, left), refused: null };
  }

  return { count };
}

/** What a refused call is told (d3). */
export function tooMany(refused: { by: LimitedBy; retryAfter: number; limit: number }): { error: string; retryAfter: number } {
  const what = refused.by === 'address' ? `${refused.limit} calls a minute without a key` : refused.by === 'key' ? `${refused.limit} calls a minute with one key` : `${refused.limit} writes a minute with one key`;
  return { error: `too many calls: at most ${what}; wait ${refused.retryAfter} seconds`, retryAfter: refused.retryAfter };
}

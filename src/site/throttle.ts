/**
 * Wrong tries at signing in (ADR 0106 d1, amended 2026-12-18; ADR 0138 d3):
 * counted for one account's address and one client's address together, so
 * that nobody can lock another person out by typing wrong passwords for
 * them, and for one client's address across every account, so that one
 * client cannot try many accounts. A right password from another place is
 * never stopped by someone else's wrong ones.
 *
 * Counted where the site's processes share them (ADR 0044 d4), by hashes:
 * neither the account's address nor the client's is kept.
 */
import { createHash } from 'node:crypto';
import { addressGroup } from './client-address.ts';
import type { Shared } from './shared.ts';

/** Wrong tries for one account from one place in a window: enough for a person who mistypes, too few to guess. */
export const TRIES_PER_ACCOUNT = 10;
/** Wrong tries from one place, for every account together, in a window. */
export const TRIES_PER_CLIENT = 50;
/** The window: a quarter of an hour. */
export const TRIES_WINDOW_MS = 15 * 60 * 1000;

const hashed = (value: string): string => createHash('sha256').update(value).digest('hex');

export interface Throttle {
  /** Whether this place may not try this account now: too many wrong tries for it from here, or from here for all. */
  blocked(email: string, client: string): Promise<boolean>;
  /** Counts a wrong try. */
  failed(email: string, client: string): Promise<void>;
  /** Forgets this place's wrong tries for this account, once it got in. Those from here for others stay. */
  clear(email: string, client: string): Promise<void>;
}

export function throttle(
  shared: Pick<Shared, 'count' | 'hit' | 'del'>,
  prefix: string,
  limits: { account?: number; client?: number; windowMs?: number } = {},
): Throttle {
  const account = limits.account ?? TRIES_PER_ACCOUNT;
  const client = limits.client ?? TRIES_PER_CLIENT;
  const windowMs = limits.windowMs ?? TRIES_WINDOW_MS;
  const pairKey = (email: string, from: string): string => `${prefix}:${hashed(`${email.trim().toLowerCase()}\n${addressGroup(from)}`)}`;
  const clientKey = (from: string): string => `${prefix}-from:${hashed(addressGroup(from))}`;
  return {
    async blocked(email, from) {
      return (await shared.count(pairKey(email, from))) >= account || (await shared.count(clientKey(from))) >= client;
    },
    async failed(email, from) {
      await shared.hit(pairKey(email, from), windowMs);
      await shared.hit(clientKey(from), windowMs);
    },
    async clear(email, from) {
      await shared.del(pairKey(email, from));
    },
  };
}

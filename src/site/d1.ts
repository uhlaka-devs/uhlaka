/**
 * The store on Cloudflare D1 (ADR 0116 d2). D1 is SQLite, so the store's
 * SQLite dialect runs on it as it is; this gives the store the calls it makes
 * on Bun's `SQL`: `unsafe(query, params)`, `begin(work)` and `close()`.
 *
 * D1 holds no transaction open across awaits. A transaction's writes are kept
 * and sent together as one `batch` when its work ends, which D1 applies all or
 * nothing; a read inside it is answered at once, from what is already
 * written. A write inside a transaction is answered as one row changed, since its
 * count is known only once the batch is sent: where the store reads that
 * count (a value an extension keeps unique), it asks first on D1
 * (`Store.batched`).
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** What the store uses of a D1 binding: Cloudflare's `D1Database`, said here so nothing is installed for it. */
export interface D1Database {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result[]>;
  exec?(query: string): Promise<unknown>;
}
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  meta?: { changes?: number };
}

/** The most values D1 takes in one statement. */
export const D1_PARAMS = 100;

/** What `unsafe` answers: the rows, and `count` as Bun's `SQL` gives it for a write. */
type Rows = Record<string, unknown>[] & { count: number };

const answered = (rows: Record<string, unknown>[], count: number): Rows => Object.assign(rows, { count });

/** A statement that only reads: answered at once, even inside a transaction. */
const READS = /^\s*(SELECT|WITH|PRAGMA\s+table_info|PRAGMA\s+index_list|EXPLAIN)\b/i;

/** D1 refuses these, or does them by itself. */
const SKIPPED = /^\s*(PRAGMA\s+journal_mode|PRAGMA\s+foreign_keys|PRAGMA\s+busy_timeout|PRAGMA\s+synchronous|VACUUM|BEGIN|COMMIT|ROLLBACK)\b/i;

/** D1 takes `undefined` as no value at all; Bun's `SQL` takes it as NULL. Booleans as numbers, as SQLite keeps them. */
const value = (v: unknown): unknown => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v instanceof Date ? v.toISOString() : v);

const statement = (db: D1Database, query: string, params: readonly unknown[] = []): D1Statement => {
  const prepared = db.prepare(query);
  return params.length ? prepared.bind(...params.map(value)) : prepared;
};

async function once(db: D1Database, query: string, params: readonly unknown[] = []): Promise<Rows> {
  if (SKIPPED.test(query)) return answered([], 0);
  const result = await statement(db, query, params).all();
  return answered(result.results ?? [], result.meta?.changes ?? 0);
}

export interface D1Sql {
  unsafe(query: string, params?: readonly unknown[]): Promise<Rows>;
  begin<T>(work: (tx: { unsafe(query: string, params?: readonly unknown[]): Promise<Rows> }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * One request's reads of the site's settings (the `meta` table), kept for the
 * rest of that request. On D1 each statement is a trip of tens of
 * milliseconds, and a save or a publish reads the same settings again and
 * again (the site's own, eleven times, measured on Cloudflare). Any write
 * from the request forgets them all, so it always reads what it wrote; what
 * another isolate writes meanwhile is seen from its next request on, as a
 * page drawn a moment earlier would be.
 */
const request = new AsyncLocalStorage<Map<string, Rows>>();

/** Runs one request of the site, with its own memory of the settings it read. */
export const d1Request = <T>(work: () => T): T => request.run(new Map(), work);

/** The one read kept: a setting by its key. */
const SETTING = /^\s*SELECT value FROM meta WHERE key = \?\s*$/i;

const copied = (rows: Rows): Rows => answered(rows.map((row) => ({ ...row })), rows.count);

/** The store's SQL, on a D1 binding. */
export function d1Sql(db: D1Database): D1Sql {
  return {
    async unsafe(query, params = []) {
      const kept = request.getStore();
      if (kept && SETTING.test(query)) {
        const key = JSON.stringify(params);
        const known = kept.get(key);
        if (known) return copied(known);
        const rows = await once(db, query, params);
        kept.set(key, copied(rows));
        return rows;
      }
      if (kept && !READS.test(query)) kept.clear();
      return once(db, query, params);
    },
    async begin(work) {
      const kept: D1Statement[] = [];
      const tx = {
        unsafe: async (query: string, params: readonly unknown[] = []): Promise<Rows> => {
          if (READS.test(query)) return once(db, query, params);
          if (SKIPPED.test(query)) return answered([], 0);
          kept.push(statement(db, query, params));
          return answered([], 1);
        },
      };
      const out = await work(tx);
      if (kept.length) {
        request.getStore()?.clear();
        await db.batch(kept);
      }
      return out;
    },
    close: async () => {},
  };
}

/**
 * What the site's isolates share on Cloudflare (ADR 0116 d1, ADR 0044 d4):
 * the counters that limit tries, the locks for what must run once, who is
 * signed in. A server keeps them in Valkey or in its one process; a Worker
 * runs in many isolates at once, so they are kept in a table of D1, each
 * with the moment it runs out. Each call is one statement, so two isolates
 * never both take a claim or lose a try.
 */
export function d1Shared(db: D1Database, now: () => number = Date.now) {
  const TABLE = 'CREATE TABLE IF NOT EXISTS shared_values (key TEXT PRIMARY KEY, value TEXT NOT NULL, until_ms INTEGER NOT NULL)';
  let made: Promise<unknown> | null = null;
  const ready = (): Promise<unknown> => {
    made ??= db
      .prepare(TABLE)
      .run()
      .catch((error: unknown) => {
        made = null;
        throw error;
      });
    return made;
  };
  const all = async <T>(query: string, ...params: unknown[]): Promise<T[]> => {
    await ready();
    return ((await statement(db, query, params).all<T>()).results ?? []) as T[];
  };
  let written = 0;
  return {
    async get(key: string): Promise<string | null> {
      return (await all<{ value: string }>('SELECT value FROM shared_values WHERE key = ? AND until_ms > ?', key, now()))[0]?.value ?? null;
    },
    async set(key: string, value: string, ms: number): Promise<void> {
      await all('INSERT INTO shared_values (key, value, until_ms) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, until_ms = excluded.until_ms', key, value, now() + ms);
      // What ran out is forgotten now and then, not on every write.
      if (++written % 100 === 0) await all('DELETE FROM shared_values WHERE until_ms < ?', now());
    },
    async del(key: string): Promise<void> {
      await all('DELETE FROM shared_values WHERE key = ?', key);
    },
    /** One statement, so two isolates never both read what only one may use. */
    async take(key: string): Promise<string | null> {
      return (await all<{ value: string }>('DELETE FROM shared_values WHERE key = ? AND until_ms > ? RETURNING value', key, now()))[0]?.value ?? null;
    },
    async hit(key: string, windowMs: number): Promise<number> {
      const at = now();
      const rows = await all<{ value: string }>(
        `INSERT INTO shared_values (key, value, until_ms) VALUES (?, '1', ?) ON CONFLICT (key) DO UPDATE SET
           value = CASE WHEN shared_values.until_ms > ? THEN CAST(CAST(shared_values.value AS INTEGER) + 1 AS TEXT) ELSE '1' END,
           until_ms = CASE WHEN shared_values.until_ms > ? THEN shared_values.until_ms ELSE excluded.until_ms END
         RETURNING value`,
        key,
        at + windowMs,
        at,
        at,
      );
      return Number(rows[0]?.value ?? 1);
    },
    async count(key: string): Promise<number> {
      return Number((await this.get(key)) ?? 0) || 0;
    },
    async claim(key: string, ms: number): Promise<boolean> {
      const at = now();
      const rows = await all(
        "INSERT INTO shared_values (key, value, until_ms) VALUES (?, '1', ?) ON CONFLICT (key) DO UPDATE SET value = '1', until_ms = excluded.until_ms WHERE shared_values.until_ms <= ? RETURNING key",
        key,
        at + ms,
        at,
      );
      return rows.length > 0;
    },
    status: () => ({ kind: 'd1' as const, address: 'D1', up: true, error: '' }),
    close: () => {},
  };
}

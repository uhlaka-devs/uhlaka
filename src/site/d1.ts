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

/** The store's SQL, on a D1 binding. */
export function d1Sql(db: D1Database): D1Sql {
  return {
    unsafe: (query, params = []) => once(db, query, params),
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
      if (kept.length) await db.batch(kept);
      return out;
    },
    close: async () => {},
  };
}

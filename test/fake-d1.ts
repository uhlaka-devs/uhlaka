/** A stand-in for Cloudflare's D1 binding over SQLite, with D1's own limits (ADR 0116 d2), for the tests. */
import { Database } from 'bun:sqlite';
import { D1_PARAMS, type D1Database, type D1Result, type D1Statement } from '../src/site/d1.ts';

/** D1 as its binding answers, over a SQLite database in memory. Counts what it was sent. */
export function fakeD1(): D1Database & { sent: { statements: number; batches: number; trips: number } } {
  const db = new Database(':memory:');
  // `trips`: each call that would cross the network to D1 (a statement on its own, or a batch).
  const sent = { statements: 0, batches: 0, trips: 0 };
  const make = (query: string, values: unknown[] = []): D1Statement & { exec(): D1Result } => {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT)\b/i.test(query)) throw new Error('D1_ERROR: transactions are not allowed');
    if (values.length > D1_PARAMS) throw new Error('D1_ERROR: too many SQL variables');
    if (values.some((v) => v === undefined)) throw new Error('D1_TYPE_ERROR: undefined is not a value');
    const exec = (): D1Result => {
      sent.statements++;
      const prepared = db.prepare(query);
      if (prepared.columnNames.length) return { results: prepared.all(...(values as never[])) as Record<string, unknown>[], meta: { changes: 0 } };
      const done = prepared.run(...(values as never[]));
      return { results: [], meta: { changes: done.changes } };
    };
    return {
      bind: (...given: unknown[]) => make(query, given),
      all: async () => {
        sent.trips++;
        return exec() as never;
      },
      run: async () => {
        sent.trips++;
        return exec();
      },
      exec,
    };
  };
  return {
    sent,
    prepare: (query) => make(query),
    async batch(statements) {
      sent.batches++;
      sent.trips++;
      db.run('BEGIN');
      try {
        const out = statements.map((s) => (s as ReturnType<typeof make>).exec());
        db.run('COMMIT');
        return out;
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
    },
  };
}


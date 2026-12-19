/** The Cloudflare column's bench (ADR 0147): what it writes into D1 is the bench site, and nothing of the site's own secrets. */
import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { benchSql, cloudflareTable, percentile, sqlValue } from '../bench/cloudflare.ts';
import { makeBenchSite } from '../bench/site.ts';

test('values are written as SQLite reads them back', () => {
  expect(sqlValue(null)).toBe('NULL');
  expect(sqlValue(12)).toBe('12');
  expect(sqlValue("it's")).toBe("'it''s'");
  expect(sqlValue(new Uint8Array([1, 255]))).toBe("X'01ff'");
  expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
});

test('the bench site as statements: its articles, pages and style, a new version, and statements D1 takes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uhlaka-bench-sql-'));
  try {
    await (await makeBenchSite(join(dir, 'site.db'), 25)).close();
    const lines = benchSql(join(dir, 'site.db'), 'v-test');
    expect(lines.every((line) => line.length < 100_000)).toBe(true);
    expect(lines.join('\n')).not.toMatch(/'(schema|program)'/);
    // Played into a site that already has the tables, as the Worker made them.
    const target = new Database(join(dir, 'target.db'));
    const source = new Database(join(dir, 'site.db'), { readonly: true });
    for (const { sql } of source.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name IN ('meta', 'pages', 'entries', 'versions')").all() as { sql: string }[]) target.run(sql);
    target.run("INSERT INTO meta (key, value) VALUES ('secret', 'kept')");
    for (const line of lines) target.run(line);
    expect((target.query('SELECT COUNT(*) AS n FROM entries').get() as { n: number }).n).toBe(25);
    expect((target.query('SELECT COUNT(*) AS n FROM pages').get() as { n: number }).n).toBe(2);
    expect((target.query("SELECT value FROM meta WHERE key = 'published:version'").get() as { value: string }).value).toBe('"v-test"');
    expect((target.query("SELECT value FROM meta WHERE key = 'secret'").get() as { value: string }).value).toBe('kept');
    target.close();
    source.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the column shows a dash for what was not measured', () => {
  const table = cloudflareTable([{ entries: 1000, files: 3649, wholeBuildMs: 5400, editMs: 1100, addMs: 1200, pageP50Ms: 6, pageP95Ms: 8, pageP99Ms: 11, searchP50Ms: 6, searchP95Ms: 10, searchP99Ms: 13, httpPerSecond: 502, httpP50Ms: 64, httpP95Ms: 92, httpP99Ms: 104, startMs: 14, roundTripMs: 0 }]);
  expect(table).toContain('| 1,000 articles, Cloudflare |');
  expect(table).toContain('| The whole site drawn, the first time | 5.4 s |');
  expect(table).toContain('| The round trip to Cloudflare, before the Worker | — |');
});

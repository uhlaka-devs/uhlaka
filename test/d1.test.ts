/**
 * The store on Cloudflare D1 (ADR 0116 d2), against a stand-in that answers as
 * D1's binding does (`prepare`, `bind`, `all`, `batch`) over SQLite, with D1's
 * own limits: at most 100 values in one statement, no transaction statements,
 * and a batch applied all or nothing.
 */
import { describe, expect, test } from 'bun:test';
import { postsType } from '../src/core/index.ts';
import { SiteBuilder } from '../src/site/built.ts';
import { d1Request, d1Sql } from '../src/site/d1.ts';
import { fakeD1 } from './fake-d1.ts';
import { memoryFiles } from '../src/site/media-files.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

describe('the store on D1 (ADR 0116 d2)', () => {
  test('a query answers its rows, and a write how many rows it changed', async () => {
    const sql = d1Sql(fakeD1());
    await sql.unsafe('CREATE TABLE t (k TEXT PRIMARY KEY, v INTEGER)');
    // What D1 refuses or does by itself is not sent.
    expect((await sql.unsafe('PRAGMA journal_mode = WAL')).count).toBe(0);
    expect((await sql.unsafe('INSERT INTO t (k, v) VALUES (?, ?), (?, ?)', ['a', 1, 'b', true])).count).toBe(2);
    expect([...(await sql.unsafe('SELECT k, v FROM t ORDER BY k'))]).toEqual([
      { k: 'a', v: 1 },
      { k: 'b', v: 1 },
    ]);
    expect((await sql.unsafe('INSERT OR IGNORE INTO t (k, v) VALUES (?, ?)', ['a', undefined])).count).toBe(0);
  });

  test("a transaction's writes are sent together when it ends, or not at all", async () => {
    const d1 = fakeD1();
    const sql = d1Sql(d1);
    await sql.unsafe('CREATE TABLE t (k TEXT PRIMARY KEY)');
    await sql.begin(async (tx) => {
      await tx.unsafe('INSERT INTO t (k) VALUES (?)', ['a']);
      await tx.unsafe('INSERT INTO t (k) VALUES (?)', ['b']);
      // Not written yet: a read inside answers from what is already there.
      expect([...(await tx.unsafe('SELECT k FROM t'))]).toEqual([]);
    });
    expect(d1.sent.batches).toBe(1);
    expect((await sql.unsafe('SELECT k FROM t ORDER BY k')).map((r) => r.k)).toEqual(['a', 'b']);

    // Work that throws sends nothing; a batch that fails half way leaves nothing of it.
    await expect(sql.begin(async (tx) => {
      await tx.unsafe('INSERT INTO t (k) VALUES (?)', ['c']);
      throw new Error('no');
    })).rejects.toThrow('no');
    await expect(sql.begin(async (tx) => {
      await tx.unsafe('INSERT INTO t (k) VALUES (?)', ['d']);
      await tx.unsafe('INSERT INTO t (k) VALUES (?)', ['a']);
    })).rejects.toThrow();
    expect((await sql.unsafe('SELECT k FROM t ORDER BY k')).map((r) => r.k)).toEqual(['a', 'b']);
  });

  test('a site opens on D1, and an extension\'s unique value is still kept unique', async () => {
    const store = await Store.openD1(fakeD1(), memoryFiles());
    expect(store.batched).toBe(true);
    await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
    expect((await store.site()).name).toBe('Atelier');
    await store.saveExtensionRow('club', 'members', { email: 'ana@example.com' }, null, new Date(), ['email']);
    await expect(store.saveExtensionRow('club', 'members', { email: 'ana@example.com' }, null, new Date(), ['email'])).rejects.toThrow('another row already has email');
    const kept = await store.saveExtensionRow('club', 'members', { email: 'ion@example.com' }, null, new Date(), ['email']);
    // The same row saved again keeps its own value.
    await store.saveExtensionRow('club', 'members', { email: 'ion@example.com', name: 'Ion' }, kept.id, new Date(), ['email']);
    expect((await store.extensionRowBy('club', 'members', 'email', 'ion@example.com'))?.name).toBe('Ion');
  });

  test("a request reads a setting once, until it writes, and sees what it wrote", async () => {
    const d1 = fakeD1();
    const sql = d1Sql(d1);
    await sql.unsafe('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    await sql.unsafe('INSERT INTO meta (key, value) VALUES (?, ?)', ['site', '"one"']);
    const read = async () => (await sql.unsafe('SELECT value FROM meta WHERE key = ?', ['site']))[0]?.value;
    await d1Request(async () => {
      const before = d1.sent.trips;
      expect(await read()).toBe('"one"');
      expect(await read()).toBe('"one"');
      expect(d1.sent.trips - before).toBe(1);
      // A write forgets what was read, on its own or in a transaction.
      await sql.unsafe('UPDATE meta SET value = ? WHERE key = ?', ['"two"', 'site']);
      expect(await read()).toBe('"two"');
      await sql.begin(async (tx) => {
        await tx.unsafe('UPDATE meta SET value = ? WHERE key = ?', ['"three"', 'site']);
      });
      expect(await read()).toBe('"three"');
      // What the caller does to the rows it got changes nothing kept.
      const rows = await sql.unsafe('SELECT value FROM meta WHERE key = ?', ['site']);
      (rows[0] as Record<string, unknown>).value = 'changed';
      expect(await read()).toBe('"three"');
    });
    // Outside a request nothing is kept: another isolate's write is seen at once.
    await sql.unsafe('UPDATE meta SET value = ? WHERE key = ?', ['"four"', 'site']);
    const before = d1.sent.trips;
    expect(await read()).toBe('"four"');
    expect(await read()).toBe('"four"');
    expect(d1.sent.trips - before).toBe(2);
  });

  test('a new isolate opens a site with its tables made in one batch, not one trip each (measured on Cloudflare)', async () => {
    const d1 = fakeD1();
    await Store.openD1(d1, memoryFiles());
    const again = { ...d1.sent };
    await Store.openD1(d1, memoryFiles());
    // Every table and index checked in one batch; the rest are a few reads of what the site already is.
    expect(d1.sent.batches - again.batches).toBe(1);
    expect(d1.sent.trips - again.trips).toBeLessThan(20);
  });

  test('a site is drawn and found on D1, with no statement over its 100 values', async () => {
    const store = await Store.openD1(fakeD1(), memoryFiles());
    await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.savePage({ slug: '', title: 'Home', blocks: [{ type: 'entries', content: { title: 'Latest', source: 'posts', count: 3, more: 'All' } }] });
    await store.publish('');
    for (let i = 1; i <= 40; i++) {
      await store.savePost({ slug: `post-${i}`, title: `Post ${i}`, date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: i === 7 ? 'Oak from the hills.' : `Words ${i}.` }] }] } }] });
      await store.publishPost(`post-${i}`);
    }
    const builder = new SiteBuilder(store, { freshMs: 0 });
    const report = await builder.build();
    expect(report?.files).toBeGreaterThan(40);
    expect(new TextDecoder().decode((await builder.file('blog/post-7/index.html'))?.body)).toContain('Oak from the hills.');
    expect((await builder.search('oak', 'en', 5)).map((hit) => hit.path)).toEqual(['/blog/post-7/']);
    builder.stop?.();
  });
});

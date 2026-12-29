/**
 * A site's settings, style, pages, entries and images (ADR 0001 d9, ADR 0013).
 * By default it is one SQLite file, and copying the file is a backup. The same
 * store runs on Postgres or MySQL when it is given their address: the SQL here
 * is what the three share, and where they differ (an upsert, a column type) it
 * is said once, in a `Dialect`.
 *
 * A page, and the style, each keep a working draft and, apart from it, a frozen
 * copy of what was last published. Visitors and the export only ever see the copy, so saving a
 * draft never changes the live site. (The same rule as in MYCMS, where it was
 * learned.)
 *
 * Everything is cleaned by the core on the way in and again on the way out:
 * a row written before a rule was tightened is read under today's rules.
 *
 * Who may do what is not decided here, nor by the database (no row-level
 * security): the three databases must be equally safe, so that rule lives in
 * the application, in one place, in front of this store.
 */
import { SQL } from 'bun';
import { type D1Database, d1Sql } from './d1.ts';
import { type Kind } from '../../extensions/stats/rows.ts';
import { isIndexNowKey } from './indexnow.ts';
import { NewerDatabase, SCHEMA_VERSION } from './migrations.ts';
import { diskFiles, type MediaFiles, mediaFolder, memoryFiles, s3Files } from './media-files.ts';
import { BACKED_UP_VISITOR_TABLES, visitorSchema } from '../parts/visitors/schema.ts';
import { BACKED_UP_SHOP_TABLES, shopSchema } from '../parts/shop/schema.ts';
import { placeFor } from './auth-key.ts';
import { type DatabaseKind, databaseKind, marks } from './store-schema.ts';
import { type VisitRow, type OpenOptions } from './store-types.ts';
export { type DatabaseKind, databaseKind, entryLockKey, shownAddress } from './store-schema.ts';
export * from './store-types.ts';
export { type InstalledExtension, type ExtensionRow, type ExtensionWorkOp, type ExtensionStopped, type ExtensionFile, type Scheduled, type MediaItem, type OrderEvent, type NotFound, type TrashItem, type ProposalRow, type ProposalChangeRow, type PageRow, type Database, type SiteFont, useExtensionPackWords, TRASH_DAYS, trashKey, NOT_FOUND_KEPT, STATS, BACKUP_TABLES } from './store-base.ts';
import { type Row, type NotFound, SCHEMA, VISITOR_SETTINGS, MAIL_SETTINGS, MAIL_TEMPLATES, SHOP_SETTINGS, SHOP_RATES, EXTENSION_KEYS, INDEXNOW_KEY, NOT_FOUND_KEPT, BACKUP_SETTINGS, BACKUP_LAST, UPLOAD_SETTINGS, UPLOAD_SENT, UPLOAD_HISTORY, NOT_BACKED_UP_META, BACKUP_TABLES, TABLE_COLUMNS, TABLE_KEYS } from './store-base.ts';
import { StoreExtensions } from './store-extensions.ts';
import './languages.ts';

/**
 * A site's store, as the program opens and uses it: the last of the parts
 * (store-base.ts, then pages, content, media, messages, people and
 * extensions), with how a store is opened and the settings kept beside it.
 */
export class Store extends StoreExtensions {
  private constructor(sql: SQL, kind: DatabaseKind, batched = false) {
    super(sql, kind, batched);
  }

  /**
   * Opens a site's database, creating its tables when they are not there and
   * bringing an older one to this program's schema version (ADR 0098 d5).
   * `beforeMigrating` runs first when an existing site is about to change
   * shape: the program backs it up there. A database newer than this program
   * is refused (`NewerDatabase`), and nothing in it is changed.
   */
  static async open(address: string, options: OpenOptions = {}): Promise<Store> {
    const kind = databaseKind(address);
    const sql =
      kind === 'sqlite'
        ? new SQL({ adapter: 'sqlite', filename: address.replace(/^sqlite:\/\//i, ''), create: true } as unknown as ConstructorParameters<typeof SQL>[0])
        : new SQL(address.replace(/^mariadb:/i, 'mysql:'));
    const store = new Store(sql, kind);
    if (options.log) store.say = options.log;
    try {
      store.keyPlace = options.authKey === undefined ? placeFor(address) : options.authKey;
      store.local = options.media && options.media.kind !== 's3' ? options.media : address === ':memory:' ? memoryFiles() : diskFiles(mediaFolder(address));
      store.files = options.media ?? store.local;
      // The S3 storage the owner chose, once the database says so; a site given its files' place keeps it.
      if (!options.media && (await store.hasTable('meta'))) {
        const chosen = await store.mediaStorage();
        if (chosen?.on) store.files = s3Files(chosen);
      }
      store.shop = store.shopPlace(store.files, (await store.hasTable('meta')) ? await store.mediaStorage() : null);
      await store.prepare(options);
      // Files sold that an older program kept in the public bucket go to their own place, in the background (ADR 0163).
      if (store.shop !== store.files) {
        store.sweep = store.keepShopFilesPrivate().then(
          (moved) => {
            if (moved) store.say(`${moved} files sold moved out of the public bucket, to ${store.shop.where}.`);
            return moved;
          },
          (error) => {
            store.say(`Files sold could not all be moved out of the public bucket yet; they are still sent only to buyers: ${error instanceof Error ? error.message : String(error)}`);
            return 0;
          },
        );
      }
    } catch (error) {
      await sql.close();
      throw error;
    }
    return store;
  }

  /**
   * Opens a site kept in Cloudflare D1 (ADR 0116 d2), its files in `media`
   * (R2): the SQLite store, its schema made or brought along as on a server.
   */
  static async openD1(db: D1Database, media: MediaFiles, options: OpenOptions = {}): Promise<Store> {
    const store = new Store(d1Sql(db) as unknown as SQL, 'sqlite', true);
    if (options.log) store.say = options.log;
    store.keyPlace = options.authKey ?? null;
    store.local = media;
    store.files = media;
    // R2 is read only through the Worker, never at a public address: the files sold stay beside the library's (ADR 0163).
    store.shop = media;
    await store.prepare(options);
    return store;
  }

  /** How the site goes to a static host (ADR 0086 d2, d3), with its key; never in a backup. */
  async uploadSettings(): Promise<unknown> {
    return this.getMeta(UPLOAD_SETTINGS);
  }

  async setUploadSettings(value: unknown): Promise<void> {
    await this.setMeta(UPLOAD_SETTINGS, value);
  }

  /** What was last sent to the host, address by address (ADR 0086 d5), and the last twenty uploads (d4). */
  async uploadSent(): Promise<unknown> {
    return this.getMeta(UPLOAD_SENT);
  }

  async setUploadSent(value: unknown): Promise<void> {
    await this.setMeta(UPLOAD_SENT, value);
  }

  async uploadHistory(): Promise<unknown> {
    return this.getMeta(UPLOAD_HISTORY);
  }

  async setUploadHistory(value: unknown): Promise<void> {
    await this.setMeta(UPLOAD_HISTORY, value);
  }

  /** Valkey's address set in Settings → Performance (ADR 0044 d4); UHLAKA_VALKEY_URL, when set, comes first. */
  async valkeyAddress(): Promise<string> {
    return String((await this.getMeta('valkey')) ?? '');
  }

  async setValkeyAddress(address: string): Promise<void> {
    await this.setMeta('valkey', address);
  }

  async setVisitorSettings(value: unknown): Promise<void> {
    await this.setMeta(VISITOR_SETTINGS, value);
  }

  /** The keys the owner trusted to sign extensions (ADR 0096 d2), as saved; `signature.ts` cleans them. */
  async extensionKeys(): Promise<unknown> {
    return this.getMeta(EXTENSION_KEYS);
  }

  async setExtensionKeys(value: unknown): Promise<void> {
    await this.setMeta(EXTENSION_KEYS, value);
  }

  /** The shop's settings as saved (ADR 0065 d10); the shop reads them whole. */
  async shopSettings(): Promise<unknown> {
    return this.getMeta(SHOP_SETTINGS);
  }

  async setShopSettings(value: unknown): Promise<void> {
    await this.setMeta(SHOP_SETTINGS, value);
  }

  /** The exchange rates the shop read last (ADR 0134 d2), as saved; `normalizeKeptRates` cleans them. Not a change any page shows. */
  async shopRates(): Promise<unknown> {
    return this.getMeta(SHOP_RATES);
  }

  async setShopRates(value: unknown): Promise<void> {
    await this.setMeta(SHOP_RATES, value);
  }

  /** The mail server set in Settings → E-mail (ADR 0064 d5), and the owner's words for each message to visitors. */
  async mailSettings(): Promise<unknown> {
    return this.getMeta(MAIL_SETTINGS);
  }

  async setMailSettings(value: unknown): Promise<void> {
    await this.setMeta(MAIL_SETTINGS, value);
  }

  async mailTemplates(): Promise<unknown> {
    return this.getMeta(MAIL_TEMPLATES);
  }

  async setMailTemplates(value: unknown): Promise<void> {
    await this.setMeta(MAIL_TEMPLATES, value);
  }

  /** The backup settings as saved (ADR 0051); the backup module reads them whole. */
  async backupSettings(): Promise<unknown> {
    return this.getMeta(BACKUP_SETTINGS);
  }

  async setBackupSettings(value: unknown): Promise<void> {
    await this.setMeta(BACKUP_SETTINGS, value);
  }

  /** How the last backup went (ADR 0051 d6). */
  async lastBackup(): Promise<unknown> {
    return this.getMeta(BACKUP_LAST);
  }

  async setLastBackup(value: unknown): Promise<void> {
    await this.setMeta(BACKUP_LAST, value);
  }

  /**
   * An address a visitor asked for that the site does not have (ADR 0063 d1):
   * counted, with when it was last asked for and where the visitor came from.
   * The oldest are forgotten beyond {@link NOT_FOUND_KEPT}.
   */
  async addNotFound(path: string, referrer: string, now = new Date()): Promise<void> {
    const add =
      this.kind === 'mysql'
        ? 'INSERT INTO not_found (path, hits, last_at, referrer) VALUES (?, 1, ?, ?) ON DUPLICATE KEY UPDATE hits = hits + 1, last_at = VALUES(last_at), referrer = IF(VALUES(referrer) = \'\', referrer, VALUES(referrer))'
        : "INSERT INTO not_found (path, hits, last_at, referrer) VALUES (?, 1, ?, ?) ON CONFLICT (path) DO UPDATE SET hits = not_found.hits + 1, last_at = excluded.last_at, referrer = CASE WHEN excluded.referrer = '' THEN not_found.referrer ELSE excluded.referrer END";
    await this.run(add, [path.slice(0, 255), now.toISOString(), referrer.slice(0, 255)]);
    const count = Number((await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM not_found'))?.n ?? 0);
    if (count <= NOT_FOUND_KEPT) return;
    const oldest = await this.rows<{ path: string }>(`SELECT path FROM not_found ORDER BY last_at, path LIMIT ${count - NOT_FOUND_KEPT}`);
    for (const row of oldest) await this.run('DELETE FROM not_found WHERE path = ?', [row.path]);
  }

  /**
   * Forgets what Search Console was read with while it was in the program
   * (ADR 0077 d3): it is an extension now (ADR 0129), which keeps its own key.
   */
  async forgetSearchConsole(): Promise<void> {
    await this.run(`DELETE FROM meta WHERE ${this.dialect.key} = ?`, ['searchconsole']);
  }

  /** The key that proves to IndexNow the site is the one telling it (ADR 0063 d2), made the first time it is asked for. */
  async indexNowKey(): Promise<string> {
    const kept = await this.getMeta(INDEXNOW_KEY);
    if (typeof kept === 'string' && isIndexNowKey(kept)) return kept;
    const key = crypto.randomUUID().replace(/-/g, '');
    await this.setMeta(INDEXNOW_KEY, key);
    return key;
  }

  /** The addresses not found, the most asked for first. */
  async notFound(): Promise<NotFound[]> {
    const rows = await this.rows<{ path: string; hits: number | string; last_at: string; referrer: string }>('SELECT path, hits, last_at, referrer FROM not_found ORDER BY hits DESC, last_at DESC, path');
    return rows.map((r) => ({ path: r.path, hits: Number(r.hits), lastAt: r.last_at, referrer: r.referrer }));
  }

  /** Forgets one address not found, or all of them. */
  async forgetNotFound(path: string | null): Promise<void> {
    if (path === null) await this.run('DELETE FROM not_found');
    else await this.run('DELETE FROM not_found WHERE path = ?', [path]);
  }

  async setStatsZone(zone: string): Promise<void> {
    await this.setMeta('stats:zone', zone);
  }

  /** The site's day the clock last looked at, for the lists kept by "today" (ADR 0109 d3, amended); '' before the first. */
  async listsDay(): Promise<string> {
    const day = await this.getMeta('lists:day');
    return typeof day === 'string' ? day : '';
  }

  async setListsDay(day: string): Promise<void> {
    await this.setMeta('lists:day', day);
  }

  /** The tables of the parts turned on at least once, which a backup holds besides the site's own. */
  protected async optionalTables(): Promise<string[]> {
    const optional: string[] = [];
    for (const table of [...BACKED_UP_VISITOR_TABLES, ...BACKED_UP_SHOP_TABLES]) if (await this.hasTable(table)) optional.push(table);
    return optional;
  }

  /**
   * Every row a backup holds (ADR 0051 d1), table by table, a few at a time so
   * that a site with many pictures is never all in memory. Bytes come as
   * Uint8Array, whichever database gave them.
   */
  async *backupRows(): AsyncGenerator<{ table: string; row: Row }> {
    // The visitors' tables, once the owner has turned the accounts on (ADR 0064 d6); the shop's, once it was (ADR 0065).
    const optional = await this.optionalTables();
    // The library's files are carried in the backup as they always were, as each row's `bytes` (ADR 0100 d6): from the files, or from the database before they were moved out of it.
    const inDatabase = await this.hasColumn('media', 'bytes');
    for (const table of [...BACKUP_TABLES, ...optional]) {
      const key = TABLE_KEYS[table] as string[];
      // The files products give (ADR 0126 d2) are carried the same way.
      // And the versions of the library's documents (ADR 0169 d4), by the file each names.
      const withFile = ((table === 'media' || table === 'media_variants') && !inDatabase) || table === 'shop_files' || table === 'document_versions';
      const order = key.map((column) => (column === 'key' ? this.dialect.key : column)).join(', ');
      const step = table === 'media' || table === 'media_variants' || table === 'extension_files' || table === 'font_files' || table === 'shop_files' || table === 'document_versions' ? 20 : 500;
      for (let offset = 0; ; offset += step) {
        const rows = await this.rows(`SELECT * FROM ${table} ORDER BY ${order} LIMIT ${step} OFFSET ${offset}`);
        for (const row of rows) {
          if (table === 'meta' && NOT_BACKED_UP_META.includes(String(row.key))) continue;
          // Only a file's bytes are bytes; a text a database gives as bytes is read as text, so it goes back into any of the three.
          const asRead = (column: string, value: unknown): unknown =>
            !(value instanceof Uint8Array) ? value : column === 'bytes' ? new Uint8Array(value) : new TextDecoder().decode(value);
          const read = Object.fromEntries(Object.entries(row).map(([column, value]) => [column, asRead(column, value)]));
          if (withFile) {
            const file = table === 'document_versions' ? await this.shopRead(String(row.file)) : table === 'shop_files' ? await this.shopRead(String(row.name)) : await this.files.read(String(row.name));
            // A file lost from the folder is left out with its row: the backup says what the site can show.
            if (!file) continue;
            read.bytes = new Uint8Array(await file.arrayBuffer());
          }
          yield { table, row: read };
        }
        if (rows.length < step) break;
      }
    }
  }

  /**
   * Replaces everything the site keeps with the rows given (ADR 0051 d5), in
   * one transaction: rows that cannot be read leave the site as it was. What
   * belongs to this server and not to the site stays: who is signed in (while
   * their account is still there), the backup settings and Valkey's address.
   * A row of a table or a column this program does not know is refused.
   */
  async restoreRows(rows: AsyncIterable<{ table: string; row: Row }>, schema = SCHEMA_VERSION): Promise<number> {
    // A backup made by a newer program may hold what this one cannot read (ADR 0098 d5).
    if (schema > SCHEMA_VERSION) throw new NewerDatabase(schema, SCHEMA_VERSION, '');
    let count = 0;
    // The settings come first in a backup. A site whose visitor accounts were ever turned on has their
    // tables, made before the transaction: on MySQL, making a table ends one (ADR 0064 d6).
    const iterator = rows[Symbol.asyncIterator]();
    const ahead: { table: string; row: Row }[] = [];
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      ahead.push(next.value);
      if (next.value.table !== 'meta') break;
    }
    if (ahead.some(({ table, row }) => table === 'meta' && row.key === VISITOR_SETTINGS)) await this.database().make(visitorSchema(this.kind));
    // So does a site whose shop was ever turned on (ADR 0065).
    if (ahead.some(({ table, row }) => table === 'meta' && row.key === SHOP_SETTINGS)) await this.database().make(shopSchema(this.kind));
    const optional = await this.optionalTables();
    const all = async function* (): AsyncGenerator<{ table: string; row: Row }> {
      yield* ahead;
      for (let next = await iterator.next(); !next.done; next = await iterator.next()) yield next.value;
    };
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[] = []) => tx.unsafe(this.dialect.params(query), params);
      await run(`DELETE FROM meta WHERE ${this.dialect.key} NOT IN (${marks(NOT_BACKED_UP_META)})`, NOT_BACKED_UP_META);
      for (const table of [...BACKUP_TABLES, ...optional]) if (table !== 'meta') await run(`DELETE FROM ${table}`);
      // A backup from before the statistics were an extension holds their totals: they go to its rows (ADR 0062 d8).
      const visits: VisitRow[] = [];
      for await (const { table, row: given } of all()) {
        let row = given;
        if (table === 'visits') {
          visits.push({ day: String(row.day), kind: String(row.kind) as Kind, name: String(row.name ?? ''), hits: Number(row.hits) || 0 });
          count++;
          continue;
        }
        const columns = TABLE_COLUMNS[table];
        if (!columns || !([...BACKUP_TABLES, ...optional] as readonly string[]).includes(table)) throw new Error(`a backup holds a table this program does not know: ${table}`);
        if (table === 'meta' && NOT_BACKED_UP_META.includes(String(row.key))) continue;
        // A file of the library goes to where files are kept, and its row without it (ADR 0100 d6).
        if ((table === 'media' || table === 'media_variants' || table === 'shop_files' || table === 'document_versions') && row.bytes instanceof Uint8Array) {
          const { bytes, ...rest } = row;
          // A file sold, or a document's version, goes to where they are kept, never to a public bucket (ADR 0163, ADR 0169 d6).
          if (table === 'document_versions') await this.shop.write(String(row.file), bytes as Uint8Array);
          else await (table === 'shop_files' ? this.shop : this.files).write(String(row.name), bytes as Uint8Array);
          row = rest;
        }
        const names = Object.keys(row);
        const unknown = names.find((name) => !columns.includes(name));
        if (unknown) throw new Error(`a backup holds a column this program does not know: ${table}.${unknown}`);
        await run(`INSERT INTO ${table} (${names.map((n) => (n === 'key' ? this.dialect.key : n)).join(', ')}) VALUES (${marks(names)})`, names.map((n) => row[n]));
        count++;
      }
      await this.addStatsRows(run, visits);
      await run('DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users)');
      await run('DELETE FROM session_info WHERE user_id NOT IN (SELECT id FROM users)');
      await run('DELETE FROM passkeys WHERE user_id NOT IN (SELECT id FROM users)');
      await run('DELETE FROM links WHERE user_id NOT IN (SELECT id FROM users) AND user_id <> ?', ['']);
      if (optional.includes('visitors')) {
        await run('DELETE FROM visitor_sessions WHERE visitor_id NOT IN (SELECT id FROM visitors)');
        await run('DELETE FROM visitor_links WHERE visitor_id NOT IN (SELECT id FROM visitors)');
        if (optional.includes('visitor_levels')) await run('DELETE FROM visitor_levels WHERE visitor_id NOT IN (SELECT id FROM visitors)');
        if (optional.includes('visitor_pictures')) await run('DELETE FROM visitor_pictures WHERE visitor_id NOT IN (SELECT id FROM visitors)');
      }
    });
    // Its rows are in the shape of the version it was made at: the same steps bring them forward.
    await this.setMeta(SCHEMA, schema);
    await this.migrate(schema);
    // The table of field values is not in a backup: it is made again from the entries (ADR 0109 d3).
    await this.refreshEntryValues();
    // The files of the library the site had before, which the backup does not name, go (ADR 0100 d6).
    await this.forgetMediaFiles();
    await this.touch();
    return count;
  }
}

/** What changes what visitors see: each says so once it is done (ADR 0044). */
const TOUCHING = [
  'setSite',
  'addSiteFont',
  'deleteSiteFont',
  'setForms',
  'setRedirects',
  'publishSiteStyle',
  'publishTemplate',
  'publishSitePage',
  'publish',
  'movePage',
  'splitTranslation',
  'deleteTranslation',
  'deletePage',
  'lockPage',
  'setAudience',
  // Turning visitor accounts on or off shows or hides "My account" in the menu (ADR 0064 d8).
  'setVisitorSettings',
  // Turning the shop on or off shows or hides each product's Buy part (ADR 0065 d10).
  'setShopSettings',
  'publishSection',
  'deleteSection',
  'publishEntry',
  'deleteEntry',
  'putBack',
  'setMediaFocus',
  'deleteMedia',
  'addComment',
  'approveComment',
  'deleteComment',
  'deleteCommentsFrom',
  'setConversation',
  'toggleVote',
  'toggleReaction',
  'hideComment',
  'forgetVisitorConversations',
  'setEntryAuthor',
  'setProfile',
  'removeUser',
  // A Documents block may list a category (ADR 0169 d9): a document or a category changed draws the pages that list it.
  'addDocument',
  'addDocumentVersion',
  'restoreDocumentVersion',
  'setDocument',
  'deleteDocument',
  'addDocumentCategory',
  'setDocumentCategory',
  'deleteDocumentCategory',
] as const;
for (const name of TOUCHING) {
  const done = Store.prototype[name] as (this: Store, ...args: unknown[]) => Promise<unknown>;
  Object.defineProperty(Store.prototype, name, {
    value: async function (this: Store, ...args: unknown[]): Promise<unknown> {
      const result = await done.apply(this, args);
      await this.touch();
      return result;
    },
    writable: true,
    configurable: true,
  });
}

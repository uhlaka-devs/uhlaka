/**
 * The database's schema version and the numbered steps between versions
 * (ADR 0098 d5).
 *
 * The tables in `store.ts` always have the newest shape: a new database is
 * made in it and stamped with `SCHEMA_VERSION`, and never runs a step. A
 * database made by an older program says which version it is at (one made
 * before there were versions is at 1) and is brought forward one step at a
 * time, each step recorded as soon as it is done. A program that meets a
 * database newer than it knows refuses to open it, so it never writes into a
 * shape it does not understand.
 *
 * A step is written so that running it again after it was cut short does no
 * harm: MySQL ends a transaction at every change of a table, and a step may
 * write files outside the database, so a step is not undone as a whole.
 * Before the first step an existing site is backed up (`Store.open`'s
 * `beforeMigrating`), and a backup made at an older version is brought
 * forward by the same steps when it is put back.
 */
import type { Database, Store } from './store.ts';
import { visitorSchema } from '../parts/visitors/schema.ts';

export interface Migration {
  /** The version the database is at once this step is done: 2, 3, … in order, none skipped. */
  to: number;
  /** What it changes, in a line: said in the log when it runs. */
  what: string;
  /**
   * Brings a database from `to - 1` to `to`. Tables a version adds are made
   * by the schema before the steps run (`CREATE TABLE IF NOT EXISTS`); a step
   * changes what is already there: a column, the rows, files.
   */
  up: (db: Database, store: Store) => Promise<void>;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    to: 2,
    what: 'who saved each page, section and entry last, and who has one open (ADR 0098 d1, d2)',
    // Two new tables, `saved_by` and `editing`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 3,
    what: "the media library's files moved out of the database, to a folder or an S3 storage (ADR 0100 d1)",
    // A new table, `media_focus`, which the schema makes; the files leave `media` and `media_variants`, then their `bytes` columns go.
    up: async (_db, store) => {
      await store.moveMediaOut();
    },
  },
  {
    to: 4,
    what: 'keys for the public API (ADR 0101 d2)',
    // A new table, `api_keys`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 5,
    what: 'webhooks and what was sent to them (ADR 0102)',
    // Two new tables, `webhooks` and `webhook_deliveries`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 6,
    what: 'two-factor sign-in (ADR 0105 d5)',
    // Two new tables, `two_factor` and `two_factor_codes`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 7,
    what: 'passkeys, the activity log and what each session shows (ADR 0106)',
    // Three new tables, `passkeys`, `activity` and `session_info`, which the schema makes; sessions started before show without a browser or an address.
    up: async () => {},
  },
  {
    to: 8,
    what: 'browsers that signed someone in, and paused API keys (ADR 0108)',
    // Two new tables, `known_browsers` and `api_key_paused`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 9,
    what: 'the table of field values that lists are filtered and ordered by (ADR 0109 d3)',
    // A new table, `entry_values`, which the schema makes; it is filled from what is published.
    up: async (_db, store) => {
      await store.refreshEntryValues();
    },
  },
  {
    to: 10,
    what: 'files sent with a form (ADR 0107 d5)',
    // A new table, `message_files`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 11,
    what: 'the mail queue keeps where a reader leaves a list (ADR 0115 d3)',
    // The queue is made only once a part that sends is on: a site whose queue is made gains the column, empty.
    up: async (db, store) => {
      if (!(await store.hasTable('mail_queue')) || (await store.hasColumn('mail_queue', 'unsubscribe'))) return;
      await db.run(`ALTER TABLE mail_queue ADD COLUMN unsubscribe ${db.kind === 'sqlite' ? 'TEXT' : 'VARCHAR(2000)'} NOT NULL DEFAULT ''`);
    },
  },
  {
    to: 12,
    what: 'a comment may answer another and be written by a visitor signed in (ADR 0120 d1)',
    // One new table, `comment_threads`, which the schema makes; the comments that were there answer nothing.
    up: async () => {},
  },
  {
    to: 13,
    what: 'topics, questions, votes, reports, reactions, following and notices (ADR 0120 d2–d6)',
    // New tables beside comments, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 14,
    what: 'Search Console leaves the program for an extension: the key it kept is forgotten (ADR 0129)',
    // A service account's private key is not left behind where nothing reads it; the owner gives it to the extension.
    up: async (_db, store) => {
      await store.forgetSearchConsole();
    },
  },
  {
    to: 15,
    what: "a visitor's picture on their profile (ADR 0130)",
    // One new table beside the visitors' own, made only where the accounts were ever turned on; nothing that was there changes.
    up: async (db, store) => {
      if (await store.hasTable('visitors')) await db.make(visitorSchema(db.kind));
    },
  },
  {
    to: 16,
    what: 'API keys may have an end date (ADR 0133 d4)',
    // A new table, `api_key_ends`, which the schema makes; the keys that were there have no end.
    up: async () => {},
  },
  {
    to: 17,
    what: "a long conversation's summary, written by the AI extension and approved by a moderator (ADR 0120 d7)",
    // A new table, `conversation_summaries`, which the schema makes; no conversation has one yet.
    up: async () => {},
  },
  {
    to: 18,
    what: "the mail queue keeps a newsletter's issue drawn in HTML beside its text (ADR 0148 d5)",
    // The queue is made only once a part that sends is on: a site whose queue is made gains the column, empty.
    up: async (db, store) => {
      if (!(await store.hasTable('mail_queue')) || (await store.hasColumn('mail_queue', 'html'))) return;
      // MySQL gives a long text no default: there it may be empty (NULL), which is read as none.
      await db.run(`ALTER TABLE mail_queue ADD COLUMN html ${db.kind === 'mysql' ? 'LONGTEXT NULL' : "TEXT NOT NULL DEFAULT ''"}`);
    },
  },
  {
    to: 19,
    what: "two-factor secrets sealed with the site's key, and backup codes that say how they are kept (ADR 0106, amended 2026-12-18)",
    // The secret's column grows to hold a sealed secret (Postgres and MySQL; SQLite has no lengths), the codes gain their
    // version (1 for those already there: they stay valid until used or replaced), and every secret is sealed.
    up: async (db, store) => {
      if (db.kind === 'postgres') await db.run('ALTER TABLE two_factor ALTER COLUMN secret TYPE TEXT');
      if (db.kind === 'mysql') await db.run('ALTER TABLE two_factor MODIFY secret TEXT NOT NULL');
      if (!(await store.hasColumn('two_factor_codes', 'version'))) await db.run('ALTER TABLE two_factor_codes ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
      await store.sealTwoFactorSecrets();
    },
  },
  {
    to: 20,
    what: "the site's key for signing in moves out of the database, and every two-factor secret is sealed again with it (ADR 0106, amended 2026-12-20)",
    // The key outside the database is made (or read from UHLAKA_AUTH_KEY), every secret sealed with the one in `meta` is
    // sealed again with it, and the one in `meta` is deleted. A program from before would look for it there: it refuses the
    // database by this version, and `uhlaka rollback` writes the key back for it (`keyForOlderProgram`).
    up: async (_db, store) => {
      await store.settleKeyForSigningIn();
    },
  },
  {
    to: 21,
    what: 'the trash: pages, sections and entries deleted, kept for 30 days (ADR 0155)',
    // A new table, `trash`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 22,
    what: 'notes between colleagues on pages, sections and entries (ADR 0160)',
    // A new table, `notes`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 23,
    what: 'proposals: changes to pages, the menu and the style, taken or refused at once (ADR 0166)',
    // Two new tables, `proposals` and `proposal_changes`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 24,
    what: 'names an extension holds while one of its actions runs (ADR 0110 d6)',
    // A new table, `extension_claims`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
  {
    to: 25,
    what: "the library's documents get a category, versions and an address that does not change (ADR 0169 d8)",
    // Four new tables, which the schema makes; every document of the library becomes one of them, in no category, published,
    // its file kept where files sold are (ADR 0163), and the pages that link to it lead to its new address.
    up: async (_db, store) => {
      await store.documentsFromMedia();
    },
  },
  {
    to: 26,
    what: "where the library's documents and categories came from, by plugin, and their old addresses, so a second import of a package updates them (ADR 0169 d11)",
    // A new table, `document_sources`, which the schema makes; nothing that was there changes.
    up: async () => {},
  },
];

/** The schema version from which the site's key for signing in is kept outside the database. */
export const KEY_OUTSIDE = 20;

/** The newest version this program knows: what a new database is stamped with. */
export const SCHEMA_VERSION: number = MIGRATIONS.at(-1)?.to ?? 1;

/** The steps from version `from` to the newest, in order. */
export const stepsFrom = (from: number): Migration[] => MIGRATIONS.filter((m) => m.to > from);

/** A database written by a newer program than this one. */
export class NewerDatabase extends Error {
  constructor(
    readonly found: number,
    readonly known: number,
    readonly program: string,
  ) {
    super(
      `this database is at schema version ${found}${program ? `, written by Uhlaka ${program}` : ''}; this program knows up to version ${known}. ` +
        'Update the program (uhlaka update), or put back a backup made before the newer version was installed (uhlaka rollback).',
    );
  }
}

// Each version follows the one before it, so a database is never left between two.
MIGRATIONS.forEach((m, i) => {
  if (m.to !== i + 2) throw new Error(`migration ${i + 1} brings the database to ${m.to}, not ${i + 2}`);
});

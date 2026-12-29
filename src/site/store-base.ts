/**
 * The store's base (ADR 0001 d9): its database, files and events, the site's settings and style, the types' pages and the pages the program draws.
 * The class is split into parts by what they keep, each extending the one
 * before; `Store` (store.ts) is the last and the one the program uses.
 */
import { SQL } from 'bun';
import { D1_PARAMS } from './d1.ts';
import { type FontFace, typeIn, contactForm, normalizeForms, type Block, type ExtensionPackage, READY_LAYOUTS, type Focus, type MediaKind, type DocumentLimit, normalizePage, normalizePost, normalizeRedirects, normalizeSite, type Audience, slugify, cleanWords, defaultTemplate, type Words, type Page, parseSiteStyle, type Redirect, POSTS_TYPE, contentTypes, languageName, prefixOf, baseSlug, keepWords, languageOf, localizeBlocks, type PageTranslation, placePages, wordsFrom, isObject, typeById, type ContentType, listed, type ExtensionEventName, type Site, type SiteStyle, isSitePage, type Closed, normalizeClosed, type SitePage, withOwnPart, fieldValueRows, type KeptPart, normalizeKept } from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { DAYS_KEPT, KINDS, summed } from '../../extensions/stats/rows.ts';
import { type PackageSignature } from './signature.ts';
import { VERSION } from './version.ts';
import { NewerDatabase, SCHEMA_VERSION, stepsFrom } from './migrations.ts';
import { type MediaFiles, memoryFiles } from './media-files.ts';
import { BACKED_UP_VISITOR_TABLES, VISITOR_TABLES, visitorTable } from '../parts/visitors/schema.ts';
import { BACKED_UP_SHOP_TABLES, SHOP_TABLES, shopTable } from '../parts/shop/schema.ts';
import type { UpdateNote } from './rollback.ts';
import { type ApiKey, cleanScopes } from './api-keys.ts';
import { hkdfSync } from 'node:crypto';
import { openSecret } from './totp.ts';
import { type AuthKeyPlace } from './auth-key.ts';
import { type DatabaseKind, type Dialect, DIALECTS, marks, SQLITE } from './store-schema.ts';
import { type VisitRow, type SiteEvent, type ColleagueNote, type Passkey, type OpenOptions, STYLE_KEY, PUBLISHED_STYLE_KEY } from './store-types.ts';
import type { Store } from './store.ts';
import './languages.ts';


/** A key drawn from the site's key for one use (HKDF-SHA-256); the same for a key kept anywhere. */
export const drawnKey = (root: Buffer, use: 'totp' | 'backup' | 'earlier'): Buffer => Buffer.from(hkdfSync('sha256', root, Buffer.alloc(0), `uhlaka ${use} v1`, 32));

/** A sealed value opened with a key, or null when that key or that person is not the one it was sealed with. */
export const tryOpen = (key: Buffer, id: string, kept: string): string | null => {
  try {
    return openSecret(key, id, kept);
  } catch {
    return null;
  }
};

/** What is kept with translations: a page, or a section (ADR 0033). */
export type Kept = 'page' | 'section';

/** An installed extension (ADR 0026). */
export interface InstalledExtension extends ExtensionPackage {
  sha256: string;
  /** On, and working with this version of the program: what the site acts on. */
  enabled: boolean;
  /** As the owner set its switch; it stays while the extension is off for its version (ADR 0096 d4). */
  switchedOn: boolean;
  /** Why it is off for this version of the program, or null (ADR 0096 d4). */
  outside: string | null;
  /** The signature its package carries (ADR 0096 d2): a new version must carry the same key's. */
  signature: PackageSignature | null;
  installedAt: string;
}
/** A row an extension keeps: its fields and an id. */
export type ExtensionRow = Record<string, unknown> & { id: string };

/** One write of an extension's action, held until the action answers (ADR 0110 d3). */
export type ExtensionWorkOp =
  | { k: 'save'; collection: string; id: string; data: Record<string, unknown>; unique: string[]; fresh: boolean }
  | { k: 'delete'; collection: string; id: string }
  | { k: 'add'; collection: string; id: string; fresh: Record<string, unknown>; by: Record<string, number> }
  | { k: 'take'; collection: string; id: string; by: Record<string, number> }
  | { k: 'later'; id: string; action: string; input: unknown; due: string }
  | { k: 'file.put'; id: string; order: string; name: string; type: string; buyer: boolean; bytes: Uint8Array }
  | { k: 'file.remove'; id: string };

/** Why the program turned an extension off by itself (ADR 0110 d2), shown on the Extensions screen until the owner turns it on. */
export interface ExtensionStopped {
  reason: string;
  at: string;
  crashes: number;
}

/** A file an extension kept for an order (ADR 0076 d4.4), as it is listed. */
export interface ExtensionFile {
  id: string;
  extension: string;
  order: string;
  name: string;
  type: string;
  /** The buyer sees it on the order's page. */
  buyer: boolean;
  size: number;
  createdAt: string;
}

/** A unique field's value as it is kept (ADR 0076 d4.5): text up to 255 characters; empty is not kept. */
export const uniqueValue = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null;
  return text === null ? null : text.slice(0, 255);
};

/** A publication set for later (ADR 0039): a page (`page`) or an entry of a type, by its address, at an ISO time. */
export interface Scheduled {
  kind: string;
  slug: string;
  at: string;
}

/** One stored file, as the editor lists it: an image, or a document, sound or video (ADR 0046). */
export interface MediaItem {
  name: string;
  kind: MediaKind;
  /** Where a page points to show it. */
  path: string;
  type: string;
  size: number;
  /** The file's name in the library: the name it was uploaded under, until someone renames it (ADR 0072 d2). */
  label: string;
  /** The words for people who cannot see the picture, offered when it is put on a page (ADR 0072 d3); '' for none. */
  alt: string;
  /** When it was uploaded. */
  uploadedAt: string;
  /** How wide and high it is, when its bytes say (ADR 0005 d8); 0 when they do not. */
  width: number;
  height: number;
  /** The widths of the smaller copies it has. */
  variants: number[];
  /** The point that stays in sight when a page crops the picture (ADR 0100 d4); none: the middle. */
  focus?: Focus;
  /**
   * A document of the library (ADR 0169 d1): its name, the end of its fixed
   * address (`path`), its category, whether it is published, who may open it
   * and how many versions it has. `name` is then its current version's file.
   */
  document?: { name: string; category: string; published: boolean; limit: DocumentLimit; versions: number };
}


/** The words downloaded packs give an extension, by language (ADR 0137 d5): none until the server says where they are. */
export let packWords: (name: string) => Record<string, Record<string, string>> = () => ({});
export function useExtensionPackWords(words: (name: string) => Record<string, Record<string, string>>): void {
  packWords = words;
}
export const mergeWords = (own: Record<string, Record<string, string>>, packed: Record<string, Record<string, string>>): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = { ...own };
  for (const [language, words] of Object.entries(packed)) out[language] = { ...(own[language] ?? {}), ...words };
  return out;
};


export type Row = Record<string, unknown>;

export const colleagueNoteOf = (r: Row): ColleagueNote => ({
  id: String(r.id),
  kind: String(r.kind),
  slug: String(r.slug),
  block: String(r.block),
  language: String(r.language),
  parent: String(r.parent),
  userId: String(r.user_id),
  name: String(r.name),
  via: String(r.via),
  forId: String(r.for_id),
  text: String(r.body),
  at: String(r.at),
  editedAt: String(r.edited_at),
  doneAt: String(r.done_at),
  doneBy: String(r.done_by),
});
export const REQUIRE_SECOND_FACTOR = 'accounts:second-factor-required';
export const apiKeyOf = (row: Row): ApiKey => ({
  id: String(row.id),
  userId: String(row.user_id),
  name: String(row.name),
  scopes: cleanScopes(String(row.scopes).split(' ')),
  review: Number(row.review) === 1,
  createdAt: String(row.created_at),
  usedAt: row.used_at ? String(row.used_at) : '',
  pausedAt: row.paused_at ? String(row.paused_at) : '',
  endsAt: row.ends_at ? String(row.ends_at) : '',
});
/** How many browsers are remembered for a person (ADR 0108 d1); the one seen longest ago goes first. */
export const KNOWN_BROWSERS_MAX = 20;
export const passkeyOf = (r: Row): Passkey => ({
  id: String(r.id),
  userId: String(r.user_id),
  name: String(r.name),
  publicKey: String(r.public_key),
  alg: Number(r.alg),
  signCount: Number(r.sign_count),
  transports: String(r.transports ?? '').split(' ').filter(Boolean),
  createdAt: String(r.created_at),
  usedAt: r.used_at ? String(r.used_at) : '',
});
export const SESSION_DAYS = 30;
/** A secret is kept only as its hash: a copy of the database does not sign anyone in. */
export const hashOf = (secret: string): string => new Bun.CryptoHasher('sha256').update(secret).digest('hex');
export const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

/** A type's page is cleaned as a page's blocks are: the same rules, the same limits. */
export const cleanTemplate = (blocks: unknown[]): Block[] => normalizePage({ slug: '', title: 'template', blocks }).page.blocks;
/** A page of the site by its name; any other name is refused. */
export const siteId = (id: unknown): SitePage => {
  if (!isSitePage(id)) throw new Error('no such page of the site');
  return id;
};


/** Where the owner's choice of where the library's files are kept is (ADR 0100 d2); it belongs to the server, not in a backup. */
export const MEDIA_STORAGE = 'media:storage';

/** Where the schema version and the program that last opened the database are kept (ADR 0098 d5): neither is in a backup. */
export const SCHEMA = 'schema';
/** What the security checks found last (ADR 0133 d3). */
export const SECURITY_STATE = 'security:state';
export const PROGRAM = 'program';
/** The key that signs links to preview a draft (ADR 0098 d3): this server's, so a site put back elsewhere does not open its links. */
export const PREVIEW_SECRET = 'preview:secret';
/**
 * Where the site's key for what signs people in was kept until 2026-12-20
 * (ADR 0106, amended 2026-12-18): 32 random bytes from which the key that
 * seals the TOTP secrets and the key of the backup codes' HMAC are drawn.
 * Since 2026-12-20 the key is kept outside the database (`auth-key.ts`), and
 * one found here is moved out and deleted. It stays only on a Cloudflare
 * Worker given no `UHLAKA_AUTH_KEY`, and is written back for `uhlaka
 * rollback` to a program from before. Never in a backup.
 */
export const AUTH_KEY = 'auth:key';
/**
 * The keys that sealed before the one in use, sealed with it (ADR 0106,
 * amended 2026-12-20): only to check a backup code made under one of them,
 * which cannot be made again without the code. Opens nothing without the key
 * outside the database. Never in a backup.
 */
export const AUTH_EARLIER = 'auth:earlier';
/** What the program noted before it changed the site's shape (ADR 0098 d6), for `uhlaka rollback`. */
export const UPDATE_NOTE = 'update:note';

/**
 * The table of field values (ADR 0109 d3): one row for each value a
 * published entry holds in a field a list can keep or order by, kept when the
 * entry is published and dropped when it goes. Lists and the public API ask
 * it instead of reading every entry; uniqueness is asked of it too. It is
 * made again from the entries whenever in doubt, so it is never in a backup.
 */
export const VALUES_SCHEMA: Record<'sqlite' | 'postgres' | 'mysql', string[]> = {
  sqlite: [
    'CREATE TABLE IF NOT EXISTS entry_values (type TEXT NOT NULL, slug TEXT NOT NULL, field TEXT NOT NULL, text TEXT NOT NULL, num REAL)',
    'CREATE INDEX IF NOT EXISTS entry_values_text ON entry_values (type, field, text)',
    'CREATE INDEX IF NOT EXISTS entry_values_num ON entry_values (type, field, num)',
    'CREATE INDEX IF NOT EXISTS entry_values_entry ON entry_values (type, slug)',
  ],
  postgres: [
    'CREATE TABLE IF NOT EXISTS entry_values (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, field VARCHAR(64) NOT NULL, text VARCHAR(320) NOT NULL, num DOUBLE PRECISION)',
    'CREATE INDEX IF NOT EXISTS entry_values_text ON entry_values (type, field, text)',
    'CREATE INDEX IF NOT EXISTS entry_values_num ON entry_values (type, field, num)',
    'CREATE INDEX IF NOT EXISTS entry_values_entry ON entry_values (type, slug)',
  ],
  mysql: [
    `CREATE TABLE IF NOT EXISTS entry_values (type VARCHAR(191) NOT NULL, slug VARCHAR(191) NOT NULL, field VARCHAR(64) NOT NULL, text VARCHAR(320) NOT NULL, num DOUBLE, KEY entry_values_text (type, field, text), KEY entry_values_num (type, field, num), KEY entry_values_entry (type, slug)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  ],
};

/** What the shop tells extensions about an order (ADR 0065 d9). */
export type OrderEvent = 'order.made' | 'order.paid' | 'order.sent' | 'order.refunded';

/** An address visitors asked for that the site does not have (ADR 0063 d1). */
export interface NotFound {
  path: string;
  hits: number;
  /** When it was last asked for. */
  lastAt: string;
  /** The page that last led to it, as its host and path; empty when nothing did. */
  referrer: string;
}

/** Who sees each page, entry and type that is not for everyone (ADR 0064 d4). */
export const AUDIENCES = 'audiences';
/** How many days what was deleted stays in the trash (ADR 0155 d3). */
export const TRASH_DAYS = 30;
/** What the address of something in the trash starts with, in the tables kept beside it: no address can. */
export const TRASHED = '~';
export const trashKey = (id: string): string => `${TRASHED}${id}`;

/** Something in the trash, as the admin lists it (ADR 0155). `kind`: `page`, `section` or a type's id. */
export interface TrashItem {
  id: string;
  kind: string;
  slug: string;
  title: string;
  /** Whether visitors saw it: put back, they see it again. */
  published: boolean;
  /** Whose hand deleted it; '' when nobody is named. */
  userId: string;
  at: string;
}

/** A proposal as its table keeps it (ADR 0166). */
export interface ProposalRow {
  id: string;
  title: string;
  note: string;
  /** `open`, `sent`, `accepted`, `refused` or `back`. */
  state: string;
  user_id: string;
  /** The key's name, when a program or an agent made it. */
  via: string;
  /** Why it was refused. */
  answer: string;
  made_at: string;
  updated_at: string;
  decided_by: string;
  decided_at: string;
}

export interface ProposalChangeRow {
  /** `page:<slug>`, `site:<setting>` or `style`. */
  what: string;
  /** The page, the setting or the style as proposed, as JSON; `null` for a page taken away or a setting cleared. */
  doc: string;
  /** What visitors saw when it was first changed, as a hash. */
  base: string;
  at: string;
}

/** A page as its table keeps it. */
export interface PageRow {
  slug: string;
  position: number | string;
  draft: string;
  published: string | null;
  published_at: string | null;
  updated_at: string;
}

/** What a row of the trash keeps, to put it back as it was. */
export interface TrashDoc {
  draft: Record<string, unknown>;
  published: unknown;
  publishedAt?: string;
  position?: number;
  lock?: string;
  audience?: Audience;
}

/** Where visitor accounts' settings, the mail server and the messages' words are kept (ADR 0064). */
export const VISITOR_SETTINGS = 'visitors';
export const MAIL_SETTINGS = 'mail';
export const MAIL_TEMPLATES = 'mail:templates';
/** Where the shop's settings are kept (ADR 0065). */
export const SHOP_SETTINGS = 'shop';
export const SHOP_RATES = 'shop:rates';
/** Where the keys trusted to sign extensions are kept (ADR 0096 d2). */
export const EXTENSION_KEYS = 'extension:keys';

/** Plain queries, for a part of the program with tables of its own (ADR 0060 d3). Written with `?`. */
export interface Database {
  kind: DatabaseKind;
  rows: <T = Row>(query: string, params?: unknown[]) => Promise<T[]>;
  run: (query: string, params?: unknown[]) => Promise<void>;
  /** How many rows a change touched: the database's own answer. */
  changed: (query: string, params?: unknown[]) => Promise<number>;
  upsert: (table: string, columns: string[], key: string[], update: string[]) => string;
  /** Makes tables, as statements for this database. */
  make: (statements: string[]) => Promise<void>;
  /** The most values one statement may carry, when the database takes fewer than usual: 100 on D1 (ADR 0116 d2). */
  paramsAtMost?: number;
}

/** Where the IndexNow key is kept (ADR 0063 d2). */
export const INDEXNOW_KEY = 'indexnow:key';
/** How many addresses not found are kept (ADR 0063 d1). */
export const NOT_FOUND_KEPT = 500;
/** Where the backup settings and the last backup are kept; neither is in a backup (ADR 0051 d1). */
export const BACKUP_SETTINGS = 'backups';
export const BACKUP_LAST = 'backups:last';
/** Where the static host is set, what was sent to it, and how the uploads went (ADR 0086); the key is never in a backup (d3). */
export const UPLOAD_SETTINGS = 'upload';
export const UPLOAD_SENT = 'upload:sent';
export const UPLOAD_HISTORY = 'upload:history';
/** Meta that belongs to the server the site runs on, not to the site. */
export const NOT_BACKED_UP_META = [BACKUP_SETTINGS, BACKUP_LAST, 'valkey', UPLOAD_SETTINGS, UPLOAD_SENT, UPLOAD_HISTORY, SCHEMA, PROGRAM, PREVIEW_SECRET, AUTH_KEY, AUTH_EARLIER, UPDATE_NOTE, MEDIA_STORAGE];
/** The statistics extension (ADR 0062 d8), whose rows the totals kept before it are moved into. */
export const STATS = 'stats';
/** Every table a backup holds, in the order it is written and read back. Sessions and one-time links are not in it. */
export const BACKUP_TABLES = [
  'meta',
  'pages',
  'sections',
  'entries',
  'versions',
  'schedule',
  'media',
  'media_sizes',
  'media_variants',
  'media_texts',
  'media_focus',
  'document_categories',
  'documents',
  'document_versions',
  'document_addresses',
  'document_sources',
  'messages',
  'message_answers',
  'message_files',
  'comments',
  'comment_languages',
  'comment_threads',
  'conversations',
  'conversation_summaries',
  'comment_votes',
  'comment_reports',
  'reactions',
  'follows',
  'notice_settings',
  'users',
  'page_locks',
  'trash',
  'proposals',
  'proposal_changes',
  'extensions',
  'extension_rows',
  'extension_jobs',
  'extension_unique',
  'extension_later',
  'extension_files',
  'entry_authors',
  'entry_reviews',
  'notes',
  'user_bios',
  'user_pictures',
  'user_bar',
  'fonts',
  'font_files',
] as const;
/** Each table's columns and key, read from the schema, which says them once. */
export const TABLE_COLUMNS: Record<string, string[]> = {};
export const TABLE_KEYS: Record<string, string[]> = {};
for (const statement of [...SQLITE.schema, ...BACKED_UP_VISITOR_TABLES.map((t) => visitorTable(t) as string), ...BACKED_UP_SHOP_TABLES.map((t) => shopTable(t) as string)]) {
  const [, table, inside] = statement.match(/^CREATE TABLE IF NOT EXISTS (\w+) \((.*)\)$/) as RegExpMatchArray;
  const parts = (inside as string).split(/, (?![^()]*\))/);
  const key = parts.find((p) => p.startsWith('PRIMARY KEY'));
  TABLE_COLUMNS[table as string] = parts.filter((p) => !p.startsWith('PRIMARY KEY')).map((p) => p.split(' ')[0] as string);
  TABLE_KEYS[table as string] = key ? (key.match(/\((.*)\)/)?.[1] ?? '').split(', ') : parts.filter((p) => p.includes('PRIMARY KEY')).map((p) => p.split(' ')[0] as string);
}

/** A font of the site's own (ADR 0085 d6): its name, what the admin calls it, its faces. */
export interface SiteFont {
  name: string;
  label: string;
  faces: FontFace[];
  at: string;
}


/** A translation made as a copy (ADR 0024), as the page's translation (ADR 0032 d7). */
export function copyAsTranslation(page: Page, copy: Page): PageTranslation {
  const { fields, problem } = wordsFrom(page.blocks, copy.blocks);
  return {
    slug: '',
    title: copy.title === page.title ? '' : copy.title,
    description: copy.description === page.description ? '' : copy.description,
    fields: problem ? {} : fields,
    blocks: problem ? copy.blocks : null,
  };
}

/** Whether two places are the same: the same folder, or the same bucket and folder. */
export const samePlace = (a: MediaFiles, b: MediaFiles): boolean => a === b || (a.kind === b.kind && a.where === b.where);

export abstract class StoreBase {
  readonly kind: DatabaseKind;
  protected readonly dialect: Dialect;

  protected readonly listeners = new Set<(event: SiteEvent) => void>();
  protected readonly touched = new Set<() => void>();

  /** Where the library's files are kept (ADR 0100): set when the site is opened. */
  protected files: MediaFiles = memoryFiles();
  /** The folder on this computer they are kept in when no S3 storage is chosen (memory, for a site in memory). */
  protected local: MediaFiles = this.files;
  /**
   * Where the files sold and the pictures in reviews are kept (ADR 0163):
   * where the library's are, unless those are in an S3 storage, whose bucket
   * anyone reads at its public address; then the folder on the server, or the
   * private bucket the owner named.
   */
  protected shop: MediaFiles = this.files;
  /** The files sold that an older program left in the public bucket, moved out once the site is open (ADR 0163). */
  protected sweep: Promise<number> = Promise.resolve(0);

  /** On D1 (ADR 0116 d2) a transaction's writes are sent as one batch when it ends, so a write's count is not known inside it. */
  readonly batched: boolean;

  /** Where the site's key for signing in is kept (ADR 0106, amended 2026-12-20); null: in the database. */
  protected keyPlace: AuthKeyPlace | null = null;
  /** The site's key once it is settled, the first time a process needs it, and the keys that sealed before it. */
  protected keyReady: Promise<{ key: Buffer; earlier: Buffer[] }> | null = null;
  /** Where what the store does by itself is said (the log given when it was opened). */
  protected say: (line: string) => void = (line) => console.warn(line);

  protected constructor(protected readonly sql: SQL, kind: DatabaseKind, batched = false) {
    this.kind = kind;
    this.dialect = DIALECTS[kind];
    this.batched = batched;
  }

  /** Hears what happens in the site from now on (ADR 0041). Returns how to stop hearing it. */
  onEvent(listener: (event: SiteEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Tells what visitor accounts (ADR 0064 d7) and the shop (ADR 0065 d9) did:
   * they keep their tables apart and are loaded only while on, so they say it
   * themselves.
   */
  tell(name: 'account.made' | 'account.removed' | 'member.changed' | OrderEvent | 'invoice.made' | 'invoice.cancelled', data: Record<string, unknown>): void {
    this.emit(name, data);
  }

  /** Tells whoever listens. A listener's failure is its own: what happened has happened. */
  protected emit(name: ExtensionEventName, data: Record<string, unknown>): void {
    for (const listener of this.listeners) {
      try {
        listener({ name, data });
      } catch {
        // The change is made; a listener that throws is not the store's to answer for.
      }
    }
  }

  /** Whether another row of an extension's collection already keeps this unique value: asked first on D1, where the insert's count comes too late. */
  protected async uniqueTaken(extension: string, collection: string, field: string, value: string, id: string): Promise<boolean> {
    if (!this.batched) return false;
    return (await this.row('SELECT id FROM extension_unique WHERE extension = ? AND collection = ? AND field = ? AND value = ? AND id <> ?', [extension, collection, field, value, id])) !== null;
  }

  /** The schema version this database is at (ADR 0098 d5); one made before there were versions is at 1. */
  async schemaVersion(): Promise<number> {
    const found = Number(await this.getMeta(SCHEMA));
    return Number.isInteger(found) && found >= 1 ? found : 1;
  }

  /** The program that last opened this database, as it said its version; empty before ADR 0098. */
  async lastProgram(): Promise<string> {
    const found = await this.getMeta(PROGRAM);
    return typeof found === 'string' ? found : '';
  }

  /**
   * Runs the steps from version `from` to this program's (ADR 0098 d5), each
   * recorded once done, so a step cut short is the first to run next time.
   */
  async migrate(from: number, log: (line: string) => void = () => {}): Promise<number> {
    let at = from;
    for (const step of stepsFrom(from)) {
      log(`Bringing the database to schema version ${step.to}: ${step.what}.`);
      await step.up(this.database(), this as unknown as Store);
      await this.setMeta(SCHEMA, step.to);
      at = step.to;
    }
    return at;
  }

  /** What was noted before the last change of the site's shape (ADR 0098 d6), or null. */
  async updateNote(): Promise<UpdateNote | null> {
    const note = await this.getMeta(UPDATE_NOTE);
    if (!isObject(note) || typeof note.backup !== 'string' || !Number.isInteger(note.from)) return null;
    return { from: Number(note.from), to: Number(note.to), program: String(note.program ?? ''), by: String(note.by ?? ''), backup: note.backup, at: String(note.at ?? '') };
  }

  async setUpdateNote(note: UpdateNote): Promise<void> {
    await this.setMeta(UPDATE_NOTE, note);
  }

  /**
   * Takes away every table of the site but `meta`, which keeps what belongs to
   * this server (the backup settings, the static host), and says the database
   * is at `schema`: an older program then makes the tables in its own shape
   * and puts its backup back into them (ADR 0098 d7). Only `uhlaka rollback`
   * does this, after a backup of everything.
   */
  async dropSiteTables(schema: number): Promise<void> {
    const tables = [...this.dialect.schema, ...VISITOR_TABLES.map((t) => visitorTable(t) as string), ...SHOP_TABLES.map((t) => shopTable(t) as string)]
      .map((statement) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(statement)?.[1] ?? '')
      .filter((table) => table && table !== 'meta');
    for (const table of new Set([...tables, 'entry_values'])) await this.sql.unsafe(`DROP TABLE IF EXISTS ${table}`);
    await this.setMeta(SCHEMA, schema);
  }

  protected async prepare(options: OpenOptions): Promise<void> {
    if (this.kind === 'sqlite') await this.sql.unsafe('PRAGMA journal_mode = WAL');
    // Asked before the tables are made: a database without them is new, and takes the newest shape as it is.
    const existed = await this.hasTable('meta');
    const found = existed ? await this.schemaVersion() : SCHEMA_VERSION;
    if (found > SCHEMA_VERSION) throw new NewerDatabase(found, SCHEMA_VERSION, await this.lastProgram());
    const schema = [...this.dialect.schema, ...VALUES_SCHEMA[this.kind]];
    // On D1 each statement is a trip to the database, and every new isolate makes this check: sent as one batch,
    // it is one trip instead of seventy (about three seconds before a page, measured on Cloudflare).
    if (this.batched) await this.sql.begin(async (tx) => { for (const statement of schema) await tx.unsafe(statement); });
    else for (const statement of schema) await this.sql.unsafe(statement);
    if (!existed) await this.setMeta(SCHEMA, SCHEMA_VERSION);
    else if (found < SCHEMA_VERSION && !(await this.isEmpty())) await options.beforeMigrating?.(this as unknown as Store, found, SCHEMA_VERSION);
    if (found < SCHEMA_VERSION) await this.migrate(found, options.log);
    // A site made before there were content types kept its posts in a table of their own (ADR 0010). Only SQLite files are that old.
    if (this.kind === 'sqlite' && (await this.rows("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'posts'")).length) {
      await this.sql.begin(async (tx) => {
        await tx.unsafe(`INSERT OR IGNORE INTO entries (type, slug, draft, published, published_at, updated_at)
          SELECT '${POSTS_TYPE}', slug, draft, published, published_at, updated_at FROM posts`);
        await tx.unsafe('DROP TABLE posts');
      });
    }
    await this.listOldBlog();
    await this.moveCopies();
    await this.keepOldContactForm();
    await this.moveVisits();
    if ((await this.lastProgram()) !== VERSION) await this.setMeta(PROGRAM, VERSION);
  }

  /**
   * The totals kept before the statistics were an extension (ADR 0062 d8):
   * moved into its rows, where it finds them once it is installed, and the
   * table goes. A database that never had them has nothing to move.
   */
  protected async moveVisits(): Promise<void> {
    let rows: VisitRow[];
    try {
      rows = await this.rows<VisitRow>('SELECT day, kind, name, hits FROM visits');
    } catch {
      return;
    }
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[] = []) => tx.unsafe(this.dialect.params(query), params);
      await this.addStatsRows(run, rows);
      await run('DROP TABLE visits');
    });
  }

  /**
   * Adds old totals to the statistics' rows: every month's, and the days'
   * that the extension still keeps. Its own code adds the same way, to rows of
   * the same names (`extensions/stats/rows.ts`).
   */
  protected async addStatsRows(run: (query: string, params?: unknown[]) => Promise<unknown>, rows: readonly VisitRow[], now = Date.now()): Promise<void> {
    const oldest = new Date(now - (DAYS_KEPT + 1) * 86_400_000).toISOString().slice(0, 10);
    const totals = rows.filter((r) => (KINDS as readonly string[]).includes(r.kind) && /^\d{4}-\d{2}-\d{2}$/.test(r.day)).map((r) => ({ day: r.day, kind: r.kind, name: r.name, hits: Number(r.hits) || 0 }));
    const at = new Date(now).toISOString();
    for (const one of summed(totals)) {
      if (one.collection === 'days' && (one.row as { day: string }).day < oldest) continue;
      const [before] = (await run('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [STATS, one.collection, one.id])) as { data: string }[];
      if (before) {
        const data = JSON.parse(before.data) as Record<string, unknown>;
        await run('UPDATE extension_rows SET data = ?, updated_at = ? WHERE extension = ? AND collection = ? AND id = ?', [JSON.stringify({ ...data, hits: (Number(data.hits) || 0) + one.hits }), at, STATS, one.collection, one.id]);
      } else {
        await run('INSERT INTO extension_rows (extension, collection, id, data, updated_at) VALUES (?, ?, ?, ?, ?)', [STATS, one.collection, one.id, JSON.stringify({ ...one.row, hits: one.hits }), at]);
      }
    }
  }

  /**
   * A translation made as a copy under its language's prefix (ADR 0024) moves
   * into the page it is of (ADR 0032 d7): as words by field when it has the
   * same blocks, as the page split for its language otherwise. Its draft and
   * its publication move separately. A page only in another language stays.
   */
  protected async moveCopies(): Promise<void> {
    const site = await this.site();
    if (site.languages.length === 0) return;
    const rows = await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM pages');
    const bySlug = new Map(rows.map((row) => [String(row.slug), row]));
    for (const row of rows) {
      const slug = String(row.slug);
      const language = languageOf(site, slug);
      const main = bySlug.get(baseSlug(site, slug));
      if (language === site.language || !main) continue;
      const into = (target: string, copy: string): string => {
        const page = normalizePage(JSON.parse(target)).page;
        page.translations = { ...page.translations, [language]: copyAsTranslation(page, normalizePage(JSON.parse(copy)).page) };
        return JSON.stringify(page);
      };
      main.draft = into(main.draft, row.draft);
      if (main.published && row.published) main.published = into(main.published, row.published);
      await this.run('UPDATE pages SET draft = ?, published = ? WHERE slug = ?', [main.draft, main.published, main.slug]);
      await this.run('DELETE FROM pages WHERE slug = ?', [slug]);
      await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', ['page', slug]);
    }
  }

  async close(): Promise<void> {
    await this.sql.close();
  }

  /** Every row a query returns. Written with `?`; the dialect turns that into what the database wants. */
  protected async rows<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return [...((await this.sql.unsafe(this.dialect.params(query), params)) as T[])];
  }

  protected async row<T = Row>(query: string, params: unknown[] = []): Promise<T | null> {
    return (await this.rows<T>(query, params))[0] ?? null;
  }

  protected async run(query: string, params: unknown[] = []): Promise<void> {
    await this.sql.unsafe(this.dialect.params(query), params);
  }

  /** How many rows a change touched: the database's own answer, so two requests cannot both win. */
  protected async changed(query: string, params: unknown[] = []): Promise<number> {
    return Number(((await this.sql.unsafe(this.dialect.params(query), params)) as { count?: number }).count ?? 0);
  }

  protected async getMeta(key: string): Promise<unknown> {
    const row = await this.row<{ value: string }>(`SELECT value FROM meta WHERE ${this.dialect.key} = ?`, [key]);
    return row ? JSON.parse(row.value) : null;
  }

  protected async setMeta(key: string, value: unknown): Promise<void> {
    await this.run(this.dialect.upsert('meta', [this.dialect.key, 'value'], [this.dialect.key], ['value']), [key, JSON.stringify(value)]);
  }

  /** Nothing was ever saved here: no settings, no page, no entry. A new site starts from this. */
  /**
   * A site made before ADR 0025 had its blog built in and did not list it. A
   * new site has no type (ADR 0093), so such a site, saved without a list of
   * types but holding posts, gets its blog listed once, and nothing about its
   * addresses changes.
   */
  protected async listOldBlog(): Promise<void> {
    const saved = await this.getMeta('site');
    const raw = isObject(saved) ? saved : {};
    if (Array.isArray(raw.types) || 'blogTitle' in raw) return;
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ?', [POSTS_TYPE]))) return;
    await this.setMeta('site', normalizeSite({ ...raw, blogTitle: 'Blog' }));
  }

  async isEmpty(): Promise<boolean> {
    return !(await this.row(`SELECT 1 AS found FROM meta WHERE ${this.dialect.key} = ?`, ['site'])) && !(await this.row('SELECT 1 AS found FROM pages')) && !(await this.row('SELECT 1 AS found FROM entries'));
  }

  async site(): Promise<Site> {
    return normalizeSite(await this.getMeta('site'));
  }

  /**
   * Sets the site's settings. A content type may not take the address of a
   * page, and one that still has entries may not be removed: either would
   * leave something at an address nobody chose.
   */
  async setSite(input: unknown): Promise<Site> {
    const site = normalizeSite(input);
    for (const type of site.types) {
      if (await this.draft(type.path)) throw new Error(`a page already lives at "/${type.path}/"; give the content type "${type.name}" another address`);
    }
    // In each other language, two types never answer at one address, and no page lives where a type does (ADR 0054 d3).
    const placed = new Set(placePages(site, await this.draftPages()).map((p) => p.slug));
    for (const language of site.languages) {
      const seen = new Set<string>();
      for (const type of site.types) {
        const path = typeIn(site, type, language).path;
        if (seen.has(path) || placed.has(path)) throw new Error(`"/${path}/" is already taken in ${languageName(language)}; give the content type "${type.name}" another address there`);
        seen.add(path);
      }
    }
    // A language takes its prefix as an address, and keeps its pages while it has any (ADR 0024).
    const slugs = (await this.rows<{ slug: string }>('SELECT slug FROM pages')).map((row) => String(row.slug));
    for (const language of site.languages) {
      if (slugs.includes(prefixOf(language)) && !(await this.site()).languages.includes(language)) throw new Error(`a page already lives at "/${prefixOf(language)}/"; give it another address before adding ${languageName(language)}`);
    }
    const translated = (await this.draftPages()).flatMap((page) => Object.keys(page.translations ?? {}).filter((language) => !site.languages.includes(language)).map((language) => ({ page, language })))[0];
    if (translated) throw new Error(`"${translated.page.title}" is still in ${languageName(translated.language)}; remove its translation before removing the language`);
    // So is an entry (ADR 0054).
    for (const row of await this.rows<{ draft: string }>('SELECT draft FROM entries')) {
      const doc = JSON.parse(row.draft) as { title?: unknown; translations?: Record<string, unknown> };
      const language = Object.keys(isObject(doc.translations) ? doc.translations : {}).find((l) => !site.languages.includes(l));
      if (language) throw new Error(`"${String(doc.title ?? '')}" is still in ${languageName(language)}; remove its translation before removing the language`);
    }
    const left = slugs.find((slug) => slug.includes('/') && !site.languages.some((language) => slug.startsWith(`${prefixOf(language)}/`)));
    if (left) throw new Error(`"/${left}/" is still in ${languageName(left.split('/')[0] as string)}; delete the pages of a language before removing it`);
    const kept = new Set([...site.types.map((t) => t.id)]);
    const orphans = (await this.rows<{ type: string; n: number | string }>('SELECT type, COUNT(*) AS n FROM entries GROUP BY type')).filter((row) => !kept.has(row.type));
    const first = orphans[0];
    if (first) {
      const n = Number(first.n);
      const gone = (await this.site()).types.find((t) => t.id === first.type);
      throw new Error(`"${gone?.name ?? first.type}" still has ${n === 1 ? '1 entry' : `${n} entries`}; delete what it holds before removing the content type`);
    }
    // A layout a page or a content type is drawn in stays while they are (ADR 0035).
    const layouts = new Set((site.layouts ?? READY_LAYOUTS).map((l) => l.id));
    const before = (await this.site()).layouts ?? READY_LAYOUTS;
    const gone = (id: string | undefined): string => (id && !layouts.has(id) ? (before.find((l) => l.id === id)?.name ?? id) : '');
    const page = (await this.draftPages()).find((p) => gone(p.layout));
    if (page) throw new Error(`"${page.title}" is drawn in the layout "${gone(page.layout)}"; give it another layout before removing this one`);
    const type = site.types.find((t) => gone(t.layout));
    if (type) throw new Error(`"${type.name}" is drawn in the layout "${gone(type.layout)}"; give it another layout before removing this one`);
    const earlier = new Map((await this.site()).types.map((t) => [t.id, JSON.stringify(t.fields)]));
    await this.setMeta('site', site);
    // A type whose fields changed has its values kept again, as its fields now read them (ADR 0109 d3).
    const changed = site.types.filter((t) => earlier.get(t.id) !== JSON.stringify(t.fields)).map((t) => t.id);
    const removed = [...earlier.keys()].filter((id) => !site.types.some((t) => t.id === id));
    if (changed.length) await this.refreshEntryValues(changed);
    for (const id of removed) await this.run('DELETE FROM entry_values WHERE type = ?', [id]);
    return site;
  }

  /** The site being drafted from a description, or drafted and not yet taken (ADR 0157 d3), as `site-draft.ts` keeps it. */
  async siteDraft(): Promise<unknown> {
    return this.getMeta('site-draft');
  }

  async setSiteDraft(draft: unknown): Promise<void> {
    await this.setMeta('site-draft', draft);
  }

  /** Old addresses that lead to new ones (ADR 0009). The export writes a small page for each. */
  /** The blocks the owner kept as ready-made (ADR 0107 d8), for every page. */
  async keptParts(): Promise<KeptPart[]> {
    return normalizeKept(await this.getMeta('kept_parts'));
  }

  async setKeptParts(input: unknown): Promise<KeptPart[]> {
    const kept = normalizeKept(input);
    await this.setMeta('kept_parts', kept);
    return kept;
  }

  async redirects(): Promise<Redirect[]> {
    return normalizeRedirects(await this.getMeta('redirects'));
  }

  async setRedirects(input: unknown): Promise<Redirect[]> {
    const redirects = normalizeRedirects(input);
    await this.setMeta('redirects', redirects);
    // An address that now leads somewhere is no longer one that is not found (ADR 0063 d1).
    for (const { from } of redirects) await this.run('DELETE FROM not_found WHERE path = ?', [from]);
    return redirects;
  }

  protected async readSiteStyle(key: string): Promise<SiteStyle | null> {
    const raw = await this.getMeta(key);
    if (raw === null) return null;
    const { siteStyle, issues } = parseSiteStyle(raw);
    // A stored style that no longer passes is an error, not a silent default.
    if (!siteStyle) throw new Error(`the stored style is not valid: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
    return siteStyle;
  }

  /**
   * The style being worked on: what the editor shows. Like a page, a style has
   * a draft and a published copy, so trying a colour never repaints the live
   * site. Null when none was ever set.
   */
  siteStyle(): Promise<SiteStyle | null> {
    return this.readSiteStyle(STYLE_KEY);
  }

  /** The style visitors see: what the export uses. Null until one is published. */
  publishedSiteStyle(): Promise<SiteStyle | null> {
    return this.readSiteStyle(PUBLISHED_STYLE_KEY);
  }

  /** Replaces the style being worked on. Refuses a document with any issue and says which. */
  async setSiteStyle(input: unknown): Promise<SiteStyle> {
    const { siteStyle, issues } = parseSiteStyle(input);
    if (!siteStyle) throw new Error(`not a valid style: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
    await this.setMeta(STYLE_KEY, siteStyle);
    return siteStyle;
  }

  /** Freezes the style being worked on as the one visitors see. */
  async publishSiteStyle(): Promise<SiteStyle> {
    const siteStyle = await this.siteStyle();
    if (!siteStyle) throw new Error('this site has no style yet');
    await this.setMeta(PUBLISHED_STYLE_KEY, siteStyle);
    return siteStyle;
  }

  /** Whether the style being worked on differs from the published one. */
  async siteStyleChanged(): Promise<boolean> {
    return JSON.stringify(await this.siteStyle()) !== JSON.stringify(await this.publishedSiteStyle());
  }

  /**
   * The page a content type draws its entries with (ADR 0015), as it is being
   * worked on. Like the style it has a draft and a published copy, so
   * changing it never changes the live site until it is published. Null: the
   * type uses the default page.
   */
  async template(typeId: string): Promise<Block[] | null> {
    return this.readTemplate(await this.templateKey(typeId));
  }

  /** The page visitors see entries of this type in. */
  async publishedTemplate(typeId: string): Promise<Block[] | null> {
    return this.readTemplate(`${await this.templateKey(typeId)}:published`);
  }

  /**
   * Where a type's page is kept: `template:<type>`, or, for the entries of
   * one of its categories (ADR 0152 d4), `template:<type>@<category>`, the
   * category by its address. A type with no categories has no such page.
   */
  protected async templateKey(id: string): Promise<string> {
    const at = id.indexOf('@');
    const type = await this.type(at < 0 ? id : id.slice(0, at));
    if (at < 0) return `template:${type.id}`;
    const category = slugify(id.slice(at + 1));
    if (!type.categories) throw new Error(`"${type.name}" has no categories`);
    if (!category) throw new Error('a category has a name');
    return `template:${type.id}@${category}`;
  }

  /** The pages for categories of a type (ADR 0152 d4), by the category's address: what is being worked on, or what visitors see. */
  async categoryTemplates(typeId: string, published = false): Promise<Record<string, Block[]>> {
    const type = await this.type(typeId);
    if (!type.categories) return {};
    const key = this.dialect.key;
    const prefix = `template:${type.id}@`;
    const rows = await this.rows<{ k: string; value: string }>(`SELECT ${key} AS k, value FROM meta WHERE ${key} LIKE ?`, [`${prefix}%`]);
    const out: Record<string, Block[]> = {};
    for (const row of rows) {
      const rest = String(row.k).slice(prefix.length);
      if (rest.endsWith(':published') !== published) continue;
      const raw = JSON.parse(String(row.value)) as unknown;
      if (Array.isArray(raw)) out[published ? rest.slice(0, -':published'.length) : rest] = cleanTemplate(raw);
    }
    return out;
  }

  /** The page an entry is drawn in (ADR 0152 d4): its first category's that has one, else its type's; null for the default page. */
  async entryTemplate(typeId: string, categories: string[], published = false, language = ''): Promise<Block[] | null> {
    const own = await this.categoryTemplates(typeId, published);
    const found = categories.map((c) => slugify(c)).find((c) => own[c]);
    const id = found ? `${typeId}@${found}` : typeId;
    const blocks = found ? (own[found] as Block[]) : published ? await this.publishedTemplate(typeId) : await this.template(typeId);
    // In another language, with its words there (ADR 0152 d5).
    const words = blocks && language ? (await this.templateWords(id, published))[language] : undefined;
    return blocks && words ? localizeBlocks(blocks, words) : blocks;
  }

  protected async readTemplate(key: string): Promise<Block[] | null> {
    const raw = await this.getMeta(key);
    return Array.isArray(raw) ? cleanTemplate(raw) : null;
  }

  /** Replaces a type's page being worked on; null goes back to the default page (for a category's: back to the type's). */
  async setTemplate(typeId: string, blocks: unknown): Promise<Block[] | null> {
    const key = await this.templateKey(typeId);
    const clean = Array.isArray(blocks) ? cleanTemplate(blocks) : null;
    await this.setMeta(key, clean);
    return clean;
  }

  async publishTemplate(typeId: string): Promise<void> {
    const key = await this.templateKey(typeId);
    await this.setMeta(`${key}:published`, await this.template(typeId));
    // Its words in the other languages go with it (ADR 0152 d5).
    await this.setMeta(`${key}:words:published`, await this.templateWords(typeId));
  }

  /**
   * The words of a type's own page (or a category's) in each of the site's
   * other languages (ADR 0152 d5), by language, then by place: what is being
   * worked on, or what visitors see. A place with none shows the main
   * language's words.
   */
  async templateWords(typeId: string, published = false): Promise<Record<string, Record<string, Words>>> {
    const raw = await this.getMeta(`${await this.templateKey(typeId)}:words${published ? ':published' : ''}`);
    const out: Record<string, Record<string, Words>> = {};
    for (const [language, words] of Object.entries(isObject(raw) ? raw : {}).slice(0, 60)) {
      const clean = cleanWords(words);
      if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language) && Object.keys(clean).length) out[language] = clean;
    }
    return out;
  }

  /** Sets a page's words in one of the site's other languages; only places its blocks still have are kept. */
  async setTemplateWords(typeId: string, language: string, words: unknown): Promise<Record<string, Record<string, Words>>> {
    const site = await this.site();
    if (language === site.language || !site.languages.includes(language)) throw new Error(`this site has no other language "${language}"`);
    const blocks = (await this.template(typeId)) ?? defaultTemplate();
    const all = await this.templateWords(typeId);
    const kept = keepWords(blocks, cleanWords(words));
    if (Object.keys(kept).length) all[language] = kept;
    else delete all[language];
    await this.setMeta(`${await this.templateKey(typeId)}:words`, all);
    return all;
  }

  /** Whether a type's page, or its words in another language, differ from what visitors see. */
  protected async templateWordsChanged(typeId: string): Promise<boolean> {
    return JSON.stringify(await this.templateWords(typeId)) !== JSON.stringify(await this.templateWords(typeId, true));
  }

  /** Whether a type's page differs from what visitors see. */
  async templateChanged(typeId: string): Promise<boolean> {
    return JSON.stringify(await this.template(typeId)) !== JSON.stringify(await this.publishedTemplate(typeId)) || (await this.templateWordsChanged(typeId));
  }

  /**
   * One of the pages of the site (ADR 0089 d5), the cart, checkout, an order or
   * My account, as it is being worked on: blocks around its own part, with a
   * draft and a published copy like a type's page. Null: the part alone.
   */
  async sitePage(id: SitePage): Promise<Block[] | null> {
    return this.readSitePage(`sitepage:${siteId(id)}`);
  }

  /** The page visitors see it in. */
  async publishedSitePage(id: SitePage): Promise<Block[] | null> {
    return this.readSitePage(`sitepage:${siteId(id)}:published`);
  }

  protected async readSitePage(key: string): Promise<Block[] | null> {
    const raw = await this.getMeta(key);
    return Array.isArray(raw) ? withOwnPart(cleanTemplate(raw)) : null;
  }

  /** Replaces a page of the site being worked on; null goes back to its own part alone. */
  async setSitePage(id: SitePage, blocks: unknown): Promise<Block[] | null> {
    const clean = Array.isArray(blocks) ? withOwnPart(cleanTemplate(blocks)) : null;
    await this.setMeta(`sitepage:${siteId(id)}`, clean);
    return clean;
  }

  async publishSitePage(id: SitePage): Promise<void> {
    await this.setMeta(`sitepage:${siteId(id)}:published`, await this.sitePage(id));
    // The closed page is built with the site (ADR 0139 d2): publishing it is a publication.
    if (id === 'closed' && (await this.closed())) await this.touch();
  }

  /** Whether the site is closed to visitors (ADR 0139), and until when; null while it is open to everyone. */
  async closed(): Promise<Closed | null> {
    return normalizeClosed(await this.getMeta('closed'));
  }

  /**
   * Closes the site, or opens it with null. Either way it counts as a
   * publication (d6): the closed page is built, or taken away, and what a
   * cache kept from before is asked again.
   */
  async setClosed(input: unknown): Promise<Closed | null> {
    const closed = normalizeClosed(input);
    const before = await this.closed();
    await this.setMeta('closed', closed);
    if (JSON.stringify(before) !== JSON.stringify(closed)) await this.touch();
    return closed;
  }

  /** The secret of the link that lets someone see the closed site (ADR 0139 d3); '' until the owner makes one. */
  async closedSecret(): Promise<string> {
    const kept = await this.getMeta('closed:secret');
    return typeof kept === 'string' ? kept : '';
  }

  /** A new link's secret: the links made before stop working. */
  async newClosedSecret(): Promise<string> {
    const secret = newSecret();
    await this.setMeta('closed:secret', secret);
    return secret;
  }

  async draft(slug: string): Promise<Page | null> {
    const row = await this.row<{ draft: string }>('SELECT draft FROM pages WHERE slug = ?', [slug]);
    return row ? normalizePage(JSON.parse(row.draft)).page : null;
  }

  /** Every page's draft, as kept, in menu order. */
  async draftPages(): Promise<Page[]> {
    return (await this.rows<{ draft: string }>('SELECT draft FROM pages ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.draft)).page);
  }

  /**
   * A site from before forms were built (ADR 0049) had one contact form, its
   * words written in each block. It becomes the ready Contact form, with the
   * words of the first such block, and its messages become Contact's.
   */
  protected async keepOldContactForm(): Promise<void> {
    if ((await this.getMeta('forms')) !== null || (await this.isEmpty())) return;
    const site = await this.site();
    const form = contactForm(wordsFor(site.language));
    const rows = await this.rows<{ draft: string }>('SELECT draft FROM pages ORDER BY position, slug');
    // Read as it was written: cleaned now, a form block keeps none of these words.
    const find = (blocks: unknown): Record<string, unknown> | undefined => {
      for (const block of Array.isArray(blocks) ? blocks : []) {
        if (!isObject(block)) continue;
        if (block.type === 'form' && isObject(block.content)) return block.content;
        const inner = find(block.children);
        if (inner) return inner;
      }
      return undefined;
    };
    const old = rows.map((row) => find((JSON.parse(row.draft) as { blocks?: unknown }).blocks)).find(Boolean);
    if (old) {
      for (const key of ['consent', 'button', 'sent', 'failed'] as const) if (typeof old[key] === 'string' && (old[key] as string).trim()) form[key] = (old[key] as string).trim();
    }
    await this.setMeta('forms', normalizeForms([form], wordsFor(site.language)));
    await this.run('UPDATE messages SET form = ?', ['contact']);
  }

  /** A content type of this site, by name. Asking for one it does not have is an error, not an empty list. */
  async type(id: string): Promise<ContentType> {
    const type = typeById(await this.site(), id);
    if (!type) throw new Error(`this site has no content type "${id}"`);
    return type;
  }

  /**
   * The table of field values made again (ADR 0109 d3): for the types named,
   * or for every type. After a backup is put back, a type's fields change, or
   * the schema step that brought the table.
   */
  async refreshEntryValues(typeIds?: string[]): Promise<void> {
    const types = contentTypes(await this.site()).filter((t) => !typeIds || typeIds.includes(t.id));
    for (const type of types) {
      const rows = await this.rows<{ slug: string; published: string }>('SELECT slug, published FROM entries WHERE type = ? AND published IS NOT NULL', [type.id]);
      await this.sql.begin(async (tx) => {
        const run = (query: string, params: unknown[] = []) => tx.unsafe(this.dialect.params(query), params);
        await run('DELETE FROM entry_values WHERE type = ?', [type.id]);
        for (const row of rows) {
          const fields = normalizePost(JSON.parse(String(row.published)), undefined, type).post.fields;
          for (const one of fieldValueRows(type, fields)) await run('INSERT INTO entry_values (type, slug, field, text, num) VALUES (?, ?, ?, ?, ?)', [type.id, String(row.slug), one.field, one.text, one.num]);
        }
      });
    }
    if (!typeIds) {
      const kept = types.map((t) => t.id);
      if (kept.length) await this.run(`DELETE FROM entry_values WHERE type NOT IN (${marks(kept)})`, kept);
      else await this.run('DELETE FROM entry_values');
    }
  }

  /** Says that what visitors see has changed. */
  async touch(): Promise<void> {
    await this.setMeta('published:version', crypto.randomUUID());
    for (const listener of this.touched) {
      try {
        listener();
      } catch {
        // What visitors see has changed; a listener that throws is its own to answer for.
      }
    }
  }

  /**
   * Plain queries, for a part of the program that is off until the owner turns
   * it on (ADR 0060 d3): it makes its own tables the first time, and only then.
   */
  database(): Database {
    return {
      kind: this.kind,
      ...(this.batched ? { paramsAtMost: D1_PARAMS } : {}),
      rows: <T = Row>(query: string, params: unknown[] = []) => this.rows<T>(query, params),
      run: (query: string, params: unknown[] = []) => this.run(query, params),
      changed: (query: string, params: unknown[] = []) => this.changed(query, params),
      upsert: (table: string, columns: string[], key: string[], update: string[]) => this.dialect.upsert(table, columns, key, update),
      make: async (statements: string[]) => {
        for (const statement of statements) await this.sql.unsafe(statement);
      },
    };
  }

  /** Whether a table is there: a part that is off has none (ADR 0060 d3). */
  async hasTable(table: string): Promise<boolean> {
    const query =
      this.kind === 'sqlite'
        ? "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?"
        : this.kind === 'postgres'
          ? 'SELECT 1 AS found FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ?'
          : 'SELECT 1 AS found FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?';
    return (await this.rows(query, [table])).length > 0;
  }
}

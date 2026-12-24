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
import { D1_PARAMS, type D1Database, d1Sql } from './d1.ts';
import {
  authorPath,
  cleanFontFace,
  type FontFace,
  isSiteFont,
  siteFontFamily,
  type ExtensionBlockDef,
  authorSlugs,
  entrySlugProblem,
  type Byline,
  typeAuthorPath,
  commentKey,
  type EntryTranslation,
  entryIn,
  entrySlugIn,
  entryTranslationFrom,
  fillEntryTranslation,
  missingEntryWords,
  newEntryTranslation,
  type SlugsIn,
  slugsIn,
  typeIn,
  type Answer,
  contactForm,
  type Form,
  formBlocks,
  normalizeForms,
  formulaProblem,
  FormulaError,
  type Block,
  type ExtensionPackage,
  fillTranslation,
  areaBlock,
  addRedirect,
  pageSlug,
  type MenuNode,
  LAYOUT_AREAS,
  READY_LAYOUTS,
  parseExtension,
  missingTypes,
  canVary,
  CENTRE,
  cleanFocus,
  type Focus,
  imageExt,
  withoutPlace,
  cleanPictureEdit,
  imageSize,
  mediaSources,
  isMediaName,
  MAX_BYTES,
  fileLabel,
  PRODUCT_FILE_ID,
  MEDIA_TYPES,
  mediaExt,
  type MediaKind,
  mediaKindOf,
  replaceMediaIn,
  type MediaExt,
  mediaNameOf,
  type MediaSize,
  mediaPath,
  normalizePage,
  normalizePost,
  normalizeRedirects,
  normalizeSite,
  normalizeAudience,
  normalizeAudiences,
  type Audience,
  type Audiences,
  slugify,
  cleanWords,
  defaultTemplate,
  type Words,
  variantName,
  variantOf,
  wantedWidths,
  type Page,
  type Post,
  parseSiteStyle,
  postImageSources,
  type Redirect,
  POSTS_TYPE,
  contentTypes,
  reservedSlugs,
  languageName,
  prefixOf,
  slugProblem,
  baseSlug,
  keepWords,
  languageOf,
  localizeBlocks,
  missingWords,
  newTranslation,
  type PageTranslation,
  placePages,
  type PlacedPage,
  translatedPage,
  wordsFrom,
  sectionsIn,
  MAX_SECTIONS,
  isObject,
  pagePath,
  entryPath,
  listPath,
  typeById,
  linkFields,
  linkedSlugs,
  unlinked,
  type ContentType,
  listed,
  type ExtensionEventName,
  type ShownComment,
  type Conversation,
  blocksText,
  type Popup,
  type Site,
  str,
  type SiteStyle,
  isSitePage,
  type Closed,
  normalizeClosed,
  SITE_PAGE_PATHS,
  SITE_PAGES,
  type SitePage,
  withOwnPart,
  withTraits,
  type ExtensionManifest,
  extensionWord,
  checkEntryFields,
  FieldRulesError,
  type ListOrder,
  type ListWhere,
  orderFor,
  whereFor,
  fieldValueRows,
  isEmptyValue,
  type TypeField,
  type KeptPart,
  normalizeKept,
} from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { DAYS_KEPT, type Kind, KINDS, summed } from '../../extensions/stats/rows.ts';
import { isIndexNowKey } from './indexnow.ts';
import { type PackageSignature, signatureOf } from './signature.ts';
import { outsideRange } from './update.ts';
import { VERSION } from './version.ts';
import { NewerDatabase, SCHEMA_VERSION, stepsFrom } from './migrations.ts';
import { editPicture } from './picture-edit.ts';
import { diskFiles, type MediaFiles, makeSizes, mediaFolder, memoryFiles, normalizeStorage, pictureSize, privateStorage, s3Files, type StorageSettings } from './media-files.ts';
import { BACKED_UP_VISITOR_TABLES, VISITOR_TABLES, visitorSchema, visitorTable } from '../parts/visitors/schema.ts';
import { BACKED_UP_SHOP_TABLES, SHOP_TABLES, shopSchema, shopTable } from '../parts/shop/schema.ts';
import type { UpdateNote } from './rollback.ts';
import { API_KEY_DAYS, API_KEY_PREFIX, API_KEYS_MAX, API_ORIGINS, API_PREVIEW, type ApiKey, cleanOrigins, cleanPreviewUrl, cleanScopes, keyEnded } from './api-keys.ts';
import { API_LIMITS, type ApiLimitNumbers, cleanLimits } from './api-limits.ts';
import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';
import { BACKUP_VERSION, backupMac, isSealed, matchBackupCode, openSecret, sealSecret } from './totp.ts';
import { type AuthKeyPlace, placeFor } from './auth-key.ts';

/** A key drawn from the site's key for one use (HKDF-SHA-256); the same for a key kept anywhere. */
const drawnKey = (root: Buffer, use: 'totp' | 'backup' | 'earlier'): Buffer => Buffer.from(hkdfSync('sha256', root, Buffer.alloc(0), `uhlaka ${use} v1`, 32));

/** A sealed value opened with a key, or null when that key or that person is not the one it was sealed with. */
const tryOpen = (key: Buffer, id: string, kept: string): string | null => {
  try {
    return openSecret(key, id, kept);
  } catch {
    return null;
  }
};
import './languages.ts';

/** What is kept with translations: a page, or a section (ADR 0033). */
type Kept = 'page' | 'section';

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
const uniqueValue = (value: unknown): string | null => {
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
}

export type DatabaseKind = 'sqlite' | 'postgres' | 'mysql';

/** What differs between the three databases. Everything else is written once. */
interface Dialect {
  kind: DatabaseKind;
  schema: string[];
  /** `?` placeholders as this database wants them. */
  params: (query: string) => string;
  /** Insert, or when the key is taken set these columns. */
  upsert: (table: string, columns: string[], key: string[], update: string[]) => string;
  /** Insert, or do nothing when the key is taken. */
  insertNew: (table: string, columns: string[]) => string;
  /** The meta table's key column: a reserved word in MySQL. */
  key: string;
  /** A test that a text column holds a piece of text (one `?`), as bytes: no pattern, no case folded. */
  contains: (column: string) => string;
}

const marks = (columns: string[]): string => columns.map(() => '?').join(', ');

const SQLITE: Dialect = {
  kind: 'sqlite',
  // As files made before ADR 0013 have them: a site made then opens unchanged.
  schema: [
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS pages (slug TEXT PRIMARY KEY, position INTEGER NOT NULL, draft TEXT NOT NULL, published TEXT, published_at TEXT, updated_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sections (slug TEXT PRIMARY KEY, position INTEGER NOT NULL, draft TEXT NOT NULL, published TEXT, published_at TEXT, updated_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS entries (type TEXT NOT NULL, slug TEXT NOT NULL, draft TEXT NOT NULL, published TEXT, published_at TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS media (name TEXT PRIMARY KEY, label TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, received_at TEXT NOT NULL, form TEXT NOT NULL, page TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, password TEXT NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extensions (name TEXT PRIMARY KEY, version TEXT NOT NULL, sha256 TEXT NOT NULL, package TEXT NOT NULL, enabled INTEGER NOT NULL, installed_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_rows (extension TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (extension, collection, id))',
    'CREATE TABLE IF NOT EXISTS versions (kind TEXT NOT NULL, slug TEXT NOT NULL, at TEXT NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (kind, slug, at))',
    'CREATE TABLE IF NOT EXISTS media_sizes (name TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS media_texts (name TEXT PRIMARY KEY, alt TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS media_focus (name TEXT PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS schedule (kind TEXT NOT NULL, slug TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, slug))',
    'CREATE TABLE IF NOT EXISTS media_variants (name TEXT PRIMARY KEY, original TEXT NOT NULL, width INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS page_locks (slug TEXT PRIMARY KEY, hash TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_jobs (extension TEXT NOT NULL, action TEXT NOT NULL, last_at TEXT NOT NULL, PRIMARY KEY (extension, action))',
    'CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, type TEXT NOT NULL, entry TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL, at TEXT NOT NULL, approved INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS message_answers (id TEXT PRIMARY KEY, answers TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS message_files (id TEXT PRIMARY KEY, message TEXT NOT NULL, field TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL)',
    'CREATE TABLE IF NOT EXISTS comment_languages (id TEXT PRIMARY KEY, language TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS comment_threads (id TEXT PRIMARY KEY, parent TEXT NOT NULL, visitor TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS conversations (type TEXT NOT NULL, slug TEXT NOT NULL, visitor TEXT NOT NULL, name TEXT NOT NULL, question INTEGER NOT NULL, closed INTEGER NOT NULL, pinned INTEGER NOT NULL, answer TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS conversation_summaries (type TEXT NOT NULL, slug TEXT NOT NULL, language TEXT NOT NULL, shown TEXT NOT NULL, waiting TEXT NOT NULL, writer TEXT NOT NULL, count INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (type, slug, language))',
    'CREATE TABLE IF NOT EXISTS comment_votes (comment TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY (comment, visitor))',
    'CREATE TABLE IF NOT EXISTS comment_reports (comment TEXT NOT NULL, reporter TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (comment, reporter))',
    'CREATE TABLE IF NOT EXISTS reactions (target TEXT NOT NULL, visitor TEXT NOT NULL, reaction TEXT NOT NULL, PRIMARY KEY (target, visitor, reaction))',
    'CREATE TABLE IF NOT EXISTS follows (visitor TEXT NOT NULL, what TEXT NOT NULL, PRIMARY KEY (visitor, what))',
    'CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, what TEXT NOT NULL, title TEXT NOT NULL, href TEXT NOT NULL, at TEXT NOT NULL, seen INTEGER NOT NULL, mailed INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS notice_settings (visitor TEXT PRIMARY KEY, mail TEXT NOT NULL, sent_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS entry_authors (type TEXT NOT NULL, slug TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS entry_reviews (type TEXT NOT NULL, slug TEXT NOT NULL, state TEXT NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, block TEXT NOT NULL, language TEXT NOT NULL, parent TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, via TEXT NOT NULL, for_id TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL, edited_at TEXT NOT NULL, done_at TEXT NOT NULL, done_by TEXT NOT NULL, changed_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_bios (id TEXT PRIMARY KEY, bio TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_pictures (id TEXT PRIMARY KEY, src TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_bar (id TEXT PRIMARY KEY, shown INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS not_found (path TEXT PRIMARY KEY, hits INTEGER NOT NULL, last_at TEXT NOT NULL, referrer TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_unique (extension TEXT NOT NULL, collection TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (extension, collection, field, value))',
    'CREATE TABLE IF NOT EXISTS extension_later (id TEXT PRIMARY KEY, extension TEXT NOT NULL, action TEXT NOT NULL, input TEXT NOT NULL, due_at TEXT NOT NULL, tries INTEGER NOT NULL, made_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_claims (extension TEXT NOT NULL, name TEXT NOT NULL, holder TEXT NOT NULL, until TEXT NOT NULL, PRIMARY KEY (extension, name))',
    'CREATE TABLE IF NOT EXISTS extension_files (id TEXT PRIMARY KEY, extension TEXT NOT NULL, order_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, buyer INTEGER NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS fonts (name TEXT PRIMARY KEY, label TEXT NOT NULL, faces TEXT NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS font_files (name TEXT PRIMARY KEY, bytes BLOB NOT NULL)',
    'CREATE TABLE IF NOT EXISTS saved_by (kind TEXT NOT NULL, slug TEXT NOT NULL, user_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, slug))',
    'CREATE TABLE IF NOT EXISTS editing (kind TEXT NOT NULL, slug TEXT NOT NULL, user_id TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (kind, slug, user_id))',
    'CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, hash TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, scopes TEXT NOT NULL, review INTEGER NOT NULL, created_at TEXT NOT NULL, used_at TEXT)',
    'CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, url TEXT NOT NULL, events TEXT NOT NULL, secret TEXT NOT NULL, active INTEGER NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS webhook_deliveries (id TEXT PRIMARY KEY, hook_id TEXT NOT NULL, event TEXT NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL, next_at TEXT NOT NULL, state TEXT NOT NULL, code INTEGER NOT NULL, error TEXT NOT NULL, created_at TEXT NOT NULL, done_at TEXT)',
    'CREATE TABLE IF NOT EXISTS two_factor (id TEXT PRIMARY KEY, secret TEXT NOT NULL, last_step INTEGER NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS two_factor_codes (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1)',
    'CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, public_key TEXT NOT NULL, alg INTEGER NOT NULL, sign_count INTEGER NOT NULL, transports TEXT NOT NULL, created_at TEXT NOT NULL, used_at TEXT)',
    'CREATE TABLE IF NOT EXISTS session_info (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, how TEXT NOT NULL, agent TEXT NOT NULL, address TEXT NOT NULL, created_at TEXT NOT NULL, seen_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, at TEXT NOT NULL, user_id TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, via TEXT NOT NULL, address TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS known_browsers (user_id TEXT NOT NULL, hash TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (user_id, hash))',
    'CREATE TABLE IF NOT EXISTS api_key_paused (id TEXT PRIMARY KEY, paused_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS api_key_ends (id TEXT PRIMARY KEY, ends_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS trash (id TEXT PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, title TEXT NOT NULL, doc TEXT NOT NULL, user_id TEXT NOT NULL, at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL, state TEXT NOT NULL, user_id TEXT NOT NULL, via TEXT NOT NULL, answer TEXT NOT NULL, put_back TEXT NOT NULL, made_at TEXT NOT NULL, updated_at TEXT NOT NULL, decided_by TEXT NOT NULL, decided_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS proposal_changes (proposal TEXT NOT NULL, what TEXT NOT NULL, doc TEXT NOT NULL, base TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (proposal, what))',
  ],
  params: (query) => query,
  upsert: (table, columns, key, update) =>
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)}) ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${update.map((c) => `${c} = excluded.${c}`).join(', ')}`,
  insertNew: (table, columns) => `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)}) ON CONFLICT DO NOTHING`,
  key: 'key',  contains: (column) => `instr(${column}, ?) > 0`,
};

// An address or a name is at most 255 characters here; the core cuts them far shorter.
const POSTGRES: Dialect = {
  ...SQLITE,
  kind: 'postgres',
  schema: [
    'CREATE TABLE IF NOT EXISTS meta (key VARCHAR(255) PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS pages (slug VARCHAR(255) PRIMARY KEY, position INTEGER NOT NULL, draft TEXT NOT NULL, published TEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sections (slug VARCHAR(255) PRIMARY KEY, position INTEGER NOT NULL, draft TEXT NOT NULL, published TEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS entries (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, draft TEXT NOT NULL, published TEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS media (name VARCHAR(255) PRIMARY KEY, label TEXT NOT NULL, size INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS messages (id VARCHAR(40) PRIMARY KEY, received_at VARCHAR(40) NOT NULL, form VARCHAR(255) NOT NULL, page TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS users (id VARCHAR(40) PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, name TEXT NOT NULL, role VARCHAR(20) NOT NULL, password TEXT NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sessions (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS links (id VARCHAR(64) PRIMARY KEY, kind VARCHAR(20) NOT NULL, user_id VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extensions (name VARCHAR(64) PRIMARY KEY, version VARCHAR(40) NOT NULL, sha256 VARCHAR(64) NOT NULL, package TEXT NOT NULL, enabled INTEGER NOT NULL, installed_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_rows (extension VARCHAR(64) NOT NULL, collection VARCHAR(64) NOT NULL, id VARCHAR(40) NOT NULL, data TEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (extension, collection, id))',
    'CREATE TABLE IF NOT EXISTS versions (kind VARCHAR(64) NOT NULL, slug VARCHAR(255) NOT NULL, at VARCHAR(40) NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (kind, slug, at))',
    'CREATE TABLE IF NOT EXISTS media_sizes (name VARCHAR(255) PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS media_texts (name VARCHAR(255) PRIMARY KEY, alt TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS media_focus (name VARCHAR(255) PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS schedule (kind VARCHAR(64) NOT NULL, slug VARCHAR(255) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug))',
    'CREATE TABLE IF NOT EXISTS media_variants (name VARCHAR(255) PRIMARY KEY, original VARCHAR(255) NOT NULL, width INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS page_locks (slug VARCHAR(255) PRIMARY KEY, hash TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_jobs (extension VARCHAR(64) NOT NULL, action VARCHAR(64) NOT NULL, last_at VARCHAR(40) NOT NULL, PRIMARY KEY (extension, action))',
    'CREATE TABLE IF NOT EXISTS comments (id VARCHAR(40) PRIMARY KEY, type VARCHAR(255) NOT NULL, entry VARCHAR(255) NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL, at VARCHAR(40) NOT NULL, approved INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS message_answers (id VARCHAR(40) PRIMARY KEY, answers TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS message_files (id VARCHAR(40) PRIMARY KEY, message VARCHAR(40) NOT NULL, field VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, type VARCHAR(100) NOT NULL, size INTEGER NOT NULL, bytes BYTEA NOT NULL)',
    'CREATE TABLE IF NOT EXISTS comment_languages (id VARCHAR(40) PRIMARY KEY, language VARCHAR(20) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS comment_threads (id VARCHAR(40) PRIMARY KEY, parent VARCHAR(40) NOT NULL, visitor VARCHAR(64) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS conversations (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, visitor VARCHAR(64) NOT NULL, name VARCHAR(120) NOT NULL, question INTEGER NOT NULL, closed INTEGER NOT NULL, pinned INTEGER NOT NULL, answer VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS conversation_summaries (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, language VARCHAR(20) NOT NULL, shown TEXT NOT NULL, waiting TEXT NOT NULL, writer VARCHAR(120) NOT NULL, count INTEGER NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug, language))',
    'CREATE TABLE IF NOT EXISTS comment_votes (comment VARCHAR(40) NOT NULL, visitor VARCHAR(64) NOT NULL, PRIMARY KEY (comment, visitor))',
    'CREATE TABLE IF NOT EXISTS comment_reports (comment VARCHAR(40) NOT NULL, reporter VARCHAR(64) NOT NULL, reason VARCHAR(300) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (comment, reporter))',
    'CREATE TABLE IF NOT EXISTS reactions (target VARCHAR(255) NOT NULL, visitor VARCHAR(64) NOT NULL, reaction VARCHAR(20) NOT NULL, PRIMARY KEY (target, visitor, reaction))',
    'CREATE TABLE IF NOT EXISTS follows (visitor VARCHAR(64) NOT NULL, what VARCHAR(255) NOT NULL, PRIMARY KEY (visitor, what))',
    'CREATE TABLE IF NOT EXISTS notices (id VARCHAR(40) PRIMARY KEY, visitor VARCHAR(64) NOT NULL, what VARCHAR(255) NOT NULL, title VARCHAR(300) NOT NULL, href VARCHAR(500) NOT NULL, at VARCHAR(40) NOT NULL, seen INTEGER NOT NULL, mailed INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS notice_settings (visitor VARCHAR(64) PRIMARY KEY, mail VARCHAR(20) NOT NULL, sent_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS entry_authors (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS entry_reviews (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, state VARCHAR(20) NOT NULL, note TEXT NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug))',
    'CREATE TABLE IF NOT EXISTS notes (id VARCHAR(40) PRIMARY KEY, kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, block VARCHAR(64) NOT NULL, language VARCHAR(20) NOT NULL, parent VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, via VARCHAR(255) NOT NULL, for_id VARCHAR(40) NOT NULL, body TEXT NOT NULL, at VARCHAR(40) NOT NULL, edited_at VARCHAR(40) NOT NULL, done_at VARCHAR(40) NOT NULL, done_by VARCHAR(40) NOT NULL, changed_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_bios (id VARCHAR(40) PRIMARY KEY, bio TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_pictures (id VARCHAR(40) PRIMARY KEY, src TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS user_bar (id VARCHAR(40) PRIMARY KEY, shown INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS not_found (path VARCHAR(255) PRIMARY KEY, hits INTEGER NOT NULL, last_at VARCHAR(40) NOT NULL, referrer VARCHAR(255) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_unique (extension VARCHAR(64) NOT NULL, collection VARCHAR(64) NOT NULL, field VARCHAR(64) NOT NULL, value VARCHAR(255) NOT NULL, id VARCHAR(40) NOT NULL, PRIMARY KEY (extension, collection, field, value))',
    'CREATE TABLE IF NOT EXISTS extension_later (id VARCHAR(40) PRIMARY KEY, extension VARCHAR(64) NOT NULL, action VARCHAR(64) NOT NULL, input TEXT NOT NULL, due_at VARCHAR(40) NOT NULL, tries INTEGER NOT NULL, made_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS extension_claims (extension VARCHAR(64) NOT NULL, name VARCHAR(120) NOT NULL, holder VARCHAR(40) NOT NULL, until VARCHAR(40) NOT NULL, PRIMARY KEY (extension, name))',
    'CREATE TABLE IF NOT EXISTS extension_files (id VARCHAR(40) PRIMARY KEY, extension VARCHAR(64) NOT NULL, order_id VARCHAR(64) NOT NULL, name VARCHAR(255) NOT NULL, type VARCHAR(100) NOT NULL, buyer INTEGER NOT NULL, size INTEGER NOT NULL, bytes BYTEA NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS fonts (name VARCHAR(64) PRIMARY KEY, label VARCHAR(255) NOT NULL, faces TEXT NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS font_files (name VARCHAR(255) PRIMARY KEY, bytes BYTEA NOT NULL)',
    'CREATE TABLE IF NOT EXISTS saved_by (kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug))',
    'CREATE TABLE IF NOT EXISTS editing (kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, seen_at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug, user_id))',
    'CREATE TABLE IF NOT EXISTS api_keys (id VARCHAR(40) PRIMARY KEY, hash VARCHAR(64) NOT NULL, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, scopes VARCHAR(255) NOT NULL, review INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL, used_at VARCHAR(40))',
    'CREATE TABLE IF NOT EXISTS webhooks (id VARCHAR(40) PRIMARY KEY, url TEXT NOT NULL, events TEXT NOT NULL, secret VARCHAR(64) NOT NULL, active INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS webhook_deliveries (id VARCHAR(40) PRIMARY KEY, hook_id VARCHAR(40) NOT NULL, event VARCHAR(40) NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL, next_at VARCHAR(40) NOT NULL, state VARCHAR(20) NOT NULL, code INTEGER NOT NULL, error TEXT NOT NULL, created_at VARCHAR(40) NOT NULL, done_at VARCHAR(40))',
    'CREATE TABLE IF NOT EXISTS two_factor (id VARCHAR(40) PRIMARY KEY, secret TEXT NOT NULL, last_step BIGINT NOT NULL, created_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS two_factor_codes (hash VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, version INTEGER NOT NULL DEFAULT 1)',
    'CREATE TABLE IF NOT EXISTS passkeys (id VARCHAR(255) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, public_key TEXT NOT NULL, alg INTEGER NOT NULL, sign_count BIGINT NOT NULL, transports VARCHAR(255) NOT NULL, created_at VARCHAR(40) NOT NULL, used_at VARCHAR(40))',
    'CREATE TABLE IF NOT EXISTS session_info (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, how VARCHAR(40) NOT NULL, agent VARCHAR(255) NOT NULL, address VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, seen_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS activity (id VARCHAR(64) PRIMARY KEY, at VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, who VARCHAR(255) NOT NULL, action VARCHAR(64) NOT NULL, target VARCHAR(255) NOT NULL, via VARCHAR(255) NOT NULL, address VARCHAR(64) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS known_browsers (user_id VARCHAR(40) NOT NULL, hash VARCHAR(64) NOT NULL, seen_at VARCHAR(40) NOT NULL, PRIMARY KEY (user_id, hash))',
    'CREATE TABLE IF NOT EXISTS api_key_paused (id VARCHAR(40) PRIMARY KEY, paused_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS api_key_ends (id VARCHAR(40) PRIMARY KEY, ends_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS trash (id VARCHAR(40) PRIMARY KEY, kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, title TEXT NOT NULL, doc TEXT NOT NULL, user_id VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS proposals (id VARCHAR(40) PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL, state VARCHAR(20) NOT NULL, user_id VARCHAR(40) NOT NULL, via VARCHAR(255) NOT NULL, answer TEXT NOT NULL, put_back TEXT NOT NULL, made_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, decided_by VARCHAR(40) NOT NULL, decided_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS proposal_changes (proposal VARCHAR(40) NOT NULL, what VARCHAR(300) NOT NULL, doc TEXT NOT NULL, base VARCHAR(64) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (proposal, what))',
  ],
  params: (query) => {
    let n = 0;
    return query.replace(/\?/g, () => `$${++n}`);
  },  contains: (column) => `strpos(${column}, ?) > 0`,
};

// Binary collation: an address compares as its bytes, as it does in the other two.
/** Where an entry's password is kept among the pages' (ADR 0152 d2): no page's address starts so. */
const ENTRY_LOCK = 'entry:';
/** The key an entry behind a password is kept and opened by: what the runtime reads in its page. */
export const entryLockKey = (typeId: string, slug: string): string => `${ENTRY_LOCK}${typeId}/${slug}`;

const MYSQL_TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';
const MYSQL: Dialect = {
  kind: 'mysql',
  schema: [
    `CREATE TABLE IF NOT EXISTS meta (\`key\` VARCHAR(255) PRIMARY KEY, value LONGTEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS pages (slug VARCHAR(255) PRIMARY KEY, position INTEGER NOT NULL, draft LONGTEXT NOT NULL, published LONGTEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS sections (slug VARCHAR(255) PRIMARY KEY, position INTEGER NOT NULL, draft LONGTEXT NOT NULL, published LONGTEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS entries (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, draft LONGTEXT NOT NULL, published LONGTEXT, published_at VARCHAR(40), updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS media (name VARCHAR(255) PRIMARY KEY, label TEXT NOT NULL, size INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS messages (id VARCHAR(40) PRIMARY KEY, received_at VARCHAR(40) NOT NULL, form VARCHAR(255) NOT NULL, page TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS users (id VARCHAR(40) PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, name TEXT NOT NULL, role VARCHAR(20) NOT NULL, password TEXT NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS sessions (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS links (id VARCHAR(64) PRIMARY KEY, kind VARCHAR(20) NOT NULL, user_id VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extensions (name VARCHAR(64) PRIMARY KEY, version VARCHAR(40) NOT NULL, sha256 VARCHAR(64) NOT NULL, package LONGTEXT NOT NULL, enabled INTEGER NOT NULL, installed_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_rows (extension VARCHAR(64) NOT NULL, collection VARCHAR(64) NOT NULL, id VARCHAR(40) NOT NULL, data LONGTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (extension, collection, id)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS versions (kind VARCHAR(64) NOT NULL, slug VARCHAR(255) NOT NULL, at VARCHAR(40) NOT NULL, doc LONGTEXT NOT NULL, PRIMARY KEY (kind, slug, at)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS media_sizes (name VARCHAR(255) PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS media_texts (name VARCHAR(255) PRIMARY KEY, alt TEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS media_focus (name VARCHAR(255) PRIMARY KEY, x INTEGER NOT NULL, y INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS schedule (kind VARCHAR(64) NOT NULL, slug VARCHAR(255) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS media_variants (name VARCHAR(255) PRIMARY KEY, original VARCHAR(255) NOT NULL, width INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS page_locks (slug VARCHAR(255) PRIMARY KEY, hash TEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_jobs (extension VARCHAR(64) NOT NULL, action VARCHAR(64) NOT NULL, last_at VARCHAR(40) NOT NULL, PRIMARY KEY (extension, action)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS comments (id VARCHAR(40) PRIMARY KEY, type VARCHAR(255) NOT NULL, entry VARCHAR(255) NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, consent TEXT NOT NULL, at VARCHAR(40) NOT NULL, approved INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS message_answers (id VARCHAR(40) PRIMARY KEY, answers LONGTEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS message_files (id VARCHAR(40) PRIMARY KEY, message VARCHAR(40) NOT NULL, field VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, type VARCHAR(100) NOT NULL, size INTEGER NOT NULL, bytes LONGBLOB NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS comment_languages (id VARCHAR(40) PRIMARY KEY, language VARCHAR(20) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS comment_threads (id VARCHAR(40) PRIMARY KEY, parent VARCHAR(40) NOT NULL, visitor VARCHAR(64) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS conversations (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, visitor VARCHAR(64) NOT NULL, name VARCHAR(120) NOT NULL, question INTEGER NOT NULL, closed INTEGER NOT NULL, pinned INTEGER NOT NULL, answer VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS conversation_summaries (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, language VARCHAR(20) NOT NULL, shown TEXT NOT NULL, waiting TEXT NOT NULL, writer VARCHAR(120) NOT NULL, count INTEGER NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug, language)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS comment_votes (comment VARCHAR(40) NOT NULL, visitor VARCHAR(64) NOT NULL, PRIMARY KEY (comment, visitor)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS comment_reports (comment VARCHAR(40) NOT NULL, reporter VARCHAR(64) NOT NULL, reason VARCHAR(300) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (comment, reporter)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS reactions (target VARCHAR(255) NOT NULL, visitor VARCHAR(64) NOT NULL, reaction VARCHAR(20) NOT NULL, PRIMARY KEY (target, visitor, reaction)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS follows (visitor VARCHAR(64) NOT NULL, what VARCHAR(255) NOT NULL, PRIMARY KEY (visitor, what)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS notices (id VARCHAR(40) PRIMARY KEY, visitor VARCHAR(64) NOT NULL, what VARCHAR(255) NOT NULL, title VARCHAR(300) NOT NULL, href VARCHAR(500) NOT NULL, at VARCHAR(40) NOT NULL, seen INTEGER NOT NULL, mailed INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS notice_settings (visitor VARCHAR(64) PRIMARY KEY, mail VARCHAR(20) NOT NULL, sent_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS entry_authors (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS entry_reviews (type VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, state VARCHAR(20) NOT NULL, note TEXT NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (type, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS notes (id VARCHAR(40) PRIMARY KEY, kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, block VARCHAR(64) NOT NULL, language VARCHAR(20) NOT NULL, parent VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, via VARCHAR(255) NOT NULL, for_id VARCHAR(40) NOT NULL, body TEXT NOT NULL, at VARCHAR(40) NOT NULL, edited_at VARCHAR(40) NOT NULL, done_at VARCHAR(40) NOT NULL, done_by VARCHAR(40) NOT NULL, changed_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS user_bios (id VARCHAR(40) PRIMARY KEY, bio TEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS user_pictures (id VARCHAR(40) PRIMARY KEY, src TEXT NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS user_bar (id VARCHAR(40) PRIMARY KEY, shown INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS not_found (path VARCHAR(255) PRIMARY KEY, hits INTEGER NOT NULL, last_at VARCHAR(40) NOT NULL, referrer VARCHAR(255) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_unique (extension VARCHAR(64) NOT NULL, collection VARCHAR(64) NOT NULL, field VARCHAR(64) NOT NULL, value VARCHAR(255) NOT NULL, id VARCHAR(40) NOT NULL, PRIMARY KEY (extension, collection, field, value)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_later (id VARCHAR(40) PRIMARY KEY, extension VARCHAR(64) NOT NULL, action VARCHAR(64) NOT NULL, input LONGTEXT NOT NULL, due_at VARCHAR(40) NOT NULL, tries INTEGER NOT NULL, made_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_claims (extension VARCHAR(64) NOT NULL, name VARCHAR(120) NOT NULL, holder VARCHAR(40) NOT NULL, until VARCHAR(40) NOT NULL, PRIMARY KEY (extension, name)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS extension_files (id VARCHAR(40) PRIMARY KEY, extension VARCHAR(64) NOT NULL, order_id VARCHAR(64) NOT NULL, name VARCHAR(255) NOT NULL, type VARCHAR(100) NOT NULL, buyer INTEGER NOT NULL, size INTEGER NOT NULL, bytes LONGBLOB NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS fonts (name VARCHAR(64) PRIMARY KEY, label VARCHAR(255) NOT NULL, faces LONGTEXT NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS font_files (name VARCHAR(255) PRIMARY KEY, bytes LONGBLOB NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS saved_by (kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS editing (kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, user_id VARCHAR(40) NOT NULL, seen_at VARCHAR(40) NOT NULL, PRIMARY KEY (kind, slug, user_id)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS api_keys (id VARCHAR(40) PRIMARY KEY, hash VARCHAR(64) NOT NULL, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, scopes VARCHAR(255) NOT NULL, review INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL, used_at VARCHAR(40)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS webhooks (id VARCHAR(40) PRIMARY KEY, url TEXT NOT NULL, events TEXT NOT NULL, secret VARCHAR(64) NOT NULL, active INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS webhook_deliveries (id VARCHAR(40) PRIMARY KEY, hook_id VARCHAR(40) NOT NULL, event VARCHAR(40) NOT NULL, body LONGTEXT NOT NULL, tries INTEGER NOT NULL, next_at VARCHAR(40) NOT NULL, state VARCHAR(20) NOT NULL, code INTEGER NOT NULL, error TEXT NOT NULL, created_at VARCHAR(40) NOT NULL, done_at VARCHAR(40)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS two_factor (id VARCHAR(40) PRIMARY KEY, secret TEXT NOT NULL, last_step BIGINT NOT NULL, created_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS two_factor_codes (hash VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, version INTEGER NOT NULL DEFAULT 1) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS passkeys (id VARCHAR(255) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, public_key TEXT NOT NULL, alg INTEGER NOT NULL, sign_count BIGINT NOT NULL, transports VARCHAR(255) NOT NULL, created_at VARCHAR(40) NOT NULL, used_at VARCHAR(40)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS session_info (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(40) NOT NULL, how VARCHAR(40) NOT NULL, agent VARCHAR(255) NOT NULL, address VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, seen_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS activity (id VARCHAR(64) PRIMARY KEY, at VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, who VARCHAR(255) NOT NULL, action VARCHAR(64) NOT NULL, target VARCHAR(255) NOT NULL, via VARCHAR(255) NOT NULL, address VARCHAR(64) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS known_browsers (user_id VARCHAR(40) NOT NULL, hash VARCHAR(64) NOT NULL, seen_at VARCHAR(40) NOT NULL, PRIMARY KEY (user_id, hash)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS api_key_paused (id VARCHAR(40) PRIMARY KEY, paused_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS api_key_ends (id VARCHAR(40) PRIMARY KEY, ends_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS trash (id VARCHAR(40) PRIMARY KEY, kind VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, title TEXT NOT NULL, doc LONGTEXT NOT NULL, user_id VARCHAR(40) NOT NULL, at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS proposals (id VARCHAR(40) PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL, state VARCHAR(20) NOT NULL, user_id VARCHAR(40) NOT NULL, via VARCHAR(255) NOT NULL, answer TEXT NOT NULL, put_back LONGTEXT NOT NULL, made_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, decided_by VARCHAR(40) NOT NULL, decided_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS proposal_changes (proposal VARCHAR(40) NOT NULL, what VARCHAR(300) NOT NULL, doc LONGTEXT NOT NULL, base VARCHAR(64) NOT NULL, at VARCHAR(40) NOT NULL, PRIMARY KEY (proposal, what)) ${MYSQL_TABLE}`,
  ],
  params: (query) => query,
  upsert: (table, columns, _key, update) =>
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)}) ON DUPLICATE KEY UPDATE ${update.map((c) => `${c} = VALUES(${c})`).join(', ')}`,
  insertNew: (table, columns) => `INSERT IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)})`,
  key: '`key`',
  // The tables are utf8mb4_bin: INSTR compares bytes, as the others do.
  contains: (column) => `INSTR(${column}, ?) > 0`,
};

const DIALECTS: Record<DatabaseKind, Dialect> = { sqlite: SQLITE, postgres: POSTGRES, mysql: MYSQL };

/** Which database an address names. A plain path is a SQLite file, as it always was; `postgres://` and `mysql://` are servers. */
/** The words downloaded packs give an extension, by language (ADR 0137 d5): none until the server says where they are. */
let packWords: (name: string) => Record<string, Record<string, string>> = () => ({});
export function useExtensionPackWords(words: (name: string) => Record<string, Record<string, string>>): void {
  packWords = words;
}
const mergeWords = (own: Record<string, Record<string, string>>, packed: Record<string, Record<string, string>>): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = { ...own };
  for (const [language, words] of Object.entries(packed)) out[language] = { ...(own[language] ?? {}), ...words };
  return out;
};

export function databaseKind(address: string): DatabaseKind {
  if (/^postgres(ql)?:\/\//i.test(address)) return 'postgres';
  if (/^(mysql|mariadb):\/\//i.test(address)) return 'mysql';
  return 'sqlite';
}

/** An address as it may be shown: the password left out. */
export function shownAddress(address: string): string {
  return databaseKind(address) === 'sqlite' ? address : address.replace(/\/\/([^:/@]*):[^@/]*@/, '//$1:***@');
}

type Row = Record<string, unknown>;

/** What a visitor sent through a form (ADR 0019). */
export interface Message {
  id: string;
  /** When it arrived, as an ISO time. */
  receivedAt: string;
  /** The name of the form it was sent with (ADR 0049). */
  form: string;
  /** The address of the page the form was on. */
  page: string;
  name: string;
  email: string;
  body: string;
  /** The words of the consent the visitor ticked. */
  consent: string;
  /** What was sent, field by field, with each label as the visitor read it (ADR 0049 d5). A message from before has none. */
  answers?: Answer[];
  /** The files sent with it (ADR 0107 d5), without their bytes: given to the owner only, deleted with it. */
  files?: MessageFile[];
}

/** A file a visitor sent with a message (ADR 0107 d5). */
export interface MessageFile {
  id: string;
  /** The file field it was sent under. */
  field: string;
  name: string;
  type: string;
  size: number;
}

/**
 * One total the program kept before the statistics were an extension (ADR
 * 0053): read from an old database or an old backup, and moved into the
 * extension's rows (ADR 0062 d8).
 */
export interface VisitRow {
  day: string;
  kind: Kind;
  name: string;
  hits: number;
}

/** Something that happened in the site, for the extensions that listen to it (ADR 0041). Never a visitor's address. */
export interface SiteEvent {
  name: ExtensionEventName;
  data: Record<string, unknown>;
}

/** What a visitor wrote under an entry (ADR 0040). Shown on the site once approved; the address never is. */
export interface Comment {
  id: string;
  /** The entry's type and address. */
  type: string;
  entry: string;
  name: string;
  email: string;
  body: string;
  /** The words of the consent the visitor ticked. */
  consent: string;
  /** When it was sent, as an ISO time. */
  at: string;
  approved: boolean;
  /** Kept apart, as an extension judged it (ADR 0062 d3): not shown, until the owner approves it. */
  spam?: boolean;
  /** The language of the entry it was written under, when not the main one (ADR 0054 d6). */
  language?: string;
  /** The comment it answers (ADR 0120 d1): one level deep, a comment that answers none. */
  parent?: string;
  /** The visitor signed in who wrote it (ADR 0120 d1), by their account's id; `@site` for the site itself (d9). */
  visitor?: string;
  /** Taken off the site by a moderator, and kept (ADR 0120 d9). */
  hidden?: boolean;
}

/** What the site knows of those who write, for their badges (ADR 0120 d5). */
export interface Badges {
  levels: Map<string, string[]>;
  moderators: Set<string>;
  /** `<visitor> <type>/<slug>`: a product they paid for. */
  bought: Set<string>;
}

/** One writer's badges under one entry: bought it, moderator, then their member levels. */
export function badgesOf(badges: Badges, visitor: string, entry: string): { badges?: string[] } {
  const out = [...(badges.bought.has(`${visitor} ${entry}`) ? ['bought'] : []), ...(badges.moderators.has(visitor) ? ['moderator'] : []), ...(badges.levels.get(visitor) ?? []).map((name) => `member:${name}`)];
  return out.length ? { badges: out } : {};
}

/** The writer of a reply the site itself gives, from the moderation screen (ADR 0120 d9). */
export const SITE_WRITER = '@site';
/** A reply by the site, written by someone of the admin (ADR 0149 d9): `@site:<their id>`, so it can show their picture. */
export const siteWriterFor = (userId: string): string => (userId ? `${SITE_WRITER}:${userId}`.slice(0, 64) : SITE_WRITER);
/** Whether a comment's writer is the site itself, by whoever of the admin wrote it. */
export const isSiteWriter = (visitor: string): boolean => visitor === SITE_WRITER || visitor.startsWith(`${SITE_WRITER}:`);
/** A long conversation's summary (ADR 0120 d7), as `conversationSummaries` gives it. */
export interface ConversationSummary {
  type: string;
  slug: string;
  /** The language its comments are in; '' for the site's main one. */
  language: string;
  /** What visitors read at the top of the conversation; '' while none was approved. */
  shown: string;
  /** What the extension wrote last, waiting for a moderator; '' when nothing waits. */
  waiting: string;
  /** The extension that wrote it. */
  by: string;
  /** How many comments were shown when it was written. */
  count: number;
  at: string;
}
/** Who "reported" a post an extension held or took for spam (ADR 0120 d7): its reasons are shown to the moderator as a report's are. */
export const CHECKER = '@check';

/** How a visitor is told by e-mail of what is new where they follow (ADR 0120 d5). */
export const NOTICE_MAILS = ['now', 'daily', 'weekly', 'off'] as const;
export type NoticeMail = (typeof NOTICE_MAILS)[number];

/** A visitor's public profile's id (ADR 0120 d5): made from their account's id, which is never shown. */
export const publicId = (visitor: string): string => createHash('sha256').update(`uhlaka-profile:${visitor}`).digest('hex').slice(0, 16);

/**
 * Someone who may sign in to the admin (ADR 0022). The owner can do
 * everything; an editor writes and publishes content and nothing else.
 */
export type Role = 'owner' | 'editor' | 'author' | 'contributor';
/** Every role, from the one who may do most (ADR 0055 d1). */
export const ROLES: readonly Role[] = ['owner', 'editor', 'author', 'contributor'];
/** A role as stored or asked for; anything unknown is the one who may do least. */
export const cleanRole = (value: unknown): Role => (ROLES.includes(value as Role) ? (value as Role) : 'contributor');
/** Whether a role writes the whole site's content, or only its own entries (ADR 0055 d1). */
export const writesAll = (role: Role): boolean => role === 'owner' || role === 'editor';
/** Where an entry is in its review (ADR 0055 d4): sent by its contributor, or sent back with a note. */
export interface Review {
  type: string;
  slug: string;
  state: 'waiting' | 'returned';
  note: string;
  at: string;
}
/** The longest description of a person (ADR 0055 d3), and of a note sent back with an entry (d4). */
export const BIO_MAX = 300;
export const NOTE_MAX = 500;
/** The longest note between colleagues (ADR 0160 d1), and how many a page or an entry holds, answers counted. */
export const COLLEAGUE_NOTE_MAX = 2000;
export const COLLEAGUE_NOTES_KEPT = 500;
/** A note a colleague left on a page, a section or an entry, or an answer to one (ADR 0160). Never on the site. */
export interface ColleagueNote {
  id: string;
  /** What it is on: `page`, `_section` or a content type, and its main address. */
  kind: string;
  slug: string;
  /** The block it is about; '' for the whole page. */
  block: string;
  /** The translation it was written on; '' for the main language. */
  language: string;
  /** The note it answers; '' for one that starts a conversation. */
  parent: string;
  /** Who wrote it; '' once their account is gone, when `name` still says who it was. */
  userId: string;
  name: string;
  /** The API key it was written with, by name, when a program or an agent wrote it; '' for the person. */
  via: string;
  /** Whom it is for; '' for anyone. */
  forId: string;
  text: string;
  at: string;
  editedAt: string;
  /** When it was marked done, and by whom; '' while it is open. Only on a note that starts a conversation. */
  doneAt: string;
  doneBy: string;
}
const colleagueNoteOf = (r: Row): ColleagueNote => ({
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
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** False while an invitation has not been taken up. */
  active: boolean;
  createdAt: string;
  /** A few words about them, shown under what they wrote (ADR 0055 d3). */
  bio?: string;
  /** Their picture, an image of the media library (ADR 0056 d2); '' for none. */
  picture?: string;
  /** Whether the admin bar is shown to them over the site (ADR 0075); on unless they turned it off. */
  bar?: boolean;
  /** Whether signing in asks them for a code from an app too (ADR 0105). */
  twoFactor?: boolean;
  /** How many passkeys they have (ADR 0106 d1): each signs them in alone, or stands as their second factor. */
  passkeys?: number;
}
/** What the list of someone's sessions shows of each (ADR 0106 d3). */
export interface SessionListed {
  id: string;
  /** How it was started: 'password', 'code', 'passkey', 'link'. */
  how: string;
  agent: string;
  address: string;
  createdAt: string;
  seenAt: string;
  expiresAt: string;
}
export interface SessionAbout {
  how?: string;
  agent?: string;
  address?: string;
}
/** A passkey kept for someone (ADR 0106 d1): its public key, in SPKI, Base64url. */
export interface Passkey {
  id: string;
  userId: string;
  name: string;
  publicKey: string;
  alg: number;
  signCount: number;
  transports: string[];
  createdAt: string;
  usedAt: string;
}
/** One line of the activity log (ADR 0106 d2). `who` is the name as it was, kept after the person is gone. */
export interface ActivityEntry {
  id: string;
  at: string;
  userId: string;
  who: string;
  action: string;
  target: string;
  /** '' in the admin; a key's name when a program or an AI agent did it with one. */
  via: string;
  address: string;
}
export const PASSKEYS_MAX = 20;
/** How long the activity log keeps what happened. */
export const ACTIVITY_DAYS = 180;
const REQUIRE_SECOND_FACTOR = 'accounts:second-factor-required';
let activitySeq = 0;
const apiKeyOf = (row: Row): ApiKey => ({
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
const KNOWN_BROWSERS_MAX = 20;
const passkeyOf = (r: Row): Passkey => ({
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
/** What a one-time link is for: the first owner, someone invited, a new password. */
export type LinkKind = 'setup' | 'invite' | 'reset';

/** How many publications of one page or entry are kept, to bring back. */
/**
 * Where the style is kept in `meta`: the names it had when it was called a
 * theme. Only the program reads them, so they stay as they are (ADR 0121 d3).
 */
export const STYLE_KEY = 'theme';
export const PUBLISHED_STYLE_KEY = 'theme:published';

export const VERSIONS_KEPT = 20;
/** How long a decided proposal is kept, and an accepted one can be taken back (ADR 0166 d5). */
export const PROPOSAL_DAYS = 30;
/** For how many seconds someone who said they have a page open is still shown as editing it (ADR 0098 d2). */
export const EDITING_SEEN = 45;

export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;
/** An address as it is kept, lower case; empty when it is not one. */
export const cleanEmail = (value: string): string => {
  const email = value.trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && email.length <= 254 ? email : '';
};
/** What is wrong with a password, or nothing. Said before a one-time link is spent. */
export const passwordProblem = (password: string): string =>
  password.length < PASSWORD_MIN ? `a password has at least ${PASSWORD_MIN} characters` : password.length > PASSWORD_MAX ? `a password has at most ${PASSWORD_MAX} characters` : '';
const SESSION_DAYS = 30;
/** A secret is kept only as its hash: a copy of the database does not sign anyone in. */
const hashOf = (secret: string): string => new Bun.CryptoHasher('sha256').update(secret).digest('hex');
const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
/** Checked against when nobody has the address, so a wrong address takes as long as a wrong password. */
let decoy: Promise<string> | null = null;

/** A type's page is cleaned as a page's blocks are: the same rules, the same limits. */
const cleanTemplate = (blocks: unknown[]): Block[] => normalizePage({ slug: '', title: 'template', blocks }).page.blocks;
/** A page of the site by its name; any other name is refused. */
const siteId = (id: unknown): SitePage => {
  if (!isSitePage(id)) throw new Error('no such page of the site');
  return id;
};

/** When the last file an extension made was kept, so that the next one sorts after it (saveExtensionFile). */
let lastFileTime = 0;

/** How a database is opened (ADR 0098 d5). */
export interface OpenOptions {
  /** Runs before an existing site changes shape: from the version it is at to this program's. A failure stops the opening, and nothing is changed. */
  beforeMigrating?: (store: Store, from: number, to: number) => Promise<void>;
  /** Where each step is said. */
  log?: (line: string) => void;
  /**
   * Where the library's files are kept (ADR 0100 d1). Left out: the S3 storage
   * the owner chose, or else the folder `mediaFolder` names, or memory for a
   * site in memory.
   */
  media?: MediaFiles;
  /**
   * Where the site's key for signing in is kept, outside the database (ADR
   * 0106, amended 2026-12-20). Left out: `UHLAKA_AUTH_KEY`, or else the
   * site's key file (`placeFor`). Null, as on a Cloudflare Worker given no
   * key: in the database, as before.
   */
  authKey?: AuthKeyPlace | null;
}

/** Where the owner's choice of where the library's files are kept is (ADR 0100 d2); it belongs to the server, not in a backup. */
const MEDIA_STORAGE = 'media:storage';

/** Where the schema version and the program that last opened the database are kept (ADR 0098 d5): neither is in a backup. */
const SCHEMA = 'schema';
/** What the security checks found last (ADR 0133 d3). */
const SECURITY_STATE = 'security:state';
const PROGRAM = 'program';
/** The key that signs links to preview a draft (ADR 0098 d3): this server's, so a site put back elsewhere does not open its links. */
const PREVIEW_SECRET = 'preview:secret';
/**
 * Where the site's key for what signs people in was kept until 2026-12-20
 * (ADR 0106, amended 2026-12-18): 32 random bytes from which the key that
 * seals the TOTP secrets and the key of the backup codes' HMAC are drawn.
 * Since 2026-12-20 the key is kept outside the database (`auth-key.ts`), and
 * one found here is moved out and deleted. It stays only on a Cloudflare
 * Worker given no `UHLAKA_AUTH_KEY`, and is written back for `uhlaka
 * rollback` to a program from before. Never in a backup.
 */
const AUTH_KEY = 'auth:key';
/**
 * The keys that sealed before the one in use, sealed with it (ADR 0106,
 * amended 2026-12-20): only to check a backup code made under one of them,
 * which cannot be made again without the code. Opens nothing without the key
 * outside the database. Never in a backup.
 */
const AUTH_EARLIER = 'auth:earlier';
/** What the program noted before it changed the site's shape (ADR 0098 d6), for `uhlaka rollback`. */
const UPDATE_NOTE = 'update:note';

/**
 * The table of field values (ADR 0109 d3): one row for each value a
 * published entry holds in a field a list can keep or order by, kept when the
 * entry is published and dropped when it goes. Lists and the public API ask
 * it instead of reading every entry; uniqueness is asked of it too. It is
 * made again from the entries whenever in doubt, so it is never in a backup.
 */
const VALUES_SCHEMA: Record<'sqlite' | 'postgres' | 'mysql', string[]> = {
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

export class Store {
  readonly kind: DatabaseKind;
  private readonly dialect: Dialect;

  private readonly listeners = new Set<(event: SiteEvent) => void>();
  private readonly touched = new Set<() => void>();

  /** Where the library's files are kept (ADR 0100): set when the site is opened. */
  private files: MediaFiles = memoryFiles();
  /** The folder on this computer they are kept in when no S3 storage is chosen (memory, for a site in memory). */
  private local: MediaFiles = this.files;
  /**
   * Where the files sold and the pictures in reviews are kept (ADR 0163):
   * where the library's are, unless those are in an S3 storage, whose bucket
   * anyone reads at its public address; then the folder on the server, or the
   * private bucket the owner named.
   */
  private shop: MediaFiles = this.files;
  /** The files sold that an older program left in the public bucket, moved out once the site is open (ADR 0163). */
  private sweep: Promise<number> = Promise.resolve(0);

  /** On D1 (ADR 0116 d2) a transaction's writes are sent as one batch when it ends, so a write's count is not known inside it. */
  readonly batched: boolean;

  /** Where the site's key for signing in is kept (ADR 0106, amended 2026-12-20); null: in the database. */
  private keyPlace: AuthKeyPlace | null = null;
  /** The site's key once it is settled, the first time a process needs it, and the keys that sealed before it. */
  private keyReady: Promise<{ key: Buffer; earlier: Buffer[] }> | null = null;
  /** Where what the store does by itself is said (the log given when it was opened). */
  private say: (line: string) => void = (line) => console.warn(line);

  private constructor(private readonly sql: SQL, kind: DatabaseKind, batched = false) {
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
  private emit(name: ExtensionEventName, data: Record<string, unknown>): void {
    for (const listener of this.listeners) {
      try {
        listener({ name, data });
      } catch {
        // The change is made; a listener that throws is not the store's to answer for.
      }
    }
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

  /** Whether another row of an extension's collection already keeps this unique value: asked first on D1, where the insert's count comes too late. */
  private async uniqueTaken(extension: string, collection: string, field: string, value: string, id: string): Promise<boolean> {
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
      await step.up(this.database(), this);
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

  private async prepare(options: OpenOptions): Promise<void> {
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
    else if (found < SCHEMA_VERSION && !(await this.isEmpty())) await options.beforeMigrating?.(this, found, SCHEMA_VERSION);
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
  private async moveVisits(): Promise<void> {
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
  private async addStatsRows(run: (query: string, params?: unknown[]) => Promise<unknown>, rows: readonly VisitRow[], now = Date.now()): Promise<void> {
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
  private async moveCopies(): Promise<void> {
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
  private async rows<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return [...((await this.sql.unsafe(this.dialect.params(query), params)) as T[])];
  }

  private async row<T = Row>(query: string, params: unknown[] = []): Promise<T | null> {
    return (await this.rows<T>(query, params))[0] ?? null;
  }

  private async run(query: string, params: unknown[] = []): Promise<void> {
    await this.sql.unsafe(this.dialect.params(query), params);
  }

  /** How many rows a change touched: the database's own answer, so two requests cannot both win. */
  private async changed(query: string, params: unknown[] = []): Promise<number> {
    return Number(((await this.sql.unsafe(this.dialect.params(query), params)) as { count?: number }).count ?? 0);
  }

  private async getMeta(key: string): Promise<unknown> {
    const row = await this.row<{ value: string }>(`SELECT value FROM meta WHERE ${this.dialect.key} = ?`, [key]);
    return row ? JSON.parse(row.value) : null;
  }

  private async setMeta(key: string, value: unknown): Promise<void> {
    await this.run(this.dialect.upsert('meta', [this.dialect.key, 'value'], [this.dialect.key], ['value']), [key, JSON.stringify(value)]);
  }

  /** Nothing was ever saved here: no settings, no page, no entry. A new site starts from this. */
  /**
   * A site made before ADR 0025 had its blog built in and did not list it. A
   * new site has no type (ADR 0093), so such a site, saved without a list of
   * types but holding posts, gets its blog listed once, and nothing about its
   * addresses changes.
   */
  private async listOldBlog(): Promise<void> {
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

  private async readSiteStyle(key: string): Promise<SiteStyle | null> {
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
  private async templateKey(id: string): Promise<string> {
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

  private async readTemplate(key: string): Promise<Block[] | null> {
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
  private async templateWordsChanged(typeId: string): Promise<boolean> {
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

  private async readSitePage(key: string): Promise<Block[] | null> {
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

  /** A page as it may be kept: cleaned, with a title, at an address a page may have. Asked by a save, and by a proposal's (ADR 0166). */
  async pageToKeep(input: unknown): Promise<Page> {
    const { page } = normalizePage(input);
    if (!page.title) throw new Error('a page has a title');
    // Words kept for a block the page no longer has are words of nothing.
    for (const translation of Object.values(page.translations ?? {})) translation.fields = keepWords(page.blocks, translation.fields);
    const site = await this.site();
    const problem = slugProblem(site, page.slug, reservedSlugs(site));
    if (problem) throw new Error(problem);
    return page;
  }

  /** Saves a page's draft. The published copy, if any, is left as it is. */
  async savePage(input: unknown): Promise<Page> {
    const page = await this.pageToKeep(input);
    const next = await this.row<{ n: number | string }>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM pages');
    await this.run(this.dialect.upsert('pages', ['slug', 'position', 'draft', 'updated_at'], ['slug'], ['draft', 'updated_at']), [
      page.slug,
      Number(next?.n ?? 1),
      JSON.stringify(page),
      new Date().toISOString(),
    ]);
    return page;
  }

  /** Freezes the current draft as what visitors see. */
  async publish(where: string, now = new Date()): Promise<void> {
    // A translation is published with its page (ADR 0032 d5).
    const found = await this.locate(where);
    const slug = found?.translated ? found.of : where;
    // Asked before, not counted after: MySQL counts a row that already held these values as unchanged.
    if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    const before = await this.liveAddresses(slug);
    const at = now.toISOString();
    await this.run('UPDATE pages SET published = draft, published_at = ? WHERE slug = ?', [at, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM pages WHERE slug = ?', [slug]);
    await this.keepVersion('page', slug, String(row?.published), at);
    // A translation published at a new address leaves a way from the old one (ADR 0036).
    await this.followMoves(before, await this.liveAddresses(slug));
    this.emit('page.published', { slug, title: String((JSON.parse(String(row?.published)) as { title?: unknown }).title ?? '') });
  }

  /**
   * Publishes a page or an entry at a set time (ADR 0039): what its draft is
   * then is what is published. One time for each; set again, it moves.
   */
  async schedule(kind: string, slug: string, at: string, now = new Date()): Promise<Scheduled[]> {
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) throw new Error('give the date and hour to publish at');
    if (when.getTime() <= now.getTime()) throw new Error('that time has passed; publish it now instead');
    if (when.getTime() > now.getTime() + 2 * 365 * 24 * 3600 * 1000) throw new Error('a publication is set at most two years ahead');
    if (kind === 'page') {
      if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    } else {
      await this.type(kind);
      if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [kind, slug]))) throw new Error(`no entry "${slug}"`);
    }
    await this.run(this.dialect.upsert('schedule', ['kind', 'slug', 'at'], ['kind', 'slug'], ['at']), [kind, slug, when.toISOString()]);
    return this.scheduled();
  }

  async unschedule(kind: string, slug: string): Promise<Scheduled[]> {
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', [kind, slug]);
    return this.scheduled();
  }

  /** Every publication set for later, soonest first. */
  async scheduled(): Promise<Scheduled[]> {
    return this.rows<Scheduled>('SELECT kind, slug, at FROM schedule ORDER BY at, kind, slug');
  }

  /**
   * Publishes what is due. Each one is claimed by deleting it first, so two
   * processes with a clock (the editor and the runtime) never both publish it.
   */
  async publishDue(now = new Date()): Promise<Scheduled[]> {
    const done: Scheduled[] = [];
    for (const due of await this.rows<Scheduled>('SELECT kind, slug, at FROM schedule WHERE at <= ? ORDER BY at', [now.toISOString()])) {
      if ((await this.changed('DELETE FROM schedule WHERE kind = ? AND slug = ? AND at = ?', [due.kind, due.slug, due.at])) !== 1) continue;
      if (due.kind === 'page') await this.publish(due.slug, now);
      else {
        // An entry whose fields break their rules stays a draft (ADR 0109 d1): the editor says why when it is opened.
        try {
          await this.publishEntry(due.kind, due.slug, now);
        } catch (error) {
          if (error instanceof FieldRulesError) continue;
          throw error;
        }
      }
      done.push(due);
    }
    return done;
  }

  /** Where a page and each of its translations are published, by language. */
  private async liveAddresses(of: string): Promise<Map<string, string>> {
    return new Map((await this.published()).filter((p) => p.of === of).map((p) => [p.language, p.slug]));
  }

  /** Each address visitors knew that moved, kept as a redirect to where it went (ADR 0036). */
  private async followMoves(before: Map<string, string>, after: Map<string, string>): Promise<void> {
    let redirects = await this.redirects();
    const start = JSON.stringify(redirects);
    for (const [language, old] of before) {
      const now = after.get(language);
      if (now !== undefined && now !== old) redirects = addRedirect(redirects, pagePath(old), pagePath(now));
    }
    if (JSON.stringify(redirects) !== start) await this.setRedirects(redirects);
  }

  /**
   * Gives a page another address (ADR 0036): its draft, what is published,
   * its versions and the menu go with it, and every address of it visitors
   * knew leads to the new one.
   */
  async movePage(from: string, input: string): Promise<Page> {
    const site = await this.site();
    const to = pageSlug(input);
    const page = await this.draft(from);
    if (!page) throw new Error(`no page "${from}"`);
    if (from === '') throw new Error('the home page stays at /');
    if (!to || to === from) throw new Error('a page moves to another address');
    if (languageOf(site, to) !== languageOf(site, from)) throw new Error(`a page in ${languageName(languageOf(site, from))} stays under its language`);
    const problem = slugProblem(site, to, reservedSlugs(site));
    if (problem) throw new Error(problem);
    const moved = { ...page, slug: to };
    const others = (await this.draftPages()).filter((p) => p.slug !== from);
    const taken = placePages(site, others).find((p) => placePages(site, [moved]).some((m) => m.slug === p.slug));
    if (taken) throw new Error(`"/${taken.slug}/" is already the address of "${taken.title}"`);
    const before = await this.liveAddresses(from);
    const row = await this.row<{ published: string | null }>('SELECT published FROM pages WHERE slug = ?', [from]);
    const published = row?.published ? JSON.stringify({ ...JSON.parse(row.published), slug: to }) : null;
    await this.run('UPDATE pages SET slug = ?, draft = ?, published = ?, updated_at = ? WHERE slug = ?', [to, JSON.stringify(moved), published, new Date().toISOString(), from]);
    await this.run('UPDATE versions SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    await this.run('UPDATE page_locks SET slug = ? WHERE slug = ?', [to, from]);
    await this.run('UPDATE schedule SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    await this.run('UPDATE notes SET slug = ? WHERE kind = ? AND slug = ?', [to, 'page', from]);
    // Who sees it goes with the page (ADR 0064 d4).
    const audiences = await this.audiences();
    if (audiences.pages[from]) {
      audiences.pages[to] = audiences.pages[from];
      delete audiences.pages[from];
      await this.setMeta(AUDIENCES, audiences);
    }
    // The menu names a page by its address: it follows the page.
    if (site.menu) {
      const follow = (nodes: MenuNode[]): MenuNode[] => nodes.map((n) => ({ ...n, target: n.target.kind === 'page' && n.target.slug === from ? { kind: 'page', slug: to } : n.target, children: follow(n.children) }));
      await this.setMeta('site', { ...site, menu: follow(site.menu) });
    }
    await this.followMoves(before, await this.liveAddresses(to));
    return moved;
  }

  async draft(slug: string): Promise<Page | null> {
    const row = await this.row<{ draft: string }>('SELECT draft FROM pages WHERE slug = ?', [slug]);
    return row ? normalizePage(JSON.parse(row.draft)).page : null;
  }

  /** Every page's draft, as kept, in menu order. */
  async draftPages(): Promise<Page[]> {
    return (await this.rows<{ draft: string }>('SELECT draft FROM pages ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.draft)).page);
  }

  /** The page at an address, as it is being written: a page kept there, or a translation of one (ADR 0032). */
  async locate(slug: string): Promise<PlacedPage | null> {
    return placePages(await this.site(), await this.draftPages()).find((p) => p.slug === slug) ?? null;
  }

  /** Every page as it is kept, its draft and what is published, in menu order. */
  async pageRows(): Promise<PageRow[]> {
    return this.rows<PageRow>('SELECT slug, position, draft, published, published_at, updated_at FROM pages ORDER BY position, slug');
  }

  /**
   * Every page at its address, in menu order, with whether its draft differs
   * from what is published. A translation is listed at its own address, with
   * the page it is of and how much of it still shows the main language.
   */
  async pages(): Promise<{ slug: string; title: string; inMenu: boolean; published: boolean; changed: boolean; of: string; language: string; translated: boolean; split: boolean; missing: number }[]> {
    const site = await this.site();
    const rows = await this.pageRows();
    const drafts = rows.map((row) => normalizePage(JSON.parse(row.draft)).page);
    const live = new Set(placePages(site, rows.flatMap((row) => (row.published === null ? [] : [normalizePage(JSON.parse(row.published)).page]))).map((p) => p.slug));
    const changed = new Map(rows.map((row) => [String(row.slug), row.published !== row.draft]));
    const byslug = new Map(drafts.map((page) => [page.slug, page]));
    return placePages(site, drafts).map((p) => {
      const owner = p.translated ? byslug.get(p.of) : undefined;
      const translation = owner?.translations?.[p.language];
      return {
        slug: p.slug,
        title: p.title,
        inMenu: p.inMenu,
        published: live.has(p.slug),
        changed: changed.get(p.translated ? p.of : p.slug) ?? true,
        of: p.of,
        language: p.language,
        translated: p.translated,
        split: p.split,
        missing: owner && translation ? missingWords(owner, translation).length : 0,
      };
    });
  }

  /** A page's or a section's translation into a language, changed by `change` and kept in its draft (ADR 0032 d5). */
  private async withTranslation(of: string, language: string, change: (page: Page, translation: PageTranslation | undefined) => PageTranslation | null, kind: Kept = 'page'): Promise<PlacedPage | null> {
    const site = await this.site();
    if (!site.languages.includes(language)) throw new Error(`${languageName(language)} is not one of the site's languages`);
    const page = kind === 'page' ? await this.draft(of) : await this.sectionDraft(of);
    if (!page || (kind === 'page' && languageOf(site, of) !== site.language)) throw new Error(`no ${kind} "${of}"`);
    const next = change(page, page.translations?.[language]);
    const translations = { ...page.translations };
    if (next) translations[language] = next;
    else delete translations[language];
    const changed = { ...page, translations };
    if (next && kind === 'page') {
      const at = translatedPage(site, changed, language) as PlacedPage;
      const taken = placePages(site, await this.draftPages()).find((p) => p.slug === at.slug && !(p.of === of && p.language === language));
      if (taken) throw new Error(`"/${at.slug}/" is already the address of "${taken.title}"`);
      const problem = slugProblem(site, at.slug, reservedSlugs(site));
      if (problem) throw new Error(problem);
    }
    if (kind === 'page') await this.savePage(changed);
    else await this.saveSection(changed);
    return next ? translatedPage(site, changed, language) : null;
  }

  /** Starts a page (or a section) in another language: all in the main language's words until they are written. */
  async translate(of: string, language: string, kind: Kept = 'page'): Promise<PlacedPage> {
    return (await this.withTranslation(
      of,
      language,
      (_page, had) => {
        if (had) throw new Error(`this ${kind} is already in that language`);
        return newTranslation();
      },
      kind,
    )) as PlacedPage;
  }

  /**
   * Keeps a translation as written in the builder: its address, title and
   * description, and its words, or its blocks when it is split. A translation
   * that is not split keeps the main blocks (ADR 0032 d3).
   */
  async saveTranslation(of: string, language: string, input: unknown, kind: Kept = 'page'): Promise<PlacedPage> {
    const site = await this.site();
    const { page: written } = normalizePage(input);
    if (!written.title) throw new Error('a page has a title');
    if (languageOf(site, written.slug) !== language) throw new Error(`a page in ${languageName(language)} stays under /${prefixOf(language)}/`);
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had) throw new Error(`this ${kind} is not in that language yet`);
        const address = of === '' || kind === 'section' ? '' : baseSlug(site, written.slug);
        const next: PageTranslation = {
          slug: address === of ? '' : address,
          title: written.title === page.title ? '' : written.title,
          description: written.description === page.description ? '' : written.description,
          ...(written.seoTitle && written.seoTitle !== page.seoTitle ? { seoTitle: written.seoTitle } : {}),
          fields: {},
          blocks: had.blocks ? written.blocks : null,
        };
        if (!had.blocks) {
          const { fields, problem } = wordsFrom(page.blocks, written.blocks);
          if (problem) throw new Error(problem);
          next.fields = fields;
        }
        return next;
      },
      kind,
    )) as PlacedPage;
  }

  /** Fills in what a translation does not say yet from a page written in that language (ADR 0034); words already written stay. */
  async fillTranslation(of: string, language: string, input: unknown, kind: Kept = 'page'): Promise<PlacedPage> {
    const { page: written } = normalizePage(input);
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had || had.blocks) throw new Error(`this ${kind} has no translation into that language to fill in`);
        return fillTranslation(page, had, written);
      },
      kind,
    )) as PlacedPage;
  }

  /** Splits a page (or a section) for one language (ADR 0032 d4): the translation keeps its own blocks, as they show now. */
  async splitTranslation(of: string, language: string, kind: Kept = 'page'): Promise<PlacedPage> {
    return (await this.withTranslation(
      of,
      language,
      (page, had) => {
        if (!had) throw new Error(`this ${kind} is not in that language yet`);
        return had.blocks ? had : { ...had, fields: {}, blocks: localizeBlocks(page.blocks, had.fields) };
      },
      kind,
    )) as PlacedPage;
  }

  /** Takes a page (or a section) out of one language. What is published stays until it is published again. */
  async deleteTranslation(of: string, language: string, kind: Kept = 'page'): Promise<void> {
    await this.withTranslation(of, language, () => null, kind);
  }

  async deletePage(at: string): Promise<void> {
    const found = await this.locate(at);
    if (found?.translated) return this.deleteTranslation(found.of, found.language);
    const slug = at;
    if (slug === '') throw new Error('the home page cannot be deleted');
    await this.run('DELETE FROM pages WHERE slug = ?', [slug]);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', ['page', slug]);
    await this.run('DELETE FROM page_locks WHERE slug = ?', [slug]);
    await this.forgetAudience('pages', slug);
  }

  // The trash (ADR 0155): what was deleted, kept TRASH_DAYS days, to be put back as it was.

  /**
   * Puts a page, a section or an entry in the trash (ADR 0155 d1): it leaves
   * the site and every list at once. Its draft, what is published, its place,
   * password and audience are kept in one row; its versions, notes, author,
   * comments and conversation stay in their own tables under {@link trashKey}, which no
   * address can be, so erasing what a person wrote reaches them there too.
   */
  async putInTrash(kind: string, slug: string, userId = '', now = new Date()): Promise<TrashItem> {
    const page = kind === 'page';
    const section = kind === 'section';
    if (page && slug === '') throw new Error('the home page cannot be deleted');
    if (section) {
      const used = (await this.sectionUses()).get(slug) ?? [];
      if (used.length) throw new Error(`this section is shown on ${used.join(', ')}; take it off there first`);
    }
    const row =
      page || section
        ? await this.row<Row>(`SELECT position, draft, published, published_at FROM ${page ? 'pages' : 'sections'} WHERE slug = ?`, [slug])
        : await this.row<Row>('SELECT draft, published, published_at FROM entries WHERE type = ? AND slug = ?', [kind, slug]);
    if (!row) throw new Error(`no ${page || section ? kind : 'entry'} "${slug}"`);
    const draft = JSON.parse(String(row.draft)) as Record<string, unknown>;
    const audiences = await this.audiences();
    const audience = page ? audiences.pages[slug] : section ? undefined : audiences.entries[`${kind}/${slug}`];
    const lock = section ? null : await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [page ? slug : entryLockKey(kind, slug)]);
    const doc: TrashDoc = {
      draft,
      published: typeof row.published === 'string' ? JSON.parse(row.published) : null,
      ...(typeof row.published_at === 'string' ? { publishedAt: row.published_at } : {}),
      ...(page || section ? { position: Number(row.position) } : {}),
      ...(lock ? { lock: String(lock.hash) } : {}),
      ...(audience ? { audience } : {}),
    };
    const id = crypto.randomUUID();
    const item: TrashItem = { id, kind, slug, title: str(draft.title, 300) || slug, published: doc.published !== null, userId, at: now.toISOString() };
    await this.run('INSERT INTO trash (id, kind, slug, title, doc, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, kind, slug, item.title, JSON.stringify(doc), userId, item.at]);
    await this.moveBeside(kind, slug, trashKey(id));
    if (page) await this.deletePage(slug);
    else if (section) await this.deleteSection(slug);
    else await this.deleteEntry(kind, slug);
    return item;
  }

  /** What is kept beside a page, a section or an entry, named by another address: into the trash and out of it. */
  private async moveBeside(kind: string, from: string, to: string): Promise<void> {
    await this.run('UPDATE versions SET slug = ? WHERE kind = ? AND slug = ?', [to, kind, from]);
    await this.run('UPDATE notes SET slug = ? WHERE kind = ? AND slug = ?', [to, kind === 'section' ? '_section' : kind, from]);
    if (kind === 'page' || kind === 'section') return;
    for (const table of ['entry_authors', 'conversations', 'conversation_summaries']) await this.run(`UPDATE ${table} SET slug = ? WHERE type = ? AND slug = ?`, [to, kind, from]);
    await this.run('UPDATE comments SET entry = ? WHERE type = ? AND entry = ?', [to, kind, from]);
    await this.run('UPDATE reactions SET target = ? WHERE target = ?', [`${kind}/${to}`, `${kind}/${from}`]);
  }

  /** What is in the trash, the newest first; all of it, or what one person deleted. */
  async trash(userId?: string): Promise<TrashItem[]> {
    const rows = await this.rows<Row>(`SELECT id, kind, slug, title, doc, user_id, at FROM trash${userId === undefined ? '' : ' WHERE user_id = ?'} ORDER BY at DESC, id`, userId === undefined ? [] : [userId]);
    return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), slug: String(r.slug), title: String(r.title), published: (JSON.parse(String(r.doc)) as TrashDoc).published !== null, userId: String(r.user_id), at: String(r.at) }));
  }

  /**
   * Puts something back from the trash as it was (ADR 0155 d2), what was
   * published published again. Refused, and nothing changed, when its address
   * is taken or its content type is gone.
   */
  async putBack(id: string): Promise<{ kind: string; slug: string }> {
    const row = await this.row<Row>('SELECT kind, slug, doc FROM trash WHERE id = ?', [id]);
    if (!row) throw new Error('this is no longer in the trash');
    const kind = String(row.kind);
    const slug = String(row.slug);
    const doc = JSON.parse(String(row.doc)) as TrashDoc;
    const published = doc.published === null ? null : JSON.stringify(doc.published);
    const values = [JSON.stringify(doc.draft), published, doc.publishedAt ?? null, new Date().toISOString()];
    if (kind === 'page' || kind === 'section') {
      const table = kind === 'page' ? 'pages' : 'sections';
      if (await this.row(`SELECT 1 AS found FROM ${table} WHERE slug = ?`, [slug])) throw new Error(kind === 'page' ? `another page is at "/${slug}/" now; give that one another address first` : `another section is named "${slug}" now`);
      if (kind === 'page') {
        const site = await this.site();
        const problem = slugProblem(site, slug, reservedSlugs(site));
        if (problem) throw new Error(problem);
        const mine = placePages(site, [normalizePage(doc.draft).page]);
        const taken = placePages(site, await this.draftPages()).find((p) => mine.some((m) => m.slug === p.slug));
        if (taken) throw new Error(`"/${taken.slug}/" is the address of "${taken.title}" now; give that one another address first`);
      }
      await this.run(`INSERT INTO ${table} (slug, position, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [slug, doc.position ?? 0, ...values]);
    } else {
      const type = typeById(await this.site(), kind);
      if (!type) throw new Error(`its content type "${kind}" is gone; make it again first`);
      const problem = entrySlugProblem(type, slug);
      if (problem) throw new Error(problem);
      if (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [kind, slug])) throw new Error(`another entry of "${type.name}" is at "${slug}" now; give that one another address first`);
      await this.run('INSERT INTO entries (type, slug, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [kind, slug, ...values]);
      if (published !== null) await this.keepValues(type, slug);
    }
    await this.moveBeside(kind, trashKey(id), slug);
    if (doc.lock) await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [kind === 'page' ? slug : entryLockKey(kind, slug), doc.lock]);
    if (doc.audience) {
      const audiences = await this.audiences();
      if (kind === 'page') audiences.pages[slug] = doc.audience;
      else audiences.entries[`${kind}/${slug}`] = doc.audience;
      await this.setMeta(AUDIENCES, audiences);
    }
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
    return { kind, slug };
  }

  /** Deletes something in the trash for good, with all that was kept beside it. */
  async deleteForGood(id: string): Promise<void> {
    const row = await this.row<Row>('SELECT kind FROM trash WHERE id = ?', [id]);
    if (!row) return;
    const kind = String(row.kind);
    if (kind === 'page' || kind === 'section') {
      await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', [kind, trashKey(id)]);
      await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', [kind === 'section' ? '_section' : kind, trashKey(id)]);
      await this.forgetTakenAway(id);
    } else await this.deleteEntry(kind, trashKey(id));
    await this.run('DELETE FROM trash WHERE id = ?', [id]);
  }

  /**
   * A page an accepted proposal took away keeps a copy in the proposal, to
   * come back if it is taken back (ADR 0166 d5). Deleted for good, the copy
   * goes too (ADR 0155 d3): taking the proposal back then leaves it out.
   */
  private async forgetTakenAway(trash: string): Promise<void> {
    for (const row of await this.rows<{ id: string; put_back: string }>(`SELECT id, put_back FROM proposals WHERE ${this.dialect.contains('put_back')}`, [trash])) {
      let undo: { pages?: { before: unknown; trash?: string }[] };
      try {
        undo = JSON.parse(row.put_back);
      } catch {
        continue;
      }
      if (!Array.isArray(undo.pages) || !undo.pages.some((p) => p.trash === trash)) continue;
      for (const page of undo.pages) if (page.trash === trash) page.before = null;
      await this.run('UPDATE proposals SET put_back = ? WHERE id = ?', [JSON.stringify(undo), row.id]);
    }
  }

  /** Deletes for good what has been in the trash longer than TRASH_DAYS (ADR 0155 d3). */
  async forgetOldTrash(now = new Date()): Promise<void> {
    const old = await this.rows<Row>('SELECT id FROM trash WHERE at < ?', [new Date(now.getTime() - TRASH_DAYS * 86_400_000).toISOString()]);
    for (const r of old) await this.deleteForGood(String(r.id));
  }

  /**
   * Many pages, settings and the style changed for visitors at once (ADR
   * 0166 d4, d5): all in one transaction, so nobody is shown half of it, with
   * the row of the proposal that says so. Each page is written whole, or taken
   * away when `row` is null. A page newly published is kept among its versions
   * and told to whoever listens; `also` is anything else that goes with it.
   */
  async changeAtOnce(change: { pages: { slug: string; row: Omit<PageRow, 'slug'> | null; version?: boolean }[]; meta: Record<string, unknown>; also?: [string, unknown[]][] }): Promise<void> {
    const before = new Map<string, Map<string, string>>();
    for (const { slug } of change.pages) before.set(slug, await this.liveAddresses(slug));
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[]) => tx.unsafe(this.dialect.params(query), params);
      for (const { slug, row, version } of change.pages) {
        if (!row) {
          await run('DELETE FROM pages WHERE slug = ?', [slug]);
          continue;
        }
        await run(this.dialect.upsert('pages', ['slug', 'position', 'draft', 'published', 'published_at', 'updated_at'], ['slug'], ['position', 'draft', 'published', 'published_at', 'updated_at']), [slug, Number(row.position), row.draft, row.published, row.published_at, row.updated_at]);
      }
      for (const [key, value] of Object.entries(change.meta)) await run(this.dialect.upsert('meta', [this.dialect.key, 'value'], [this.dialect.key], ['value']), [key, JSON.stringify(value)]);
      for (const [query, params] of change.also ?? []) await run(query, params);
    });
    for (const { slug, row, version } of change.pages) if (version && row?.published && row.published_at) await this.keepVersion('page', slug, row.published, row.published_at);
    // A translation published at a new address leaves a way from the old one (ADR 0036).
    for (const [slug, live] of before) await this.followMoves(live, await this.liveAddresses(slug));
    await this.touch();
    for (const { slug, row, version } of change.pages) if (version && row?.published) this.emit('page.published', { slug, title: String((JSON.parse(row.published) as { title?: unknown }).title ?? '') });
  }

  // Proposals (ADR 0166): changes kept apart from the site until they are accepted. What they do is in proposals.ts.

  /** Every proposal, the newest first. */
  async proposals(): Promise<ProposalRow[]> {
    return this.rows<ProposalRow>('SELECT id, title, note, state, user_id, via, answer, made_at, updated_at, decided_by, decided_at FROM proposals ORDER BY made_at DESC, id');
  }

  /** How many wait for the owner's answer. */
  async proposalsWaiting(): Promise<number> {
    return Number((await this.row<{ n: number | string }>("SELECT COUNT(*) AS n FROM proposals WHERE state = 'sent'"))?.n ?? 0);
  }

  /** One proposal, with what taking it back would write. */
  async proposal(id: string): Promise<(ProposalRow & { put_back: string }) | null> {
    return this.row('SELECT id, title, note, state, user_id, via, answer, put_back, made_at, updated_at, decided_by, decided_at FROM proposals WHERE id = ?', [id]);
  }

  async makeProposal(row: ProposalRow): Promise<void> {
    await this.run('INSERT INTO proposals (id, title, note, state, user_id, via, answer, put_back, made_at, updated_at, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [row.id, row.title, row.note, row.state, row.user_id, row.via, row.answer, '', row.made_at, row.updated_at, row.decided_by, row.decided_at]);
  }

  /** Changes a proposal while it is in one of `states`; false when it no longer is. */
  async setProposal(id: string, set: Partial<Omit<ProposalRow, 'id'>>, states: string[]): Promise<boolean> {
    const fields = Object.entries(set);
    // Asked before, not counted after: MySQL counts a row that already held these values as unchanged.
    const held = await this.row<{ state: string }>('SELECT state FROM proposals WHERE id = ?', [id]);
    if (!held || !states.includes(held.state)) return false;
    await this.run(`UPDATE proposals SET ${fields.map(([name]) => `${name} = ?`).join(', ')} WHERE id = ? AND state IN (${states.map(() => '?').join(', ')})`, [...fields.map(([, value]) => value), id, ...states]);
    return true;
  }

  async deleteProposal(id: string): Promise<void> {
    await this.run('DELETE FROM proposal_changes WHERE proposal = ?', [id]);
    await this.run('DELETE FROM proposals WHERE id = ?', [id]);
  }

  /** What each proposal changes, in the order it was first changed. */
  async proposalChanges(id: string): Promise<ProposalChangeRow[]> {
    return this.rows<ProposalChangeRow>('SELECT what, doc, base, at FROM proposal_changes WHERE proposal = ? ORDER BY what', [id]);
  }

  /** One change of a proposal, kept or, with null, taken out of it. One row each, so two people working in it do not lose each other's pages. */
  async setProposalChange(id: string, what: string, change: { doc: string; base: string } | null, now = new Date()): Promise<void> {
    if (change) await this.run(this.dialect.upsert('proposal_changes', ['proposal', 'what', 'doc', 'base', 'at'], ['proposal', 'what'], ['doc', 'base', 'at']), [id, what, change.doc, change.base, now.toISOString()]);
    else await this.run('DELETE FROM proposal_changes WHERE proposal = ? AND what = ?', [id, what]);
    // A refused one that is worked on again is being written again.
    await this.run("UPDATE proposals SET updated_at = ?, state = CASE WHEN state = 'refused' THEN 'open' ELSE state END WHERE id = ?", [now.toISOString(), id]);
  }

  /** Deletes for good the proposals decided longer than PROPOSAL_DAYS ago: what they would take back goes with them. */
  async forgetOldProposals(now = new Date()): Promise<void> {
    const before = new Date(now.getTime() - PROPOSAL_DAYS * 86_400_000).toISOString();
    for (const row of await this.rows<{ id: string }>("SELECT id FROM proposals WHERE state IN ('accepted', 'refused', 'back') AND decided_at < ?", [before])) await this.deleteProposal(String(row.id));
  }

  // Pages behind a password (ADR 0043).

  /**
   * Puts a page, with each of its translations, behind a password, or takes
   * it away (null). The password is kept only as its hash.
   */
  async lockPage(at: string, password: string | null): Promise<string[]> {
    const found = await this.locate(at);
    const slug = found?.translated ? found.of : at;
    if (slug === '') throw new Error('the home page is open to everyone');
    if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [slug]))) throw new Error(`no page "${slug}"`);
    if (password === null) await this.run('DELETE FROM page_locks WHERE slug = ?', [slug]);
    else {
      if (password.length < 4 || password.length > 200) throw new Error('a password has 4 to 200 characters');
      await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [slug, await Bun.password.hash(password, { algorithm: 'argon2id' })]);
    }
    return this.lockedPages();
  }

  // Who sees a page, an entry or a whole type (ADR 0064 d4). Kept beside the content, not in it:
  // it applies at once to what is published, as a password does.

  /** Each page, entry and type that is not for everyone, with who sees it. */
  async audiences(): Promise<Audiences> {
    return normalizeAudiences(await this.getMeta(AUDIENCES));
  }

  /**
   * Who sees a page (by any of its addresses: it goes with each translation),
   * an entry (`type/entry`) or a type (its id); null is everyone. The home
   * page is for everyone.
   */
  async setAudience(kind: 'page' | 'entry' | 'type', key: string, audience: unknown): Promise<Audiences> {
    const all = await this.audiences();
    const clean = normalizeAudience(audience);
    let at = key;
    let part: keyof Audiences;
    if (kind === 'page') {
      const found = await this.locate(key);
      at = found?.translated ? found.of : key;
      if (at === '') throw new Error('the home page is for everyone');
      if (!(await this.row('SELECT 1 AS found FROM pages WHERE slug = ?', [at]))) throw new Error(`no page "${at}"`);
      part = 'pages';
    } else if (kind === 'entry') {
      const [typeId = '', slug = ''] = key.split('/');
      if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${key}"`);
      part = 'entries';
    } else {
      await this.type(key);
      part = 'types';
    }
    // Those an extension lets in (ADR 0089 d7): only on what has one of its traits, while it answers.
    if (clean?.who === 'extension') {
      const typeId = kind === 'type' ? key : (key.split('/')[0] ?? '');
      const trait = (await this.site()).types.find((t) => t.id === typeId)?.trait ?? '';
      const installed = await this.extension(clean.extension);
      if (kind === 'page' || !trait.startsWith(`${clean.extension}/`) || !installed?.manifest.answers.some((a) => a.question === 'access.check')) throw new Error(`"${clean.extension}" decides who sees only entries of the types it brought`);
    }
    if (clean) all[part][at] = clean;
    else delete all[part][at];
    await this.setMeta(AUDIENCES, all);
    return all;
  }

  private async forgetAudience(part: keyof Audiences, key: string): Promise<void> {
    const all = await this.audiences();
    if (!all[part][key]) return;
    delete all[part][key];
    await this.setMeta(AUDIENCES, all);
  }

  /** The pages behind a password, by the address of their main language. */
  async lockedPages(): Promise<string[]> {
    return (await this.rows<{ slug: string }>('SELECT slug FROM page_locks ORDER BY slug')).map((r) => String(r.slug)).filter((slug) => !slug.startsWith(ENTRY_LOCK));
  }

  /**
   * Puts an entry, with each of its translations, behind a password, or takes
   * it away (null), as a page (ADR 0152 d2). Kept beside the pages' own, under
   * `entry:<type>/<address>`, which no page's address can be.
   */
  async lockEntry(typeId: string, at: string, password: string | null): Promise<string[]> {
    await this.type(typeId);
    const slug = (await this.locateEntry(typeId, at))?.of ?? at;
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    const key = entryLockKey(typeId, slug);
    if (password === null) await this.run('DELETE FROM page_locks WHERE slug = ?', [key]);
    else {
      if (password.length < 4 || password.length > 200) throw new Error('a password has 4 to 200 characters');
      await this.run(this.dialect.upsert('page_locks', ['slug', 'hash'], ['slug'], ['hash']), [key, await Bun.password.hash(password, { algorithm: 'argon2id' })]);
    }
    return this.lockedEntries();
  }

  /** The entries behind a password, as `<type>/<address in the main language>`. */
  async lockedEntries(): Promise<string[]> {
    return (await this.rows<{ slug: string }>('SELECT slug FROM page_locks ORDER BY slug')).map((r) => String(r.slug)).filter((slug) => slug.startsWith(ENTRY_LOCK)).map((slug) => slug.slice(ENTRY_LOCK.length));
  }

  /**
   * Is this the page's password? When it is, the key a visitor keeps to see
   * it: it changes with the password, so a new password shuts out everyone
   * who had the old one. Null otherwise.
   */
  async unlockPage(slug: string, password: string): Promise<string | null> {
    const row = await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [slug]);
    if (!row || !(await Bun.password.verify(password, String(row.hash)))) return null;
    return this.pageKey(slug);
  }

  /** The key that opens a page for a visitor who gave its password, or null for a page that has none. */
  async pageKey(slug: string): Promise<string | null> {
    const row = await this.row<{ hash: string }>('SELECT hash FROM page_locks WHERE slug = ?', [slug]);
    if (!row) return null;
    let secret = (await this.getMeta('unlock')) as string | null;
    if (!secret) {
      secret = newSecret();
      await this.setMeta('unlock', secret);
    }
    return new Bun.CryptoHasher('sha256', secret).update(`${slug}\n${String(row.hash)}`).digest('base64url');
  }

  /** Every published page at its address, translations with them, in menu order (ADR 0032). */
  async published(): Promise<PlacedPage[]> {
    const pages = (await this.rows<{ published: string }>('SELECT published FROM pages WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
    return placePages(await this.site(), pages);
  }

  /** When each published page and entry was last published (ADR 0058 d3): the sitemap's dates. */
  async publishedTimes(withEntries = true): Promise<{ pages: Record<string, string>; entries: Record<string, string> }> {
    const pages = await this.rows<{ slug: string; published_at: string | null }>('SELECT slug, published_at FROM pages WHERE published IS NOT NULL');
    const entries = withEntries ? await this.rows<{ type: string; slug: string; published_at: string | null }>('SELECT type, slug, published_at FROM entries WHERE published IS NOT NULL') : [];
    return {
      pages: Object.fromEntries(pages.filter((row) => row.published_at).map((row) => [row.slug, String(row.published_at)])),
      entries: Object.fromEntries(entries.filter((row) => row.published_at).map((row) => [`${row.type}/${row.slug}`, String(row.published_at)])),
    };
  }

  /** What each published translation still shows in the main language, by its address (ADR 0032 d6). */
  async untranslated(): Promise<{ slug: string; language: string; missing: number }[]> {
    const site = await this.site();
    const pages = (await this.rows<{ published: string }>('SELECT published FROM pages WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
    const byslug = new Map(pages.map((page) => [page.slug, page]));
    return placePages(site, pages).flatMap((p) => {
      const owner = p.translated ? byslug.get(p.of) : undefined;
      const translation = owner?.translations?.[p.language];
      const missing = owner && translation ? missingWords(owner, translation).length : 0;
      return missing ? [{ slug: p.slug, language: p.language, missing }] : [];
    }).concat(await this.untranslatedEntries(site));
  }

  /** The same for each published entry's translations (ADR 0054 d7): by its address on the site. */
  private async untranslatedEntries(site: Site): Promise<{ slug: string; language: string; missing: number }[]> {
    const out: { slug: string; language: string; missing: number }[] = [];
    for (const type of contentTypes(site)) {
      for (const post of await this.publishedEntries(type.id)) {
        for (const [language, translation] of Object.entries(post.translations ?? {})) {
          const missing = site.languages.includes(language) ? missingEntryWords(type, post, translation).length : 0;
          if (missing) out.push({ slug: entryPath(typeIn(site, type, language), entrySlugIn(post, language)).slice(1, -1), language, missing });
        }
      }
    }
    return out;
  }

  /** A section as it is being written (ADR 0033). */
  async sectionDraft(slug: string): Promise<Page | null> {
    const row = await this.row<{ draft: string }>('SELECT draft FROM sections WHERE slug = ?', [slug]);
    return row ? normalizePage(JSON.parse(row.draft)).page : null;
  }

  /** Every section as it is being written, in order. */
  async draftSections(): Promise<Page[]> {
    return (await this.rows<{ draft: string }>('SELECT draft FROM sections ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.draft)).page);
  }

  /** Every published section, in order: what the export draws. */
  async publishedSections(): Promise<Page[]> {
    return (await this.rows<{ published: string }>('SELECT published FROM sections WHERE published IS NOT NULL ORDER BY position, slug')).map((row) => normalizePage(JSON.parse(row.published)).page);
  }

  /** A section's translation as the builder edits it: by its name under the language's prefix, as a page's would be. */
  async locateSection(slug: string): Promise<PlacedPage | null> {
    return placePages(await this.site(), await this.draftSections()).find((p) => p.slug === slug) ?? null;
  }

  /** Saves a section's draft. It has a name and a title, and holds no section of its own. */
  async saveSection(input: unknown): Promise<Page> {
    const { page } = normalizePage({ ...(isObject(input) ? input : {}), inMenu: false });
    if (!page.title) throw new Error('a section has a title');
    if (!page.slug || page.slug.includes('/')) throw new Error('a section has a name');
    if (sectionsIn(page.blocks).length) throw new Error('a section holds no other section');
    for (const translation of Object.values(page.translations ?? {})) translation.fields = keepWords(page.blocks, translation.fields);
    const exists = await this.row('SELECT 1 AS found FROM sections WHERE slug = ?', [page.slug]);
    if (!exists && Number((await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM sections'))?.n ?? 0) >= MAX_SECTIONS) throw new Error(`a site keeps at most ${MAX_SECTIONS} sections`);
    const next = await this.row<{ n: number | string }>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM sections');
    await this.run(this.dialect.upsert('sections', ['slug', 'position', 'draft', 'updated_at'], ['slug'], ['draft', 'updated_at']), [
      page.slug,
      Number(next?.n ?? 1),
      JSON.stringify(page),
      new Date().toISOString(),
    ]);
    return page;
  }

  /** Publishes a section: every page that shows it shows this, from the next export. */
  async publishSection(where: string, now = new Date()): Promise<void> {
    const found = await this.locateSection(where);
    const slug = found?.translated ? found.of : where;
    if (!(await this.row('SELECT 1 AS found FROM sections WHERE slug = ?', [slug]))) throw new Error(`no section "${slug}"`);
    const at = now.toISOString();
    await this.run('UPDATE sections SET published = draft, published_at = ? WHERE slug = ?', [at, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM sections WHERE slug = ?', [slug]);
    await this.keepVersion('section', slug, String(row?.published), at);
  }

  /** Where each section is shown: the title and address of every page, entry or type's page that has it, drafts and published alike. */
  async sectionUses(): Promise<Map<string, string[]>> {
    const uses = new Map<string, Set<string>>();
    const add = (blocks: Block[], where: string): void => {
      for (const name of sectionsIn(blocks)) uses.set(name, (uses.get(name) ?? new Set()).add(where));
    };
    for (const { blocks, where } of await this.placedBlocks()) add(blocks, where);
    // A layout's places show sections too (ADR 0035).
    for (const layout of (await this.site()).layouts ?? READY_LAYOUTS) add(LAYOUT_AREAS.map((area) => layout[area]).filter(Boolean).map(areaBlock), `the layout "${layout.name}"`);
    return new Map([...uses].map(([name, at]) => [name, [...at].sort()]));
  }

  /** The blocks of every page, entry and type's page, in their drafts and as published, with where each is. */
  private async placedBlocks(): Promise<{ blocks: Block[]; where: string }[]> {
    const out: { blocks: Block[]; where: string }[] = [];
    for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM pages ORDER BY position, slug')) {
      for (const doc of [row.draft, row.published]) if (doc) out.push({ blocks: normalizePage(JSON.parse(doc)).page.blocks, where: pagePath(String(row.slug)) });
    }
    const site = await this.site();
    for (const type of contentTypes(site)) {
      for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [type.id])) {
        for (const doc of [row.draft, row.published]) if (doc) out.push({ blocks: normalizePost(JSON.parse(doc), undefined, type).post.blocks, where: entryPath(type, String(row.slug)) });
      }
      out.push({ blocks: [...((await this.template(type.id)) ?? []), ...((await this.publishedTemplate(type.id)) ?? [])], where: listPath(type) });
    }
    // The pages of the site the owner designed (ADR 0089 d5), at the addresses they are drawn at.
    for (const id of SITE_PAGES) out.push({ blocks: [...((await this.sitePage(id)) ?? []), ...((await this.publishedSitePage(id)) ?? [])], where: SITE_PAGE_PATHS[id] });
    return out;
  }

  // Forms (ADR 0049).

  /** The site's forms. A site that never saved any has the ready contact form, in its language. */
  async forms(): Promise<Form[]> {
    const site = await this.site();
    const words = wordsFor(site.language);
    const raw = await this.getMeta('forms');
    return raw === null ? [contactForm(words)] : normalizeForms(raw, words);
  }

  /** The forms, by name: what a page is drawn with. */
  async formsByName(): Promise<Record<string, Form>> {
    return Object.fromEntries((await this.forms()).map((form) => [form.name, form]));
  }

  /** Where each form is shown (ADR 0049 d1): pages, entries, types' pages and sections, drafts and published. */
  async formUses(): Promise<Map<string, string[]>> {
    const uses = new Map<string, Set<string>>();
    const add = (blocks: Block[], where: string): void => {
      for (const { form } of formBlocks(blocks)) uses.set(form, (uses.get(form) ?? new Set()).add(where));
    };
    for (const { blocks, where } of await this.placedBlocks()) add(blocks, where);
    for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM sections ORDER BY position, slug')) {
      for (const doc of [row.draft, row.published]) if (doc) add(normalizePage(JSON.parse(doc)).page.blocks, `the section "${row.slug}"`);
    }
    return new Map([...uses].map(([name, at]) => [name, [...at].sort()]));
  }

  /** Keeps the forms. One a page shows is not taken away: the reason says where it is shown. */
  async setForms(input: unknown): Promise<Form[]> {
    const forms = normalizeForms(input, wordsFor((await this.site()).language));
    // A formula that does not read is refused, saying why, rather than dropped (ADR 0153 d4).
    for (const raw of Array.isArray(input) ? input : []) {
      if (!isObject(raw) || typeof raw.formula !== 'string' || !raw.formula.trim()) continue;
      const form = forms.find((f) => f.name === slugify(raw.name).slice(0, 60));
      const problem = form ? formulaProblem(raw.formula.trim(), form.fields) : null;
      if (form && problem) throw new FormulaError(`the formula of the form "${form.title}": ${problem}`, 0);
    }
    const kept = new Set(forms.map((f) => f.name));
    for (const [name, where] of await this.formUses()) {
      if (!kept.has(name)) throw new Error(`the form "${name}" is shown on ${where.join(', ')}; take it off there first`);
    }
    const before = JSON.stringify(await this.getMeta('forms'));
    await this.setMeta('forms', forms);
    // The pages that show a form are drawn with it: a change reaches the site at once, as the admin says.
    if (before !== JSON.stringify(forms)) await this.touch();
    return forms;
  }

  /**
   * A site from before forms were built (ADR 0049) had one contact form, its
   * words written in each block. It becomes the ready Contact form, with the
   * words of the first such block, and its messages become Contact's.
   */
  private async keepOldContactForm(): Promise<void> {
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

  /** Every section, with whether it differs from what is published, where it is shown, and its translations. */
  async sections(): Promise<{ slug: string; title: string; published: boolean; changed: boolean; usedOn: string[]; languages: string[]; popup?: Popup }[]> {
    const uses = await this.sectionUses();
    return (await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM sections ORDER BY position, slug')).map((row) => {
      const page = normalizePage(JSON.parse(row.draft)).page;
      return { slug: page.slug, title: page.title, published: row.published !== null, changed: row.published !== row.draft, usedOn: uses.get(page.slug) ?? [], languages: Object.keys(page.translations ?? {}), ...(page.popup ? { popup: page.popup } : {}) };
    });
  }

  /** Deletes a section no page shows (ADR 0033); one still shown is kept, with where. */
  async deleteSection(at: string): Promise<void> {
    const found = await this.locateSection(at);
    if (found?.translated) return this.deleteTranslation(found.of, found.language, 'section');
    const used = (await this.sectionUses()).get(at) ?? [];
    if (used.length) throw new Error(`this section is shown on ${used.join(', ')}; take it off there first`);
    await this.run('DELETE FROM sections WHERE slug = ?', [at]);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', ['section', at]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', ['_section', at]);
  }

  /** A content type of this site, by name. Asking for one it does not have is an error, not an empty list. */
  async type(id: string): Promise<ContentType> {
    const type = typeById(await this.site(), id);
    if (!type) throw new Error(`this site has no content type "${id}"`);
    return type;
  }

  /** Saves an entry's draft. Like a page, what is published is left as it is. An entry with no valid date is dated today. */
  async saveEntry(typeId: string, input: unknown, author = ''): Promise<Post> {
    const type = await this.type(typeId);
    const { post } = normalizePost(input, new Date().toISOString().slice(0, 10), type);
    if (!post.title) throw new Error('an entry has a title');
    if (!post.slug) throw new Error('an entry has an address');
    const problem = entrySlugProblem(type, post.slug) || Object.values(post.translations ?? {}).map((t) => (t.slug ? entrySlugProblem(type, t.slug) : '')).find(Boolean);
    if (problem) throw new Error(problem);
    // Words kept for a block the entry no longer has are words of nothing (ADR 0032).
    for (const translation of Object.values(post.translations ?? {})) translation.fields = keepWords(post.blocks, translation.fields);
    // Whoever creates an entry is its author (ADR 0055 d2); saving it again changes nothing of that.
    const created = author !== '' && !(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [type.id, post.slug]));
    await this.run(this.dialect.upsert('entries', ['type', 'slug', 'draft', 'updated_at'], ['type', 'slug'], ['draft', 'updated_at']), [
      type.id,
      post.slug,
      JSON.stringify(post),
      new Date().toISOString(),
    ]);
    if (created) await this.run(this.dialect.insertNew('entry_authors', ['type', 'slug', 'user_id']), [type.id, post.slug, author]);
    return post;
  }

  // Authors and review (ADR 0055).

  /** Who wrote each entry, by `type/slug`: their account's id. An entry made before ADR 0055 has none. */
  async entryAuthors(): Promise<Map<string, string>> {
    return new Map((await this.rows<Row>(`SELECT type, slug, user_id FROM entry_authors WHERE slug NOT LIKE '${TRASHED}%'`)).map((r) => [`${r.type}/${r.slug}`, String(r.user_id)]));
  }

  /** The id of whoever wrote an entry, '' when nobody is named. */
  async entryAuthor(typeId: string, slug: string): Promise<string> {
    return String((await this.row<Row>('SELECT user_id FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]))?.user_id ?? '');
  }

  /** Gives an entry to someone who has an account (ADR 0055 d2); '' leaves it without one. */
  async setEntryAuthor(typeId: string, slug: string, userId: string): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    if (!userId) {
      await this.run('DELETE FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]);
      await this.touch();
      return;
    }
    if (!(await this.user(userId))) throw new Error('nobody has that account');
    await this.run(this.dialect.upsert('entry_authors', ['type', 'slug', 'user_id'], ['type', 'slug'], ['user_id']), [typeId, slug, userId]);
    await this.touch();
  }

  /** Who wrote each entry, as the site shows them, by `type/slug`: only those with a name. */
  async bylines(): Promise<Record<string, Byline>> {
    const users = await this.users();
    const people = new Map(users.map((u) => [u.id, u]));
    const slugs = authorSlugs(users);
    const out: Record<string, Byline> = {};
    for (const [key, id] of await this.entryAuthors()) {
      const who = people.get(id);
      if (who?.name) out[key] = { name: who.name, bio: who.bio ?? '', slug: slugs.get(id) ?? '', ...(who.picture ? { picture: { src: who.picture, alt: who.name } } : {}) };
    }
    return out;
  }

  /** Whether an entry was ever published: then a contributor's part in it is over (ADR 0055 d1). */
  async entryPublished(typeId: string, slug: string): Promise<boolean> {
    return (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [typeId, slug])) !== null;
  }

  /** Whether a page (by its main address) or an entry (by its type and main address) has a draft that is not what visitors see (ADR 0075). */
  async draftChanged(kind: string, slug: string): Promise<boolean> {
    const row =
      kind === 'page'
        ? await this.row<Row>('SELECT draft, published FROM pages WHERE slug = ?', [slug])
        : await this.row<Row>('SELECT draft, published FROM entries WHERE type = ? AND slug = ?', [kind, slug]);
    return row !== null && row.published !== null && row.published !== undefined && row.published !== row.draft;
  }

  /** What waits for the owner and the editors, as numbers for the admin bar (ADR 0075): comments to approve, entries sent for review, orders to see to. */
  async waiting(shop: boolean): Promise<{ comments: number; review: number; orders: number }> {
    const count = async (query: string, params: unknown[] = []): Promise<number> => Number((await this.row<{ n: number | string }>(query, params))?.n ?? 0);
    return {
      // Conversations to see to (ADR 0120 d9): comments and topics waiting, and what was reported.
      comments:
        (await count(`SELECT COUNT(*) AS n FROM comments WHERE approved = 0 AND entry NOT LIKE '${TRASHED}%'`)) +
        (await count("SELECT COUNT(*) AS n FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor <> '' AND e.published IS NULL")) +
        (await count(`SELECT COUNT(DISTINCT comment) AS n FROM comment_reports WHERE comment NOT IN (SELECT id FROM comments WHERE entry LIKE '${TRASHED}%')`)) +
        // And a summary to approve (d7).
        (await count(`SELECT COUNT(*) AS n FROM conversation_summaries WHERE waiting <> '' AND slug NOT LIKE '${TRASHED}%'`)),
      review: await count("SELECT COUNT(*) AS n FROM entry_reviews WHERE state = 'waiting'"),
      // The shop's tables are there only once it was turned on (ADR 0065 d10).
      // With the reviews waiting for approval (ADR 0126 d1), the shop's other work.
      orders: shop ? (await count("SELECT COUNT(*) AS n FROM shop_orders WHERE state IN ('waiting', 'paid')").catch(() => 0)) + (await count("SELECT COUNT(*) AS n FROM shop_reviews WHERE state = 'waiting'").catch(() => 0)) : 0,
    };
  }

  /** Every entry in review, the oldest sent first. */
  async reviews(): Promise<Review[]> {
    return (await this.rows<Row>('SELECT type, slug, state, note, at FROM entry_reviews ORDER BY at, type, slug')).map((r) => ({
      type: String(r.type),
      slug: String(r.slug),
      state: r.state === 'returned' ? 'returned' : 'waiting',
      note: String(r.note),
      at: String(r.at),
    }));
  }

  /** A contributor's entry, sent to be read and published (ADR 0055 d4). */
  async askReview(typeId: string, slug: string, now = new Date()): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, slug]))) throw new Error(`no entry "${slug}"`);
    await this.run(this.dialect.upsert('entry_reviews', ['type', 'slug', 'state', 'note', 'at'], ['type', 'slug'], ['state', 'note', 'at']), [typeId, slug, 'waiting', '', now.toISOString()]);
  }

  /** Sent back to its contributor, with a note on what to change. */
  async returnReview(typeId: string, slug: string, note: unknown, now = new Date()): Promise<void> {
    if (!(await this.row("SELECT 1 AS found FROM entry_reviews WHERE type = ? AND slug = ? AND state = 'waiting'", [typeId, slug]))) throw new Error('this entry is not waiting for review');
    await this.run('UPDATE entry_reviews SET state = ?, note = ?, at = ? WHERE type = ? AND slug = ?', ['returned', str(note, NOTE_MAX).trim(), now.toISOString(), typeId, slug]);
  }

  // Notes between colleagues (ADR 0160).

  /** The notes on one page, section or entry, or, without one, every note of a conversation still open, but on what is in the trash; the oldest first. */
  async colleagueNotes(at?: { kind: string; slug: string }): Promise<ColleagueNote[]> {
    const rows = at
      ? await this.rows<Row>('SELECT * FROM notes WHERE kind = ? AND slug = ? ORDER BY at, id', [at.kind, at.slug])
      : await this.rows<Row>(`SELECT * FROM notes WHERE slug NOT LIKE '${TRASHED}%' AND ((parent = '' AND done_at = '') OR parent IN (SELECT id FROM notes WHERE parent = '' AND done_at = '')) ORDER BY at, id`);
    return rows.map(colleagueNoteOf);
  }

  /** One note; none for one on what is in the trash, which nobody answers or changes there. */
  async colleagueNote(id: string): Promise<ColleagueNote | null> {
    const row = await this.row<Row>(`SELECT * FROM notes WHERE id = ? AND slug NOT LIKE '${TRASHED}%'`, [id]);
    return row ? colleagueNoteOf(row) : null;
  }

  /** Says whether the notes on a page changed since they were read: a builder that has it open asks (ADR 0160 d4). */
  async colleagueNotesMark(kind: string, slug: string): Promise<string> {
    const row = await this.row<{ n: number | string; at: string | null }>('SELECT COUNT(*) AS n, MAX(changed_at) AS at FROM notes WHERE kind = ? AND slug = ?', [kind, slug]);
    return `${Number(row?.n ?? 0)} ${row?.at ?? ''}`;
  }

  /** Adds a note. An answer is on what its note is on, and opens a conversation that was done. */
  async addColleagueNote(input: Pick<ColleagueNote, 'kind' | 'slug' | 'userId' | 'name' | 'text'> & Partial<Pick<ColleagueNote, 'block' | 'language' | 'parent' | 'via' | 'forId'>>, now = new Date()): Promise<ColleagueNote> {
    const text = str(input.text, COLLEAGUE_NOTE_MAX).trim();
    if (!text) throw new Error('a note says something');
    if (Number((await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM notes WHERE kind = ? AND slug = ?', [input.kind, input.slug]))?.n ?? 0) >= COLLEAGUE_NOTES_KEPT) throw new Error(`a page holds at most ${COLLEAGUE_NOTES_KEPT} notes; delete some that are done`);
    const id = crypto.randomUUID();
    const at = now.toISOString();
    await this.run('INSERT INTO notes (id, kind, slug, block, language, parent, user_id, name, via, for_id, body, at, edited_at, done_at, done_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id, input.kind, input.slug, str(input.block, 64), str(input.language, 20), str(input.parent, 40), input.userId, str(input.name, 255), str(input.via, 255), str(input.forId, 40), text, at, '', '', '', at,
    ]);
    if (input.parent) await this.run("UPDATE notes SET done_at = '', done_by = '', changed_at = ? WHERE id = ?", [at, input.parent]);
    return (await this.colleagueNote(id)) as ColleagueNote;
  }

  async editColleagueNote(id: string, words: unknown, now = new Date()): Promise<void> {
    const text = str(words, COLLEAGUE_NOTE_MAX).trim();
    if (!text) throw new Error('a note says something');
    await this.run('UPDATE notes SET body = ?, edited_at = ?, changed_at = ? WHERE id = ?', [text, now.toISOString(), now.toISOString(), id]);
  }

  /** Marks a conversation done, or opens it again. */
  async settleColleagueNote(id: string, done: boolean, userId: string, now = new Date()): Promise<void> {
    await this.run('UPDATE notes SET done_at = ?, done_by = ?, changed_at = ? WHERE id = ?', [done ? now.toISOString() : '', done ? userId : '', now.toISOString(), id]);
  }

  /** Deletes a note, with its answers. */
  async deleteColleagueNote(id: string): Promise<void> {
    await this.run('DELETE FROM notes WHERE id = ? OR parent = ?', [id, id]);
  }

  async publishEntry(typeId: string, where: string, now = new Date()): Promise<void> {
    // A translation is published with its entry (ADR 0054 d4).
    const slug = (await this.locateEntry(typeId, where))?.of ?? where;
    const draft = await this.row<{ draft: string }>('SELECT draft FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    if (!draft) throw new Error(`no entry "${slug}"`);
    // Its fields keep their rules before it is published (ADR 0109 d1); a draft is never refused.
    const type = await this.type(typeId);
    const issues = await this.fieldIssues(type, slug, normalizePost(JSON.parse(draft.draft), undefined, type).post.fields);
    if (issues.length) throw new FieldRulesError(issues);
    const at = now.toISOString();
    await this.run('UPDATE entries SET published = draft, published_at = ? WHERE type = ? AND slug = ?', [at, typeId, slug]);
    await this.keepValues(type, slug);
    // Published, its review is over (ADR 0055 d4).
    await this.run('DELETE FROM entry_reviews WHERE type = ? AND slug = ?', [typeId, slug]);
    const row = await this.row<{ published: string }>('SELECT published FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.keepVersion(typeId, slug, String(row?.published), at);
    this.emit('entry.published', { type: typeId, slug, title: String((JSON.parse(String(row?.published)) as { title?: unknown }).title ?? '') });
  }

  /** What an entry's values break of its type's rules (ADR 0109 d1), uniqueness asked of the other published entries. */
  async fieldIssues(type: ContentType, slug: string, values: Record<string, unknown>) {
    const unique = type.fields.filter((f) => f.unique && !isEmptyValue(f, values[f.key]));
    const taken = new Set<string>();
    for (const field of unique) if (await this.valueTaken(type.id, slug, field, values[field.key])) taken.add(field.key);
    return checkEntryFields(type, values, (field) => taken.has(field.key));
  }

  /** Another published entry of the type holds this value in this field. */
  private async valueTaken(typeId: string, slug: string, field: TypeField, value: unknown): Promise<boolean> {
    const row = fieldValueRows({ id: typeId, fields: [field] } as ContentType, { [field.key]: value })[0];
    if (!row) return false;
    const found = row.num !== null
      ? await this.row('SELECT 1 AS found FROM entry_values WHERE type = ? AND field = ? AND num = ? AND slug <> ?', [typeId, field.key, row.num, slug])
      : await this.row('SELECT 1 AS found FROM entry_values WHERE type = ? AND field = ? AND text = ? AND slug <> ?', [typeId, field.key, row.text, slug]);
    return found !== null;
  }

  /** An entry's row in the table of field values, made again from what is published (ADR 0109 d3); none when nothing is. */
  private async keepValues(type: ContentType, slug: string): Promise<void> {
    await this.run('DELETE FROM entry_values WHERE type = ? AND slug = ?', [type.id, slug]);
    const row = await this.row<{ published: string | null }>('SELECT published FROM entries WHERE type = ? AND slug = ?', [type.id, slug]);
    if (!row?.published) return;
    const fields = normalizePost(JSON.parse(String(row.published)), undefined, type).post.fields;
    for (const one of fieldValueRows(type, fields)) await this.run('INSERT INTO entry_values (type, slug, field, text, num) VALUES (?, ?, ?, ?, ?)', [type.id, slug, one.field, one.text, one.num]);
  }

  /**
   * Which published entries of a type hold what a list asks (ADR 0109 d3),
   * answered from the table of field values, and the value each holds in the
   * field it is ordered by. Conditions the type cannot answer are left out,
   * as `queryEntries` leaves them out.
   */
  async entriesWhere(type: ContentType, where: ListWhere[], order?: ListOrder): Promise<{ slugs: Set<string> | null; values: Map<string, string | number> | null }> {
    let slugs = null as Set<string> | null;
    // "Today" is the site's day, in the owner's time zone (ADR 0109 d3, amended).
    let today = new Date().toISOString().slice(0, 10);
    try {
      today = new Intl.DateTimeFormat('en-CA', { timeZone: await this.statsZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());
    } catch {
      // A zone that is not one: the day in UTC.
    }
    for (const one of whereFor(type, where, today)) {
      const column = typeof one.value === 'number' ? 'num' : 'text';
      const compare = one.op === 'from' ? '>=' : one.op === 'to' ? '<=' : '=';
      const holding = one.op === 'set' || one.op === 'empty'
        ? await this.rows<{ slug: string }>('SELECT DISTINCT slug FROM entry_values WHERE type = ? AND field = ?', [type.id, one.field.key])
        : await this.rows<{ slug: string }>(`SELECT DISTINCT slug FROM entry_values WHERE type = ? AND field = ? AND ${column} ${compare} ?`, [type.id, one.field.key, one.value]);
      const found = new Set(holding.map((row) => String(row.slug)));
      if (one.op === 'not' || one.op === 'empty') {
        const all = await this.rows<{ slug: string }>('SELECT slug FROM entries WHERE type = ? AND published IS NOT NULL', [type.id]);
        const others = new Set(all.map((row) => String(row.slug)).filter((slug) => !found.has(slug)));
        slugs = slugs ? new Set([...(slugs as Set<string>)].filter((slug) => others.has(slug))) : others;
      } else slugs = slugs ? new Set([...(slugs as Set<string>)].filter((slug) => found.has(slug))) : found;
    }
    const by = orderFor(type, order);
    let values: Map<string, string | number> | null = null;
    if (by) {
      const rows = await this.rows<{ slug: string; text: string; num: number | null }>('SELECT slug, text, num FROM entry_values WHERE type = ? AND field = ?', [type.id, by.field.key]);
      values = new Map(rows.map((row) => [String(row.slug), row.num === null || row.num === undefined ? String(row.text) : Number(row.num)]));
    }
    return { slugs, values };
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

  /**
   * What was published, kept: each publication of a page (kind `page`) or of
   * an entry (kind: its type), the newest {@link VERSIONS_KEPT}. The owner
   * can bring one back into the editor, as a change to look at before saving.
   */
  private async keepVersion(kind: string, slug: string, doc: string, at: string): Promise<void> {
    await this.run(this.dialect.insertNew('versions', ['kind', 'slug', 'at', 'doc']), [kind, slug, at, doc]);
    const kept = await this.rows<{ at: string }>('SELECT at FROM versions WHERE kind = ? AND slug = ? ORDER BY at DESC', [kind, slug]);
    const oldest = kept[VERSIONS_KEPT - 1];
    if (kept.length > VERSIONS_KEPT && oldest) await this.run('DELETE FROM versions WHERE kind = ? AND slug = ? AND at < ?', [kind, slug, oldest.at]);
  }

  /**
   * The row a page, a section or an entry is kept in (ADR 0098 d1): a
   * translation is kept in its page's or its entry's. `kind` is `page`,
   * `_section` or a content type.
   */
  private where(kind: string): { table: 'pages' | 'sections' | 'entries'; key: string; params: (slug: string) => string[] } {
    if (kind === 'page') return { table: 'pages', key: 'slug = ?', params: (slug) => [slug] };
    if (kind === '_section') return { table: 'sections', key: 'slug = ?', params: (slug) => [slug] };
    return { table: 'entries', key: 'type = ? AND slug = ?', params: (slug) => [kind, slug] };
  }

  /** When a page, a section or an entry was last saved: what an editor compares before saving over it (ADR 0098 d1). Null when it is not there. */
  async revision(kind: string, slug: string): Promise<string | null> {
    const { table, key, params } = this.where(kind);
    const row = await this.row<{ updated_at: string }>(`SELECT updated_at FROM ${table} WHERE ${key}`, params(slug));
    return row ? String(row.updated_at) : null;
  }

  /** Who saved it last, and when (ADR 0098 d1); null when nobody has since ADR 0098, or it was saved on one's own computer. */
  async savedBy(kind: string, slug: string): Promise<{ userId: string; at: string } | null> {
    const row = await this.row<{ user_id: string; at: string }>('SELECT user_id, at FROM saved_by WHERE kind = ? AND slug = ?', [kind, slug]);
    return row ? { userId: String(row.user_id), at: String(row.at) } : null;
  }

  async setSavedBy(kind: string, slug: string, userId: string): Promise<void> {
    await this.run(this.dialect.upsert('saved_by', ['kind', 'slug', 'user_id', 'at'], ['kind', 'slug'], ['user_id', 'at']), [kind, slug, userId, (await this.revision(kind, slug)) ?? new Date().toISOString()]);
  }

  /**
   * Keeps a draft someone else saved among the versions before it is saved
   * over (ADR 0098 d1): "Keep mine" throws nothing away. Kept at the time it
   * was saved, beside the publications.
   */
  async keepDraft(kind: string, slug: string): Promise<void> {
    const { table, key, params } = this.where(kind);
    const row = await this.row<{ draft: string; updated_at: string }>(`SELECT draft, updated_at FROM ${table} WHERE ${key}`, params(slug));
    if (row) await this.keepVersion(kind === '_section' ? 'section' : kind, slug, String(row.draft), String(row.updated_at));
  }

  /** Keeps a page, a section or an entry someone wrote and did not save among its versions (ADR 0098 d1): "Take theirs" throws nothing away either. */
  async keepAside(kind: string, slug: string, doc: unknown, now = new Date()): Promise<void> {
    await this.keepVersion(kind === '_section' ? 'section' : kind, slug, JSON.stringify(doc), now.toISOString());
  }

  /**
   * Says that someone has a page, a section or an entry open (ADR 0098 d2),
   * and gives the others who said so within `EDITING_SEEN` seconds. The
   * editor says it every 20 seconds while it is open; nothing is pushed.
   */
  async seeEditing(kind: string, slug: string, userId: string, now = new Date()): Promise<string[]> {
    const at = now.toISOString();
    await this.run(this.dialect.upsert('editing', ['kind', 'slug', 'user_id', 'seen_at'], ['kind', 'slug', 'user_id'], ['seen_at']), [kind, slug, userId, at]);
    // Rows nobody renewed for an hour are of editors long gone.
    await this.run('DELETE FROM editing WHERE seen_at < ?', [new Date(now.getTime() - 3_600_000).toISOString()]);
    const since = new Date(now.getTime() - EDITING_SEEN * 1000).toISOString();
    const rows = await this.rows<{ user_id: string }>('SELECT user_id FROM editing WHERE kind = ? AND slug = ? AND seen_at >= ? AND user_id <> ? ORDER BY seen_at DESC', [kind, slug, since, userId]);
    return rows.map((row) => String(row.user_id));
  }

  /** Someone closed it, or went to another page: the others stop seeing them at once. */
  async leaveEditing(userId: string, kind?: string, slug?: string): Promise<void> {
    if (kind === undefined || slug === undefined) await this.run('DELETE FROM editing WHERE user_id = ?', [userId]);
    else await this.run('DELETE FROM editing WHERE kind = ? AND slug = ? AND user_id = ?', [kind, slug, userId]);
  }

  /** The key that signs links to preview a draft (ADR 0098 d3), made the first time one is asked for. */
  async previewSecret(): Promise<string> {
    return (await this.keptPreviewSecret()) ?? this.resetPreviewSecret();
  }

  /** The key, if one was ever made: a visitor's request never makes one. */
  async keptPreviewSecret(): Promise<string | null> {
    const kept = await this.getMeta(PREVIEW_SECRET);
    return typeof kept === 'string' && kept.length >= 32 ? kept : null;
  }

  /** A new key: every preview link made before stops opening. */
  async resetPreviewSecret(): Promise<string> {
    const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    await this.setMeta(PREVIEW_SECRET, secret);
    return secret;
  }

  /** The kept publications of a page or an entry, newest first: when, and the title it had. */
  async versions(kind: string, at: string): Promise<{ at: string; title: string }[]> {
    const found = kind === 'page' ? await this.locate(at) : null;
    const slug = found?.translated ? found.of : at;
    const rows = await this.rows<{ at: string; doc: string }>('SELECT at, doc FROM versions WHERE kind = ? AND slug = ? ORDER BY at DESC', [kind, slug]);
    return rows.map((row) => ({ at: row.at, title: String((JSON.parse(row.doc) as { title?: unknown }).title ?? '') }));
  }

  /** One kept publication, as it was saved; the caller cleans it as a page or an entry. */
  async version(kind: string, where: string, at: string): Promise<unknown> {
    const found = kind === 'page' ? await this.locate(where) : null;
    const slug = found?.translated ? found.of : where;
    const row = await this.row<{ doc: string }>('SELECT doc FROM versions WHERE kind = ? AND slug = ? AND at = ?', [kind, slug, at]);
    return row ? JSON.parse(row.doc) : null;
  }

  /**
   * The entry at an address in the editor, as it is being written: an entry
   * of the main language, or a translation of one at `ro/<its address>`
   * (ADR 0054), with the entry it is of, its language and whether it is split.
   */
  async locateEntry(typeId: string, at: string): Promise<{ post: Post; of: string; language: string; split: boolean } | null> {
    const site = await this.site();
    const language = languageOf(site, at);
    if (language === site.language) return null;
    const type = await this.type(typeId);
    const slug = at.slice(prefixOf(language).length + 1);
    const drafts = await this.draftEntries(typeId);
    const main = drafts.find((p) => p.translations?.[language] && entrySlugIn(p, language) === slug);
    if (!main) return null;
    const post = entryIn(site, type, main, language, await this.draftSlugs(language)) as Post;
    return { post: { ...post, slug: at }, of: main.slug, language, split: main.translations?.[language]?.blocks != null };
  }

  /** Where each draft entry is in a language, for the links between them there. */
  private async draftSlugs(language: string): Promise<SlugsIn> {
    const all: Record<string, Post[]> = {};
    for (const type of contentTypes(await this.site())) all[type.id] = await this.draftEntries(type.id);
    return slugsIn(language, all);
  }

  /** An entry's translation into a language, changed by `change` and kept in its draft (ADR 0054). */
  private async withEntryTranslation(typeId: string, of: string, language: string, change: (post: Post, translation: EntryTranslation | undefined) => EntryTranslation | null): Promise<{ post: Post; of: string; language: string; split: boolean } | null> {
    const site = await this.site();
    if (!site.languages.includes(language)) throw new Error(`${languageName(language)} is not one of the site's languages`);
    const type = await this.type(typeId);
    const post = await this.entryDraft(typeId, of);
    if (!post) throw new Error(`no entry "${of}"`);
    const next = change(post, post.translations?.[language]);
    const translations = { ...post.translations };
    if (next) translations[language] = next;
    else delete translations[language];
    if (next) {
      const slug = next.slug || post.slug;
      const taken = (await this.draftEntries(typeId)).find((p) => p.slug !== post.slug && p.translations?.[language] && entrySlugIn(p, language) === slug);
      if (taken) throw new Error(`"${entryPath(typeIn(site, type, language), slug)}" is already the address of "${taken.title}"`);
    }
    await this.saveEntry(typeId, { ...post, translations });
    return next ? this.locateEntry(typeId, `${prefixOf(language)}/${next.slug || post.slug}`) : null;
  }

  /** Starts an entry in another language: all in the main language's words until they are written (ADR 0054 d1). */
  async translateEntry(typeId: string, of: string, language: string): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (had) throw new Error('this entry is already in that language');
      if (post.only) throw new Error('this entry is written only in one language (ADR 0117 d6)');
      return newEntryTranslation();
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Keeps a translation as written in the editor: its address, its words, or its blocks when it is split. */
  async saveEntryTranslation(typeId: string, of: string, language: string, input: unknown): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    const site = await this.site();
    const type = await this.type(typeId);
    const raw = isObject(input) ? input : {};
    const at = String(raw.slug ?? '');
    const own = languageOf(site, at) === language ? at.slice(prefixOf(language).length + 1) : at;
    const { post: written } = normalizePost({ ...raw, slug: own }, undefined, type);
    if (!written.title) throw new Error('an entry has a title');
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had) throw new Error('this entry is not in that language yet');
      const { translation, problem } = entryTranslationFrom(type, post, had, { ...written, slug: written.slug || post.slug });
      if (problem || entrySlugProblem(type, translation.slug)) throw new Error(problem || entrySlugProblem(type, translation.slug));
      return translation;
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Fills in what a translation does not say yet from the entry written in that language (ADR 0034); words already written stay. */
  async fillEntryTranslation(typeId: string, of: string, language: string, input: unknown): Promise<void> {
    const type = await this.type(typeId);
    const { post: written } = normalizePost(input, undefined, type);
    await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had || had.blocks) throw new Error('this entry has no translation into that language to fill in');
      return fillEntryTranslation(type, post, had, written);
    });
  }

  /** Splits an entry for one language (ADR 0032 d4): its translation keeps its own blocks, as they show now. */
  async splitEntryTranslation(typeId: string, of: string, language: string): Promise<{ post: Post; of: string; language: string; split: boolean }> {
    return (await this.withEntryTranslation(typeId, of, language, (post, had) => {
      if (!had) throw new Error('this entry is not in that language yet');
      return had.blocks ? had : { ...had, fields: {}, blocks: localizeBlocks(post.blocks, had.fields) };
    })) as { post: Post; of: string; language: string; split: boolean };
  }

  /** Takes an entry out of one language. What is published stays until the entry is published again. */
  async deleteEntryTranslation(typeId: string, of: string, language: string): Promise<void> {
    await this.withEntryTranslation(typeId, of, language, () => null);
  }

  /** Where an entry is published, by language, at its full address. */
  private async entryAddresses(type: ContentType, slug: string): Promise<Map<string, string>> {
    const row = await this.row<{ published: string | null }>('SELECT published FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [type.id, slug]);
    if (!row?.published) return new Map();
    const site = await this.site();
    const post = normalizePost(JSON.parse(String(row.published)), undefined, type).post;
    const out = new Map<string, string>();
    for (const language of [site.language, ...site.languages.filter((l) => l !== site.language)]) {
      const shown = entryIn(site, type, post, language);
      if (shown) out.set(language, entryPath(typeIn(site, type, language), shown.slug));
    }
    return out;
  }

  /**
   * Gives an entry another address (ADR 0152 d1), as a page moves (ADR 0036):
   * its draft, what is published, its versions, comments, conversation,
   * password and who sees it go with it, entries that link to it follow, and
   * every address of it visitors knew leads to the new one. A product keeps
   * its address: carts, orders, stock and reviews name it.
   */
  async moveEntry(typeId: string, from: string, input: string): Promise<Post> {
    const type = await this.type(typeId);
    const to = slugify(input);
    const draft = await this.entryDraft(typeId, from);
    if (!draft) throw new Error(`no entry "${from}"`);
    if (type.sells) throw new Error('a product keeps its address: carts, orders and stock name it');
    if (!to || to === from) throw new Error('an entry moves to another address');
    const problem = entrySlugProblem(type, to);
    if (problem) throw new Error(problem);
    if (await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [typeId, to])) throw new Error(`another entry of "${type.name}" is at "${to}"`);
    const before = await this.entryAddresses(type, from);
    const row = await this.row<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ? AND slug = ?', [typeId, from]);
    const moved = (doc: string | null): string | null => (doc === null ? null : JSON.stringify({ ...JSON.parse(doc), slug: to }));
    await this.run('UPDATE entries SET slug = ?, draft = ?, published = ?, updated_at = ? WHERE type = ? AND slug = ?', [to, moved(String(row?.draft)), moved(row?.published ?? null), new Date().toISOString(), typeId, from]);
    for (const table of ['entry_values', 'entry_authors', 'entry_reviews', 'conversations', 'conversation_summaries']) await this.run(`UPDATE ${table} SET slug = ? WHERE type = ? AND slug = ?`, [to, typeId, from]);
    for (const table of ['versions', 'schedule', 'saved_by', 'editing', 'notes']) await this.run(`UPDATE ${table} SET slug = ? WHERE kind = ? AND slug = ?`, [to, typeId, from]);
    await this.run('UPDATE comments SET entry = ? WHERE type = ? AND entry = ?', [to, typeId, from]);
    await this.run('UPDATE reactions SET target = ? WHERE target = ?', [`${typeId}/${to}`, `${typeId}/${from}`]);
    await this.run('UPDATE follows SET what = ? WHERE what = ?', [`entry:${typeId}/${to}`, `entry:${typeId}/${from}`]);
    await this.run('UPDATE page_locks SET slug = ? WHERE slug = ?', [entryLockKey(typeId, to), entryLockKey(typeId, from)]);
    const audiences = await this.audiences();
    if (audiences.entries[`${typeId}/${from}`]) {
      audiences.entries[`${typeId}/${to}`] = audiences.entries[`${typeId}/${from}`] as Audience;
      delete audiences.entries[`${typeId}/${from}`];
      await this.setMeta(AUDIENCES, audiences);
    }
    // Entries that link to it name it by its address (ADR 0052): they follow it.
    for (const other of contentTypes(await this.site())) {
      if (!linkFields(other, typeId).length) continue;
      for (const linking of await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [other.id])) {
        const follow = (doc: string): string | null => {
          const raw = JSON.parse(doc) as Record<string, unknown>;
          const fields = isObject(raw.fields) ? { ...raw.fields } : {};
          let changed = false;
          for (const field of linkFields(other, typeId)) {
            const value = fields[field.key];
            if (Array.isArray(value) && value.includes(from)) {
              fields[field.key] = value.map((v) => (v === from ? to : v));
              changed = true;
            }
          }
          return changed ? JSON.stringify({ ...raw, fields }) : null;
        };
        const d = follow(linking.draft);
        const p = linking.published === null ? null : follow(linking.published);
        if (d === null && p === null) continue;
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [d ?? linking.draft, p ?? linking.published, other.id, linking.slug]);
      }
    }
    const after = await this.entryAddresses(type, to);
    let redirects = await this.redirects();
    const start = JSON.stringify(redirects);
    for (const [language, old] of before) {
      const now = after.get(language);
      if (now !== undefined && now !== old) redirects = addRedirect(redirects, old, now);
    }
    if (JSON.stringify(redirects) !== start) await this.setRedirects(redirects);
    await this.touch();
    return { ...draft, slug: to };
  }

  async entryDraft(typeId: string, slug: string): Promise<Post | null> {
    const type = await this.type(typeId);
    const row = await this.row<{ draft: string }>('SELECT draft FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    return row ? normalizePost(JSON.parse(row.draft), undefined, type).post : null;
  }

  /** Every entry of a type whole, as its draft, by address (ADR 0158): with whether it is published, and whether the draft has changes visitors do not see. */
  async entryDrafts(typeId: string): Promise<{ post: Post; published: boolean; changed: boolean }[]> {
    const type = await this.type(typeId);
    return (await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ? ORDER BY slug', [typeId])).map((row) => ({
      post: normalizePost(JSON.parse(row.draft), undefined, type).post,
      published: row.published !== null,
      changed: row.published !== null && row.published !== row.draft,
    }));
  }

  /** Every entry of a type, in the order its list shows them, with whether its draft differs from what is published. */
  async entries(typeId: string): Promise<{ slug: string; title: string; date: string; published: boolean; changed: boolean; translations?: { language: string; slug: string; missing: number; split: boolean }[]; terms?: string[]; categories?: string[]; only?: string }[]> {
    const type = await this.type(typeId);
    const rows = (await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM entries WHERE type = ?', [typeId])).map((row) => ({
      post: normalizePost(JSON.parse(row.draft), undefined, type).post,
      published: row.published !== null,
      changed: row.published !== row.draft,
    }));
    const state = new Map(rows.map((row) => [row.post.slug, row]));
    return listed(type, rows.map((row) => row.post)).map((post) => {
      const { published, changed } = state.get(post.slug) as { published: boolean; changed: boolean };
      // Each language it is in, at its address in the editor, with how much still shows the main language (ADR 0054).
      const translations = Object.entries(post.translations ?? {}).map(([language, t]) => ({ language, slug: `${prefixOf(language)}/${t.slug || post.slug}`, ...(t.title ? { title: t.title } : {}), missing: missingEntryWords(type, post, t).length, split: t.blocks !== null }));
      const terms = [...post.categories, ...post.tags];
      return { slug: post.slug, title: post.title, date: post.date, published, changed, ...(translations.length ? { translations } : {}), ...(terms.length ? { terms } : {}), ...(post.categories.length ? { categories: post.categories } : {}), ...(post.only ? { only: post.only } : {}) };
    });
  }

  /** Every entry of a type as the author last left it, in the order its list shows them: what the editor's canvas lists. */
  async draftEntries(typeId: string): Promise<Post[]> {
    const type = await this.type(typeId);
    const rows = await this.rows<{ draft: string }>('SELECT draft FROM entries WHERE type = ?', [typeId]);
    return listed(type, rows.map((row) => normalizePost(JSON.parse(row.draft), undefined, type).post));
  }

  async deleteEntry(typeId: string, slug: string): Promise<void> {
    await this.run('DELETE FROM entries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_values WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_authors WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM entry_reviews WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM notes WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.unlink(typeId, slug);
    await this.run('DELETE FROM versions WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM schedule WHERE kind = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM comments WHERE type = ? AND entry = ?', [typeId, slug]);
    await this.run('DELETE FROM conversations WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM conversation_summaries WHERE type = ? AND slug = ?', [typeId, slug]);
    await this.run('DELETE FROM reactions WHERE target = ?', [`${typeId}/${slug}`]);
    await this.forgetLooseComments();
    await this.forgetAudience('entries', `${typeId}/${slug}`);
    await this.run('DELETE FROM page_locks WHERE slug = ?', [entryLockKey(typeId, slug)]);
  }

  /**
   * Takes a deleted entry out of every entry that links to it (ADR 0052 d4),
   * in the draft and in what is published, so nothing is left pointing
   * nowhere, and a later entry at the same address is not linked by mistake.
   */
  private async unlink(typeId: string, slug: string): Promise<void> {
    for (const type of contentTypes(await this.site())) {
      if (!linkFields(type, typeId).length) continue;
      const rows = await this.rows<{ slug: string; draft: string; published: string | null }>('SELECT slug, draft, published FROM entries WHERE type = ?', [type.id]);
      for (const row of rows) {
        const draft = this.without(type, row.draft, typeId, slug);
        const published = row.published === null ? null : this.without(type, row.published, typeId, slug);
        if (draft === null && published === null) continue;
        // A draft that was what is published stays so: both are written the same.
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [draft ?? row.draft, published ?? row.published, type.id, row.slug]);
        if (published !== null) await this.keepValues(type, String(row.slug));
      }
    }
  }

  /** A stored entry without the link to `typeId/slug`, as stored again; null when it had none. */
  private without(type: ContentType, doc: string, typeId: string, slug: string): string | null {
    const raw = JSON.parse(doc) as Record<string, unknown>;
    const fields = unlinked(type, isObject(raw.fields) ? raw.fields : {}, typeId, slug);
    return fields ? JSON.stringify({ ...raw, fields }) : null;
  }

  /** Which entries link to which (ADR 0052 d4): by `type/slug`, the titles of the drafts that link to it. */
  async linkedFrom(): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const type of contentTypes(await this.site())) {
      const fields = linkFields(type);
      if (!fields.length) continue;
      for (const post of await this.draftEntries(type.id)) {
        for (const field of fields) {
          for (const target of linkedSlugs(post, field)) {
            const key = `${field.to}/${target}`;
            const titles = out.get(key) ?? [];
            if (!titles.includes(post.title)) titles.push(post.title);
            out.set(key, titles);
          }
        }
      }
    }
    return out;
  }

  /** Every published entry of a type, in the order its list shows them. */
  async publishedEntries(typeId: string): Promise<Post[]> {
    const type = await this.type(typeId);
    const rows = await this.rows<{ published: string }>('SELECT published FROM entries WHERE type = ? AND published IS NOT NULL', [typeId]);
    return listed(type, rows.map((row) => normalizePost(JSON.parse(row.published), undefined, type).post));
  }

  /** What each entry of a type published, as it is kept: the built site reads only those that changed since it last read them (ADR 0099 d8). */
  publishedTexts(typeId: string): Promise<{ slug: string; published: string; published_at: string | null }[]> {
    return this.rows<{ slug: string; published: string; published_at: string | null }>('SELECT slug, published, published_at FROM entries WHERE type = ? AND published IS NOT NULL', [typeId]);
  }

  /** One entry as visitors see it: what was last published, or null. The shop reads a product's price here (ADR 0065 d3). */
  async publishedEntry(typeId: string, slug: string): Promise<Post | null> {
    const type = await this.type(typeId);
    const row = await this.row('SELECT published FROM entries WHERE type = ? AND slug = ? AND published IS NOT NULL', [typeId, slug]);
    return row ? normalizePost(JSON.parse(String(row.published)), undefined, type).post : null;
  }

  // Posts are the content type every site has; these say so by name.
  savePost(input: unknown): Promise<Post> {
    return this.saveEntry(POSTS_TYPE, input);
  }
  publishPost(slug: string): Promise<void> {
    return this.publishEntry(POSTS_TYPE, slug);
  }
  postDraft(slug: string): Promise<Post | null> {
    return this.entryDraft(POSTS_TYPE, slug);
  }
  posts(): Promise<{ slug: string; title: string; date: string; published: boolean; changed: boolean }[]> {
    return this.entries(POSTS_TYPE);
  }
  deletePost(slug: string): Promise<void> {
    return this.deleteEntry(POSTS_TYPE, slug);
  }
  publishedPosts(): Promise<Post[]> {
    return this.publishedEntries(POSTS_TYPE);
  }

  /**
   * Stores a file and returns where a page points to show it or link to it.
   * The name is the hash of the bytes, so the same file uploaded twice is
   * stored once and a name never comes to mean another file. What it is, is
   * read from its bytes (ADR 0046). `images`: only an image is taken, as
   * where a picture is expected.
   */
  async addMedia(bytes: Uint8Array, label: unknown = '', images = false): Promise<MediaItem> {
    const ext = images ? imageExt(bytes) : mediaExt(bytes);
    if (!ext && images) throw new Error('not an image this site can show (PNG, JPEG, GIF, WebP or AVIF)');
    if (!ext) throw new Error('not a file this site takes: an image (PNG, JPEG, GIF, WebP, AVIF), a document (PDF, Word, Excel, PowerPoint, OpenDocument, ZIP), sound (MP3, M4A, OGG, WAV) or video (MP4, WebM) and its captions (WebVTT)');
    const kind = mediaKindOf(`x.${ext}`);
    // Where a photo was taken goes before it is named or kept, whatever sent it (ADR 0149 d2).
    if (kind === 'image') bytes = withoutPlace(bytes, ext);
    const max = MAX_BYTES[kind];
    if (bytes.length > max) throw new Error(`${kind === 'image' ? 'an image' : kind === 'document' ? 'a document' : kind === 'audio' ? 'a sound file' : kind === 'captions' ? 'a file of captions' : 'a video'} is at most ${max / 1024 / 1024} MB${kind === 'video' ? '; a longer film goes on a video service, and the page shows it from there' : ''}`);
    const name = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
    // The file first, then the row that names it: a row never names a file that is not there.
    await this.files.write(name, bytes);
    await this.run(this.dialect.insertNew('media', ['name', 'label', 'size', 'created_at']), [name, str(label, 200).trim(), bytes.length, new Date().toISOString()]);
    if (kind === 'image') {
      const size = await this.recordSize(name, bytes);
      await this.makeVariants(name, bytes, size.width);
    }
    return (await this.mediaItem(name)) as MediaItem;
  }

  /** Keeps how wide and high a picture is, as it is shown (ADR 0100 d3): Bun reads it, turned as it was taken; the bytes' own header when Bun cannot read them. */
  private async recordSize(name: string, bytes: Uint8Array): Promise<{ width: number; height: number }> {
    const size = (await pictureSize(bytes)) ?? imageSize(bytes) ?? { width: 0, height: 0 };
    await this.run(this.dialect.upsert('media_sizes', ['name', 'width', 'height'], ['name'], ['width', 'height']), [name, size.width, size.height]);
    return size;
  }

  /**
   * Makes the smaller copies a picture lacks (ADR 0100 d3), on the server, as
   * WebP. A copy made before, by a browser, is kept. Returns how many it made.
   */
  private async makeVariants(name: string, bytes: Uint8Array, width: number): Promise<number> {
    const have = new Set((await this.rows<{ width: number | string }>('SELECT width FROM media_variants WHERE original = ?', [name])).map((r) => Number(r.width)));
    if (!canVary(name) || wantedWidths(width).every((w) => have.has(w))) return 0;
    let made = 0;
    for (const copy of await makeSizes(name, bytes, width)) {
      if (have.has(copy.width)) continue;
      const variant = variantName(name, copy.width, 'webp');
      await this.files.write(variant, copy.bytes);
      await this.run(this.dialect.insertNew('media_variants', ['name', 'original', 'width']), [variant, name, copy.width]);
      made++;
    }
    return made;
  }

  /**
   * Makes the smaller copies every picture lacks (ADR 0100 d3): pictures
   * stored before the server made them, or by a browser that could not. One
   * picture at a time; `onstep` says how far it is. Returns how many pictures
   * got copies.
   */
  async fillVariants(onstep: (done: number, of: number) => void = () => {}): Promise<number> {
    const variants = await this.variantWidths();
    const todo = (await this.media()).filter((m) => m.kind === 'image' && canVary(m.name) && wantedWidths(m.width).some((w) => !(variants.get(m.name) ?? []).some((v) => v.width === w)));
    let filled = 0;
    for (const [i, item] of todo.entries()) {
      onstep(i, todo.length);
      const blob = await this.files.read(item.name);
      if (blob && (await this.makeVariants(item.name, new Uint8Array(await blob.arrayBuffer()), item.width)) > 0) filled++;
    }
    onstep(todo.length, todo.length);
    if (filled) await this.touch();
    return filled;
  }

  /** How wide and high each stored picture is, read once from its bytes for a picture stored before this was kept. */
  private async sizes(): Promise<Map<string, { width: number; height: number }>> {
    const known = new Map(
      (await this.rows<{ name: string; width: number | string; height: number | string }>('SELECT name, width, height FROM media_sizes')).map((r) => [r.name, { width: Number(r.width), height: Number(r.height) }]),
    );
    for (const { name } of await this.rows<{ name: string }>('SELECT name FROM media')) {
      if (known.has(name) || mediaKindOf(name) !== 'image') continue;
      const file = await this.mediaFile(name);
      if (file) known.set(name, await this.recordSize(name, file.bytes));
    }
    return known;
  }

  /** The widths of each picture's smaller copies, by the picture's name. */
  private async variantWidths(): Promise<Map<string, { name: string; width: number }[]>> {
    const all = new Map<string, { name: string; width: number }[]>();
    for (const row of await this.rows<{ name: string; original: string; width: number | string }>('SELECT name, original, width FROM media_variants ORDER BY width')) {
      all.set(row.original, [...(all.get(row.original) ?? []), { name: row.name, width: Number(row.width) }]);
    }
    return all;
  }

  /** Every stored image, newest first. */
  async media(): Promise<MediaItem[]> {
    const sizes = await this.sizes();
    const variants = await this.variantWidths();
    const texts = new Map((await this.rows<{ name: string; alt: string }>('SELECT name, alt FROM media_texts')).map((r) => [r.name, r.alt]));
    const focus = await this.focusPoints();
    return (await this.rows<{ name: string; label: string; size: number | string; created_at: string }>('SELECT name, label, size, created_at FROM media ORDER BY created_at DESC, name')).map((row) => ({
      name: row.name,
      kind: mediaKindOf(row.name),
      label: row.label,
      alt: texts.get(row.name) ?? '',
      uploadedAt: String(row.created_at),
      size: Number(row.size),
      path: mediaPath(row.name),
      type: MEDIA_TYPES[row.name.split('.').pop() as MediaExt],
      width: sizes.get(row.name)?.width ?? 0,
      height: sizes.get(row.name)?.height ?? 0,
      variants: (variants.get(row.name) ?? []).map((v) => v.width),
      ...(focus.has(row.name) ? { focus: focus.get(row.name) as Focus } : {}),
    }));
  }

  /** One file of the library, as `media()` lists it; null when there is none. */
  private async mediaItem(name: string): Promise<MediaItem | null> {
    return (await this.media()).find((m) => m.name === name) ?? null;
  }

  /** Each picture's point that stays in sight when a page crops it (ADR 0100 d4), by name. */
  private async focusPoints(): Promise<Map<string, Focus>> {
    return new Map((await this.rows<{ name: string; x: number | string; y: number | string }>('SELECT name, x, y FROM media_focus')).map((r) => [r.name, { x: Number(r.x), y: Number(r.y) }]));
  }

  /** Each picture's size and smaller copies (ADR 0005 d8): what an exported page needs to offer the right one. */
  async mediaSizes(): Promise<Record<string, MediaSize>> {
    const sizes = await this.sizes();
    const variants = await this.variantWidths();
    const focus = await this.focusPoints();
    const all: Record<string, MediaSize> = {};
    for (const [name, size] of sizes) if (size.width > 0) all[name] = { ...size, variants: (variants.get(name) ?? []).map((v) => v.name), ...(focus.has(name) ? { focus: focus.get(name) as Focus } : {}) };
    return all;
  }

  /**
   * The fonts of the site's own (ADR 0085 d6): Google families it downloaded
   * and faces the owner uploaded, each by its name (`google:…`, `own:…`).
   */
  async siteFonts(): Promise<SiteFont[]> {
    const rows = await this.rows<{ name: string; label: string; faces: string; created_at: string }>('SELECT name, label, faces, created_at FROM fonts ORDER BY label');
    return rows
      .filter((r) => isSiteFont(r.name))
      .map((r) => ({ name: r.name, label: r.label, faces: (JSON.parse(r.faces) as unknown[]).map(cleanFontFace).filter((f): f is FontFace => f !== null), at: r.created_at }));
  }

  /** Every face of the site's own fonts, for its stylesheet. */
  async siteFaces(): Promise<FontFace[]> {
    return (await this.siteFonts()).flatMap((f) => f.faces);
  }

  /**
   * Keeps a font's files and faces. Given a name it has, its faces are added to
   * the ones it had (an uploaded family is given one file at a time), a face of
   * the same weight and style taking the old one's place.
   */
  async addSiteFont(name: string, label: string, faces: { face: Omit<FontFace, 'file' | 'family'>; bytes: Uint8Array }[]): Promise<SiteFont> {
    if (!isSiteFont(name)) throw new Error('not a font name');
    const family = siteFontFamily(name);
    const kept: FontFace[] = [];
    for (const { face, bytes } of faces) {
      const file = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.woff2`;
      if (!(await this.row('SELECT name FROM font_files WHERE name = ?', [file]))) await this.run(this.dialect.insertNew('font_files', ['name', 'bytes']), [file, bytes]);
      const clean = cleanFontFace({ ...face, family, file });
      if (!clean) throw new Error('not a face this site can declare');
      kept.push(clean);
    }
    const before = (await this.siteFonts()).find((f) => f.name === name);
    const same = (a: FontFace, b: FontFace): boolean => a.weight === b.weight && a.style === b.style && a.range === b.range;
    const all = [...(before?.faces ?? []).filter((old) => !kept.some((k) => same(k, old))), ...kept];
    await this.run(this.dialect.upsert('fonts', ['name', 'label', 'faces', 'created_at'], ['name'], ['label', 'faces']), [name, str(label, 120).trim() || name, JSON.stringify(all), new Date().toISOString()]);
    await this.forgetFontFiles();
    return (await this.siteFonts()).find((f) => f.name === name) as SiteFont;
  }

  /** A font of the site's own taken away, with its files; a style naming it falls back to the next face of its stack. */
  async deleteSiteFont(name: string): Promise<void> {
    await this.run('DELETE FROM fonts WHERE name = ?', [name]);
    await this.forgetFontFiles();
  }

  /** Takes away the files no font names any more. */
  private async forgetFontFiles(): Promise<void> {
    const used = new Set((await this.siteFaces()).map((f) => f.file));
    for (const { name } of await this.rows<{ name: string }>('SELECT name FROM font_files')) if (!used.has(name)) await this.run('DELETE FROM font_files WHERE name = ?', [name]);
  }

  /** The bytes of a file of the site's own fonts, or null. */
  async fontFile(name: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{32}\.woff2$/.test(name)) return null;
    const row = await this.row<{ bytes: Uint8Array }>('SELECT bytes FROM font_files WHERE name = ?', [name]);
    return row ? new Uint8Array(row.bytes) : null;
  }

  /**
   * A stored file, or a smaller copy of a picture, as it is sent (ADR 0100):
   * its type, the name it was uploaded under, and the file itself, read only
   * as it is sent, so a film is never all in memory.
   */
  async mediaBlob(name: string): Promise<{ type: string; blob: Blob; label: string } | null> {
    const variant = variantOf(name);
    const row = variant
      ? await this.row<{ name: string }>('SELECT name FROM media_variants WHERE name = ?', [name])
      : isMediaName(name)
        ? await this.row<{ name: string; label: string }>('SELECT name, label FROM media WHERE name = ?', [name])
        : null;
    if (!row) return null;
    const blob = await this.files.read(name);
    return blob ? { type: MEDIA_TYPES[name.split('.').pop() as MediaExt], blob, label: String((row as { label?: string }).label ?? '') } : null;
  }

  /** A stored file, or a smaller copy of a picture: its type, its bytes, and the name it was uploaded under. */
  async mediaFile(name: string): Promise<{ type: string; bytes: Uint8Array; label: string } | null> {
    const found = await this.mediaBlob(name);
    return found ? { type: found.type, bytes: new Uint8Array(await found.blob.arrayBuffer()), label: found.label } : null;
  }

  /** Whether the library holds this file, or this smaller copy of a picture, without reading it. */
  async hasMedia(name: string): Promise<boolean> {
    if (variantOf(name)) return (await this.row<{ name: string }>('SELECT name FROM media_variants WHERE name = ?', [name])) !== null;
    return isMediaName(name) && (await this.row<{ name: string }>('SELECT name FROM media WHERE name = ?', [name])) !== null;
  }

  /**
   * Keeps a file a product gives its buyers (ADR 0126 d2): where the
   * library's files are kept and named as they are, by the hash of its bytes,
   * but listed in the shop's own table, never in the library, so no page
   * shows it and no address serves it. Any kind the library takes, at the
   * same limits. The shop's tables must exist: the shop is on.
   */
  async addShopFile(bytes: Uint8Array, label: unknown = ''): Promise<{ id: string; label: string; size: number }> {
    const ext = mediaExt(bytes);
    // A file of captions is a video's, not something sold (ADR 0152 d6).
    if (!ext || ext === 'vtt') throw new Error('not a file the shop takes: a document (PDF, Word, Excel, PowerPoint, OpenDocument, ZIP or EPUB), a picture, sound (MP3, M4A, OGG, WAV) or video (MP4, WebM)');
    const kind = mediaKindOf(`x.${ext}`);
    // Where a photo was taken goes before it is named or kept, whatever sent it (ADR 0149 d2).
    if (kind === 'image') bytes = withoutPlace(bytes, ext);
    const max = MAX_BYTES[kind];
    if (bytes.length > max) throw new Error(`${kind === 'image' ? 'a picture' : kind === 'document' ? 'a document' : kind === 'audio' ? 'a sound file' : 'a video'} is at most ${max / 1024 / 1024} MB`);
    const name = `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
    const given = fileLabel(label) || name;
    // The file first, then the row that names it; never in a public bucket (ADR 0163).
    await this.shop.write(name, bytes);
    await this.run(this.dialect.insertNew('shop_files', ['name', 'label', 'size', 'created_at']), [name, given, bytes.length, new Date().toISOString()]);
    return { id: name, label: given, size: bytes.length };
  }

  /** A file a product gives (ADR 0126 d2), read only as it is sent; null when the shop keeps none by that name. */
  async shopFileBlob(name: string): Promise<{ type: string; blob: Blob } | null> {
    if (!PRODUCT_FILE_ID.test(name) || !(await this.hasTable('shop_files'))) return null;
    if (!(await this.row<{ name: string }>('SELECT name FROM shop_files WHERE name = ?', [name]))) return null;
    const blob = await this.shopRead(name);
    return blob ? { type: MEDIA_TYPES[name.split('.').pop() as MediaExt] ?? 'application/octet-stream', blob } : null;
  }

  /** The names of the files products give (ADR 0126 d2) and of the pictures in reviews: kept apart from a public bucket (ADR 0163), backed up with the library's. */
  private async shopFileNames(): Promise<string[]> {
    if (!(await this.hasTable('shop_files'))) return [];
    const files = (await this.rows<{ name: string }>('SELECT name FROM shop_files ORDER BY name')).map((r) => r.name);
    // And the pictures in reviews (ADR 0135 d7), kept the same way.
    if (!(await this.hasTable('shop_review_pictures'))) return files;
    return [...files, ...(await this.rows<{ name: string }>('SELECT name FROM shop_review_pictures ORDER BY name')).map((r) => r.name)];
  }

  /** Keeps the bytes of a picture in a review (ADR 0135 d7) with the files sold (ADR 0163), named by them; never in the library. */
  async keepShopBytes(name: string, bytes: Uint8Array): Promise<void> {
    await this.shop.write(name, bytes);
  }

  /** The bytes kept by {@link keepShopBytes}; null when there are none. */
  async shopBytes(name: string): Promise<Blob | null> {
    return this.shopRead(name);
  }

  /** Forgets the bytes kept by {@link keepShopBytes}. */
  async dropShopBytes(name: string): Promise<void> {
    await this.shop.remove(name).catch(() => undefined);
    // Named by its bytes: the same bytes in the library stay.
    if (this.files !== this.shop && !(await this.inLibrary(name))) await this.files.remove(name).catch(() => undefined);
  }

  /**
   * A file sold or a picture in a review, from where they are kept (ADR 0163);
   * one an older program left with the library's files is still read there
   * until the move out of the public bucket reaches it.
   */
  private async shopRead(name: string): Promise<Blob | null> {
    return (await this.shop.read(name)) ?? (this.files !== this.shop ? this.files.read(name) : null);
  }

  /** Whether the library itself keeps a file by this name (the same bytes, uploaded there too). */
  private async inLibrary(name: string): Promise<boolean> {
    return !!((await this.row('SELECT name FROM media WHERE name = ?', [name])) ?? (await this.row('SELECT name FROM media_variants WHERE name = ?', [name])));
  }

  /**
   * Where the files sold are kept when the library's files are in `files`
   * (ADR 0163): beside them, unless that is an S3 storage, which visitors read
   * at its public address; then the private bucket named, or the folder on
   * the server.
   */
  private shopPlace(files: MediaFiles, storage: StorageSettings | null): MediaFiles {
    if (files.kind !== 's3') return files;
    const hidden = privateStorage(storage);
    return hidden ? s3Files(hidden) : this.local;
  }

  /** Whether two places are the same: the same folder, or the same bucket and folder. */
  private static samePlace(a: MediaFiles, b: MediaFiles): boolean {
    return a === b || (a.kind === b.kind && a.where === b.where);
  }

  /**
   * Moves the files sold and the pictures in reviews from one place to
   * another (ADR 0163): each is written there and read back whole, then the
   * old copies go, except a file the library keeps too. Returns how many
   * were written.
   */
  private async moveShopFiles(from: MediaFiles, to: MediaFiles): Promise<number> {
    const names = await this.shopFileNames();
    let written = 0;
    for (const name of names) {
      if (await to.read(name)) continue;
      const file = (await from.read(name)) ?? (from !== this.files ? await this.files.read(name) : null);
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await to.write(name, bytes);
      const back = await to.read(name);
      if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${to.where}; the files sold stay in ${from.where}`);
      written++;
    }
    for (const name of names) if (from !== this.files || !(await this.inLibrary(name))) await from.remove(name).catch(() => {});
    return written;
  }

  /**
   * Moves out of the public bucket the files sold and the pictures in reviews
   * that an older program kept there with the library's (ADR 0163), to where
   * they are kept now. Run each time the site opens; with nothing left there
   * it only lists the bucket once. Returns how many were moved.
   */
  async keepShopFilesPrivate(): Promise<number> {
    if (this.files.kind !== 's3' || this.shop === this.files) return 0;
    const names = await this.shopFileNames();
    if (!names.length) return 0;
    const there = await this.files.names();
    let moved = 0;
    for (const name of names) {
      if (!there.has(name)) continue;
      if (!(await this.shop.read(name))) {
        const file = await this.files.read(name);
        if (!file) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        await this.shop.write(name, bytes);
        const back = await this.shop.read(name);
        if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${this.shop.where}`);
        moved++;
      }
      if (!(await this.inLibrary(name))) await this.files.remove(name);
    }
    return moved;
  }

  /** The move of {@link keepShopFilesPrivate} started when the site opened, for a test that waits for it. */
  shopFilesSwept(): Promise<number> {
    return this.sweep;
  }

  /**
   * Sets the point of a picture that stays in sight when a page crops it
   * (ADR 0100 d4); null puts it back in the middle.
   */
  async setMediaFocus(name: string, focus: unknown): Promise<MediaItem> {
    if (!(await this.hasMedia(name)) || variantOf(name)) throw new Error('no such file');
    if (mediaKindOf(name) !== 'image') throw new Error('only a picture has a point that stays in sight');
    const point = focus === null ? null : cleanFocus(focus);
    if (focus !== null && !point) throw new Error('a point is two numbers from 0 to 100: from the left and from the top');
    if (point && (point.x !== CENTRE.x || point.y !== CENTRE.y)) await this.run(this.dialect.upsert('media_focus', ['name', 'x', 'y'], ['name'], ['x', 'y']), [name, point.x, point.y]);
    else await this.run('DELETE FROM media_focus WHERE name = ?', [name]);
    return (await this.mediaItem(name)) as MediaItem;
  }

  /** Where this file is shown or linked to: the titles of pages (draft or published), and the header when it is the logo. */
  async mediaUsedBy(name: string): Promise<string[]> {
    const site = await this.site();
    const titles: string[] = mediaNameOf(site.logo?.src ?? '') === name ? ['the header (logo)'] : [];
    if (mediaNameOf(site.logoDark?.src ?? '') === name) titles.push('the header (logo for the dark)');
    if (mediaNameOf(site.background?.src ?? '') === name) titles.push('the picture around the page, in Design');
    if (mediaNameOf(site.shareImage?.src ?? '') === name) titles.push('the picture for sharing, in Settings');
    if (mediaNameOf(site.icon?.src ?? '') === name) titles.push('the icon of the site, in Settings');
    for (const row of await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM pages ORDER BY position, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePage(JSON.parse(c)).page);
      if (copies.some((page) => [...mediaSources(page.blocks), page.shareImage?.src ?? ''].some((src) => mediaNameOf(src) === name))) titles.push((copies[0] as Page).title);
    }
    const types = new Map(contentTypes(site).map((t) => [t.id, t]));
    for (const row of await this.rows<{ type: string; draft: string; published: string | null }>('SELECT type, draft, published FROM entries ORDER BY type, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePost(JSON.parse(c), undefined, types.get(row.type)).post);
      if (copies.some((post) => postImageSources(post).some((src) => mediaNameOf(src) === name))) titles.push((copies[0] as Post).title);
    }
    for (const type of contentTypes(site)) {
      const copies = [await this.template(type.id), await this.publishedTemplate(type.id)];
      if (copies.some((blocks) => mediaSources(blocks ?? []).some((src) => mediaNameOf(src) === name))) titles.push(`the page of "${type.name}"`);
      // And its categories' pages (ADR 0152 d4).
      const own = [await this.categoryTemplates(type.id), await this.categoryTemplates(type.id, true)];
      for (const category of new Set(own.flatMap((o) => Object.keys(o)))) if (own.some((o) => mediaSources(o[category] ?? []).some((src) => mediaNameOf(src) === name))) titles.push(`the page of "${type.name}" in "${category}"`);
    }
    for (const id of SITE_PAGES) {
      const copies = [await this.sitePage(id), await this.publishedSitePage(id)];
      if (copies.some((blocks) => mediaSources(blocks ?? []).some((src) => mediaNameOf(src) === name))) titles.push(`the page "${SITE_PAGE_PATHS[id]}", in Design → Templates`);
    }
    // A section (a header, a footer, a pop-up, a part shown on many pages) shows it wherever it is placed.
    for (const row of await this.rows<{ draft: string; published: string | null }>('SELECT draft, published FROM sections ORDER BY position, slug')) {
      const copies = [row.draft, row.published].filter((c): c is string => c !== null).map((c) => normalizePage(JSON.parse(c)).page);
      if (copies.some((page) => mediaSources(page.blocks).some((src) => mediaNameOf(src) === name))) titles.push(`the section "${(copies[0] as Page).title}"`);
    }
    // What is in the trash still shows it, once put back (ADR 0155 d4).
    for (const row of await this.rows<{ title: string; doc: string }>('SELECT title, doc FROM trash ORDER BY at DESC, id')) if (row.doc.includes(name)) titles.push(`"${row.title}", in the trash`);
    // So does a proposal, once it is accepted or taken back (ADR 0166).
    for (const row of await this.rows<{ title: string }>(`SELECT title FROM proposals WHERE ${this.dialect.contains('put_back')} OR id IN (SELECT proposal FROM proposal_changes WHERE ${this.dialect.contains('doc')}) ORDER BY made_at, id`, [name, name])) titles.push(`the proposal "${row.title}"`);
    return titles;
  }

  /**
   * Puts one file of the library in another's place everywhere it is shown or
   * linked to (ADR 0144 d1): pages, entries, sections, the types' pages, the
   * site's own pages, the settings and the kept parts, in the draft and in
   * what visitors see, at once. Both files stay in the library; the saved
   * versions of a page are left as they were. Returns the places changed, as
   * {@link mediaUsedBy} names them.
   */
  /**
   * A picture of the library edited by the server (ADR 0149 d6): a new
   * picture beside it, named `label` (else "<its name> (edited)"), with its
   * words for what it shows. The original is never changed.
   */
  async editMedia(name: string, raw: unknown, label = ''): Promise<MediaItem> {
    const item = isMediaName(name) && !variantOf(name) ? await this.mediaItem(name) : null;
    const file = item ? await this.mediaFile(name) : null;
    if (!item || !file || item.kind !== 'image') throw new Error('no such picture');
    const edited = await editPicture(file.bytes, cleanPictureEdit(raw, item.width, item.height));
    const made = await this.addMedia(edited, str(label, 200).trim() || `${item.label || name} (edited)`.slice(0, 200), true);
    return item.alt && !made.alt ? this.setMediaTexts(made.name, { alt: item.alt }) : made;
  }

  async replaceMedia(from: string, to: string): Promise<string[]> {
    if (!isMediaName(from) || !isMediaName(to) || variantOf(from) || variantOf(to) || !(await this.hasMedia(from)) || !(await this.hasMedia(to))) throw new Error('no such file');
    if (from === to) throw new Error('choose another file to put in its place');
    if (mediaKindOf(from) !== mediaKindOf(to)) throw new Error(mediaKindOf(from) === 'image' ? 'a picture is replaced by a picture' : 'a file is replaced by a file of the same kind');
    const places = await this.mediaUsedBy(from);
    const alt = async (name: string): Promise<string> => String((await this.row<{ alt: string }>('SELECT alt FROM media_texts WHERE name = ?', [name]))?.alt ?? '');
    const alts = { from: await alt(from), to: await alt(to) };
    await this.changeKept((value) => replaceMediaIn(value, from, to, alts));
    return places;
  }

  /**
   * One small change made in everything the site keeps that `change` finds it
   * in: pages, sections, entries, and, with `settings`, the settings, the kept
   * parts, the types' pages and the site's own pages. Made in the draft and in
   * what visitors see alike, so a draft's other changes stay a draft (ADR 0144
   * d1, ADR 0162 d4). `page` keeps it to one page. Returns how many places changed.
   */
  async changeKept(change: (value: unknown) => { value: unknown; count: number }, only: { settings?: boolean; page?: string } = {}): Promise<number> {
    let changed = 0;
    let seen = false;
    const swap = (json: string | null): string | null => {
      if (json === null) return null;
      const { value, count } = change(JSON.parse(json));
      return count ? JSON.stringify(value) : json;
    };
    const one = only.page;
    for (const table of one === undefined ? (['pages', 'sections'] as const) : (['pages'] as const)) {
      for (const row of await this.rows<{ slug: string; draft: string; published: string | null }>(`SELECT slug, draft, published FROM ${table}${one === undefined ? '' : ' WHERE slug = ?'}`, one === undefined ? [] : [one])) {
        const draft = swap(row.draft) as string;
        const published = swap(row.published);
        if (draft === row.draft && published === row.published) continue;
        changed++;
        seen ||= published !== row.published;
        await this.run(`UPDATE ${table} SET draft = ?, published = ? WHERE slug = ?`, [draft, published, row.slug]);
      }
    }
    if (one === undefined) {
      for (const row of await this.rows<{ type: string; slug: string; draft: string; published: string | null }>('SELECT type, slug, draft, published FROM entries')) {
        const draft = swap(row.draft) as string;
        const published = swap(row.published);
        if (draft === row.draft && published === row.published) continue;
        changed++;
        seen ||= published !== row.published;
        await this.run('UPDATE entries SET draft = ?, published = ? WHERE type = ? AND slug = ?', [draft, published, row.type, row.slug]);
      }
    }
    if (one === undefined) {
      // What is in the trash follows too, but no one sees it, so it is not counted (ADR 0155 d4).
      for (const row of await this.rows<{ id: string; doc: string }>('SELECT id, doc FROM trash')) {
        const doc = swap(row.doc) as string;
        if (doc !== row.doc) await this.run('UPDATE trash SET doc = ? WHERE id = ?', [doc, row.id]);
      }
    }
    if (one === undefined) {
      // What a proposal holds follows too (ADR 0166), unseen until it is accepted.
      for (const row of await this.rows<{ proposal: string; what: string; doc: string }>('SELECT proposal, what, doc FROM proposal_changes')) {
        const doc = swap(row.doc) as string;
        if (doc !== row.doc) await this.run('UPDATE proposal_changes SET doc = ? WHERE proposal = ? AND what = ?', [doc, row.proposal, row.what]);
      }
    }
    if (one === undefined && only.settings !== false) {
      // The settings, the kept parts, the types' pages and the site's own pages live in `meta`; only what visitors see is a publication.
      const key = this.dialect.key;
      const kept = await this.rows<{ k: string; value: string }>(`SELECT ${key} AS k, value FROM meta WHERE ${key} = 'site' OR ${key} = 'kept_parts' OR ${key} LIKE 'template:%' OR ${key} LIKE 'sitepage:%'`);
      for (const row of kept) {
        const value = swap(row.value) as string;
        if (value === row.value) continue;
        changed++;
        seen ||= row.k === 'site' || row.k.endsWith(':published');
        await this.setMeta(row.k, JSON.parse(value));
      }
    }
    if (seen) await this.touch();
    return changed;
  }

  /**
   * Renames a file in the library and sets the words a picture is offered with
   * (ADR 0072). Neither changes a page that already shows it: a page keeps the
   * words it was given, and the file's address stays the same.
   */
  async setMediaTexts(name: string, texts: { label?: unknown; alt?: unknown }): Promise<MediaItem> {
    if (!(await this.hasMedia(name))) throw new Error('no such file');
    if (texts.label !== undefined) {
      const label = str(texts.label, 200).trim();
      if (!label) throw new Error('a file in the library has a name');
      await this.run('UPDATE media SET label = ? WHERE name = ?', [label, name]);
    }
    if (texts.alt !== undefined) {
      const alt = str(texts.alt, 300).trim();
      if (alt && mediaKindOf(name) !== 'image') throw new Error('only a picture has words for people who cannot see it');
      if (alt) await this.run(this.dialect.upsert('media_texts', ['name', 'alt'], ['name'], ['alt']), [name, alt]);
      else await this.run('DELETE FROM media_texts WHERE name = ?', [name]);
    }
    return (await this.media()).find((m) => m.name === name) as MediaItem;
  }

  /** Deletes a file nothing shows or links to. One that a page still uses is refused, with the page named. */
  async deleteMedia(name: string): Promise<void> {
    const used = await this.mediaUsedBy(name);
    if (used.length) throw new Error(`this ${mediaKindOf(name) === 'image' ? 'image' : 'file'} is used on: ${used.join(', ')}`);
    const variants = await this.rows<{ name: string }>('SELECT name FROM media_variants WHERE original = ?', [name]);
    await this.run('DELETE FROM media WHERE name = ?', [name]);
    await this.run('DELETE FROM media_sizes WHERE name = ?', [name]);
    await this.run('DELETE FROM media_texts WHERE name = ?', [name]);
    await this.run('DELETE FROM media_focus WHERE name = ?', [name]);
    await this.run('DELETE FROM media_variants WHERE original = ?', [name]);
    // The rows first: a file left behind by a failure is only space, a row without its file a broken picture.
    for (const one of [name, ...variants.map((v) => v.name)]) await this.files.remove(one);
  }

  /** Where the library's files are kept now (ADR 0100): the folder, or the bucket and its folder; and the folder on this computer. */
  mediaPlace(): { kind: MediaFiles['kind']; where: string; folder: string; shop: string } {
    return { kind: this.files.kind, where: this.files.where, folder: this.local.where, shop: this.shop.where };
  }

  /** The folder on this computer, where the files go back to from an S3 storage. */
  localFiles(): MediaFiles {
    return this.local;
  }

  /** The S3 storage the owner chose for the library's files (ADR 0100 d2), on or off; null for none ever set. */
  async mediaStorage(): Promise<StorageSettings | null> {
    return normalizeStorage(await this.getMeta(MEDIA_STORAGE));
  }

  /** Keeps the S3 storage's settings without moving anything: set before a move, or a key changed while in use. */
  async setMediaStorage(storage: StorageSettings): Promise<void> {
    const now = await this.mediaStorage();
    // The files are in that bucket: another bucket, folder or service would leave every picture behind.
    if (this.files.kind === 's3' && now && (now.endpoint !== storage.endpoint || now.bucket !== storage.bucket || now.prefix !== storage.prefix)) {
      throw new Error('the files are kept in this bucket now: move them back to the server first, then choose another storage');
    }
    if (storage.privateBucket && storage.privateBucket === storage.bucket) throw new Error('the bucket for files sold must be another bucket, one nobody can read without the key');
    if (this.files.kind === 's3') {
      // Another private bucket, or none: the files sold go there first, each checked (ADR 0163).
      const shop = this.shopPlace(this.files, storage);
      if (!Store.samePlace(shop, this.shop)) {
        await this.moveShopFiles(this.shop, shop);
        this.shop = shop;
      } else if (shop.kind === 's3') this.shop = shop;
    }
    await this.setMeta(MEDIA_STORAGE, { ...storage, on: this.files.kind === 's3' });
    if (this.files.kind === 's3') this.files = s3Files(storage);
  }

  /**
   * Moves every file of the library to another place (ADR 0100 d2): each is
   * written there and read back before the site uses the new place; then the
   * old copies are removed. A move cut short leaves the site on the old place,
   * with every file still there, and can simply be made again. `storage` is
   * the S3 storage moved to, or null for the folder.
   */
  async moveMedia(to: MediaFiles, storage: StorageSettings | null, onstep: (done: number, of: number) => void = () => {}): Promise<number> {
    const from = this.files;
    // Files sold an older program left in the public bucket leave it first (ADR 0163).
    await this.keepShopFilesPrivate();
    // The files sold are not the library's: they go to their own place, below.
    const names = [
      ...(await this.rows<{ name: string }>('SELECT name FROM media ORDER BY name')).map((r) => r.name),
      ...(await this.rows<{ name: string }>('SELECT name FROM media_variants ORDER BY name')).map((r) => r.name),
    ];
    const there = await to.names();
    for (const [i, name] of names.entries()) {
      onstep(i, names.length);
      if (there.has(name)) continue;
      const file = await from.read(name);
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await to.write(name, bytes);
      const back = await to.read(name);
      if (!back || back.size !== bytes.length) throw new Error(`${name} did not arrive whole in ${to.where}; the site still keeps its files in ${from.where}`);
    }
    onstep(names.length, names.length);
    // The files sold go where they belong beside the new place: the folder, or the private bucket (ADR 0163).
    const shop = this.shopPlace(to, storage ?? (await this.mediaStorage()));
    if (!Store.samePlace(shop, this.shop)) await this.moveShopFiles(this.shop, shop);
    this.shop = shop;
    if (storage) await this.setMeta(MEDIA_STORAGE, { ...storage, on: true });
    else {
      const kept = await this.mediaStorage();
      if (kept) await this.setMeta(MEDIA_STORAGE, { ...kept, on: false });
    }
    this.files = to;
    // The old copies go once nothing reads them; in a bucket, only the names the library gives.
    for (const name of names) await from.remove(name).catch(() => {});
    await this.touch();
    return names.length;
  }

  /** Removes from where files are kept every file of the library that no row names. */
  private async forgetMediaFiles(): Promise<number> {
    const named = new Set([
      ...(await this.rows<{ name: string }>('SELECT name FROM media')).map((r) => r.name),
      ...(await this.rows<{ name: string }>('SELECT name FROM media_variants')).map((r) => r.name),
      ...(await this.shopFileNames()),
    ]);
    let removed = 0;
    for (const name of await this.files.names()) {
      if (named.has(name)) continue;
      await this.files.remove(name);
      removed++;
    }
    return removed;
  }

  /**
   * Schema version 3 (ADR 0100 d1): the library's files leave the database
   * for the place they are kept now, a few at a time, each read back before
   * the next; then the `bytes` columns go, and a SQLite file gives the space
   * back. Run again after it was cut short, it writes the same files again
   * (a file is named by its bytes) and goes on.
   */
  async moveMediaOut(log: (line: string) => void = () => {}): Promise<number> {
    let moved = 0;
    for (const table of ['media', 'media_variants'] as const) {
      if (!(await this.hasColumn(table, 'bytes'))) continue;
      const total = Number((await this.row<{ n: number | string }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0);
      for (let offset = 0; offset < total; offset += 20) {
        for (const row of await this.rows<{ name: string; bytes: Uint8Array }>(`SELECT name, bytes FROM ${table} ORDER BY name LIMIT 20 OFFSET ${offset}`)) {
          const bytes = new Uint8Array(row.bytes);
          await this.files.write(row.name, bytes);
          const back = await this.files.read(row.name);
          if (!back || back.size !== bytes.length) throw new Error(`${row.name} could not be written to ${this.files.where}; the files stay in the database`);
          moved++;
        }
      }
      log(`${total} ${table === 'media' ? 'files' : 'smaller copies'} moved to ${this.files.where}.`);
      await this.run(`ALTER TABLE ${table} DROP COLUMN bytes`);
    }
    if (moved && this.kind === 'sqlite') await this.sql.unsafe('VACUUM');
    return moved;
  }

  /** Whether a table has a column: what a step of the schema asks before it changes one. */
  async hasColumn(table: string, column: string): Promise<boolean> {
    if (this.kind === 'sqlite') return (await this.rows<{ name: string }>(`PRAGMA table_info(${table})`)).some((c) => c.name === column);
    const query =
      this.kind === 'postgres'
        ? 'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?'
        : 'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?';
    return (await this.rows(query, [table, column])).length > 0;
  }

  /**
   * Keeps what a visitor sent through a form (ADR 0019), with the words of the
   * consent they ticked, exactly as the page showed them.
   */
  async addMessage(
    input: { form: string; page: string; name: string; email: string; body: string; consent: string; answers?: Answer[]; files?: { field: string; name: string; type: string; bytes: Uint8Array }[] },
    at = new Date(),
  ): Promise<Message> {
    const message: Message = {
      id: crypto.randomUUID(),
      receivedAt: at.toISOString(),
      form: str(input.form, 60),
      page: str(input.page, 300),
      name: str(input.name, 120).trim(),
      email: str(input.email, 254).trim(),
      body: str(input.body, 20000).trim(),
      consent: str(input.consent, 600).trim(),
      ...(input.answers ? { answers: input.answers.map((a) => ({ id: str(a.id, 40), label: str(a.label, 200), value: str(a.value, 5000) })) } : {}),
    };
    await this.run('INSERT INTO messages (id, received_at, form, page, name, email, body, consent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      message.id,
      message.receivedAt,
      message.form,
      message.page,
      message.name,
      message.email,
      message.body,
      message.consent,
    ]);
    if (message.answers) await this.run('INSERT INTO message_answers (id, answers) VALUES (?, ?)', [message.id, JSON.stringify(message.answers)]);
    // Its files are kept privately, beside it, never in the media library (ADR 0107 d5).
    const files: MessageFile[] = [];
    for (const [i, file] of (input.files ?? []).entries()) {
      // The id starts with the file's place, so that they are listed in the order they were sent.
      const kept: MessageFile = { id: `${String(i).padStart(2, '0')}-${crypto.randomUUID()}`, field: str(file.field, 40), name: str(file.name, 255), type: str(file.type, 100) || 'application/octet-stream', size: file.bytes.length };
      await this.run('INSERT INTO message_files (id, message, field, name, type, size, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)', [kept.id, message.id, kept.field, kept.name, kept.type, kept.size, file.bytes]);
      files.push(kept);
    }
    if (files.length) message.files = files;
    this.emit('message.received', { id: message.id, form: message.form, page: message.page, name: message.name, body: message.body });
    return message;
  }

  /** Every message kept, newest first; or those one address sent, for answering a request to see or erase them. */
  async messages(email?: string): Promise<Message[]> {
    const files = new Map<string, MessageFile[]>();
    for (const f of await this.rows<Row>('SELECT id, message, field, name, type, size FROM message_files ORDER BY message, id')) {
      const list = files.get(String(f.message)) ?? [];
      list.push({ id: String(f.id), field: String(f.field), name: String(f.name), type: String(f.type), size: Number(f.size) });
      files.set(String(f.message), list);
    }
    const rows = await this.rows<Row>(
      `SELECT m.id, m.received_at, m.form, m.page, m.name, m.email, m.body, m.consent, a.answers FROM messages m LEFT JOIN message_answers a ON a.id = m.id${email ? ' WHERE LOWER(m.email) = ?' : ''} ORDER BY m.received_at DESC, m.id`,
      email ? [email.trim().toLowerCase()] : [],
    );
    return rows.map((r) => ({
      id: String(r.id),
      receivedAt: String(r.received_at),
      form: String(r.form),
      page: String(r.page),
      name: String(r.name),
      email: String(r.email),
      body: String(r.body),
      consent: String(r.consent),
      ...(r.answers ? { answers: JSON.parse(String(r.answers)) as Answer[] } : {}),
      ...(files.has(String(r.id)) ? { files: files.get(String(r.id)) } : {}),
    }));
  }

  /** One file a visitor sent, with its bytes, for the owner (ADR 0107 d5). */
  async messageFile(id: string): Promise<(MessageFile & { message: string; bytes: Uint8Array }) | null> {
    const r = await this.row<{ id: string; message: string; field: string; name: string; type: string; size: number | string; bytes: Uint8Array }>('SELECT * FROM message_files WHERE id = ?', [id]);
    return r ? { id: r.id, message: r.message, field: r.field, name: r.name, type: r.type, size: Number(r.size), bytes: new Uint8Array(r.bytes) } : null;
  }

  async deleteMessage(id: string): Promise<void> {
    await this.run('DELETE FROM messages WHERE id = ?', [id]);
    await this.forgetLooseAnswers();
  }

  /** Erases everything one address sent. Returns how many were erased. */
  async deleteMessagesFrom(email: string): Promise<number> {
    const found = (await this.messages(email)).length;
    await this.run('DELETE FROM messages WHERE LOWER(email) = ?', [email.trim().toLowerCase()]);
    await this.forgetLooseAnswers();
    return found;
  }

  /** Deletes what was kept longer than the site keeps messages: messages, and comments nobody approved. */
  async forgetOldMessages(now = new Date()): Promise<void> {
    const days = (await this.site()).keepMessages;
    const before = new Date(now.getTime() - days * 86_400_000).toISOString();
    await this.run('DELETE FROM messages WHERE received_at < ?', [before]);
    await this.run('DELETE FROM comments WHERE approved <> 1 AND at < ?', [before]);
    await this.forgetLooseAnswers();
  }

  /** A message's answers go with it. */
  private async forgetLooseAnswers(): Promise<void> {
    await this.run('DELETE FROM message_answers WHERE id NOT IN (SELECT id FROM messages)');
    await this.run('DELETE FROM message_files WHERE message NOT IN (SELECT id FROM messages)');
    await this.forgetLooseComments();
  }

  // Comments (ADR 0040).

  /**
   * Keeps a comment, with the consent its writer ticked. It waits for the
   * owner, unless an earlier comment from the same address was approved:
   * someone the owner already let speak is not held each time.
   */
  async addComment(
    input: { type: string; entry: string; name: string; email: string; body: string; consent: string; language?: string; parent?: string; visitor?: string },
    at = new Date(),
    /** What the extensions that check comments answered (ADR 0062 d3); the strictest wins. */
    judged: 'hold' | 'approve' | 'spam' | null = null,
  ): Promise<Comment> {
    const email = str(input.email, 254).trim();
    const known = judged === 'approve' ? true : judged ? null : await this.row('SELECT 1 AS found FROM comments WHERE LOWER(email) = ? AND approved = 1', [email.toLowerCase()]);
    const comment: Comment = {
      id: crypto.randomUUID(),
      type: str(input.type, 60),
      entry: str(input.entry, 200),
      name: str(input.name, 120).trim(),
      email,
      body: str(input.body, 3000).trim(),
      consent: str(input.consent, 600).trim(),
      at: at.toISOString(),
      approved: known !== null,
      ...(judged === 'spam' ? { spam: true } : {}),
      ...(input.language ? { language: str(input.language, 20) } : {}),
      ...(input.parent ? { parent: str(input.parent, 40) } : {}),
      ...(input.visitor ? { visitor: str(input.visitor, 64) } : {}),
    };
    await this.run('INSERT INTO comments (id, type, entry, name, email, body, consent, at, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      comment.id,
      comment.type,
      comment.entry,
      comment.name,
      comment.email,
      comment.body,
      comment.consent,
      comment.at,
      comment.approved ? 1 : comment.spam ? -1 : 0,
    ]);
    // Kept beside it, as a message's answers are: a comment is shown under the entry in the language it was written in.
    if (comment.language) await this.run('INSERT INTO comment_languages (id, language) VALUES (?, ?)', [comment.id, comment.language]);
    // Whom it answers and who wrote it, beside it too (ADR 0120 d1): a comment as ADR 0040 made it has neither.
    if (comment.parent || comment.visitor) await this.run('INSERT INTO comment_threads (id, parent, visitor) VALUES (?, ?, ?)', [comment.id, comment.parent ?? '', comment.visitor ?? '']);
    this.emit('comment.created', { id: comment.id, type: comment.type, entry: comment.entry, name: comment.name, body: comment.body, approved: comment.approved, spam: comment.spam === true, ...(comment.parent ? { parent: comment.parent } : {}) });
    return comment;
  }

  /** Every comment, those waiting first and then newest first; or those one address sent, on entries in the trash too (`trashed`). */
  async comments(email?: string, trashed = email !== undefined): Promise<Comment[]> {
    const rows = await this.rows<Row>(
      `SELECT c.id, c.type, c.entry, c.name, c.email, c.body, c.consent, c.at, c.approved, l.language, t.parent, t.visitor FROM comments c LEFT JOIN comment_languages l ON l.id = c.id LEFT JOIN comment_threads t ON t.id = c.id${email ? ' WHERE LOWER(c.email) = ?' : ' WHERE 1 = 1'}${trashed ? '' : ` AND c.entry NOT LIKE '${TRASHED}%'`} ORDER BY CASE c.approved WHEN 0 THEN 0 WHEN 1 THEN 1 ELSE 2 END, c.at DESC, c.id`,
      email ? [email.trim().toLowerCase()] : [],
    );
    return rows.map((r) => ({
      id: String(r.id),
      type: String(r.type),
      entry: String(r.entry),
      name: String(r.name),
      email: String(r.email),
      body: String(r.body),
      consent: String(r.consent),
      at: String(r.at),
      approved: Number(r.approved) === 1,
      ...(Number(r.approved) === -1 ? { spam: true } : {}),
      ...(Number(r.approved) === 2 ? { hidden: true } : {}),
      ...(r.language ? { language: String(r.language) } : {}),
      ...(r.parent ? { parent: String(r.parent) } : {}),
      ...(r.visitor ? { visitor: String(r.visitor) } : {}),
    }));
  }

  /** One comment, as `comments` gives it; null when there is none. */
  async comment(id: string): Promise<Comment | null> {
    return (await this.comments()).find((one) => one.id === id) ?? null;
  }

  /** Whether this visitor signed in has a comment the owner approved (ADR 0120 d1): theirs are then shown at once. */
  async visitorApproved(visitor: string): Promise<boolean> {
    return (await this.visitorApprovedCount(visitor)) > 0;
  }

  async approveComment(id: string): Promise<void> {
    if ((await this.changed('UPDATE comments SET approved = 1 WHERE id = ? AND approved <> 1', [id])) !== 1) return;
    // What an extension flagged, the moderator has now looked at (ADR 0120 d7).
    await this.run('DELETE FROM comment_reports WHERE comment = ? AND reporter = ?', [id, CHECKER]);
    const c = (await this.comments()).find((one) => one.id === id);
    if (c) this.emit('comment.approved', { id, type: c.type, entry: c.entry, name: c.name, body: c.body });
  }

  /** Deletes a comment, and the replies to it (ADR 0120 d1). */
  async deleteComment(id: string): Promise<void> {
    await this.run('DELETE FROM comments WHERE id = ? OR id IN (SELECT id FROM comment_threads WHERE parent = ?)', [id, id]);
    await this.forgetLooseComments();
  }

  /** What was kept beside comments goes with them; a reply to a comment that is gone goes too. */
  private async forgetLooseComments(): Promise<void> {
    // Found first, then deleted: MySQL deletes from no table a query of it is also reading.
    const loose = await this.rows<Row>("SELECT t.id FROM comment_threads t LEFT JOIN comments c ON c.id = t.parent WHERE t.parent <> '' AND c.id IS NULL");
    for (const r of loose) await this.run('DELETE FROM comments WHERE id = ?', [String(r.id)]);
    await this.run('DELETE FROM comment_languages WHERE id NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_threads WHERE id NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_votes WHERE comment NOT IN (SELECT id FROM comments)');
    await this.run('DELETE FROM comment_reports WHERE comment NOT IN (SELECT id FROM comments)');
    await this.run("DELETE FROM reactions WHERE target NOT LIKE '%/%' AND target NOT IN (SELECT id FROM comments)");
    await this.run("UPDATE conversations SET answer = '' WHERE answer <> '' AND answer NOT IN (SELECT id FROM comments)");
  }

  /** Erases every comment one address sent. Returns how many were erased. */
  async deleteCommentsFrom(email: string): Promise<number> {
    const found = (await this.comments(email)).length;
    await this.run('DELETE FROM comments WHERE LOWER(email) = ?', [email.trim().toLowerCase()]);
    await this.forgetLooseComments();
    return found;
  }

  /**
   * Keeps a comment that was already shown on another site (ADR 0057 d3): approved, at the time it
   * was written, and without the address it was sent from, which a content export never holds.
   */
  async keepShownComment(input: { type: string; entry: string; name: string; body: string; at: string; language?: string; parent?: string }): Promise<string> {
    const at = new Date(input.at);
    const id = crypto.randomUUID();
    await this.run('INSERT INTO comments (id, type, entry, name, email, body, consent, at, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      str(input.type, 60),
      str(input.entry, 200),
      str(input.name, 120).trim(),
      '',
      str(input.body, 3000).trim(),
      '',
      (Number.isNaN(at.getTime()) ? new Date() : at).toISOString(),
      1,
    ]);
    if (input.language) await this.run('INSERT INTO comment_languages (id, language) VALUES (?, ?)', [id, str(input.language, 20)]);
    if (input.parent) await this.run('INSERT INTO comment_threads (id, parent, visitor) VALUES (?, ?, ?)', [id, str(input.parent, 40), '']);
    return id;
  }

  /**
   * Every page, section or entry as it is kept: its draft and what is published, as stored
   * (ADR 0057 d1). What a content export writes, before it is cleaned for the file.
   */
  async documents(table: 'pages' | 'sections' | 'entries'): Promise<{ type: string; slug: string; draft: unknown; published: unknown }[]> {
    const order = table === 'entries' ? 'type, slug' : 'position, slug';
    const rows = await this.rows<Row>(`SELECT ${table === 'entries' ? 'type, ' : ''}slug, draft, published FROM ${table} ORDER BY ${order}`);
    return rows.map((r) => ({ type: table === 'entries' ? String(r.type) : '', slug: String(r.slug), draft: JSON.parse(String(r.draft)), published: r.published === null || r.published === undefined ? null : JSON.parse(String(r.published)) }));
  }

  /** What the site shows: the approved comments of each entry, by `type/entry`, oldest first, without their addresses. */
  async shownComments(): Promise<Record<string, ShownComment[]>> {
    const rows = await this.rows<Row>(
      `SELECT c.id, c.type, c.entry, c.name, c.body, c.at, l.language, t.parent, t.visitor FROM comments c LEFT JOIN comment_languages l ON l.id = c.id LEFT JOIN comment_threads t ON t.id = c.id WHERE c.approved = 1 AND c.entry NOT LIKE '${TRASHED}%' ORDER BY c.at, c.id`,
    );
    // What visitors added to each (ADR 0120 d3, d6): counted here, never who.
    const votes = new Map((await this.rows<Row>('SELECT comment, COUNT(*) AS n FROM comment_votes GROUP BY comment')).map((r) => [String(r.comment), Number(r.n)]));
    const reactions = await this.reactionCounts();
    const badges = rows.some((r) => r.visitor && !isSiteWriter(String(r.visitor))) ? await this.conversationBadges() : null;
    // The pictures of the admin's people (ADR 0056 d2), drawn beside the site's replies they wrote (ADR 0149 d9).
    const faces = rows.some((r) => r.visitor && String(r.visitor).startsWith(`${SITE_WRITER}:`)) ? new Map((await this.users()).filter((u) => u.picture).map((u) => [u.id, u.picture as string])) : null;
    const out: Record<string, ShownComment[]> = {};
    const shown = new Set(rows.filter((r) => !r.parent).map((r) => String(r.id)));
    for (const r of rows) {
      // A reply is shown only under a comment that is shown (ADR 0120 d1).
      if (r.parent && !shown.has(String(r.parent))) continue;
      const id = String(r.id);
      const visitor = r.visitor ? String(r.visitor) : '';
      (out[commentKey(String(r.type), String(r.entry), r.language ? String(r.language) : '')] ??= []).push({
        id,
        name: String(r.name),
        body: String(r.body),
        at: String(r.at),
        ...(r.parent ? { parent: String(r.parent) } : {}),
        ...(isSiteWriter(visitor) ? { site: true as const, ...(faces?.get(visitor.slice(SITE_WRITER.length + 1)) ? { face: faces.get(visitor.slice(SITE_WRITER.length + 1)) } : {}) } : visitor ? { by: publicId(visitor) } : {}),
        ...(votes.get(id) ? { votes: votes.get(id) } : {}),
        ...(reactions.has(id) ? { reactions: reactions.get(id) } : {}),
        ...(badges && visitor && !isSiteWriter(visitor) ? badgesOf(badges, visitor, `${r.type}/${r.entry}`) : {}),
      });
    }
    return out;
  }

  /**
   * What the site already knows of the visitors who write (ADR 0120 d5): the
   * member levels they hold, by name; whether they are one of the site's
   * people (a moderator); and what they bought and paid for. No points.
   */
  async conversationBadges(): Promise<Badges> {
    const levels = new Map<string, string[]>();
    const moderators = new Set<string>();
    const bought = new Set<string>();
    // The accounts' and the shop's tables are there only once each was turned on.
    if (await this.hasTable('visitor_levels')) {
      const names = new Map(((await this.visitorSettings()) as { levels?: { id: string; name: string }[] } | null)?.levels?.map((l) => [l.id, l.name]) ?? []);
      for (const r of await this.rows<Row>('SELECT visitor_id, level FROM visitor_levels ORDER BY level')) {
        const name = names.get(String(r.level));
        if (name) levels.set(String(r.visitor_id), [...(levels.get(String(r.visitor_id)) ?? []), name]);
      }
      for (const r of await this.rows<Row>('SELECT v.id FROM visitors v JOIN users u ON LOWER(u.email) = LOWER(v.email)')) moderators.add(String(r.id));
    }
    if (await this.hasTable('shop_orders')) {
      for (const r of await this.rows<Row>("SELECT visitor_id, data FROM shop_orders WHERE visitor_id <> '' AND state IN ('paid', 'preparing', 'sent', 'completed')")) {
        try {
          for (const line of (JSON.parse(String(r.data)) as { lines?: { product?: unknown }[] }).lines ?? []) if (typeof line.product === 'string') bought.add(`${r.visitor_id} ${line.product}`);
        } catch {
          // An order that cannot be read gives no badge.
        }
      }
    }
    return { levels, moderators, bought };
  }

  // Conversations (ADR 0120): topics, questions, votes, reports, reactions, following and notices.

  /** Keeps what a visitor's topic is (ADR 0120 d2): who started it, and whether they asked a question (d3). */
  async startConversation(input: { type: string; slug: string; visitor: string; name: string; question?: boolean }, at = new Date()): Promise<void> {
    await this.run(this.dialect.upsert('conversations', ['type', 'slug', 'visitor', 'name', 'question', 'closed', 'pinned', 'answer', 'at'], ['type', 'slug'], ['visitor', 'name', 'question']), [
      input.type,
      input.slug,
      str(input.visitor, 64),
      str(input.name, 120),
      input.question ? 1 : 0,
      0,
      0,
      '',
      at.toISOString(),
    ]);
  }

  /** What is known of one entry's conversation, with the visitor who started it; null when nothing is. */
  async conversation(type: string, slug: string): Promise<(Conversation & { visitor?: string; started: string }) | null> {
    const r = await this.row<Row>('SELECT visitor, name, question, closed, pinned, answer, at FROM conversations WHERE type = ? AND slug = ?', [type, slug]);
    if (!r) return null;
    return {
      ...(r.visitor ? { visitor: String(r.visitor), by: String(r.name) } : {}),
      ...(Number(r.question) === 1 ? { question: true as const } : {}),
      ...(Number(r.closed) === 1 ? { closed: true as const } : {}),
      ...(Number(r.pinned) === 1 ? { pinned: true as const } : {}),
      ...(r.answer ? { answer: String(r.answer) } : {}),
      started: String(r.at),
    };
  }

  /** Every entry's conversation, by `type/slug`, as the site draws it: the visitor named only by their public profile's id. */
  async conversations(): Promise<Record<string, Conversation>> {
    const rows = await this.rows<Row>('SELECT type, slug, visitor, name, question, closed, pinned, answer FROM conversations');
    const reactions = await this.reactionCounts();
    const out: Record<string, Conversation> = {};
    for (const r of rows) {
      const key = `${r.type}/${r.slug}`;
      out[key] = {
        ...(r.visitor ? { visitor: publicId(String(r.visitor)), by: String(r.name) } : {}),
        ...(Number(r.question) === 1 ? { question: true as const } : {}),
        ...(Number(r.closed) === 1 ? { closed: true as const } : {}),
        ...(Number(r.pinned) === 1 ? { pinned: true as const } : {}),
        ...(r.answer ? { answer: String(r.answer) } : {}),
      };
    }
    // An entry the owner wrote has no row, but may have reactions all the same (d6).
    for (const [target, counts] of reactions) if (target.includes('/')) out[target] = { ...(out[target] ?? {}), reactions: counts };
    // And a summary a moderator approved (d7).
    for (const r of await this.rows<Row>("SELECT type, slug, language, shown FROM conversation_summaries WHERE shown <> ''")) {
      const key = `${r.type}/${r.slug}`;
      const one = (out[key] ??= {});
      one.summaries = { ...(one.summaries ?? {}), [String(r.language)]: String(r.shown) };
    }
    return out;
  }

  /** The summaries of long conversations (ADR 0120 d7): what is shown, what waits for a moderator, how many comments the last one read. */
  async conversationSummaries(): Promise<ConversationSummary[]> {
    return (await this.rows<Row>(`SELECT type, slug, language, shown, waiting, writer, count, at FROM conversation_summaries WHERE slug NOT LIKE '${TRASHED}%' ORDER BY at DESC`)).map((r) => ({
      type: String(r.type),
      slug: String(r.slug),
      language: String(r.language),
      shown: String(r.shown),
      waiting: String(r.waiting),
      by: String(r.writer),
      count: Number(r.count),
      at: String(r.at),
    }));
  }

  /** A new summary, written by an extension: it waits for a moderator, and what was shown stays until then. */
  async addSummary(type: string, slug: string, language: string, words: string, by: string, count: number, at = new Date()): Promise<void> {
    await this.run(this.dialect.insertNew('conversation_summaries', ['type', 'slug', 'language', 'shown', 'waiting', 'writer', 'count', 'at']), [str(type, 255), str(slug, 255), str(language, 20), '', '', '', 0, at.toISOString()]);
    await this.run('UPDATE conversation_summaries SET waiting = ?, writer = ?, count = ?, at = ? WHERE type = ? AND slug = ? AND language = ?', [str(words, 4000), str(by, 120), count, at.toISOString(), type, slug, language]);
  }

  /** A moderator shows the summary that waits (its words as they edited them), drops it, or takes the shown one away (d7). */
  async setSummary(type: string, slug: string, language: string, change: { show: string } | { drop: true } | { hide: true }): Promise<void> {
    if ('show' in change) {
      if (!change.show.trim()) throw new Error('a summary has some words');
      if ((await this.changed("UPDATE conversation_summaries SET shown = ?, waiting = '' WHERE type = ? AND slug = ? AND language = ?", [str(change.show.trim(), 4000), type, slug, language])) !== 1) throw new Error('no such summary');
      await this.touch();
    } else if ('drop' in change) await this.run("UPDATE conversation_summaries SET waiting = '' WHERE type = ? AND slug = ? AND language = ?", [type, slug, language]);
    else {
      await this.run("UPDATE conversation_summaries SET shown = '' WHERE type = ? AND slug = ? AND language = ?", [type, slug, language]);
      await this.touch();
    }
  }

  /** Closes, opens, pins or unpins an entry's conversation, or marks its answer ('' for none) (ADR 0120 d3, d9). */
  async setConversation(type: string, slug: string, change: { closed?: boolean; pinned?: boolean; answer?: string; by?: 'asker' | 'site' }): Promise<void> {
    if (!(await this.row('SELECT 1 AS found FROM entries WHERE type = ? AND slug = ?', [type, slug]))) throw new Error(`no entry "${slug}"`);
    if (!(await this.row('SELECT 1 AS found FROM conversations WHERE type = ? AND slug = ?', [type, slug]))) {
      await this.run('INSERT INTO conversations (type, slug, visitor, name, question, closed, pinned, answer, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [type, slug, '', '', 0, 0, 0, '', new Date().toISOString()]);
    }
    if (change.closed !== undefined) await this.run('UPDATE conversations SET closed = ? WHERE type = ? AND slug = ?', [change.closed ? 1 : 0, type, slug]);
    if (change.pinned !== undefined) await this.run('UPDATE conversations SET pinned = ? WHERE type = ? AND slug = ?', [change.pinned ? 1 : 0, type, slug]);
    if (change.answer !== undefined) {
      // The answer is a comment shown under this entry, or none.
      const answer = change.answer ? await this.comment(change.answer) : null;
      if (change.answer && (!answer || !answer.approved || answer.type !== type || answer.entry !== slug)) throw new Error('the answer is a comment shown under this entry');
      await this.run('UPDATE conversations SET answer = ? WHERE type = ? AND slug = ?', [answer ? answer.id : '', type, slug]);
      // A question answered is told (ADR 0124 d6): those who follow it hear of it; who marked it, the asker or the site, comes with it.
      if (answer) this.emit('comment.answered', { id: answer.id, type, entry: slug, name: answer.name, by: change.by ?? 'site' });
    }
  }

  /** Topics visitors started that wait for approval (ADR 0120 d2), the oldest first. */
  async waitingTopics(): Promise<{ type: string; slug: string; title: string; text: string; name: string; question: boolean; at: string }[]> {
    const rows = await this.rows<Row>("SELECT c.type, c.slug, c.name, c.question, c.at, e.draft FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor <> '' AND e.published IS NULL ORDER BY c.at, c.slug");
    return rows.map((r) => {
      const draft = JSON.parse(String(r.draft)) as { title?: unknown; blocks?: Block[] };
      return { type: String(r.type), slug: String(r.slug), title: String(draft.title ?? ''), text: blocksText(draft.blocks ?? []).trim(), name: String(r.name), question: Number(r.question) === 1, at: String(r.at) };
    });
  }

  /** How many posts of this visitor the owner let be shown: approved comments and published topics (ADR 0120 d1, d9). */
  async visitorApprovedCount(visitor: string): Promise<number> {
    const comments = Number((await this.row<Row>(`SELECT COUNT(*) AS n FROM comments c JOIN comment_threads t ON t.id = c.id WHERE t.visitor = ? AND c.approved = 1 AND c.entry NOT LIKE '${TRASHED}%'`, [visitor]))?.n ?? 0);
    const topics = Number((await this.row<Row>('SELECT COUNT(*) AS n FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor = ? AND e.published IS NOT NULL', [visitor]))?.n ?? 0);
    return comments + topics;
  }

  /** A vote for a reply, by a visitor signed in, or taken back when they voted already (ADR 0120 d3). True when it is now given. */
  async toggleVote(comment: string, visitor: string): Promise<boolean> {
    if ((await this.changed('DELETE FROM comment_votes WHERE comment = ? AND visitor = ?', [comment, visitor])) > 0) return false;
    await this.run(this.dialect.insertNew('comment_votes', ['comment', 'visitor']), [comment, str(visitor, 64)]);
    return true;
  }

  /** A reaction on a comment (by its id) or an entry (`type/slug`), given or taken back (ADR 0120 d6). True when it is now given. */
  async toggleReaction(target: string, visitor: string, reaction: string): Promise<boolean> {
    if ((await this.changed('DELETE FROM reactions WHERE target = ? AND visitor = ? AND reaction = ?', [target, visitor, reaction])) > 0) return false;
    await this.run(this.dialect.insertNew('reactions', ['target', 'visitor', 'reaction']), [str(target, 255), str(visitor, 64), str(reaction, 20)]);
    return true;
  }

  /** Each target's reactions, counted. */
  private async reactionCounts(): Promise<Map<string, Record<string, number>>> {
    const out = new Map<string, Record<string, number>>();
    for (const r of await this.rows<Row>('SELECT target, reaction, COUNT(*) AS n FROM reactions GROUP BY target, reaction')) {
      const counts = out.get(String(r.target)) ?? {};
      counts[String(r.reaction)] = Number(r.n);
      out.set(String(r.target), counts);
    }
    return out;
  }

  /** A post reported by a visitor (ADR 0120 d9): once by each, with their reason. */
  async reportComment(comment: string, reporter: string, reason: string, at = new Date()): Promise<void> {
    await this.run(this.dialect.insertNew('comment_reports', ['comment', 'reporter', 'reason', 'at']), [comment, str(reporter, 64), str(reason, 300).trim(), at.toISOString()]);
  }

  /** What was reported, by comment: how many times, and the reasons given. */
  async reports(): Promise<Record<string, { count: number; reasons: string[] }>> {
    const out: Record<string, { count: number; reasons: string[] }> = {};
    for (const r of await this.rows<Row>('SELECT comment, reason FROM comment_reports ORDER BY at')) {
      const one = (out[String(r.comment)] ??= { count: 0, reasons: [] });
      one.count++;
      if (r.reason && one.reasons.length < 5) one.reasons.push(String(r.reason));
    }
    return out;
  }

  /** The moderator has seen what was reported of a comment and kept it. */
  async clearReports(comment: string): Promise<void> {
    await this.run('DELETE FROM comment_reports WHERE comment = ?', [comment]);
  }

  /** Hides a comment from the site without deleting it (ADR 0120 d9): approving it shows it again. */
  async hideComment(id: string): Promise<void> {
    await this.run('UPDATE comments SET approved = 2 WHERE id = ?', [id]);
    await this.run('DELETE FROM comment_reports WHERE comment = ?', [id]);
  }

  /** What a visitor follows (ADR 0120 d5): `entry:<type>/<slug>`, `category:<type>/<category>` or `community`. */
  async follows(visitor: string): Promise<string[]> {
    return (await this.rows<Row>('SELECT what FROM follows WHERE visitor = ? ORDER BY what', [visitor])).map((r) => String(r.what));
  }

  /** Follows something, or stops. */
  async setFollow(visitor: string, what: string, on: boolean): Promise<void> {
    if (!on) await this.run('DELETE FROM follows WHERE visitor = ? AND what = ?', [visitor, what]);
    else await this.run(this.dialect.insertNew('follows', ['visitor', 'what']), [str(visitor, 64), str(what, 255)]);
  }

  /** Who follows any of these. */
  async followers(whats: string[]): Promise<string[]> {
    if (!whats.length) return [];
    const rows = await this.rows<Row>(`SELECT DISTINCT visitor FROM follows WHERE what IN (${whats.map(() => '?').join(', ')})`, whats);
    return rows.map((r) => String(r.visitor));
  }

  /** Tells a visitor of something new where they follow (ADR 0120 d5): in the site at once, by e-mail as they chose. */
  async addNotice(visitor: string, notice: { what: string; title: string; href: string }, at = new Date()): Promise<void> {
    await this.run('INSERT INTO notices (id, visitor, what, title, href, at, seen, mailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [crypto.randomUUID(), str(visitor, 64), str(notice.what, 255), str(notice.title, 300), str(notice.href, 500), at.toISOString(), 0, 0]);
    // A visitor keeps their last hundred.
    const old = await this.rows<Row>('SELECT id FROM notices WHERE visitor = ? ORDER BY at DESC, id LIMIT 1000 OFFSET 100', [visitor]);
    for (const r of old) await this.run('DELETE FROM notices WHERE id = ?', [String(r.id)]);
  }

  /** A visitor's notices, newest first. */
  async notices(visitor: string): Promise<{ id: string; what: string; title: string; href: string; at: string; seen: boolean; mailed: boolean }[]> {
    return (await this.rows<Row>('SELECT id, what, title, href, at, seen, mailed FROM notices WHERE visitor = ? ORDER BY at DESC, id', [visitor])).map((r) => ({
      id: String(r.id),
      what: String(r.what),
      title: String(r.title),
      href: String(r.href),
      at: String(r.at),
      seen: Number(r.seen) === 1,
      mailed: Number(r.mailed) === 1,
    }));
  }

  /** How many notices a visitor has not seen: the count in the header. */
  async unseenNotices(visitor: string): Promise<number> {
    return Number((await this.row<Row>('SELECT COUNT(*) AS n FROM notices WHERE visitor = ? AND seen = 0', [visitor]))?.n ?? 0);
  }

  /** The visitor saw them all, in My account. */
  async seeNotices(visitor: string): Promise<void> {
    await this.run('UPDATE notices SET seen = 1 WHERE visitor = ?', [visitor]);
  }

  /** Marks notices as sent by e-mail. */
  async mailedNotices(ids: string[]): Promise<void> {
    for (const id of ids) await this.run('UPDATE notices SET mailed = 1 WHERE id = ?', [id]);
  }

  /** How a visitor is told by e-mail: at once, a daily or weekly digest, or not; and when a digest last went. */
  async noticeMail(visitor: string): Promise<{ mail: NoticeMail; sentAt: string }> {
    const r = await this.row<Row>('SELECT mail, sent_at FROM notice_settings WHERE visitor = ?', [visitor]);
    return { mail: NOTICE_MAILS.includes(r?.mail as NoticeMail) ? (r?.mail as NoticeMail) : 'now', sentAt: r ? String(r.sent_at) : '' };
  }

  async setNoticeMail(visitor: string, mail: NoticeMail, sentAt?: string): Promise<void> {
    const now = await this.noticeMail(visitor);
    await this.run(this.dialect.upsert('notice_settings', ['visitor', 'mail', 'sent_at'], ['visitor'], ['mail', 'sent_at']), [str(visitor, 64), mail, sentAt ?? now.sentAt]);
  }

  /** The visitors who chose a digest, with when it last went. */
  async digestReaders(): Promise<{ visitor: string; mail: NoticeMail; sentAt: string }[]> {
    return (await this.rows<Row>("SELECT visitor, mail, sent_at FROM notice_settings WHERE mail IN ('daily', 'weekly')")).map((r) => ({ visitor: String(r.visitor), mail: r.mail as NoticeMail, sentAt: String(r.sent_at) }));
  }

  /** The visitor behind a public profile's id, among those who wrote something; null when none is. */
  async visitorOf(id: string): Promise<string | null> {
    const rows = await this.rows<Row>("SELECT DISTINCT visitor FROM comment_threads WHERE visitor <> '' UNION SELECT DISTINCT visitor FROM conversations WHERE visitor <> ''");
    return rows.map((r) => String(r.visitor)).find((v) => !isSiteWriter(v) && publicId(v) === id) ?? null;
  }

  /** A visitor's picture (ADR 0130): the small square WebP kept beside their account, or null. */
  async visitorPicture(visitor: string): Promise<{ bytes: Uint8Array; at: string } | null> {
    if (!visitor || !(await this.hasTable('visitor_pictures'))) return null;
    const row = await this.row<{ bytes: Uint8Array; updated_at: string }>('SELECT bytes, updated_at FROM visitor_pictures WHERE visitor_id = ?', [str(visitor, 64)]);
    return row ? { bytes: new Uint8Array(row.bytes), at: String(row.updated_at) } : null;
  }

  /** The picture behind a public profile's id (ADR 0130), or null when that visitor gave none. */
  async pictureOf(id: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{16}$/.test(id) || !(await this.hasTable('visitor_pictures'))) return null;
    const visitor = (await this.rows<Row>('SELECT visitor_id FROM visitor_pictures')).map((r) => String(r.visitor_id)).find((v) => publicId(v) === id);
    return visitor ? ((await this.visitorPicture(visitor))?.bytes ?? null) : null;
  }

  /** Keeps a visitor's picture, already made small and square (ADR 0130); null takes it away. The accounts' tables must exist. */
  async setVisitorPicture(visitor: string, bytes: Uint8Array | null): Promise<void> {
    if (!(await this.hasTable('visitor_pictures'))) return;
    if (!bytes) {
      await this.run('DELETE FROM visitor_pictures WHERE visitor_id = ?', [str(visitor, 64)]);
      return;
    }
    await this.run(this.dialect.upsert('visitor_pictures', ['visitor_id', 'bytes', 'updated_at'], ['visitor_id'], ['bytes', 'updated_at']), [str(visitor, 64), bytes, new Date().toISOString()]);
  }

  /** The visitors who gave a picture (ADR 0130), for the admin's list of accounts. */
  async visitorsWithPictures(): Promise<Set<string>> {
    if (!(await this.hasTable('visitor_pictures'))) return new Set();
    return new Set((await this.rows<Row>('SELECT visitor_id FROM visitor_pictures')).map((r) => String(r.visitor_id)));
  }

  /** What a visitor wrote that is shown (ADR 0120 d5): their topics and comments, newest first, for their profile. */
  async visitorPosts(visitor: string): Promise<{ topics: { type: string; slug: string }[]; comments: { id: string; type: string; entry: string; body: string; at: string; language?: string }[] }> {
    const topics = (await this.rows<Row>('SELECT c.type, c.slug FROM conversations c JOIN entries e ON e.type = c.type AND e.slug = c.slug WHERE c.visitor = ? AND e.published IS NOT NULL ORDER BY c.at DESC', [visitor])).map((r) => ({ type: String(r.type), slug: String(r.slug) }));
    const comments = (await this.comments()).filter((c) => c.visitor === visitor && c.approved).map((c) => ({ id: c.id, type: c.type, entry: c.entry, body: c.body, at: c.at, ...(c.language ? { language: c.language } : {}) }));
    return { topics, comments };
  }

  /** Everything a visitor did in conversations, for "download my data" (ADR 0120 d9, ADR 0064 d6). */
  async visitorConversations(visitor: string): Promise<Record<string, unknown>> {
    return {
      comments: (await this.comments(undefined, true)).filter((c) => c.visitor === visitor).map(({ email: _e, consent: _c, visitor: _v, ...kept }) => kept),
      topics: (await this.rows<Row>('SELECT type, slug, question, at FROM conversations WHERE visitor = ?', [visitor])).map((r) => ({ type: String(r.type), slug: String(r.slug), question: Number(r.question) === 1, at: String(r.at) })),
      votes: (await this.rows<Row>('SELECT comment FROM comment_votes WHERE visitor = ?', [visitor])).map((r) => String(r.comment)),
      reactions: (await this.rows<Row>('SELECT target, reaction FROM reactions WHERE visitor = ?', [visitor])).map((r) => ({ on: String(r.target), reaction: String(r.reaction) })),
      follows: await this.follows(visitor),
      notices: (await this.notices(visitor)).map(({ title, href, at }) => ({ title, href, at })),
      mail: (await this.noticeMail(visitor)).mail,
    };
  }

  /** Erases everything a visitor did in conversations, with their account (ADR 0120 d9): what they wrote, voted, followed. */
  async forgetVisitorConversations(visitor: string): Promise<void> {
    const topics = await this.rows<Row>('SELECT type, slug FROM conversations WHERE visitor = ?', [visitor]);
    // A topic of theirs in the trash goes for good too (ADR 0155 d4).
    for (const r of topics) {
      const slug = String(r.slug);
      if (slug.startsWith(TRASHED)) await this.deleteForGood(slug.slice(TRASHED.length));
      else await this.deleteEntry(String(r.type), slug);
    }
    for (const r of await this.rows<Row>('SELECT id FROM comment_threads WHERE visitor = ?', [visitor])) await this.run('DELETE FROM comments WHERE id = ?', [String(r.id)]);
    await this.forgetLooseComments();
    for (const table of ['comment_votes', 'reactions', 'follows', 'notices', 'notice_settings']) await this.run(`DELETE FROM ${table} WHERE visitor = ?`, [visitor]);
    await this.run('DELETE FROM comment_reports WHERE reporter = ?', [visitor]);
  }

  /** Runs a query as it is written, for a test that needs to put a row in a state the store never would. */
  // Accounts (ADR 0022).

  async users(): Promise<User[]> {
    const rows = await this.rows<Row>(
      'SELECT u.id, u.email, u.name, u.role, u.password, u.created_at, b.bio, p.src, ub.shown, tf.id AS tf, (SELECT COUNT(*) FROM passkeys pk WHERE pk.user_id = u.id) AS pk FROM users u LEFT JOIN user_bios b ON b.id = u.id LEFT JOIN user_pictures p ON p.id = u.id LEFT JOIN user_bar ub ON ub.id = u.id LEFT JOIN two_factor tf ON tf.id = u.id ORDER BY u.created_at, u.email',
    );
    return rows.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: cleanRole(r.role),
      active: String(r.password) !== '',
      createdAt: String(r.created_at),
      bio: r.bio ? String(r.bio) : '',
      picture: r.src ? String(r.src) : '',
      bar: r.shown === null || r.shown === undefined || Number(r.shown) !== 0,
      twoFactor: r.tf !== null && r.tf !== undefined,
      passkeys: Number(r.pk ?? 0),
    }));
  }

  async user(id: string): Promise<User | null> {
    return (await this.users()).find((u) => u.id === id) ?? null;
  }

  /** Someone new. Without a password they are invited, and choose one through their link. */
  async addUser(input: { email: string; name?: string; role: Role; password?: string }): Promise<User> {
    const email = cleanEmail(input.email);
    if (!email) throw new Error('that is not an email address');
    if ((await this.users()).some((u) => u.email === email)) throw new Error('someone with this address already has an account');
    const id = crypto.randomUUID();
    const password = input.password === undefined ? '' : await this.hashPassword(input.password);
    await this.run('INSERT INTO users (id, email, name, role, password, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      email,
      str(input.name ?? '', 120).trim(),
      cleanRole(input.role),
      password,
      new Date().toISOString(),
    ]);
    return (await this.user(id)) as User;
  }

  private async hashPassword(password: string): Promise<string> {
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    return Bun.password.hash(password, { algorithm: 'argon2id' });
  }

  /** Sets someone's password and name, and signs them out everywhere else. */
  async setPassword(id: string, password: string, name?: string): Promise<void> {
    const hash = await this.hashPassword(password);
    if (name !== undefined) await this.run('UPDATE users SET password = ?, name = ? WHERE id = ?', [hash, str(name, 120).trim(), id]);
    else await this.run('UPDATE users SET password = ? WHERE id = ?', [hash, id]);
    await this.run('DELETE FROM sessions WHERE user_id = ?', [id]);
  }

  /** The person this address and password belong to, or null. It takes as long either way. */
  async checkPassword(email: string, password: string): Promise<User | null> {
    const row = await this.row<Row>('SELECT id, password FROM users WHERE email = ?', [email.trim().toLowerCase()]);
    const hash = row && String(row.password) ? String(row.password) : await (decoy ??= Bun.password.hash(newSecret(), { algorithm: 'argon2id' }));
    const right = password.length <= PASSWORD_MAX && (await Bun.password.verify(password, hash));
    return right && row && String(row.password) ? this.user(String(row.id)) : null;
  }

  /** Changes what someone may do. The site always keeps an owner. */
  async setRole(id: string, role: Role): Promise<void> {
    const users = await this.users();
    if (role !== 'owner' && users.filter((u) => u.role === 'owner' && u.active && u.id !== id).length === 0) throw new Error('the site needs an owner');
    await this.run('UPDATE users SET role = ? WHERE id = ?', [cleanRole(role), id]);
  }

  /** Someone's name and the few words about them (ADR 0055 d3), set by themselves. */
  async setProfile(id: string, name: unknown, bio: unknown, picture?: unknown, bar?: unknown): Promise<User> {
    if (!(await this.user(id))) throw new Error('nobody has that account');
    const before = authorSlugs(await this.users());
    await this.run('UPDATE users SET name = ? WHERE id = ?', [str(name, 120).trim(), id]);
    await this.run(this.dialect.upsert('user_bios', ['id', 'bio'], ['id'], ['bio']), [id, str(bio, BIO_MAX).trim()]);
    // A picture is one of the library's images (ADR 0056 d2); left out, it stays as it was.
    if (picture !== undefined) {
      const name = typeof picture === 'string' ? mediaNameOf(picture) : '';
      if (picture && !(name && mediaKindOf(name) === 'image')) throw new Error('a picture of someone is an image from the media library');
      if (name) await this.run(this.dialect.upsert('user_pictures', ['id', 'src'], ['id'], ['src']), [id, mediaPath(name)]);
      else await this.run('DELETE FROM user_pictures WHERE id = ?', [id]);
    }
    // The admin bar over the site (ADR 0075): left out, it stays as it was.
    if (typeof bar === 'boolean') await this.run(this.dialect.upsert('user_bar', ['id', 'shown'], ['id'], ['shown']), [id, bar ? 1 : 0]);
    await this.keepAuthorAddresses(before);
    // Shown on every post of theirs at once, without publishing them again (ADR 0055 d3).
    await this.touch();
    return (await this.user(id)) as User;
  }

  /**
   * A person whose name changed keeps their old pages' addresses (ADR 0056 d1):
   * each leads to the new one, as a redirect the owner sees with the others.
   */
  private async keepAuthorAddresses(before: Map<string, string>): Promise<void> {
    const after = authorSlugs(await this.users());
    const moved = [...before].flatMap(([id, old]): [string, string][] => {
      const now = after.get(id);
      return now && now !== old ? [[old, now]] : [];
    });
    if (!moved.length) return;
    const site = await this.site();
    const prefixes = ['', ...site.languages.map((language) => `/${prefixOf(language)}`)];
    const dated = [site.language, ...site.languages].flatMap((language) => contentTypes(site).filter((t) => t.dated).map((t) => typeIn(site, t, language)));
    const found: Redirect[] = moved.flatMap(([old, now]) => [
      ...prefixes.map((prefix) => ({ from: authorPath(prefix, old), to: authorPath(prefix, now) })),
      ...dated.map((t) => ({ from: typeAuthorPath(t, old), to: typeAuthorPath(t, now) })),
    ]);
    // An address someone has now is theirs again, not a way to somewhere else.
    const current = new Set([...after.values()]);
    const stale = (r: Redirect): boolean => found.some((f) => f.from === r.from) || [...current].some((slug) => prefixes.some((p) => r.from === authorPath(p, slug)) || dated.some((t) => r.from === typeAuthorPath(t, slug)));
    await this.setRedirects([...(await this.redirects()).filter((r) => !stale(r)), ...found]);
  }

  /**
   * Removes someone, with their sessions and links. The last owner stays.
   * What they wrote passes to `heir` (ADR 0055 d5): nothing is unpublished.
   */
  async removeUser(id: string, heir = ''): Promise<void> {
    const users = await this.users();
    if (users.find((u) => u.id === id)?.role === 'owner' && users.filter((u) => u.role === 'owner' && u.active && u.id !== id).length === 0) throw new Error('the site needs an owner');
    if (heir === id || (heir && !users.some((u) => u.id === heir))) throw new Error('give what they wrote to someone who stays');
    if (heir) await this.run('UPDATE entry_authors SET user_id = ? WHERE user_id = ?', [heir, id]);
    else await this.run('DELETE FROM entry_authors WHERE user_id = ?', [id]);
    // What they proposed stays, with nobody's name (ADR 0166).
    await this.run("UPDATE proposals SET user_id = '' WHERE user_id = ?", [id]);
    // Their notes stay, under the name they had (ADR 0160 d2); nothing waits for someone who left.
    const gone = users.find((u) => u.id === id);
    if (gone?.name) await this.run('UPDATE notes SET name = ? WHERE user_id = ?', [gone.name, id]);
    await this.run("UPDATE notes SET user_id = '' WHERE user_id = ?", [id]);
    await this.run("UPDATE notes SET for_id = '' WHERE for_id = ?", [id]);
    await this.run('DELETE FROM user_bios WHERE id = ?', [id]);
    await this.run('DELETE FROM user_pictures WHERE id = ?', [id]);
    await this.run('DELETE FROM user_bar WHERE id = ?', [id]);
    await this.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    await this.run('DELETE FROM links WHERE user_id = ?', [id]);
    await this.run('DELETE FROM api_key_paused WHERE id IN (SELECT id FROM api_keys WHERE user_id = ?)', [id]);
    await this.run('DELETE FROM api_key_ends WHERE id IN (SELECT id FROM api_keys WHERE user_id = ?)', [id]);
    await this.run('DELETE FROM api_keys WHERE user_id = ?', [id]);
    await this.run('DELETE FROM known_browsers WHERE user_id = ?', [id]);
    await this.deleteTwoFactor(id);
    await this.run('DELETE FROM passkeys WHERE user_id = ?', [id]);
    await this.run('DELETE FROM session_info WHERE user_id = ?', [id]);
    await this.run('DELETE FROM users WHERE id = ?', [id]);
    await this.touch();
  }

  /**
   * A new session: the secret goes in the person's cookie, its hash stays here.
   * With it, what the person's list of sessions shows (ADR 0106 d3): how it
   * was started, the browser and the address it came from.
   */
  async startSession(userId: string, now = new Date(), about: SessionAbout = {}): Promise<string> {
    const secret = newSecret();
    const at = now.toISOString();
    await this.run('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', [hashOf(secret), userId, new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString()]);
    await this.run('INSERT INTO session_info (id, user_id, how, agent, address, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [hashOf(secret), userId, (about.how ?? '').slice(0, 40), (about.agent ?? '').slice(0, 255), (about.address ?? '').slice(0, 64), at, at]);
    return secret;
  }

  /** Someone's sessions that have not run out, newest first (ADR 0106 d3). The id is the secret's hash: it signs nobody in. */
  async sessions(userId: string, now = new Date()): Promise<SessionListed[]> {
    await this.run('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', [userId, now.toISOString()]);
    await this.run('DELETE FROM session_info WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ?)', [userId, userId]);
    const rows = await this.rows<Row>('SELECT s.id, s.expires_at, i.how, i.agent, i.address, i.created_at, i.seen_at FROM sessions s LEFT JOIN session_info i ON i.id = s.id WHERE s.user_id = ?', [userId]);
    return rows
      .map((r) => ({ id: String(r.id), how: r.how ? String(r.how) : '', agent: r.agent ? String(r.agent) : '', address: r.address ? String(r.address) : '', createdAt: r.created_at ? String(r.created_at) : '', seenAt: r.seen_at ? String(r.seen_at) : '', expiresAt: String(r.expires_at) }))
      .sort((a, b) => b.seenAt.localeCompare(a.seenAt) || b.createdAt.localeCompare(a.createdAt));
  }

  /** The hash a session is listed by, for telling which one is the request's own. */
  sessionId(secret: string): string {
    return secret ? hashOf(secret) : '';
  }

  /** Notes that a session was used now; written at most once a minute. */
  async sessionSeen(secret: string, now = new Date()): Promise<void> {
    if (!secret) return;
    await this.run('UPDATE session_info SET seen_at = ? WHERE id = ? AND seen_at < ?', [now.toISOString(), hashOf(secret), new Date(now.getTime() - 60_000).toISOString()]);
  }

  /** Ends one of someone's sessions by its listed id: whether it was theirs. */
  async endSessionById(userId: string, id: string): Promise<boolean> {
    await this.run('DELETE FROM session_info WHERE id = ? AND user_id = ?', [id, userId]);
    return (await this.changed('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, userId])) === 1;
  }

  /** Ends every session of someone's (ADR 0106 d3, the owner's "sign out everywhere"): how many there were. */
  async endAllSessions(userId: string): Promise<number> {
    await this.run('DELETE FROM session_info WHERE user_id = ?', [userId]);
    return this.changed('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }

  /** Who a session's secret signs in, while it has not run out. */
  async sessionUser(secret: string, now = new Date()): Promise<User | null> {
    if (!secret) return null;
    const row = await this.row<Row>('SELECT user_id, expires_at FROM sessions WHERE id = ?', [hashOf(secret)]);
    if (!row) return null;
    if (String(row.expires_at) <= now.toISOString()) {
      await this.endSession(secret);
      return null;
    }
    const user = await this.user(String(row.user_id));
    return user?.active ? user : null;
  }

  async endSession(secret: string): Promise<void> {
    await this.run('DELETE FROM sessions WHERE id = ?', [hashOf(secret)]);
    await this.run('DELETE FROM session_info WHERE id = ?', [hashOf(secret)]);
  }

  /** Ends someone's sessions but the one whose secret is given: how many ended. */
  async endOtherSessions(userId: string, keep: string): Promise<number> {
    await this.run('DELETE FROM session_info WHERE user_id = ? AND id <> ?', [userId, hashOf(keep)]);
    return this.changed('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, hashOf(keep)]);
  }

  // Passkeys (ADR 0106 d1): a credential's id, its public key and the count its authenticator keeps. Nothing secret.

  async addPasskey(userId: string, key: { id: string; name: string; publicKey: string; alg: number; signCount: number; transports: string[] }, now = new Date()): Promise<void> {
    if (await this.row('SELECT id FROM passkeys WHERE id = ?', [key.id])) throw new Error('this passkey is already kept here');
    if ((await this.rows('SELECT id FROM passkeys WHERE user_id = ?', [userId])).length >= PASSKEYS_MAX) throw new Error(`a person has at most ${PASSKEYS_MAX} passkeys; remove one first`);
    const name = key.name.trim().slice(0, 80) || 'Passkey';
    await this.run('INSERT INTO passkeys (id, user_id, name, public_key, alg, sign_count, transports, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [key.id, userId, name, key.publicKey, key.alg, key.signCount, key.transports.join(' ').slice(0, 255), now.toISOString(), null]);
  }

  /** Someone's passkeys, or the one with a credential id, whoever's it is. */
  async passkeys(userId: string): Promise<Passkey[]> {
    return (await this.rows<Row>('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at', [userId])).map(passkeyOf);
  }

  async passkey(id: string): Promise<Passkey | null> {
    const row = await this.row<Row>('SELECT * FROM passkeys WHERE id = ?', [id]);
    return row ? passkeyOf(row) : null;
  }

  /** After a right signature: the authenticator's new count, and when. */
  async passkeyUsed(id: string, signCount: number, now = new Date()): Promise<void> {
    await this.run('UPDATE passkeys SET sign_count = ?, used_at = ? WHERE id = ?', [signCount, now.toISOString(), id]);
  }

  async removePasskey(userId: string, id: string): Promise<boolean> {
    return (await this.changed('DELETE FROM passkeys WHERE id = ? AND user_id = ?', [id, userId])) === 1;
  }

  /** When each person was last seen in the admin (ADR 0133 d2.3): a session's last use or a line of the activity log, whichever is later. */
  async lastSeen(): Promise<Map<string, string>> {
    const seen = new Map<string, string>();
    const later = (id: string, at: unknown): void => {
      const when = at ? String(at) : '';
      if (when && when > (seen.get(id) ?? '')) seen.set(id, when);
    };
    for (const r of await this.rows<Row>('SELECT user_id, MAX(seen_at) AS at FROM session_info GROUP BY user_id')) later(String(r.user_id), r.at);
    for (const r of await this.rows<Row>('SELECT user_id, MAX(at) AS at FROM activity GROUP BY user_id')) later(String(r.user_id), r.at);
    return seen;
  }

  /** What the security checks found last (ADR 0133 d3), for health and the admin's dot; null before they first ran. */
  async securityState(): Promise<{ at: string; needs: number; looks: number; signature: string; seen: string } | null> {
    const kept = await this.getMeta(SECURITY_STATE);
    if (!isObject(kept)) return null;
    return { at: String(kept.at ?? ''), needs: Number(kept.needs ?? 0) || 0, looks: Number(kept.looks ?? 0) || 0, signature: String(kept.signature ?? ''), seen: String(kept.seen ?? '') };
  }

  /** Keeps what the checks found; `seen` is kept unless the owner just looked. */
  async setSecurityState(state: { at: string; needs: number; looks: number; signature: string }, looked = false): Promise<void> {
    const before = await this.securityState();
    await this.setMeta(SECURITY_STATE, { ...state, seen: looked ? state.signature : (before?.seen ?? '') });
  }

  /** Whether everyone who signs in to the admin must have a second factor (ADR 0106 d4). */
  async secondFactorRequired(): Promise<boolean> {
    return (await this.getMeta(REQUIRE_SECOND_FACTOR)) === true;
  }

  async setSecondFactorRequired(on: boolean): Promise<void> {
    await this.setMeta(REQUIRE_SECOND_FACTOR, on);
  }

  // Browsers that signed someone in (ADR 0108 d1): only the hash of each one's secret, by person.

  /**
   * Whether a browser signed this person in before, remembering it now if not.
   * `first` is true when the person had no browser remembered at all: the
   * first is learned without telling them.
   */
  async knownBrowser(userId: string, secret: string, now = new Date()): Promise<{ known: boolean; first: boolean }> {
    const hash = hashOf(secret);
    const at = now.toISOString();
    if ((await this.changed('UPDATE known_browsers SET seen_at = ? WHERE user_id = ? AND hash = ?', [at, userId, hash])) === 1) return { known: true, first: false };
    const kept = await this.rows<Row>('SELECT hash FROM known_browsers WHERE user_id = ? ORDER BY seen_at', [userId]);
    for (const old of kept.slice(0, Math.max(0, kept.length - KNOWN_BROWSERS_MAX + 1))) await this.run('DELETE FROM known_browsers WHERE user_id = ? AND hash = ?', [userId, String(old.hash)]);
    await this.run('INSERT INTO known_browsers (user_id, hash, seen_at) VALUES (?, ?, ?)', [userId, hash, at]);
    return { known: false, first: kept.length === 0 };
  }

  // The activity log (ADR 0106 d2): who did what, when. Kept ACTIVITY_DAYS days.

  async addActivity(entry: Omit<ActivityEntry, 'id' | 'at'>, now = new Date()): Promise<void> {
    const at = now.toISOString();
    await this.run('INSERT INTO activity (id, at, user_id, who, action, target, via, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      // Ordered by the key: the time, then a count that grows within this process, for lines of the same millisecond.
      `${at}-${String(activitySeq++ % 1e9).padStart(9, '0')}-${newSecret().slice(0, 6)}`,
      at,
      entry.userId.slice(0, 40),
      entry.who.slice(0, 255),
      entry.action.slice(0, 64),
      entry.target.slice(0, 255),
      entry.via.slice(0, 255),
      entry.address.slice(0, 64),
    ]);
    // Older entries go now and then, not on every write.
    if (Math.random() < 0.02) await this.run('DELETE FROM activity WHERE id < ?', [new Date(now.getTime() - ACTIVITY_DAYS * 86_400_000).toISOString()]);
  }

  /** The newest entries first, a page at a time: before an entry's id, for one person or for everyone, or written with one key. */
  async activity(options: { userId?: string; before?: string; limit?: number; via?: string } = {}): Promise<ActivityEntry[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (options.userId) (where.push('user_id = ?'), params.push(options.userId));
    // The lines one key wrote (ADR 0108 d2, d3): by its name, which each of a person's keys has of its own.
    if (options.via) (where.push('via = ?'), params.push(options.via));
    if (options.before) (where.push('id < ?'), params.push(options.before));
    const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
    const rows = await this.rows<Row>(`SELECT * FROM activity${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit}`, params);
    return rows.map((r) => ({ id: String(r.id), at: String(r.at), userId: String(r.user_id), who: String(r.who), action: String(r.action), target: String(r.target), via: String(r.via), address: String(r.address) }));
  }

  // Two-factor sign-in (ADR 0105): the app's secret, sealed, the last step used, and what is kept of the backup codes.

  /** A key drawn from the site's key for what signs people in (HKDF-SHA-256), one for each use. */
  private async authKey(use: 'totp' | 'backup'): Promise<Buffer> {
    return drawnKey((await this.siteKey()).key, use);
  }

  /** The site's key and the keys that sealed before it, settled once in each process (`settleSiteKey`). */
  private siteKey(): Promise<{ key: Buffer; earlier: Buffer[] }> {
    this.keyReady ??= this.settleSiteKey().catch((error: unknown) => {
      this.keyReady = null;
      throw error;
    });
    return this.keyReady;
  }

  /**
   * The key kept in the database (until 2026-12-20, and still on a Worker
   * given no key), or null; `make` makes it there when it is not. Of two
   * processes that make it at once, the first one written is kept.
   */
  private async keyInDatabase(make: boolean): Promise<Buffer | null> {
    let kept = await this.getMeta(AUTH_KEY);
    if ((typeof kept !== 'string' || kept.length < 43) && make) {
      const made = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
      await this.run(this.dialect.insertNew('meta', [this.dialect.key, 'value']), [AUTH_KEY, JSON.stringify(made)]);
      kept = await this.getMeta(AUTH_KEY);
    }
    return typeof kept === 'string' && kept.length >= 43 ? Buffer.from(kept, 'base64url') : null;
  }

  /**
   * Settles the site's key (ADR 0106, amended 2026-12-20). The key is the one
   * kept outside the database. Every secret sealed with a key from before
   * (the one in the database, or the file's when `UHLAKA_AUTH_KEY` takes its
   * place) is sealed again with it, and that key is kept among the earlier
   * ones, sealed, only for the backup codes made under it; the one in the
   * database is then deleted. A secret no key opens (the key was lost, or the
   * database came from elsewhere) cannot be checked: that person's two-factor
   * is turned off, as on a new installation (ADR 0105 d5), and it is said.
   * Running it again, or in two processes at once, changes nothing more.
   */
  private async settleSiteKey(): Promise<{ key: Buffer; earlier: Buffer[] }> {
    if (!this.keyPlace) return { key: (await this.keyInDatabase(true)) as Buffer, earlier: [] };
    const key = await this.keyPlace.key();
    const inDatabase = await this.keyInDatabase(false);
    const before = [inDatabase, ...(await this.keyPlace.earlier())].filter((k): k is Buffer => !!k && !k.equals(key));
    // The earlier keys, sealed with whichever key was in use when they were kept.
    const sealedEarlier = await this.getMeta(AUTH_EARLIER);
    let earlier: Buffer[] = [];
    if (typeof sealedEarlier === 'string') {
      for (const opener of [key, ...before]) {
        const opened = tryOpen(drawnKey(opener, 'earlier'), AUTH_EARLIER, sealedEarlier);
        if (opened === null) continue;
        earlier = opened.split(' ').filter(Boolean).map((k) => Buffer.from(k, 'base64url'));
        break;
      }
    }
    const totp = drawnKey(key, 'totp');
    const lost: string[] = [];
    for (const row of await this.rows<Row>('SELECT id, secret FROM two_factor')) {
      const id = String(row.id);
      const kept = String(row.secret);
      // One kept as it was before 2026-12-18: sealed now.
      if (!isSealed(kept)) {
        await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(totp, id, kept), id, kept]);
        continue;
      }
      if (tryOpen(totp, id, kept) !== null) continue;
      let secret: string | null = null;
      for (const old of [...before, ...earlier]) {
        secret = tryOpen(drawnKey(old, 'totp'), id, kept);
        if (secret !== null) break;
      }
      if (secret !== null) await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(totp, id, secret), id, kept]);
      else lost.push(id);
    }
    const all = [...earlier];
    for (const old of before) if (!all.some((k) => k.equals(old))) all.push(old);
    // Kept again, sealed with the key in use, whenever a key from before was found.
    if (before.length) {
      await this.setMeta(AUTH_EARLIER, sealSecret(drawnKey(key, 'earlier'), AUTH_EARLIER, all.map((k) => k.toString('base64url')).join(' ')));
    }
    if (inDatabase) {
      await this.run(`DELETE FROM meta WHERE ${this.dialect.key} = ?`, [AUTH_KEY]);
      this.say(`The site's key for signing in was moved out of the database, to ${this.keyPlace.where}.`);
    }
    for (const id of lost) await this.deleteTwoFactor(id);
    if (lost.length) {
      this.say(
        `Two-factor sign-in was turned off for ${lost.length} ${lost.length === 1 ? 'person' : 'people'}: their codes were sealed with a key for signing in that is not ${this.keyPlace.where}. ` +
          'They sign in with their password and turn it on again.',
      );
    }
    return { key, earlier: all };
  }

  /** Makes the site's key settle now: the schema step that moves it out of the database (version 20). */
  async settleKeyForSigningIn(): Promise<void> {
    await this.siteKey();
  }

  /**
   * Writes the site's key back into the database, where a program from before
   * 2026-12-20 looks for it: what `uhlaka rollback` does before going back
   * past schema version 20. The next start of a newer program moves it out again.
   */
  async keyForOlderProgram(): Promise<void> {
    if (!this.keyPlace) return;
    const { key } = await this.siteKey();
    await this.setMeta(AUTH_KEY, key.toString('base64url'));
  }

  /** Turns it on with a secret the person's app has shown a right code for, and new backup codes. The secret is kept sealed. */
  async setTwoFactor(userId: string, secret: string, step: number, codes: string[], now = new Date()): Promise<void> {
    await this.deleteTwoFactor(userId);
    await this.run('INSERT INTO two_factor (id, secret, last_step, created_at) VALUES (?, ?, ?, ?)', [userId, sealSecret(await this.authKey('totp'), userId, secret), step, now.toISOString()]);
    await this.setBackupCodes(userId, codes);
  }

  /** Someone's secret, opened only to check a code, and the last step a code was taken for; null when it is off. */
  async twoFactor(userId: string): Promise<{ secret: string; lastStep: number } | null> {
    // The key first: settling it may seal the row again, or turn it off.
    const key = await this.authKey('totp');
    const row = await this.row<Row>('SELECT secret, last_step FROM two_factor WHERE id = ?', [userId]);
    if (!row) return null;
    const kept = String(row.secret);
    // One written by a program from before 2026-12-18 after the schema step: sealed now.
    if (!isSealed(kept)) await this.run('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(key, userId, kept), userId, kept]);
    return { secret: isSealed(kept) ? openSecret(key, userId, kept) : kept, lastStep: Number(row.last_step) };
  }

  /** Seals every secret kept as it was before 2026-12-18 (the schema step to version 19); how many. */
  async sealTwoFactorSecrets(): Promise<number> {
    const key = await this.authKey('totp');
    let sealed = 0;
    for (const row of await this.rows<Row>('SELECT id, secret FROM two_factor')) {
      const kept = String(row.secret);
      if (isSealed(kept)) continue;
      sealed += await this.changed('UPDATE two_factor SET secret = ? WHERE id = ? AND secret = ?', [sealSecret(key, String(row.id), kept), String(row.id), kept]);
    }
    return sealed;
  }

  /** Takes a step's code once: false when that step, or a later one, was already used. The database's one answer, for two requests at once. */
  async useTwoFactorStep(userId: string, step: number): Promise<boolean> {
    return (await this.changed('UPDATE two_factor SET last_step = ? WHERE id = ? AND last_step < ?', [step, userId, step])) === 1;
  }

  /**
   * Takes a backup code once: whether it was one of theirs. Each of the
   * person's codes is compared in constant time, by its own version (1, the
   * SHA-256 of the codes made before 2026-12-18; 2, the HMAC under the site's
   * key), and the one that matched is deleted: the database's one answer, so
   * two requests with the same code do not both get in.
   */
  async useBackupCode(userId: string, typed: string): Promise<boolean> {
    const rows = await this.rows<Row>('SELECT hash, version FROM two_factor_codes WHERE user_id = ?', [userId]);
    const { key, earlier } = await this.siteKey();
    // A code made under a key from before is still taken, until used or replaced (ADR 0106, amended 2026-12-20).
    const keys = [key, ...earlier].map((k) => drawnKey(k, 'backup'));
    const found = matchBackupCode(rows.map((r) => ({ hash: String(r.hash), version: Number(r.version) })), typed, keys);
    return found !== '' && (await this.changed('DELETE FROM two_factor_codes WHERE hash = ? AND user_id = ?', [found, userId])) === 1;
  }

  /** Replaces someone's backup codes; only each one's HMAC under the site's key is kept. */
  async setBackupCodes(userId: string, codes: string[]): Promise<void> {
    const key = await this.authKey('backup');
    await this.run('DELETE FROM two_factor_codes WHERE user_id = ?', [userId]);
    for (const code of codes) await this.run('INSERT INTO two_factor_codes (hash, user_id, version) VALUES (?, ?, ?)', [backupMac(key, code), userId, BACKUP_VERSION]);
  }

  /** How many backup codes someone has left. */
  async backupCodesLeft(userId: string): Promise<number> {
    return (await this.rows('SELECT hash FROM two_factor_codes WHERE user_id = ?', [userId])).length;
  }

  /** Turns it off, with the backup codes. */
  async deleteTwoFactor(userId: string): Promise<void> {
    await this.run('DELETE FROM two_factor_codes WHERE user_id = ?', [userId]);
    await this.run('DELETE FROM two_factor WHERE id = ?', [userId]);
  }

  // Keys for the public API (ADR 0101 d2): each a person's, with what it may do. Only the hash of its secret is kept.

  /** A new key for someone: what it is, and the secret, shown once and never again. */
  async makeApiKey(userId: string, input: unknown, now = new Date()): Promise<{ key: ApiKey; secret: string }> {
    const user = await this.user(userId);
    if (!user?.active) throw new Error('no such person');
    const raw = isObject(input) ? input : {};
    const name = String(raw.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) throw new Error('a key has a name, to know it by later');
    const scopes = cleanScopes(raw.scopes);
    if (!scopes.length) throw new Error('a key may do at least one thing');
    // The activity log is the owner's (ADR 0108 d2): only the owner's keys may read it.
    if (scopes.includes('activity') && user.role !== 'owner') throw new Error('only the owner\'s keys may read the activity log');
    // The server's numbers (ADR 0110 d4) are the owner's too.
    if (scopes.includes('metrics') && user.role !== 'owner') throw new Error('only the owner\'s keys may read the server\'s numbers');
    // The log tells keys apart by their name (ADR 0108 d3): each of a person's keys has its own.
    if (await this.row('SELECT id FROM api_keys WHERE user_id = ? AND name = ?', [userId, name])) throw new Error('you have a key by that name already: give each its own, so the activity log tells them apart');
    if ((await this.rows('SELECT id FROM api_keys WHERE user_id = ?', [userId])).length >= API_KEYS_MAX) throw new Error(`a person has at most ${API_KEYS_MAX} keys; remove one first`);
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString('base64url');
    const secret = newSecret();
    const review = raw.review === true;
    // An end date (ADR 0133 d4): none unless asked, then one of the lengths the admin offers.
    const days = Number(raw.days ?? 0);
    if (days && !(API_KEY_DAYS as readonly number[]).includes(days)) throw new Error(`a key runs for ${API_KEY_DAYS.join(', ')} days, or has no end`);
    const endsAt = days ? new Date(now.getTime() + days * 86_400_000).toISOString() : '';
    await this.run('INSERT INTO api_keys (id, hash, user_id, name, scopes, review, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, hashOf(secret), userId, name, scopes.join(' '), review ? 1 : 0, now.toISOString(), null]);
    if (endsAt) await this.run('INSERT INTO api_key_ends (id, ends_at) VALUES (?, ?)', [id, endsAt]);
    return { key: { id, userId, name, scopes, review, createdAt: now.toISOString(), usedAt: '', pausedAt: '', endsAt }, secret: `${API_KEY_PREFIX}${id}_${secret}` };
  }

  /** Someone's keys, or everyone's when no one is named; newest first. */
  async apiKeys(userId?: string): Promise<ApiKey[]> {
    const rows = await this.rows<Row>(
      `SELECT k.id, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id${userId === undefined ? '' : ' WHERE k.user_id = ?'} ORDER BY k.created_at DESC, k.id`,
      userId === undefined ? [] : [userId],
    );
    return rows.map(apiKeyOf);
  }

  /** One key, whoever's it is; null when there is none. */
  async apiKey(id: string): Promise<ApiKey | null> {
    const row = await this.row<Row>('SELECT k.id, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id WHERE k.id = ?', [id]);
    return row ? apiKeyOf(row) : null;
  }

  /** Pauses a key, or lets it work again (ADR 0108 d3). Nothing else of it changes. */
  async pauseApiKey(id: string, paused: boolean, now = new Date()): Promise<void> {
    await this.run('DELETE FROM api_key_paused WHERE id = ?', [id]);
    if (paused) await this.run('INSERT INTO api_key_paused (id, paused_at) VALUES (?, ?)', [id, now.toISOString()]);
  }

  /** Removes a key; only its person's when one is named. Whether there was one. */
  async deleteApiKey(id: string, userId?: string): Promise<boolean> {
    const gone = (await this.changed(`DELETE FROM api_keys WHERE id = ?${userId === undefined ? '' : ' AND user_id = ?'}`, userId === undefined ? [id] : [id, userId])) === 1;
    if (gone) {
      await this.run('DELETE FROM api_key_paused WHERE id = ?', [id]);
      await this.run('DELETE FROM api_key_ends WHERE id = ?', [id]);
    }
    return gone;
  }

  /** Who a key's secret acts as, with the key, while that person is still here. Its last use is kept to the minute. */
  async apiKeyUser(token: string, now = new Date()): Promise<{ user: User; key: ApiKey } | null> {
    const found = /^uhk_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/.exec(token);
    if (!found) return null;
    const [, id = '', secret = ''] = found;
    const row = await this.row<Row>('SELECT k.id, k.hash, k.user_id, k.name, k.scopes, k.review, k.created_at, k.used_at, p.paused_at, e.ends_at FROM api_keys k LEFT JOIN api_key_paused p ON p.id = k.id LEFT JOIN api_key_ends e ON e.id = k.id WHERE k.id = ?', [id]);
    if (!row) return null;
    const given = Buffer.from(hashOf(secret));
    const kept = Buffer.from(String(row.hash));
    if (given.length !== kept.length || !timingSafeEqual(given, kept)) return null;
    const user = await this.user(String(row.user_id));
    if (!user?.active) return null;
    // A paused key (ADR 0108 d3), or one past its end (ADR 0133 d4), is given back as it is, for the caller to refuse; its last use stays as it was.
    if (row.paused_at || keyEnded(apiKeyOf(row), now)) return { user, key: apiKeyOf(row) };
    const usedAt = row.used_at ? String(row.used_at) : '';
    if (!usedAt || now.getTime() - Date.parse(usedAt) > 60_000) await this.run('UPDATE api_keys SET used_at = ? WHERE id = ?', [now.toISOString(), id]);
    return { user, key: { ...apiKeyOf(row), usedAt: now.toISOString() } };
  }

  /** The sites whose pages may call the API from a browser (ADR 0101 d4). */
  async apiOrigins(): Promise<string[]> {
    return cleanOrigins(await this.getMeta(API_ORIGINS));
  }

  async setApiOrigins(input: unknown): Promise<string[]> {
    const origins = cleanOrigins(input);
    await this.setMeta(API_ORIGINS, origins);
    return origins;
  }

  /** How many calls a minute the public API takes (ADR 0140 d4): the owner's numbers, or the defaults. */
  async apiLimits(): Promise<ApiLimitNumbers> {
    return cleanLimits(await this.getMeta(API_LIMITS));
  }

  async setApiLimits(input: unknown): Promise<ApiLimitNumbers> {
    const limits = cleanLimits(input);
    await this.setMeta(API_LIMITS, limits);
    return limits;
  }

  /** The address of a front end of the site's own where a draft is previewed (ADR 0104 d3); '' for none. */
  async apiPreviewUrl(): Promise<string> {
    const kept = await this.getMeta(API_PREVIEW);
    return typeof kept === 'string' ? kept : '';
  }

  /** Refused, with why, when it is not one; '' clears it. */
  async setApiPreviewUrl(input: unknown): Promise<string> {
    const url = cleanPreviewUrl(input);
    await this.setMeta(API_PREVIEW, url);
    return url;
  }

  /** A link that works once, for a while. A new link of the same kind for the same person replaces the old one. */
  async makeLink(kind: LinkKind, userId: string, hours: number, now = new Date()): Promise<string> {
    const secret = newSecret();
    await this.run('DELETE FROM links WHERE kind = ? AND user_id = ?', [kind, userId]);
    await this.run('DELETE FROM links WHERE expires_at <= ?', [now.toISOString()]);
    await this.run('INSERT INTO links (id, kind, user_id, expires_at) VALUES (?, ?, ?, ?)', [hashOf(secret), kind, userId, new Date(now.getTime() + hours * 3_600_000).toISOString()]);
    return secret;
  }

  /**
   * A link whose secret was chosen elsewhere (the Cloudflare installer, ADR
   * 0116 d9), made only if it is not there yet: the others are left as they are.
   */
  async keepLink(kind: LinkKind, userId: string, secret: string, hours: number, now = new Date()): Promise<string> {
    const found = await this.row<Row>('SELECT expires_at FROM links WHERE id = ?', [hashOf(secret)]);
    if (!found) await this.run(this.dialect.insertNew('links', ['id', 'kind', 'user_id', 'expires_at']), [hashOf(secret), kind, userId, new Date(now.getTime() + hours * 3_600_000).toISOString()]);
    return secret;
  }

  /** What a link is for, while it works. `use` spends it. */
  async link(secret: string, use = false, now = new Date()): Promise<{ kind: LinkKind; user: User | null } | null> {
    if (!secret) return null;
    const row = await this.row<Row>('SELECT kind, user_id, expires_at FROM links WHERE id = ?', [hashOf(secret)]);
    if (!row || String(row.expires_at) <= now.toISOString()) return null;
    // Spent by whoever deletes it: of two requests with the same link, one gets nothing.
    if (use && (await this.changed('DELETE FROM links WHERE id = ?', [hashOf(secret)])) !== 1) return null;
    const kind = String(row.kind) as LinkKind;
    return { kind, user: kind === 'setup' ? null : await this.user(String(row.user_id)) };
  }

  /** The extensions installed (ADR 0026), each with the package it was installed from. */
  async extensions(): Promise<InstalledExtension[]> {
    const rows = await this.rows<{ name: string; sha256: string; package: string; enabled: number | string; installed_at: string }>('SELECT name, sha256, package, enabled, installed_at FROM extensions ORDER BY name');
    return rows.flatMap((row) => {
      const raw: unknown = JSON.parse(row.package);
      const { pkg } = parseExtension(raw);
      if (!pkg) return [];
      const switchedOn = Number(row.enabled) === 1;
      const outside = outsideRange(pkg.manifest);
      // A downloaded pack's words come before what the package carries (ADR 0137 d5); the signature was over the package as it is.
      const packed = packWords(pkg.manifest.name);
      const messages = Object.keys(packed).length ? mergeWords(pkg.manifest.messages, packed) : pkg.manifest.messages;
      return [{ ...pkg, manifest: { ...pkg.manifest, messages }, sha256: row.sha256, enabled: switchedOn && !outside, switchedOn, outside, signature: signatureOf(raw), installedAt: row.installed_at }];
    });
  }

  async extension(name: string): Promise<InstalledExtension | null> {
    return (await this.extensions()).find((e) => e.manifest.name === name) ?? null;
  }

  /** An installed extension's package as it was kept, its bytes unread: what its signature is checked on at each start (ADR 0117 d8). */
  async extensionPackageText(name: string): Promise<string | null> {
    const [row] = await this.rows<{ package: string }>('SELECT package FROM extensions WHERE name = ?', [name]);
    return row ? String(row.package) : null;
  }

  /** The blocks the extensions that are on add to the public site (ADR 0062 d6), by `<extension>/<block>`. */
  async extensionBlocks(): Promise<Record<string, ExtensionBlockDef>> {
    const on = (await this.extensions()).filter((e) => e.enabled);
    // The box for text messages (ADR 0153 d2) is drawn only while an extension that sends them is on.
    const texting = on.some((e) => e.manifest.answers.some((a) => a.question === 'sms.send'));
    return Object.fromEntries(
      on.flatMap((e) =>
        e.manifest.blocks.map((block) => [
          `${e.manifest.name}/${block.name}`,
          { extension: e.manifest.name, block: texting ? block : { ...block, fields: block.fields.filter((f) => f.kind !== 'texts') }, messages: e.manifest.messages },
        ]),
      ),
    );
  }

  /**
   * Installs a package, or a new version of one. Its rows stay; a collection
   * the new version no longer declares keeps its rows until it is uninstalled.
   */
  async installExtension(raw: unknown, sha256: string, at = new Date()): Promise<InstalledExtension> {
    const { pkg, problems } = parseExtension(raw);
    if (!pkg) throw new Error(problems.join('; '));
    const before = await this.extension(pkg.manifest.name);
    // One that brings types the site lacks starts off: they are named first, when it is turned on (ADR 0089 d1).
    const unnamed = !before && missingTypes(pkg.manifest, (await this.site()).types).length > 0;
    await this.run(this.dialect.upsert('extensions', ['name', 'version', 'sha256', 'package', 'enabled', 'installed_at'], ['name'], ['version', 'sha256', 'package', 'installed_at']), [
      pkg.manifest.name,
      pkg.manifest.version,
      sha256,
      JSON.stringify(raw),
      before ? (before.switchedOn ? 1 : 0) : unnamed ? 0 : 1,
      at.toISOString(),
    ]);
    // The pages draw the blocks it adds (ADR 0062 d6): they are built again.
    if (pkg.manifest.blocks.length || before?.manifest.blocks.length) await this.touch();
    const installed = (await this.extension(pkg.manifest.name)) as InstalledExtension;
    if (installed.enabled) await this.applyTraits(installed.manifest);
    return installed;
  }

  async enableExtension(name: string, enabled: boolean): Promise<void> {
    if (!(await this.changed('UPDATE extensions SET enabled = ? WHERE name = ?', [enabled ? 1 : 0, name]))) throw new Error(`no extension "${name}" is installed`);
    const installed = await this.extension(name);
    if (enabled && installed) await this.applyTraits(installed.manifest);
    if (installed?.manifest.blocks.length) await this.touch();
  }

  /** What the extensions on add to the site's types, put back after the owner saved them (ADR 0089 step 4): a field of theirs stays while they are on. */
  async keepTraits(): Promise<void> {
    for (const installed of await this.extensions()) if (installed.enabled) await this.applyTraits(installed.manifest);
  }

  /** What an extension's traits add to the site's types that carry them (ADR 0089 step 4): saved only when something changed. */
  private async applyTraits(manifest: ExtensionManifest): Promise<void> {
    if (!manifest.types.length) return;
    const site = await this.site();
    const types = withTraits(manifest, site.types, (word) => extensionWord(manifest, site.language, word));
    if (JSON.stringify(types) !== JSON.stringify(site.types)) await this.setSite({ ...site, types });
  }

  /** Removes an extension and everything it kept. */
  async uninstallExtension(name: string): Promise<void> {
    const blocks = (await this.extension(name))?.manifest.blocks.length ?? 0;
    await this.sql.begin(async (tx) => {
      await tx.unsafe(this.dialect.params('DELETE FROM extension_rows WHERE extension = ?'), [name]);
      await tx.unsafe(this.dialect.params('DELETE FROM extensions WHERE name = ?'), [name]);
      await tx.unsafe(this.dialect.params('DELETE FROM extension_jobs WHERE extension = ?'), [name]);
      // What the fourth format keeps goes with it too (ADR 0076 d4): its unique values, its queued work and its files.
      for (const table of ['extension_unique', 'extension_later', 'extension_files', 'extension_claims']) await tx.unsafe(this.dialect.params(`DELETE FROM ${table} WHERE extension = ?`), [name]);
    });
    if (blocks) await this.touch();
  }

  /**
   * Claims one run of an extension's job (ADR 0041): true when it is due, and
   * this process is the one that marked it run. Two clocks on one database
   * never both run it: the row says which one changed it.
   */
  async claimJob(extension: string, action: string, everyMinutes: number, now = new Date()): Promise<boolean> {
    const at = now.toISOString();
    const last = await this.row<{ last_at: string }>('SELECT last_at FROM extension_jobs WHERE extension = ? AND action = ?', [extension, action]);
    if (!last) return (await this.changed(this.dialect.insertNew('extension_jobs', ['extension', 'action', 'last_at']), [extension, action, at])) === 1;
    if (now.getTime() - Date.parse(last.last_at) < everyMinutes * 60_000) return false;
    return (await this.changed('UPDATE extension_jobs SET last_at = ? WHERE extension = ? AND action = ? AND last_at = ?', [at, extension, action, last.last_at])) === 1;
  }

  /**
   * The rows of one of an extension's collections, oldest first. With
   * `holding`, only rows whose kept text holds each of those pieces: a search
   * narrows what is read before it reads it (`findPieces`).
   */
  async extensionRows(extension: string, collection: string, holding: readonly string[] = []): Promise<ExtensionRow[]> {
    const narrowed = holding.map(() => ` AND ${this.dialect.contains('data')}`).join('');
    const rows = await this.rows<{ id: string; data: string; updated_at: string }>(`SELECT id, data, updated_at FROM extension_rows WHERE extension = ? AND collection = ?${narrowed} ORDER BY id`, [extension, collection, ...holding]);
    return rows.map((row) => ({ ...(JSON.parse(row.data) as Record<string, unknown>), id: row.id }));
  }

  async extensionRow(extension: string, collection: string, id: string): Promise<ExtensionRow | null> {
    const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
    return row ? { ...(JSON.parse(row.data) as Record<string, unknown>), id } : null;
  }

  /**
   * Keeps a row, already cleaned by its collection's fields. A new one gets an
   * id that sorts after the ones before it. The fields named `unique` (ADR 0076
   * d4.5) are kept in the same step: a value another row has refuses the row.
   */
  async saveExtensionRow(extension: string, collection: string, data: Record<string, unknown>, id: string | null = null, at = new Date(), unique: readonly string[] = []): Promise<ExtensionRow> {
    const key = id ?? `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
    if (id !== null && !(await this.extensionRow(extension, collection, id))) throw new Error('no such row');
    const { id: _ignored, ...rest } = data;
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[]) => tx.unsafe(this.dialect.params(query), params);
      await run(this.dialect.upsert('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at'], ['extension', 'collection', 'id'], ['data', 'updated_at']), [extension, collection, key, JSON.stringify(rest), at.toISOString()]);
      if (!unique.length) return;
      await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, key]);
      for (const field of unique) {
        const value = uniqueValue(rest[field]);
        if (value === null) continue;
        if (await this.uniqueTaken(extension, collection, field, value, key)) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
        const kept = Number(((await run(this.dialect.insertNew('extension_unique', ['extension', 'collection', 'field', 'value', 'id']), [extension, collection, field, value, key])) as { count?: number }).count ?? 0);
        if (kept !== 1) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
      }
    });
    return { ...rest, id: key };
  }

  /** The row whose unique field has this value (ADR 0076 d4.5), or null. */
  async extensionRowBy(extension: string, collection: string, field: string, value: unknown): Promise<ExtensionRow | null> {
    const asKept = uniqueValue(value);
    if (asKept === null) return null;
    const found = await this.row<{ id: string }>('SELECT id FROM extension_unique WHERE extension = ? AND collection = ? AND field = ? AND value = ?', [extension, collection, field, asKept]);
    return found ? this.extensionRow(extension, collection, found.id) : null;
  }

  /**
   * Takes from the number fields of a row (ADR 0076 d4.6), only if each stays
   * at zero or above: in one step, so two buyers never take the last seat both.
   * Like `addToExtensionRow`, each try writes only over the row as it was read.
   */
  async takeFromExtensionRow(extension: string, collection: string, id: string, by: Record<string, number>, at = new Date()): Promise<ExtensionRow> {
    for (let tries = 0; tries < 50; tries++) {
      const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
      if (!row) throw new Error('no such row');
      const next = JSON.parse(row.data) as Record<string, unknown>;
      for (const [key, value] of Object.entries(by)) {
        const left = (Number(next[key]) || 0) - value;
        if (left < 0) throw new Error(`not enough ${key} left`);
        next[key] = left;
      }
      const kept = await this.changed('UPDATE extension_rows SET data = ?, updated_at = ? WHERE extension = ? AND collection = ? AND id = ? AND data = ?', [JSON.stringify(next), at.toISOString(), extension, collection, id, row.data]);
      if (kept === 1) return { ...next, id };
    }
    throw new Error('the row is changed by too many at once; try again');
  }

  /** Queues an action of an extension to run once, when `due` (ADR 0076 d4.3). */
  async queueLater(extension: string, action: string, input: unknown, due: Date, now = new Date()): Promise<string> {
    const id = `${now.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await this.run('INSERT INTO extension_later (id, extension, action, input, due_at, tries, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, extension, action, JSON.stringify(input ?? null), due.toISOString(), 0, now.toISOString()]);
    return id;
  }

  /** How many of an extension's actions wait to run once. */
  async laterCount(extension: string): Promise<number> {
    const row = await this.row<{ n: number | string }>('SELECT COUNT(*) AS n FROM extension_later WHERE extension = ?', [extension]);
    return Number(row?.n ?? 0);
  }

  /** The work queued once that is due, oldest first. */
  async laterDue(now = new Date(), limit = 20): Promise<{ id: string; extension: string; action: string; input: unknown; dueAt: string; tries: number }[]> {
    const rows = await this.rows<{ id: string; extension: string; action: string; input: string; due_at: string; tries: number | string }>(`SELECT id, extension, action, input, due_at, tries FROM extension_later WHERE due_at <= ? ORDER BY due_at, id LIMIT ${Math.max(1, Math.floor(limit))}`, [now.toISOString()]);
    return rows.map((r) => ({ id: r.id, extension: r.extension, action: r.action, input: JSON.parse(r.input) as unknown, dueAt: r.due_at, tries: Number(r.tries) }));
  }

  /**
   * Claims one run of work queued once: true when this process moved it from
   * when it was due to `until`, so another clock does not run it meanwhile.
   */
  async claimLater(id: string, dueAt: string, until: Date): Promise<boolean> {
    return (await this.changed('UPDATE extension_later SET due_at = ? WHERE id = ? AND due_at = ?', [until.toISOString(), id, dueAt])) === 1;
  }

  /** Work queued once that ran: gone. That failed: tried again at `due`, or gone when `due` is null. */
  async laterRan(id: string, retry: { tries: number; due: Date } | null): Promise<void> {
    if (retry) await this.run('UPDATE extension_later SET tries = ?, due_at = ? WHERE id = ?', [retry.tries, retry.due.toISOString(), id]);
    else await this.run('DELETE FROM extension_later WHERE id = ?', [id]);
  }

  /**
   * Claims a name for one run of an extension's action (ADR 0110 d6), kept at
   * once: true when nobody holds it, or who did let it run out. The row says
   * which of two that ask at the same moment has it, on every database.
   */
  async claimForExtension(extension: string, name: string, holder: string, until: Date, now = new Date()): Promise<boolean> {
    if ((await this.changed(this.dialect.insertNew('extension_claims', ['extension', 'name', 'holder', 'until']), [extension, name, holder, until.toISOString()])) === 1) return true;
    return (await this.changed('UPDATE extension_claims SET holder = ?, until = ? WHERE extension = ? AND name = ? AND until <= ?', [holder, until.toISOString(), extension, name, now.toISOString()])) === 1;
  }

  /** Gives a claimed name back; one that ran out and another holds since is left to them. */
  async endExtensionClaim(extension: string, name: string, holder: string): Promise<void> {
    await this.run('DELETE FROM extension_claims WHERE extension = ? AND name = ? AND holder = ?', [extension, name, holder]);
  }

  /** Keeps a file an extension made for an order (ADR 0076 d4.4); its id. */
  async saveExtensionFile(file: { extension: string; order: string; name: string; type: string; buyer: boolean; bytes: Uint8Array }, at = new Date()): Promise<string> {
    // The id sorts as the files were made: two made in the same millisecond take the next one, so "oldest first" holds.
    lastFileTime = Math.max(at.getTime(), lastFileTime + 1);
    const id = `${lastFileTime.toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    await this.run('INSERT INTO extension_files (id, extension, order_id, name, type, buyer, size, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      file.extension,
      file.order,
      file.name,
      file.type,
      file.buyer ? 1 : 0,
      file.bytes.length,
      file.bytes,
      at.toISOString(),
    ]);
    return id;
  }

  /** The files kept for an order, without their bytes, oldest first. */
  async orderFiles(order: string): Promise<ExtensionFile[]> {
    const rows = await this.rows<{ id: string; extension: string; order_id: string; name: string; type: string; buyer: number | string; size: number | string; created_at: string }>(
      'SELECT id, extension, order_id, name, type, buyer, size, created_at FROM extension_files WHERE order_id = ? ORDER BY id',
      [order],
    );
    return rows.map((r) => ({ id: r.id, extension: r.extension, order: r.order_id, name: r.name, type: r.type, buyer: Number(r.buyer) === 1, size: Number(r.size), createdAt: r.created_at }));
  }

  /** One file an extension kept, with its bytes. */
  async extensionFile(id: string): Promise<(ExtensionFile & { bytes: Uint8Array }) | null> {
    const r = await this.row<{ id: string; extension: string; order_id: string; name: string; type: string; buyer: number | string; size: number | string; created_at: string; bytes: Uint8Array }>('SELECT * FROM extension_files WHERE id = ?', [id]);
    return r ? { id: r.id, extension: r.extension, order: r.order_id, name: r.name, type: r.type, buyer: Number(r.buyer) === 1, size: Number(r.size), createdAt: r.created_at, bytes: new Uint8Array(r.bytes) } : null;
  }

  /** Removes one of an extension's files; another's is left. */
  async deleteExtensionFile(extension: string, id: string): Promise<boolean> {
    return (await this.changed('DELETE FROM extension_files WHERE extension = ? AND id = ?', [extension, id])) === 1;
  }

  /**
   * Adds to the number fields of a row (ADR 0062 d5), making it from `fresh`
   * when there is none. Each try writes only over the row as it was read, so
   * two processes adding at once both count: the one that lost reads again.
   */
  async addToExtensionRow(extension: string, collection: string, id: string, fresh: Record<string, unknown>, by: Record<string, number>, at = new Date()): Promise<ExtensionRow> {
    const sum = (base: Record<string, unknown>): Record<string, unknown> => {
      const next = { ...base };
      for (const [key, value] of Object.entries(by)) next[key] = (Number(next[key]) || 0) + value;
      return next;
    };
    for (let tries = 0; tries < 50; tries++) {
      const row = await this.row<{ data: string }>('SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
      if (!row) {
        const made = sum(fresh);
        const kept = await this.changed(this.dialect.insertNew('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at']), [extension, collection, id, JSON.stringify(made), at.toISOString()]);
        if (kept === 1) return { ...made, id };
        continue;
      }
      const next = sum(JSON.parse(row.data) as Record<string, unknown>);
      const kept = await this.changed('UPDATE extension_rows SET data = ?, updated_at = ? WHERE extension = ? AND collection = ? AND id = ? AND data = ?', [JSON.stringify(next), at.toISOString(), extension, collection, id, row.data]);
      if (kept === 1) return { ...next, id };
    }
    throw new Error('the row is changed by too many at once; try again');
  }

  async deleteExtensionRow(extension: string, collection: string, id: string): Promise<void> {
    await this.run('DELETE FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
    await this.run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, collection, id]);
  }

  /** An id for a new row of an extension: it sorts after the ones made before it. */
  newExtensionRowId(at = new Date()): string {
    return `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  }

  newLaterId(at = new Date()): string {
    return `${at.getTime().toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }

  newExtensionFileId(at = new Date()): string {
    lastFileTime = Math.max(at.getTime(), lastFileTime + 1);
    return `${lastFileTime.toString(36).padStart(9, '0')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }

  /** Whether one of an extension's files is kept, without reading its bytes. */
  async extensionFileOf(extension: string, id: string): Promise<boolean> {
    return (await this.row('SELECT id FROM extension_files WHERE extension = ? AND id = ?', [extension, id])) !== null;
  }

  /**
   * Writes what one action of an extension did (ADR 0110 d3), in one
   * transaction: all of it, or, when one write cannot be made (a number taken
   * below zero, a unique value another took meanwhile), none. The numbers are
   * added to and taken from the row as the database holds it now, read under
   * a lock where the database has one.
   */
  async commitExtensionWork(extension: string, ops: readonly ExtensionWorkOp[], at = new Date()): Promise<void> {
    const when = at.toISOString();
    const lock = this.kind === 'sqlite' ? '' : ' FOR UPDATE';
    await this.sql.begin(async (tx) => {
      const run = (query: string, params: unknown[] = []) => tx.unsafe(this.dialect.params(query), params);
      const count = (result: unknown): number => Number((result as { count?: number }).count ?? 0);
      const read = async (collection: string, id: string): Promise<Record<string, unknown> | null> => {
        const found = [...((await run(`SELECT data FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?${lock}`, [extension, collection, id])) as { data: string }[])][0];
        return found ? (JSON.parse(found.data) as Record<string, unknown>) : null;
      };
      const write = (collection: string, id: string, data: Record<string, unknown>) =>
        run(this.dialect.upsert('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at'], ['extension', 'collection', 'id'], ['data', 'updated_at']), [extension, collection, id, JSON.stringify(data), when]);
      for (const op of ops) {
        switch (op.k) {
          case 'save': {
            if (!op.fresh && !(await read(op.collection, op.id))) throw new Error('no such row: another took it away meanwhile');
            await write(op.collection, op.id, op.data);
            if (!op.unique.length) break;
            await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            for (const field of op.unique) {
              const value = uniqueValue(op.data[field]);
              if (value === null) continue;
              if (await this.uniqueTaken(extension, op.collection, field, value, op.id)) throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
              if (count(await run(this.dialect.insertNew('extension_unique', ['extension', 'collection', 'field', 'value', 'id']), [extension, op.collection, field, value, op.id])) !== 1)
                throw new Error(`another row already has ${field} "${value.slice(0, 80)}"`);
            }
            break;
          }
          case 'delete':
            await run('DELETE FROM extension_rows WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            await run('DELETE FROM extension_unique WHERE extension = ? AND collection = ? AND id = ?', [extension, op.collection, op.id]);
            break;
          case 'add': {
            const sum = (base: Record<string, unknown>): Record<string, unknown> => {
              const next = { ...base };
              delete next.id;
              for (const [field, value] of Object.entries(op.by)) next[field] = (Number(next[field]) || 0) + value;
              return next;
            };
            let done = false;
            for (let tries = 0; tries < 5 && !done; tries++) {
              const before = await read(op.collection, op.id);
              if (before) {
                await write(op.collection, op.id, sum(before));
                done = true;
              } else {
                // Made by another at the same moment: read again, under the lock, and add to theirs.
                done = count(await run(this.dialect.insertNew('extension_rows', ['extension', 'collection', 'id', 'data', 'updated_at']), [extension, op.collection, op.id, JSON.stringify(sum(op.fresh)), when])) === 1;
              }
            }
            if (!done) throw new Error('the row is changed by too many at once; try again');
            break;
          }
          case 'take': {
            const before = await read(op.collection, op.id);
            if (!before) throw new Error('no such row');
            const next = { ...before };
            for (const [field, value] of Object.entries(op.by)) {
              const left = (Number(next[field]) || 0) - value;
              if (left < 0) throw new Error(`not enough ${field} left`);
              next[field] = left;
            }
            await write(op.collection, op.id, next);
            break;
          }
          case 'later':
            await run('INSERT INTO extension_later (id, extension, action, input, due_at, tries, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [op.id, extension, op.action, JSON.stringify(op.input ?? null), op.due, 0, when]);
            break;
          case 'file.put':
            await run('INSERT INTO extension_files (id, extension, order_id, name, type, buyer, size, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
              op.id,
              extension,
              op.order,
              op.name,
              op.type,
              op.buyer ? 1 : 0,
              op.bytes.length,
              op.bytes,
              when,
            ]);
            break;
          case 'file.remove':
            await run('DELETE FROM extension_files WHERE extension = ? AND id = ?', [extension, op.id]);
            break;
        }
      }
    });
  }

  /** Why the program turned an extension off by itself (ADR 0110 d2), or null. */
  async extensionStopped(name: string): Promise<ExtensionStopped | null> {
    const found = await this.getMeta(`extension-stopped:${name}`);
    if (!isObject(found) || typeof found.reason !== 'string') return null;
    return { reason: found.reason, at: String(found.at ?? ''), crashes: Number(found.crashes) || 0 };
  }

  async setExtensionStopped(name: string, stopped: ExtensionStopped | null): Promise<void> {
    if (stopped) await this.setMeta(`extension-stopped:${name}`, stopped);
    else await this.run(`DELETE FROM meta WHERE ${this.dialect.key} = ?`, [`extension-stopped:${name}`]);
  }

  /** The work waiting in the database (ADR 0110 d4): jobs queued once, mail not yet sent, webhooks to send again. */
  async waitingWork(): Promise<{ later: number; mail: number; webhooks: number }> {
    const n = async (query: string): Promise<number> => Number((await this.row<{ n: number | string }>(query))?.n ?? 0);
    return {
      later: await n('SELECT COUNT(*) AS n FROM extension_later'),
      // The mail queue's table is made the first time a part of the site needs it.
      mail: (await this.hasTable('mail_queue')) ? await n('SELECT COUNT(*) AS n FROM mail_queue WHERE failed_at IS NULL') : 0,
      webhooks: await n("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE state = 'waiting'"),
    };
  }

  /** Whether the database answers, and how fast (ADR 0110 d5). */
  async ping(): Promise<number> {
    const began = performance.now();
    await this.rows('SELECT 1 AS one');
    return Math.round((performance.now() - began) * 10) / 10;
  }

  async rawForTests(query: string, params: unknown[] = []): Promise<void> {
    await this.run(query, params);
  }

  /**
   * Which build of the published site is current (ADR 0044): it changes with
   * anything visitors would see differently. The server builds the site again
   * only when it has changed, whichever process changed it.
   */
  async siteVersion(): Promise<string> {
    return String((await this.getMeta('published:version')) ?? '');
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

  /** Hears, in this process, each change to what visitors see: the upload to a static host waits on it (ADR 0086 d4). */
  onTouch(listener: () => void): () => void {
    this.touched.add(listener);
    return () => this.touched.delete(listener);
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

  /** Visitor accounts' settings as saved (ADR 0064 d2, d8); the accounts read them whole. */
  async visitorSettings(): Promise<unknown> {
    return this.getMeta(VISITOR_SETTINGS);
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

  /** The owner's time zone, in which the statistics' days begin (ADR 0053 d3); UTC until the owner opens them. */
  async statsZone(): Promise<string> {
    const zone = await this.getMeta('stats:zone');
    return typeof zone === 'string' ? zone : 'UTC';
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
  private async optionalTables(): Promise<string[]> {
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
      const withFile = ((table === 'media' || table === 'media_variants') && !inDatabase) || table === 'shop_files';
      const order = key.map((column) => (column === 'key' ? this.dialect.key : column)).join(', ');
      const step = table === 'media' || table === 'media_variants' || table === 'extension_files' || table === 'font_files' || table === 'shop_files' ? 20 : 500;
      for (let offset = 0; ; offset += step) {
        const rows = await this.rows(`SELECT * FROM ${table} ORDER BY ${order} LIMIT ${step} OFFSET ${offset}`);
        for (const row of rows) {
          if (table === 'meta' && NOT_BACKED_UP_META.includes(String(row.key))) continue;
          // Only a file's bytes are bytes; a text a database gives as bytes is read as text, so it goes back into any of the three.
          const asRead = (column: string, value: unknown): unknown =>
            !(value instanceof Uint8Array) ? value : column === 'bytes' ? new Uint8Array(value) : new TextDecoder().decode(value);
          const read = Object.fromEntries(Object.entries(row).map(([column, value]) => [column, asRead(column, value)]));
          if (withFile) {
            const file = table === 'shop_files' ? await this.shopRead(String(row.name)) : await this.files.read(String(row.name));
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
        if ((table === 'media' || table === 'media_variants' || table === 'shop_files') && row.bytes instanceof Uint8Array) {
          const { bytes, ...rest } = row;
          // A file sold goes to where they are kept, never to a public bucket (ADR 0163).
          await (table === 'shop_files' ? this.shop : this.files).write(String(row.name), bytes as Uint8Array);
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
const AUDIENCES = 'audiences';
/** How many days what was deleted stays in the trash (ADR 0155 d3). */
export const TRASH_DAYS = 30;
/** What the address of something in the trash starts with, in the tables kept beside it: no address can. */
const TRASHED = '~';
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
interface TrashDoc {
  draft: Record<string, unknown>;
  published: unknown;
  publishedAt?: string;
  position?: number;
  lock?: string;
  audience?: Audience;
}

/** Where visitor accounts' settings, the mail server and the messages' words are kept (ADR 0064). */
const VISITOR_SETTINGS = 'visitors';
const MAIL_SETTINGS = 'mail';
const MAIL_TEMPLATES = 'mail:templates';
/** Where the shop's settings are kept (ADR 0065). */
const SHOP_SETTINGS = 'shop';
const SHOP_RATES = 'shop:rates';
/** Where the keys trusted to sign extensions are kept (ADR 0096 d2). */
const EXTENSION_KEYS = 'extension:keys';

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
const INDEXNOW_KEY = 'indexnow:key';
/** How many addresses not found are kept (ADR 0063 d1). */
export const NOT_FOUND_KEPT = 500;
/** Where the backup settings and the last backup are kept; neither is in a backup (ADR 0051 d1). */
const BACKUP_SETTINGS = 'backups';
const BACKUP_LAST = 'backups:last';
/** Where the static host is set, what was sent to it, and how the uploads went (ADR 0086); the key is never in a backup (d3). */
const UPLOAD_SETTINGS = 'upload';
const UPLOAD_SENT = 'upload:sent';
const UPLOAD_HISTORY = 'upload:history';
/** Meta that belongs to the server the site runs on, not to the site. */
const NOT_BACKED_UP_META = [BACKUP_SETTINGS, BACKUP_LAST, 'valkey', UPLOAD_SETTINGS, UPLOAD_SENT, UPLOAD_HISTORY, SCHEMA, PROGRAM, PREVIEW_SECRET, AUTH_KEY, AUTH_EARLIER, UPDATE_NOTE, MEDIA_STORAGE];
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
const TABLE_COLUMNS: Record<string, string[]> = {};
const TABLE_KEYS: Record<string, string[]> = {};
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

/** A translation made as a copy (ADR 0024), as the page's translation (ADR 0032 d7). */
function copyAsTranslation(page: Page, copy: Page): PageTranslation {
  const { fields, problem } = wordsFrom(page.blocks, copy.blocks);
  return {
    slug: '',
    title: copy.title === page.title ? '' : copy.title,
    description: copy.description === page.description ? '' : copy.description,
    fields: problem ? {} : fields,
    blocks: problem ? copy.blocks : null,
  };
}

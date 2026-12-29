/**
 * The SQL of the three databases a store runs on (ADR 0001 d9): the schema,
 * and where they differ (an upsert, a placeholder, a column type), said once.
 */

export type DatabaseKind = 'sqlite' | 'postgres' | 'mysql';

/** What differs between the three databases. Everything else is written once. */
export interface Dialect {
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

export const marks = (columns: string[]): string => columns.map(() => '?').join(', ');

export const SQLITE: Dialect = {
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
    'CREATE TABLE IF NOT EXISTS document_categories (id TEXT PRIMARY KEY, parent TEXT NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL, position INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, file TEXT NOT NULL, published INTEGER NOT NULL, audience TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS document_versions (document TEXT NOT NULL, file TEXT NOT NULL, size INTEGER NOT NULL, at TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (document, file))',
    'CREATE TABLE IF NOT EXISTS document_addresses (address TEXT PRIMARY KEY, document TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS document_sources (source TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (source, kind, id))',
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
    'CREATE TABLE IF NOT EXISTS document_categories (id VARCHAR(40) PRIMARY KEY, parent VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, position INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS documents (name VARCHAR(255) PRIMARY KEY, title TEXT NOT NULL, category VARCHAR(40) NOT NULL, file VARCHAR(255) NOT NULL, published INTEGER NOT NULL, audience TEXT NOT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS document_versions (document VARCHAR(255) NOT NULL, file VARCHAR(255) NOT NULL, size INTEGER NOT NULL, at VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, PRIMARY KEY (document, file))',
    'CREATE TABLE IF NOT EXISTS document_addresses (address VARCHAR(255) PRIMARY KEY, document VARCHAR(255) NOT NULL)',
    'CREATE TABLE IF NOT EXISTS document_sources (source VARCHAR(40) NOT NULL, kind VARCHAR(20) NOT NULL, id VARCHAR(255) NOT NULL, target VARCHAR(255) NOT NULL, PRIMARY KEY (source, kind, id))',
  ],
  params: (query) => {
    let n = 0;
    return query.replace(/\?/g, () => `$${++n}`);
  },  contains: (column) => `strpos(${column}, ?) > 0`,
};

// Binary collation: an address compares as its bytes, as it does in the other two.
/** Where an entry's password is kept among the pages' (ADR 0152 d2): no page's address starts so. */
export const ENTRY_LOCK = 'entry:';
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
    `CREATE TABLE IF NOT EXISTS document_categories (id VARCHAR(40) PRIMARY KEY, parent VARCHAR(40) NOT NULL, name VARCHAR(255) NOT NULL, slug VARCHAR(255) NOT NULL, position INTEGER NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS documents (name VARCHAR(255) PRIMARY KEY, title TEXT NOT NULL, category VARCHAR(40) NOT NULL, file VARCHAR(255) NOT NULL, published INTEGER NOT NULL, audience TEXT NOT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS document_versions (document VARCHAR(255) NOT NULL, file VARCHAR(255) NOT NULL, size INTEGER NOT NULL, at VARCHAR(40) NOT NULL, user_id VARCHAR(40) NOT NULL, PRIMARY KEY (document, file)) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS document_addresses (address VARCHAR(255) PRIMARY KEY, document VARCHAR(255) NOT NULL) ${MYSQL_TABLE}`,
    `CREATE TABLE IF NOT EXISTS document_sources (source VARCHAR(40) NOT NULL, kind VARCHAR(20) NOT NULL, id VARCHAR(255) NOT NULL, target VARCHAR(255) NOT NULL, PRIMARY KEY (source, kind, id)) ${MYSQL_TABLE}`,
  ],
  params: (query) => query,
  upsert: (table, columns, _key, update) =>
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)}) ON DUPLICATE KEY UPDATE ${update.map((c) => `${c} = VALUES(${c})`).join(', ')}`,
  insertNew: (table, columns) => `INSERT IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)})`,
  key: '`key`',
  // The tables are utf8mb4_bin: INSTR compares bytes, as the others do.
  contains: (column) => `INSTR(${column}, ?) > 0`,
};

export const DIALECTS: Record<DatabaseKind, Dialect> = { sqlite: SQLITE, postgres: POSTGRES, mysql: MYSQL };

export function databaseKind(address: string): DatabaseKind {
  if (/^postgres(ql)?:\/\//i.test(address)) return 'postgres';
  if (/^(mysql|mariadb):\/\//i.test(address)) return 'mysql';
  return 'sqlite';
}

/** An address as it may be shown: the password left out. */
export function shownAddress(address: string): string {
  return databaseKind(address) === 'sqlite' ? address : address.replace(/\/\/([^:/@]*):[^@/]*@/, '//$1:***@');
}

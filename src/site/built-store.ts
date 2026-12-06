/**
 * Where the built site is kept (ADR 0099): in the site's own database, one
 * row for each file, so that no process holds the whole site in its memory
 * and every process serves the same files. Rows are written in generations:
 * a publication writes only the files that changed, as a new generation,
 * then makes it the live one in one step. Until that step every visitor gets
 * the generation before, whole.
 *
 * Nothing here is backed up: it is all drawn again from the site's content.
 * The search index lives beside it, made from the same drawn pages, with what
 * each database has for it: FTS5 in SQLite, `tsvector` in Postgres and
 * `FULLTEXT` in MySQL.
 */
import type { Database } from './store.ts';

/** One file of the built site, as kept. */
export interface BuiltRow {
  path: string;
  /** What the file was drawn from, as a hash: drawn again only when this changes. */
  inputs: string;
  /** Its bytes; null for a file the site no longer has. */
  body: Uint8Array | null;
  /** What the runtime reads of it besides its bytes (a page's place in the editor), as JSON. */
  info: string;
}

/** The live generation, and the version of the site it was built from. */
export interface BuiltLive {
  gen: number;
  version: string;
  /** The characters of every page drawn since the last whole build, for the fonts the stylesheet names (ADR 0085 d6). */
  chars: number[];
  /** The typefaces named in those pages, the same way. */
  fonts: string[];
  /** When the last whole build was made: the characters start again from it. */
  whole: string;
  /** When it was made live, in ms: what came before is forgotten only a while after. */
  at: number;
  /** The generations up to this one have had what they replaced forgotten. */
  vacuumed: number;
}

/** One page as search keeps it. */
export interface SearchRow {
  path: string;
  language: string;
  title: string;
  text: string;
}

/** A word as search compares it: lower case, without its accents, so `paduri` finds `păduri`. */
export const foldWord = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The words of a text as search keeps them: folded, one space between. */
export const searchWords = (text: string): string[] => foldWord(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);

/**
 * A build stopped half way on purpose (ADR 0116 d3): on Cloudflare a build
 * draws for a while, keeps what it drew as the generation it was making, and
 * leaves the rest to the next one, from the site's queue. The next build
 * starts from what was drawn: a file whose inputs are the same is not drawn
 * again.
 */
export interface BuiltPause {
  /** The generation the stopped build was writing. */
  gen: number;
  /** The live generation it started from: a build from another one does not take its files. */
  from: number;
  /** The program that drew it: another program draws everything again. */
  program: string;
  /** What it had found of characters and typefaces so far. */
  chars: number[];
  fonts: string[];
}

const EMPTY: BuiltLive = { gen: 0, version: '', chars: [], fonts: [], whole: '', at: 0, vacuumed: 0 };

/** At most this many rows in one statement: well under what each database takes in parameters. */
const BATCH = 100;

export class BuiltStore {
  private made: Promise<void> | null = null;

  constructor(private readonly db: Database) {}

  /** How many rows of `columns` values go in one statement: fewer where the database takes few values (D1, ADR 0116 d2). */
  private per(columns: number): number {
    return this.db.paramsAtMost ? Math.max(1, Math.floor((this.db.paramsAtMost - 1) / columns)) : BATCH;
  }

  /** Makes the tables the first time they are needed. */
  private ready(): Promise<void> {
    this.made ??= this.db.make(schemaOf(this.db.kind));
    return this.made;
  }

  async live(): Promise<BuiltLive> {
    await this.ready();
    const row = (await this.db.rows<{ value: string }>("SELECT value FROM built_state WHERE name = 'live'"))[0];
    if (!row) return EMPTY;
    try {
      return { ...EMPTY, ...(JSON.parse(row.value) as Partial<BuiltLive>) };
    } catch {
      return EMPTY;
    }
  }

  /**
   * Takes the right to build for `ms`, or keeps it: one process builds at a
   * time, whichever it is. One that stops while building loses it when the
   * time runs out, and another takes over.
   */
  async claim(owner: string, ms: number, now = Date.now()): Promise<boolean> {
    await this.ready();
    const until = now + ms;
    if ((await this.db.changed("UPDATE built_state SET value = ?, until_ms = ? WHERE name = 'lock' AND (until_ms < ? OR value = ?)", [owner, until, now, owner])) === 1) return true;
    const held = (await this.db.rows<{ value: string }>("SELECT value FROM built_state WHERE name = 'lock'"))[0];
    // MySQL counts a row set to what it held as unchanged: the owner asking again within the same millisecond.
    if (held) return held.value === owner;
    try {
      await this.db.run("INSERT INTO built_state (name, value, until_ms) VALUES ('lock', ?, ?)", [owner, until]);
      return true;
    } catch {
      // Another process made the row first: it has the right.
      return false;
    }
  }

  /** Gives the right back, so the next publication does not wait for it to run out. */
  async release(owner: string): Promise<void> {
    await this.ready();
    await this.db.run("UPDATE built_state SET until_ms = 0 WHERE name = 'lock' AND value = ?", [owner]);
  }

  /** The build stopped half way, if one is waiting to go on (ADR 0116 d3). */
  async paused(): Promise<BuiltPause | null> {
    await this.ready();
    const row = (await this.db.rows<{ value: string }>("SELECT value FROM built_state WHERE name = 'paused'"))[0];
    if (!row) return null;
    try {
      const value = JSON.parse(row.value) as BuiltPause | null;
      return value && Number.isInteger(value.gen) ? value : null;
    } catch {
      return null;
    }
  }

  /** Keeps where a build stopped, or forgets it (null) once a build ends whole. */
  async pause(value: BuiltPause | null): Promise<void> {
    await this.ready();
    await this.db.run("DELETE FROM built_state WHERE name = 'paused'");
    if (value) await this.db.run("INSERT INTO built_state (name, value, until_ms) VALUES ('paused', ?, 0)", [JSON.stringify(value)]);
  }

  /** The inputs of the files written in exactly this generation, by path: what a stopped build had drawn. */
  async inputsAt(gen: number): Promise<Map<string, string>> {
    await this.ready();
    const rows = await this.db.rows<{ path: string; inputs: string }>('SELECT path, inputs FROM built_files WHERE gen = ? AND body IS NOT NULL', [gen]);
    return new Map(rows.map((row) => [row.path, row.inputs]));
  }

  /** Each live file's inputs, by its path: what a build compares with, to draw only what changed. */
  async inputs(gen: number): Promise<Map<string, string>> {
    await this.ready();
    const out = new Map<string, string>();
    const rows = await this.db.rows<{ path: string; gen: number | string; inputs: string; gone: number | string }>(
      'SELECT path, gen, inputs, CASE WHEN body IS NULL THEN 1 ELSE 0 END AS gone FROM built_files WHERE gen <= ? ORDER BY path, gen',
      [gen],
    );
    // The newest row of each path is the live one; one that says the file is gone leaves it out.
    for (const row of rows) {
      if (Number(row.gone)) out.delete(row.path);
      else out.set(row.path, row.inputs);
    }
    return out;
  }

  /** Writes files of a generation that is not live yet: nobody reads them until `flip`. */
  async write(gen: number, rows: BuiltRow[]): Promise<void> {
    await this.ready();
    const per = this.per(6);
    for (let i = 0; i < rows.length; i += per) {
      const some = rows.slice(i, i + per);
      const values = some.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
      const params = some.flatMap((row) => [row.path, gen, row.inputs, row.body ? hashOf(row.body) : '', row.body, row.info]);
      // A generation written again (a build that stopped half way, taken over) replaces its own rows.
      await this.db.run(`DELETE FROM built_files WHERE gen = ? AND path IN (${some.map(() => '?').join(', ')})`, [gen, ...some.map((row) => row.path)]);
      await this.db.run(`INSERT INTO built_files (path, gen, inputs, hash, body, info) VALUES ${values}`, params);
    }
  }

  /** Makes a generation the live one: from the next request on, every visitor gets it. */
  async flip(live: BuiltLive): Promise<void> {
    await this.ready();
    const value = JSON.stringify(live);
    if ((await this.db.changed("UPDATE built_state SET value = ?, until_ms = 0 WHERE name = 'live'", [value])) === 0) {
      if ((await this.db.rows("SELECT 1 AS found FROM built_state WHERE name = 'live'")).length === 0) await this.db.run("INSERT INTO built_state (name, value, until_ms) VALUES ('live', ?, 0)", [value]);
    }
  }

  /** One file as the generation `gen` has it: its bytes, the hash of them and what the runtime reads besides. */
  async file(path: string, gen: number): Promise<{ body: Uint8Array; hash: string; info: string } | null> {
    await this.ready();
    const row = (await this.db.rows<{ body: Uint8Array | null; hash: string; info: string }>('SELECT body, hash, info FROM built_files WHERE path = ? AND gen <= ? ORDER BY gen DESC LIMIT 1', [path, gen]))[0];
    return row?.body ? { body: new Uint8Array(row.body), hash: row.hash, info: row.info } : null;
  }

  /**
   * Forgets what no generation from `gen` on reads: for each file written in a
   * generation after `from` and up to `gen`, its older rows, and its last row
   * when that says the file is gone. Called a while after a flip, so a request
   * that read the generation before has its answer by then.
   */
  async vacuum(from: number, gen: number, newest = gen): Promise<void> {
    await this.ready();
    for (let at = from + 1; at <= gen; at++) {
      const written = (await this.db.rows<{ path: string }>('SELECT path FROM built_files WHERE gen = ?', [at])).map((row) => row.path);
      const per = this.per(1);
      for (let i = 0; i < written.length; i += per) {
        const some = written.slice(i, i + per);
        await this.db.run(`DELETE FROM built_files WHERE gen < ? AND path IN (${some.map(() => '?').join(', ')})`, [at, ...some]);
      }
      await this.db.run('DELETE FROM built_files WHERE gen = ? AND body IS NULL', [at]);
    }
    // A generation a build began and never made live: nothing will read it.
    await this.db.run('DELETE FROM built_files WHERE gen > ?', [newest + 1]);
  }

  /** Forgets the whole built site: the next build draws everything. */
  async clear(): Promise<void> {
    await this.ready();
    await this.db.run('DELETE FROM built_files');
    await this.db.run("DELETE FROM built_state WHERE name = 'live'");
    await this.db.run('DELETE FROM search_docs');
  }

  /** Puts these pages in the search index, in place of what it had at their paths, and takes those at `gone` out. */
  async index(rows: SearchRow[], gone: string[]): Promise<void> {
    await this.ready();
    const paths = [...new Set([...rows.map((r) => r.path), ...gone])];
    const each = this.per(1);
    for (let i = 0; i < paths.length; i += each) {
      const some = paths.slice(i, i + each);
      await this.db.run(`DELETE FROM search_docs WHERE path IN (${some.map(() => '?').join(', ')})`, some);
    }
    const per = this.per(6);
    for (let i = 0; i < rows.length; i += per) {
      const some = rows.slice(i, i + per);
      const values = some.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
      const params = some.flatMap((r) => [r.path, r.language, r.title, r.text, searchWords(r.title).join(' '), searchWords(r.text).join(' ')]);
      await this.db.run(`INSERT INTO search_docs (path, language, title, body, ftitle, fbody) VALUES ${values}`, params);
    }
  }

  /**
   * The pages with every word of the query in a language, best first: those
   * with the words in their title before the rest. Each word also finds the
   * longer words it begins (`pad` finds `paduri`).
   */
  async search(query: string, language: string, limit: number): Promise<SearchRow[]> {
    await this.ready();
    // Letters and digits only reach the database: nothing a visitor types is read as the search's own syntax.
    const words = [...new Set(searchWords(query))].slice(0, 8);
    if (words.length === 0) return [];
    type Found = { path: string; language: string; title: string; body: string };
    let rows: Found[];
    if (this.db.kind === 'sqlite') {
      rows = await this.db.rows<Found>(
        'SELECT path, language, title, body FROM search_docs WHERE search_docs MATCH ? AND language = ? ORDER BY bm25(search_docs, 0, 0, 0, 0, 10.0, 1.0), path LIMIT ?',
        [words.map((w) => `"${w}"*`).join(' AND '), language, limit],
      );
    } else if (this.db.kind === 'postgres') {
      rows = await this.db.rows<Found>(
        'SELECT path, language, title, body FROM search_docs WHERE doc @@ to_tsquery(\'simple\', ?) AND language = ? ORDER BY ts_rank(doc, to_tsquery(\'simple\', ?)) DESC, path LIMIT ?',
        [words.map((w) => `${w}:*`).join(' & '), language, words.map((w) => `${w}:*`).join(' & '), limit],
      );
    } else {
      // MySQL's index leaves out words shorter than three letters: those are looked for in what it finds, or, alone, word by word.
      const long = words.filter((w) => w.length >= 3);
      const short = words.filter((w) => w.length < 3);
      const against = long.map((w) => `+${w}*`).join(' ');
      const found = long.length
        ? await this.db.rows<Found & { ftitle: string; fbody: string }>(
            'SELECT path, language, title, body, ftitle, fbody FROM search_docs WHERE MATCH(ftitle, fbody) AGAINST (? IN BOOLEAN MODE) AND language = ? ORDER BY (MATCH(ftitle) AGAINST (? IN BOOLEAN MODE)) * 10 + MATCH(ftitle, fbody) AGAINST (? IN BOOLEAN MODE) DESC, path LIMIT ?',
            [against, language, against, against, short.length ? limit * 10 : limit],
          )
        : await this.db.rows<Found & { ftitle: string; fbody: string }>(
            `SELECT path, language, title, body, ftitle, fbody FROM search_docs WHERE language = ? AND ${short.map(() => "CONCAT(' ', ftitle, ' ', fbody) LIKE ?").join(' AND ')} ORDER BY path LIMIT ?`,
            [language, ...short.map((w) => `% ${w}%`), limit],
          );
      rows = found.filter((r) => short.every((w) => ` ${r.ftitle} ${r.fbody}`.includes(` ${w}`))).slice(0, limit);
    }
    return rows.map((r) => ({ path: r.path, language: r.language, title: r.title, text: r.body }));
  }
}

const hashOf = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha1').update(bytes).digest('base64url');

/** The built site's tables, as each database writes them. None is in a backup (ADR 0099 d1). */
function schemaOf(kind: Database['kind']): string[] {
  if (kind === 'sqlite') {
    return [
      'CREATE TABLE IF NOT EXISTS built_files (path TEXT NOT NULL, gen INTEGER NOT NULL, inputs TEXT NOT NULL, hash TEXT NOT NULL, body BLOB, info TEXT NOT NULL, PRIMARY KEY (path, gen))',
      'CREATE INDEX IF NOT EXISTS built_files_gen ON built_files (gen)',
      'CREATE TABLE IF NOT EXISTS built_state (name TEXT PRIMARY KEY, value TEXT NOT NULL, until_ms INTEGER NOT NULL)',
      // The folded words are what is searched; the title and body as written are what a result shows.
      `CREATE VIRTUAL TABLE IF NOT EXISTS search_docs USING fts5(path UNINDEXED, language UNINDEXED, title UNINDEXED, body UNINDEXED, ftitle, fbody, tokenize = 'unicode61 remove_diacritics 2')`,
    ];
  }
  if (kind === 'postgres') {
    return [
      'CREATE TABLE IF NOT EXISTS built_files (path VARCHAR(512) NOT NULL, gen INTEGER NOT NULL, inputs VARCHAR(64) NOT NULL, hash VARCHAR(40) NOT NULL, body BYTEA, info TEXT NOT NULL, PRIMARY KEY (path, gen))',
      'CREATE INDEX IF NOT EXISTS built_files_gen ON built_files (gen)',
      'CREATE TABLE IF NOT EXISTS built_state (name VARCHAR(40) PRIMARY KEY, value TEXT NOT NULL, until_ms BIGINT NOT NULL)',
      "CREATE TABLE IF NOT EXISTS search_docs (path VARCHAR(512) PRIMARY KEY, language VARCHAR(40) NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, ftitle TEXT NOT NULL, fbody TEXT NOT NULL, doc tsvector GENERATED ALWAYS AS (setweight(to_tsvector('simple', ftitle), 'A') || setweight(to_tsvector('simple', fbody), 'B')) STORED)",
      'CREATE INDEX IF NOT EXISTS search_docs_doc ON search_docs USING GIN (doc)',
    ];
  }
  const table = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';
  return [
    `CREATE TABLE IF NOT EXISTS built_files (path VARCHAR(512) NOT NULL, gen INTEGER NOT NULL, inputs VARCHAR(64) NOT NULL, hash VARCHAR(40) NOT NULL, body LONGBLOB, info TEXT NOT NULL, PRIMARY KEY (path, gen), KEY built_files_gen (gen)) ${table}`,
    `CREATE TABLE IF NOT EXISTS built_state (name VARCHAR(40) PRIMARY KEY, value TEXT NOT NULL, until_ms BIGINT NOT NULL) ${table}`,
    // FULLTEXT compares words by the table's collation: the folded columns are already lower case and without accents.
    `CREATE TABLE IF NOT EXISTS search_docs (path VARCHAR(512) PRIMARY KEY, language VARCHAR(40) NOT NULL, title TEXT NOT NULL, body MEDIUMTEXT NOT NULL, ftitle TEXT NOT NULL, fbody MEDIUMTEXT NOT NULL, FULLTEXT KEY search_words (ftitle, fbody), FULLTEXT KEY search_title (ftitle)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
  ];
}

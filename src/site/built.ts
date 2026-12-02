/**
 * The published site as the server keeps it (ADR 0099): built into the
 * database, a file at a time, and drawn again only where a publication
 * changed something. One process builds at a time, whichever it is; every
 * process serves the live generation from the database, so none holds the
 * whole site in memory. While a build runs, visitors get the generation
 * before it, whole; a build that ends within {@link WAIT_MS} is waited for, so
 * whoever just published sees the change at once.
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type BuildOut, publishedSite } from './export.ts';
import { type BuiltLive, type BuiltRow, BuiltStore, type SearchRow } from './built-store.ts';
import { searchIndex } from './search.ts';
import type { Store } from './store.ts';
import type { EditTarget } from './admin-bar.ts';
import { VERSION } from './version.ts';

/** How long a request waits for a build under way before it is given the generation before (ADR 0099 d2). */
export const WAIT_MS = 1000;

/** How long the right to build is taken for; a build renews it as it goes. */
const CLAIM_MS = 60_000;

/** How many drawn files are written to the database at once. */
const FLUSH = 200;

/** How long after a generation is made live the rows it replaced are forgotten: every request has its answer by then. */
const FORGET_AFTER_MS = 10_000;

/** How many bytes of files read from the database a process keeps at hand, newest first. */
const KEPT_BYTES = 32 * 1024 * 1024;

/** One file of the live site. */
export interface BuiltFile {
  body: Uint8Array;
  /** The hash of its bytes: its ETag (ADR 0099 d5). */
  hash: string;
  /** What it is in the editor, for a page or an entry (ADR 0075). */
  target: EditTarget | null;
}

/** What a build did, for the log and the benchmarks. */
export interface BuildReport {
  gen: number;
  /** Files of the site, drawn now or kept. */
  files: number;
  /** Files drawn now. */
  drawn: number;
  /** Files the site no longer has. */
  gone: number;
  ms: number;
}

const TEXT = /\.(html|css|xml|txt|json|js)$/;
const decoder = new TextDecoder();
/** A text file of the site as a string; anything else as its bytes. */
export const contentsOf = (path: string, body: Uint8Array): string | Uint8Array => (TEXT.test(path) ? decoder.decode(body) : body);

let stamp: Promise<string> | null = null;
/**
 * What the program that draws the site is: its version and, run from its
 * sources, when each of them last changed. A program that draws differently
 * draws every file again (ADR 0099 d3).
 */
export function programStamp(): Promise<string> {
  stamp ??= (async () => {
    // A compiled program carries its sources inside: its version says what it is.
    if (Bun.main.startsWith('/$bunfs/') || /^[A-Z]:\\~BUN\\/.test(Bun.main)) return VERSION;
    const root = join(import.meta.dir, '..', '..');
    const parts: string[] = [VERSION];
    for (const dir of ['src/core', 'src/blocks', 'src/site', 'src/parts', 'languages']) {
      const names = await readdir(join(root, dir), { recursive: true }).catch(() => [] as string[]);
      for (const name of names.sort()) {
        const found = await stat(join(root, dir, name)).catch(() => null);
        if (found?.isFile()) parts.push(`${dir}/${name}:${found.size}:${Math.floor(found.mtimeMs)}`);
      }
    }
    return Bun.hash(parts.join('\n')).toString(36);
  })();
  return stamp;
}

export class SiteBuilder {
  readonly kept: BuiltStore;
  private readonly owner = crypto.randomUUID();
  private live: { at: number; value: Promise<BuiltLive> } | null = null;
  private running: Promise<BuildReport | null> | null = null;
  private again = false;
  private cache = new Map<string, BuiltFile | null>();
  private cached = 0;
  private stopped = false;
  /** The inputs of every file of the generation this process made last: the next build compares with them. */
  private made: { gen: number; inputs: Map<string, string> } | null = null;

  constructor(
    private readonly store: Store,
    private readonly options: {
      now?: () => number;
      /** How often the live generation is asked of the database. */
      freshMs?: number;
      log?: (line: string) => void;
      /** What a site version is read as: the runtime asks the store at most once in a while. */
      version?: () => Promise<string>;
    } = {},
  ) {
    this.kept = new BuiltStore(store.database());
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** The live generation, asked of the database at most once in `freshMs`: another process may have made a new one. */
  current(): Promise<BuiltLive> {
    const fresh = this.options.freshMs ?? 1000;
    if (!this.live || this.now() - this.live.at >= fresh) this.live = { at: this.now(), value: this.kept.live() };
    return this.live.value;
  }

  /**
   * The live generation once it is the site's current version: builds it when
   * it is not, and waits for that build for at most {@link WAIT_MS}, or until
   * it ends when nothing was ever built.
   */
  async ready(): Promise<BuiltLive> {
    const [live, version] = await Promise.all([this.current(), this.version()]);
    if (live.version === version && live.gen > 0) return live;
    const build = this.start();
    const waited = live.gen === 0 ? await build : await Promise.race([build, Bun.sleep(WAIT_MS).then(() => undefined)]);
    if (waited === undefined) return live;
    this.live = { at: this.now(), value: this.kept.live() };
    return this.live.value;
  }

  private version(): Promise<string> {
    return this.options.version ? this.options.version() : this.store.siteVersion();
  }

  /** Starts a build unless one is under way here; one asked for meanwhile follows it. */
  start(): Promise<BuildReport | null> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const run = (async (): Promise<BuildReport | null> => {
      let report: BuildReport | null = null;
      do {
        this.again = false;
        report = (await this.build().catch((error: unknown) => {
          this.options.log?.(`The site was not built: ${error instanceof Error ? error.message : String(error)}`);
          return null;
        })) ?? report;
      } while (this.again && !this.stopped);
      return report;
    })();
    this.running = run;
    void run.finally(() => {
      if (this.running === run) this.running = null;
    });
    return run;
  }

  /** One file of the live site, or null. */
  async file(path: string): Promise<BuiltFile | null> {
    const live = await this.ready();
    if (live.gen === 0) return null;
    const key = `${live.gen}\n${path}`;
    if (this.cache.has(key)) {
      const found = this.cache.get(key) as BuiltFile | null;
      // The newest at the end: what is asked for often stays.
      this.cache.delete(key);
      this.cache.set(key, found);
      return found;
    }
    const row = await this.kept.file(path, live.gen);
    let info: { target?: EditTarget } = {};
    try {
      info = row ? (JSON.parse(row.info) as { target?: EditTarget }) : {};
    } catch {
      info = {};
    }
    const found = row ? { body: row.body, hash: row.hash, target: info.target ?? null } : null;
    this.cache.set(key, found);
    this.cached += found?.body.length ?? 0;
    for (const [old, kept] of this.cache) {
      if (this.cached <= KEPT_BYTES) break;
      this.cache.delete(old);
      this.cached -= kept?.body.length ?? 0;
    }
    return found;
  }

  /** The pages search finds, best first (ADR 0099 d4). */
  async search(query: string, language: string, limit: number): Promise<SearchRow[]> {
    const live = await this.ready();
    return live.gen === 0 ? [] : this.kept.search(query, language, limit);
  }

  /**
   * Builds the site's current version, if no process has. Draws only the
   * files whose inputs changed, writes them as a new generation, then makes
   * it live in one step. A site that cannot be built (nothing published, a
   * picture it does not have) is served as no site, as it always was.
   */
  async build(): Promise<BuildReport | null> {
    const began = performance.now();
    if (!(await this.kept.claim(this.owner, CLAIM_MS, Date.now()))) {
      // Another process is building: its generation is read once it is live.
      return null;
    }
    try {
      const version = await this.store.siteVersion();
      const live = await this.kept.live();
      if (live.version === version && live.gen > 0) return null;
      const program = await programStamp();
      const whole = live.whole !== program;
      // A program that draws differently draws every file again, and forgets those it no longer makes all the same.
      // Read from the database unless this process made the live generation itself, and so knows it.
      const before = this.made?.gen === live.gen ? this.made.inputs : await this.kept.inputs(live.gen);
      this.made = null;
      const gen = live.gen + 1;
      const rows: BuiltRow[] = [];
      const found: SearchRow[] = [];
      /** Pages drawn now that search keeps none of: behind a password, for members, hidden from search engines, a list. */
      const unfound: string[] = [];
      let drawn = 0;
      let renewed = Date.now();
      const flush = async (): Promise<void> => {
        if (rows.length) await this.kept.write(gen, rows.splice(0));
        if (found.length || unfound.length) await this.kept.index(found.splice(0), unfound.splice(0));
        if (Date.now() - renewed > CLAIM_MS / 4) {
          await this.kept.claim(this.owner, CLAIM_MS, Date.now());
          renewed = Date.now();
        }
      };
      const after = new Map(before);
      const media = new Set<string>();
      for (const item of await this.store.media()) media.add(item.name);
      for (const size of Object.values(await this.store.mediaSizes())) for (const variant of size.variants) media.add(variant);
      const out: BuildOut = {
        drawn: (path) => (whole ? undefined : before.get(path)),
        put: async (path, body, inputs, target) => {
          drawn++;
          after.set(path, inputs);
          const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
          rows.push({ path, inputs, body: bytes, info: JSON.stringify(target ? { target } : {}) });
          // What search finds is read from each page as it is drawn; a page search keeps none of says so itself.
          if (typeof body === 'string' && path.endsWith('index.html')) {
            const doc = searchIndex(new Map([[path, body]]))[0];
            if (doc) found.push({ path: doc.path, language: doc.language ?? '', title: doc.title, text: doc.text });
            else unfound.push(`/${path.slice(0, -'index.html'.length)}`);
          }
          if (rows.length >= FLUSH) await flush();
        },
        chars: new Set(whole ? [] : live.chars),
        fonts: new Set(whole ? [] : live.fonts),
        media,
      };
      let paths: Set<string>;
      try {
        paths = new Set((await publishedSite(this.store, true, undefined, out, program)).keys());
      } catch (error) {
        this.options.log?.(`The site was not built: ${error instanceof Error ? error.message : String(error)}`);
        rows.length = 0;
        found.length = 0;
        unfound.length = 0;
        paths = new Set();
      }
      await flush();
      const gone = [...before.keys()].filter((path) => !paths.has(path));
      for (const path of gone) after.delete(path);
      for (let i = 0; i < gone.length; i += FLUSH) {
        const some = gone.slice(i, i + FLUSH);
        await this.kept.write(
          gen,
          some.map((path) => ({ path, inputs: '', body: null, info: '{}' })),
        );
      }
      // The pages search found are dropped with them; a page drawn empty of words, too.
      const unsearched = gone.filter((path) => path.endsWith('index.html')).map((path) => `/${path.slice(0, -'index.html'.length)}`);
      if (unsearched.length) await this.kept.index([], unsearched);
      // What the generations before replaced is forgotten once nobody can be reading them.
      const forget = Date.now() - live.at > FORGET_AFTER_MS && live.gen > live.vacuumed;
      await this.kept.flip({ gen, version, chars: [...out.chars], fonts: [...out.fonts], whole: program, at: Date.now(), vacuumed: forget ? live.gen : live.vacuumed });
      this.live = null;
      this.made = { gen, inputs: after };
      if (forget) await this.kept.vacuum(live.vacuumed, live.gen);
      const report = { gen, files: paths.size, drawn, gone: gone.length, ms: Math.round(performance.now() - began) };
      return report;
    } finally {
      await this.kept.release(this.owner);
    }
  }

  stop(): void {
    this.stopped = true;
  }
}

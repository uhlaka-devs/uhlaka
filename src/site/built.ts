/**
 * The published site as the server keeps it (ADR 0099): built into the
 * database, a file at a time, and drawn again only where a publication
 * changed something. One process builds at a time, whichever it is; every
 * process serves the live generation from the database, so none holds the
 * whole site in memory. While a build runs, visitors get the generation
 * before it, whole; a build that ends within {@link WAIT_MS} is waited for, so
 * whoever just published sees the change at once.
 */
import { METRICS } from './metrics.ts';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type BuildOut, publishedSite } from './export.ts';
import { type BuiltLive, type BuiltRow, BuiltStore, type SearchRow } from './built-store.ts';
import { searchIndex } from './search.ts';
import { type Frame, joinedBytes, PART_START, partOf } from './frame.ts';
import type { Store } from './store.ts';
import { type ContentType, listed, normalizePost, type Post } from '../core/index.ts';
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

/** How many files are drawn between two collections of what they left behind. */
const COLLECT_EVERY = 10_000;

/** How many entries published at once are still drawn first, before the lists (ADR 0099 d9): more is an import, drawn as it comes. */
const FIRST_MAX = 50;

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
  /** When what was just published was live, before the lists it moves (ADR 0099 d9); the whole build when it was not drawn first. */
  shownMs: number;
  /** It stopped at its time's end, to go on in the next build (ADR 0116 d3): nothing it drew is live yet. */
  paused?: boolean;
}

/** The fewest files a build stopped at its time's end has drawn (ADR 0116 d3). */
const PART_MIN = 25;

/** Thrown inside a build that has drawn for as long as it may. */
const PAUSED = Symbol('paused');

const TEXT = /\.(html|css|xml|txt|json|js)$/;
const PART_BYTES = new TextEncoder().encode(PART_START);
const startsWith = (body: Uint8Array, start: Uint8Array): boolean => body.length >= start.length && start.every((byte, i) => body[i] === byte);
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
  /**
   * Each type's published entries as this process last read them, with the
   * text each was read from (ADR 0099 d8): an entry whose text is the same is
   * the same object, and nothing worked out of it is worked out again.
   */
  private read = new Map<string, { texts: Map<string, { text: bigint; post: Post }>; type: string; list: Post[] }>();
  /** Resolved each time something just published is live, before the rest of its build. */
  private shownNow: { promise: Promise<void>; resolve: () => void } | null = null;

  constructor(
    private readonly store: Store,
    private readonly options: {
      now?: () => number;
      /** How often the live generation is asked of the database. */
      freshMs?: number;
      log?: (line: string) => void;
      /** What a site version is read as: the runtime asks the store at most once in a while. */
      version?: () => Promise<string>;
      /**
       * How long one build may draw before it keeps what it drew and stops
       * (ADR 0116 d3): on Cloudflare, where an invocation has a time of its
       * own. Unset on a server, where a build runs to its end.
       */
      budgetMs?: number;
      /** Told when a build stopped at its time's end: the Worker puts the rest on its queue. */
      onPaused?: () => void;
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
    const shown = this.shownNow?.promise.then(() => 'shown' as const);
    const waited = live.gen === 0 ? await build : await Promise.race([build, ...(shown ? [shown] : []), Bun.sleep(WAIT_MS).then(() => undefined)]);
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
    let resolve = (): void => {};
    this.shownNow = { promise: new Promise<void>((done) => (resolve = done)), resolve: () => resolve() };
    const run = (async (): Promise<BuildReport | null> => {
      let report: BuildReport | null = null;
      do {
        this.again = false;
        const made = await this.build().catch((error: unknown) => {
          this.options.log?.(`The site was not built: ${error instanceof Error ? error.message : String(error)}`);
          METRICS.build(null);
          return null;
        });
        // Counted for /_/metrics (ADR 0110 d4): a build this process made, not one it found made.
        if (made) METRICS.build(made);
        report = made ?? report;
        if (made?.paused) {
          this.options.onPaused?.();
          break;
        }
      } while (this.again && !this.stopped);
      return report;
    })();
    this.running = run;
    void run.finally(() => {
      this.shownNow?.resolve();
      if (this.running === run) this.running = null;
    });
    return run;
  }

  /** The build under way in this process, if one is: a Worker keeps its invocation open until it ends (ADR 0116 d3). */
  pending(): Promise<BuildReport | null> | null {
    return this.running;
  }

  /** One file of the live site, or null. */
  async file(path: string): Promise<BuiltFile | null> {
    const live = await this.ready();
    if (live.gen === 0) return null;
    const key = `${live.gen}\n${path}`;
    METRICS.cached(this.cache.has(key));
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
    let found = row ? { body: row.body, hash: row.hash, target: info.target ?? null } : null;
    // A page kept apart from its frame is joined with it here (ADR 0113 d3): its ETag is both their hashes.
    if (found && startsWith(found.body, PART_BYTES)) found = await this.joined(found, live.gen);
    this.cache.set(key, found);
    this.cached += found?.body.length ?? 0;
    for (const [old, kept] of this.cache) {
      if (this.cached <= KEPT_BYTES) break;
      this.cache.delete(old);
      this.cached -= kept?.body.length ?? 0;
    }
    return found;
  }

  /** The frames of the live generation, read once: a few dozen at most (ADR 0113 d3). */
  private frames = new Map<string, { gen: number; hash: string; frame: Frame } | null>();

  private async frameOf(path: string, gen: number): Promise<{ hash: string; frame: Frame } | null> {
    const key = `${gen}\n${path}`;
    if (this.frames.has(key)) return this.frames.get(key) ?? null;
    const row = await this.kept.file(path, gen);
    const found = row ? { gen, hash: row.hash, frame: JSON.parse(decoder.decode(row.body)) as Frame } : null;
    // Only the live generation's are kept.
    for (const [old, kept] of this.frames) if (kept === null || kept.gen !== gen) this.frames.delete(old);
    this.frames.set(key, found);
    return found;
  }

  private async joined(file: BuiltFile, gen: number): Promise<BuiltFile | null> {
    const part = partOf(file.body);
    const frame = part ? await this.frameOf(part.head.frame, gen) : null;
    return part && frame ? { body: joinedBytes(frame.frame, part), hash: Bun.hash(`${frame.hash} ${file.hash}`).toString(36), target: file.target } : null;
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
      // A build that stopped half way from this same generation is gone on with: what it drew is not drawn again (ADR 0116 d3).
      const pause = await this.kept.paused();
      const going = pause && pause.from === live.gen && pause.gen > live.gen && pause.program === program ? pause : null;
      const until = this.options.budgetMs ? Date.now() + this.options.budgetMs : 0;
      const resumed = going ? await this.kept.inputsAt(going.gen) : new Map<string, string>();
      // A program that draws differently draws every file again, and forgets those it no longer makes all the same.
      // Read from the database unless this process made the live generation itself, and so knows it.
      const before = going ? await this.kept.inputs(going.gen) : this.made?.gen === live.gen ? this.made.inputs : await this.kept.inputs(live.gen);
      // A build that read the generation from the database read no entries either: every one is new to it.
      const known = !going && this.made?.gen === live.gen;
      const hadFiles = before.size > 0;
      this.made = null;
      let gen = going ? going.gen : live.gen + 1;
      let shownMs = 0;
      const rows: BuiltRow[] = [];
      const found: SearchRow[] = [];
      /** Pages drawn now that search keeps none of: behind a password, for members, hidden from search engines, a list. */
      const unfound: string[] = [];
      let drawn = 0;
      let renewed = Date.now();
      let written = 0;
      const flush = async (): Promise<void> => {
        written += rows.length;
        if (rows.length) await this.kept.write(gen, rows.splice(0));
        // What was drawn and written is let go of now, not when the process next asks for memory: a large site's build stays small.
        if (written >= COLLECT_EVERY) {
          written = 0;
          Bun.gc(true);
        }
        if (found.length || unfound.length) await this.kept.index(found.splice(0), unfound.splice(0));
        if (Date.now() - renewed > CLAIM_MS / 4) {
          await this.kept.claim(this.owner, CLAIM_MS, Date.now());
          renewed = Date.now();
        }
      };
      // The inputs as they are after this build: those before, changed in place as files are drawn (each is asked for before it is drawn).
      const after = before;
      /** The entries published since this process last read them, by `type/slug`. */
      const first = new Set<string>();
      const times: Record<string, string> = {};
      const media = new Set<string>();
      for (const item of await this.store.media()) media.add(item.document ? `documents/${item.document.name}` : item.name);
      for (const size of Object.values(await this.store.mediaSizes())) for (const variant of size.variants) media.add(variant);
      const out: BuildOut = {
        drawn: (path) => (whole ? resumed.get(path) : before.get(path)),
        put: async (path, body, inputs, target, whole) => {
          drawn++;
          after.set(path, inputs);
          const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
          rows.push({ path, inputs, body: bytes, info: JSON.stringify(target ? { target } : {}) });
          // What search finds is read from each page as it is drawn; a page search keeps none of says so itself.
          if (typeof body === 'string' && path.endsWith('index.html')) {
            const doc = searchIndex(new Map([[path, whole ?? body]]))[0];
            if (doc) found.push({ path: doc.path, language: doc.language ?? '', title: doc.title, text: doc.text });
            else unfound.push(`/${path.slice(0, -'index.html'.length)}`);
          }
          if (rows.length >= FLUSH) await flush();
          // Drawn as long as it may (ADR 0116 d3): what it drew is kept, and the next build goes on from it.
          // At least PART_MIN files each time, so a few files drawn every time (the stylesheet, the sitemap) never hold it in place.
          if (until && drawn >= PART_MIN && Date.now() > until && !this.stopped) {
            await flush();
            await this.kept.pause({ gen, from: live.gen, program, chars: [...out.chars], fonts: [...out.fonts] });
            throw PAUSED;
          }
        },
        chars: new Set([...(whole ? [] : live.chars), ...(going?.chars ?? [])]),
        fonts: new Set([...(whole ? [] : live.fonts), ...(going?.fonts ?? [])]),
        media,
        paths: new Set(),
        entries: (type) => this.entries(type, known ? first : null, times),
        times,
        first,
        // What was just published, live now, before the lists it moves: the rest of the build is a generation of its own.
        shown: async (frames = false) => {
          // Not on a site that had no files yet: half of it would be shown. Nor while going on from a stopped build.
          if (whole || !known || !hadFiles || going) return;
          if (!frames && (first.size === 0 || first.size > FIRST_MAX)) return;
          await flush();
          await this.kept.flip({ ...live, gen, chars: [...out.chars], fonts: [...out.fonts], at: Date.now() });
          this.live = null;
          shownMs = Math.round(performance.now() - began);
          this.shownNow?.resolve();
          gen++;
        },
      };
      let paths: Set<string>;
      try {
        await publishedSite(this.store, true, undefined, out, program);
        paths = out.paths as Set<string>;
      } catch (error) {
        if (error === PAUSED) {
          const ms = Math.round(performance.now() - began);
          return { gen, files: out.paths?.size ?? 0, drawn, gone: 0, ms, shownMs: ms, paused: true };
        }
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
      if (pause) await this.kept.pause(null);
      this.live = null;
      this.made = { gen, inputs: after };
      if (forget) await this.kept.vacuum(live.vacuumed, live.gen, gen);
      // What the build left behind is let go of before the next one makes more.
      Bun.gc(true);
      const ms = Math.round(performance.now() - began);
      const report = { gen, files: paths.size, drawn, gone: gone.length, ms, shownMs: shownMs || ms };
      return report;
    } finally {
      await this.kept.release(this.owner);
    }
  }

  /**
   * A type's published entries, in the order its list shows them: those whose
   * text is the same as when this process last read it are the same objects
   * (ADR 0099 d8). The others are noted in `changed`, to be drawn first.
   */
  private async entries(type: ContentType, changed: Set<string> | null, times: Record<string, string>): Promise<Post[]> {
    const rows = await this.store.publishedTexts(type.id);
    for (const row of rows) if (row.published_at) times[`${type.id}/${row.slug}`] = String(row.published_at);
    const shape = JSON.stringify(type);
    const had = this.read.get(type.id);
    const before = had?.type === shape ? had.texts : new Map<string, { text: bigint; post: Post }>();
    const texts = new Map<string, { text: bigint; post: Post }>();
    let moved = rows.length !== before.size;
    for (const row of rows) {
      const kept = before.get(row.slug);
      // The text's hash is kept, not the text: a few MB for 100,000 entries, not hundreds.
      const text = BigInt(Bun.hash(row.published));
      if (kept?.text === text) {
        texts.set(row.slug, kept);
        continue;
      }
      moved = true;
      changed?.add(`${type.id}/${row.slug}`);
      texts.set(row.slug, { text, post: normalizePost(JSON.parse(row.published), undefined, type).post });
    }
    const list = !moved && had?.type === shape ? had.list : listed(type, [...texts.values()].map((one) => one.post));
    this.read.set(type.id, { texts, type: shape, list });
    return list;
  }

  stop(): void {
    this.stopped = true;
  }
}

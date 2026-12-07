/**
 * How publishing scales (ADR 0099): a site of N entries, built once whole,
 * then one entry changed, one added and the site's name changed, each built
 * again; then pages and searches served as a visitor asks for them, many
 * visitors at once over HTTP, and the server started again (ADR 0111).
 *
 *   bun bench/publish.ts [entries] [--gate] [--db=<address>] [--out=<file>]
 *
 * Prints what it measured as JSON and writes it to bench/results/latest.json
 * (or `--out`). With `--gate`, fails when a number is past what docs/adr/0099
 * promises for that size: every pull request runs it on 20,000 entries.
 * `bun run bench` runs it for 1,000, 20,000 and 100,000 (bench/all.ts).
 */
import { readFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { benchPost, makeBenchSite } from './site.ts';
import { SiteBuilder } from '../src/site/built.ts';
import { Store } from '../src/site/store.ts';
import { startRuntime } from '../src/site/runtime.ts';

const args = process.argv.slice(2);
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 20_000);
const gate = args.includes('--gate');
const given = args.find((a) => a.startsWith('--db='))?.slice(5);
const out = args.find((a) => a.startsWith('--out='))?.slice(6);

/** What a publication may take: the gate (ADR 0099 d7), on 20,000 entries for every pull request. */
export const LIMITS = {
  /** One entry changed, until visitors see it (ADR 0099 d9). */
  editMs: 1000,
  /** One entry added, until visitors see it: its page, before the lists it moves. */
  addMs: 1000,
  /** The site renamed, until visitors see it: only the frames are drawn (ADR 0113). */
  siteRenamedMs: 1000,
  /** A link added to the menu, the same. */
  menuChangedMs: 1000,
  /** One entry changed, until the rest of the site is drawn again, in the background. */
  editAllMs: 3000,
  /** One entry added, until every list it moved is drawn again. */
  addAllMs: 8000,
  /** A page served from what was built, p95. */
  pageP95Ms: 20,
  /** A search, p95. */
  searchP95Ms: 50,
  /** What the process held at most, in MB. */
  rssMb: 1024,
  /** Pages asked over HTTP by 32 visitors at once that failed (ADR 0111 d2). */
  httpFailed: 0,
  /** The same pages, p99. */
  httpP99Ms: 100,
  /** The server started again, until its first page. */
  startMs: 2000,
};

/** The same on 100,000 entries, every night: seen within a second, on a server of 2 GB (ADR 0099 d9). */
export const LIMITS_100K: typeof LIMITS = { ...LIMITS, editAllMs: 8000, addAllMs: 45_000, searchP95Ms: 150, rssMb: 2000 };

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-bench-'));
const address = given ?? join(dir, 'site.db');
const store = await makeBenchSite(address, count);
const builder = new SiteBuilder(store, { log: (line) => console.error(line) });
const at = () => new Date().toISOString();

/** The most memory the process held, as Linux counts it; elsewhere what it holds now. */
function peakMb(): number {
  let status = '';
  try {
    status = readFileSync('/proc/self/status', 'utf8');
  } catch {}
  const found = /VmHWM:\s+(\d+) kB/.exec(status);
  return found ? Math.round(Number(found[1]) / 1000) : Math.round(process.memoryUsage().rss / 1e6);
};

const timed = async (what: () => Promise<unknown>): Promise<number> => {
  const start = performance.now();
  await what();
  return Math.round((performance.now() - start) * 100) / 100;
};
/** The time under which `share` of the requests were answered, in ms, to a hundredth. */
const percentile = (all: number[], share: number): number => Math.round(([...all].sort((a, b) => a - b)[Math.ceil(all.length * share) - 1] as number) * 100) / 100;
const p95 = (all: number[]): number => percentile(all, 0.95);

const first = await builder.build();
await store.database().run('UPDATE entries SET published = ?, published_at = ? WHERE type = ? AND slug = ?', [benchPost(7, 1), at(), 'posts', 'entry-7']);
await store.touch();
const edit = await builder.build();
const added = benchPost(count);
await store.database().run('INSERT INTO entries (type, slug, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', ['posts', `entry-${count}`, added, added, at(), at()]);
await store.touch();
const add = await builder.build();
// What only the frame around every page shows (ADR 0113): the frames are drawn, not the pages.
await store.setSite({ ...(await store.site()), name: 'Bench, renamed' });
const renamed = await builder.build();
const menuBefore = await store.site();
await store.setSite({ ...menuBefore, menu: [...(menuBefore.menu ?? []), { id: 'm_bench', label: 'Elsewhere', target: { kind: 'url', href: 'https://example.com/' }, children: [] }] });
const menued = await builder.build();
// What every page holds: a width of the style (each picture's sizes) draws every page again, in the background.
const siteStyle = (await store.siteStyle()) as NonNullable<Awaited<ReturnType<typeof store.siteStyle>>>;
const [widthName] = Object.keys(siteStyle.tokens.width);
await store.setSiteStyle({ ...siteStyle, tokens: { ...siteStyle.tokens, width: { ...siteStyle.tokens.width, [widthName as string]: '61rem' } } });
await store.publishSiteStyle();
const whole = await builder.build();

// Served as visitors ask: pages already built, then searches, one at a time, in the server's own process.
const runtime = startRuntime(store, { port: 0, log: () => {} });
const get = (path: string) => runtime.fetch(new Request(`http://bench.local${path}`)).then((r) => r.arrayBuffer());
await get('/');
const pages: number[] = [];
for (let i = 0; i < 500; i++) pages.push(await timed(() => get(`/blog/entry-${(i * 37) % count}/`)));
const searches: number[] = [];
for (let i = 0; i < 100; i++) searches.push(await timed(() => get(`/_/search?q=${['harbour', 'oak kitchen', 'number 12', 'winter letter'][i % 4]}`)));

// Many visitors at once, over HTTP, from another process (ADR 0111 d2).
const loader = Bun.spawn(['bun', join(import.meta.dir, 'load.ts'), `http://127.0.0.1:${runtime.port}`, String(count), '5000', '32'], { stdout: 'pipe', stderr: 'inherit' });
const load = JSON.parse(await new Response(loader.stdout).text()) as { requests: number; atOnce: number; failed: number; seconds: number; times: number[] };
await loader.exited;
runtime.stop();
await store.close();

// The server started again on the same site, as after an update: until it answers its first page (ADR 0111 d2).
const startedAt = performance.now();
const again = await Store.open(address);
const restarted = startRuntime(again, { listen: false, log: () => {} });
await restarted.fetch(new Request('http://bench.local/')).then((r) => r.arrayBuffer());
const startMs = Math.round(performance.now() - startedAt);
restarted.stop();
await again.close();

const result = {
  entries: count,
  database: store.kind,
  files: whole?.files ?? 0,
  wholeBuildMs: first?.ms ?? 0,
  editMs: edit?.shownMs ?? 0,
  editAllMs: edit?.ms ?? 0,
  editDrawn: edit?.drawn ?? 0,
  addMs: add?.shownMs ?? 0,
  addAllMs: add?.ms ?? 0,
  addDrawn: add?.drawn ?? 0,
  siteRenamedMs: renamed?.shownMs ?? 0,
  menuChangedMs: menued?.shownMs ?? 0,
  wholeAgainMs: whole?.ms ?? 0,
  pageP50Ms: percentile(pages, 0.5),
  pageP95Ms: p95(pages),
  pageP99Ms: percentile(pages, 0.99),
  searchP50Ms: percentile(searches, 0.5),
  searchP95Ms: p95(searches),
  searchP99Ms: percentile(searches, 0.99),
  httpRequests: load.requests,
  httpAtOnce: load.atOnce,
  httpFailed: load.failed,
  httpPerSecond: Math.round(load.requests / load.seconds),
  httpP50Ms: percentile(load.times, 0.5),
  httpP95Ms: percentile(load.times, 0.95),
  httpP99Ms: percentile(load.times, 0.99),
  startMs,
  rssMb: peakMb(),
  uhlaka: (JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as { version: string }).version,
  bun: Bun.version,
  machine: { cpu: cpus()[0]?.model.trim() ?? 'unknown', cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), system: `${platform()} ${release()}` },
  at: at(),
};
console.log(JSON.stringify(result, null, 1));
await mkdir(join(import.meta.dir, 'results'), { recursive: true });
await Bun.write(out ?? join(import.meta.dir, 'results', 'latest.json'), `${JSON.stringify(result, null, 1)}\n`);
await rm(dir, { recursive: true, force: true });

if (gate) {
  const limits = count >= 100_000 ? LIMITS_100K : LIMITS;
  const past = (Object.keys(limits) as (keyof typeof limits)[]).filter((key) => result[key] > limits[key]);
  for (const key of past) console.error(`${key}: ${result[key]} is past ${limits[key]}`);
  if (past.length) process.exit(1);
}

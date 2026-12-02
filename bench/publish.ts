/**
 * How publishing scales (ADR 0099): a site of N entries, built once whole,
 * then one entry changed, one added and the site's name changed, each built
 * again; then pages and searches served as a visitor asks for them.
 *
 *   bun bench/publish.ts [entries] [--gate] [--db=<address>]
 *
 * Prints what it measured as JSON and writes it to bench/results/latest.json.
 * With `--gate`, fails when a number is past what docs/adr/0099 promises for
 * that size: every pull request runs it on 20,000 entries.
 */
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { benchPost, makeBenchSite } from './site.ts';
import { SiteBuilder } from '../src/site/built.ts';
import { startRuntime } from '../src/site/runtime.ts';

const args = process.argv.slice(2);
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 20_000);
const gate = args.includes('--gate');
const given = args.find((a) => a.startsWith('--db='))?.slice(5);

/** What a publication may take: the gate (ADR 0099 d7), on 20,000 entries for every pull request. */
export const LIMITS = {
  /** One entry changed, until visitors see it (ADR 0099 d9). */
  editMs: 1000,
  /** One entry added, until visitors see it: its page, before the lists it moves. */
  addMs: 1000,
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
const p95 = (all: number[]): number => Math.round([...all].sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1] as number * 100) / 100;

const first = await builder.build();
await store.database().run('UPDATE entries SET published = ?, published_at = ? WHERE type = ? AND slug = ?', [benchPost(7, 1), at(), 'posts', 'entry-7']);
await store.touch();
const edit = await builder.build();
const added = benchPost(count);
await store.database().run('INSERT INTO entries (type, slug, draft, published, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', ['posts', `entry-${count}`, added, added, at(), at()]);
await store.touch();
const add = await builder.build();
await store.setSite({ ...(await store.site()), name: 'Bench, renamed' });
const whole = await builder.build();

// Served as visitors ask: pages already built, then searches.
const runtime = startRuntime(store, { listen: false, log: () => {} });
const get = (path: string) => runtime.fetch(new Request(`http://bench.local${path}`)).then((r) => r.arrayBuffer());
await get('/');
const pages: number[] = [];
for (let i = 0; i < 500; i++) pages.push(await timed(() => get(`/blog/entry-${(i * 37) % count}/`)));
const searches: number[] = [];
for (let i = 0; i < 100; i++) searches.push(await timed(() => get(`/_/search?q=${['harbour', 'oak kitchen', 'number 12', 'winter letter'][i % 4]}`)));
runtime.stop();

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
  siteRenamedMs: whole?.ms ?? 0,
  pageP95Ms: p95(pages),
  searchP95Ms: p95(searches),
  rssMb: peakMb(),
  bun: Bun.version,
  at: at(),
};
console.log(JSON.stringify(result, null, 1));
await mkdir(join(import.meta.dir, 'results'), { recursive: true });
await Bun.write(join(import.meta.dir, 'results', 'latest.json'), `${JSON.stringify(result, null, 1)}\n`);
await store.close();
await rm(dir, { recursive: true, force: true });

if (gate) {
  const limits = count >= 100_000 ? LIMITS_100K : LIMITS;
  const past = (Object.keys(limits) as (keyof typeof limits)[]).filter((key) => result[key] > limits[key]);
  for (const key of past) console.error(`${key}: ${result[key]} is past ${limits[key]}`);
  if (past.length) process.exit(1);
}

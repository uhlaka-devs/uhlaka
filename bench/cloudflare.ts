/**
 * The speed figures' Cloudflare column (ADR 0116, ADR 0111): the same site of
 * N articles as `bench/publish.ts`, served by the Worker on a real Cloudflare
 * account, measured from outside as a visitor and an editor see it, then
 * taken off the account.
 *
 *   bun bench/cloudflare.ts [--sizes=1000,20000] [--name=uhlaka-bench] [--keep]
 *   bun bench/cloudflare.ts --local [--sizes=1000]
 *
 * On an account it needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
 * (Workers Scripts, D1, R2 and Queues Edit; Account Settings and Billing
 * Read) and the Workers Paid plan. For each size it makes a site with
 * `uhlaka cloudflare` from these sources (`<name>-<size>`), makes the owner,
 * writes the articles into its D1 database, and measures:
 *
 * - the whole site drawn, from the articles written until the last file is
 *   live (the queue of ADR 0116 d3 takes the parts past 20 s);
 * - an article changed and an article added, from the editor's publish until
 *   a visitor's request shows it;
 * - a page and a search, one at a time, p50 / p95 / p99;
 * - pages over HTTP, 32 visitors at once (`bench/load.ts`), per second and
 *   p50 / p95 / p99;
 * - the Worker sent again, until its first page: a cold start, as after an
 *   update.
 *
 * Every time is seen from the machine that runs it, over the internet, so it
 * holds that machine's round trip to Cloudflare, also measured and kept
 * (`roundTripMs`, `/cdn-cgi/trace`, answered by Cloudflare before the
 * Worker). Then the Worker, its queue, its D1 database and its R2 bucket are
 * deleted, in the order Cloudflare accepts, unless `--keep`.
 *
 * `--local` does the same under `wrangler dev` (Cloudflare's runtime on this
 * machine, a local D1 and R2): to try the bench itself, never published.
 *
 * Writes bench/results/cloudflare.json and prints the table the guide "How
 * fast Uhlaka is" shows. To publish, copy it to bench/figures-cloudflare.json
 * and the column to that guide (ADR 0111 d3, d4).
 */
import { Database } from 'bun:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBenchSite } from './site.ts';
import { cloudflare, jsonIn, wranglerRun, wranglerSettings, type CloudflareSite } from '../src/site/cloudflare.ts';
import { buildWorker } from '../tools/worker.ts';

const args = process.argv.slice(2);
const local = args.includes('--local');
const keep = args.includes('--keep');
const sizes = (args.find((a) => a.startsWith('--sizes='))?.slice(8) ?? (local ? '1000' : '1000,20000')).split(',').map(Number);
const prefix = args.find((a) => a.startsWith('--name='))?.slice(7) ?? 'uhlaka-bench';
const out = args.find((a) => a.startsWith('--out='))?.slice(6) ?? join(import.meta.dir, 'results', 'cloudflare.json');

/** How many requests each measure makes: fewer than on a server, since each crosses the internet. */
export const COUNTS = { pages: 200, searches: 50, http: 2000, atOnce: 32 } as const;

/** The time under which `share` of the requests were answered, in ms, to a hundredth. */
export const percentile = (all: number[], share: number): number => Math.round(([...all].sort((a, b) => a - b)[Math.ceil(all.length * share) - 1] ?? 0) * 100) / 100;

/** One value as SQLite writes it in a statement. */
export function sqlValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString('hex')}'`;
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** What the bench site holds that a visitor sees (`bench/site.ts`), as statements for D1: the site, its style, its pages and its articles, and a new published version. */
export function benchSql(file: string, version: string): string[] {
  const db = new Database(file, { readonly: true });
  const lines = ['DELETE FROM entries;', 'DELETE FROM pages;', 'DELETE FROM versions;'];
  const insert = (table: string, rows: Record<string, unknown>[], verb = 'INSERT') => {
    // D1 takes a statement of at most 100 KB: a few rows at a time.
    for (let i = 0; i < rows.length; i += 10) {
      const some = rows.slice(i, i + 10);
      const columns = Object.keys(some[0] as object);
      lines.push(`${verb} INTO ${table} (${columns.join(', ')}) VALUES ${some.map((row) => `(${columns.map((c) => sqlValue(row[c])).join(', ')})`).join(', ')};`);
    }
  };
  insert('meta', db.query("SELECT * FROM meta WHERE key IN ('site', 'theme', 'theme:published')").all() as Record<string, unknown>[], 'INSERT OR REPLACE');
  insert('pages', db.query('SELECT * FROM pages').all() as Record<string, unknown>[]);
  insert('entries', db.query('SELECT * FROM entries').all() as Record<string, unknown>[]);
  lines.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('published:version', ${sqlValue(JSON.stringify(version))});`);
  db.close();
  return lines;
}

/** A site to measure: its address, how to ask its D1 database, how to send the Worker again, how to take it away. */
interface Bench {
  base: string;
  link: string;
  d1: (sql: { file?: string; command?: string }) => Promise<unknown[]>;
  again: () => Promise<void>;
  cron: () => Promise<void>;
  remove: () => Promise<void>;
}

const run = wranglerRun;
const say = (line: string) => console.error(`bench: ${line}`);

/** The rows a D1 query answered, from wrangler's JSON. */
const rowsOf = (text: string): unknown[] => {
  const all = jsonIn(text, '[') as { results?: unknown[] }[] | undefined;
  return all?.flatMap((one) => one.results ?? []) ?? [];
};

async function onAccount(name: string): Promise<Bench> {
  const root = await mkdtemp(join(tmpdir(), 'uhlaka-bench-cf-'));
  const quiet = (line: string) => say(line.replace(/#link=[\w-]+/, '#link=…'));
  const site: CloudflareSite = await cloudflare(name, { root, say: quiet });
  const env = { CLOUDFLARE_ACCOUNT_ID: site.account };
  const worker = join(root, site.name, 'worker');
  const d1 = async ({ file, command }: { file?: string; command?: string }) => {
    const answer = await run(['d1', 'execute', site.database.name, '--remote', '--json', '--yes', ...(file ? ['--file', file] : ['--command', command ?? ''])], { cwd: worker, env });
    if (!answer.ok) throw new Error(`D1 refused: ${answer.out.slice(-600)}`);
    return rowsOf(answer.out);
  };
  return {
    base: site.url,
    link: site.setup,
    d1,
    again: async () => void (await cloudflare(name, { root, say: quiet })),
    // The cron trigger reaches a new Worker only after some minutes; a request looks at the clock too (ADR 0116 d5).
    cron: async () => void (await fetch(`${site.url}/`).then((r) => r.arrayBuffer())),
    remove: async () => {
      // The order Cloudflare accepts (uhlaka-private, uhlaka/cloudflare/real-run-2026-12-08.md).
      const steps: string[][] = [
        ['queues', 'consumer', 'remove', site.queue, site.name],
        ['delete', '--name', site.name, '--force'],
        ['queues', 'delete', site.queue, '--force'],
        ['d1', 'delete', site.database.name, '--skip-confirmation'],
      ];
      for (const step of steps) {
        const answer = await run(step, { env });
        if (!answer.ok) say(`${step.slice(0, 2).join(' ')}: ${answer.out.trim().split('\n').slice(-2).join(' ')}`);
      }
      await emptyBucket(site.account, site.bucket);
      const gone = await run(['r2', 'bucket', 'delete', site.bucket], { env });
      if (!gone.ok) say(`r2 bucket delete: ${gone.out.trim().split('\n').slice(-2).join(' ')}`);
      await rm(root, { recursive: true, force: true });
      say(`${site.name}: the Worker, its queue, its D1 database and its R2 bucket deleted`);
    },
  };
}

/** Deletes what the site left in its bucket (backups the clock made), through Cloudflare's API: a bucket goes only when empty. */
async function emptyBucket(account: string, bucket: string): Promise<void> {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) return;
  const api = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects`;
  for (let round = 0; round < 50; round++) {
    const listed = (await (await fetch(api, { headers: { authorization: `Bearer ${token}` } })).json().catch(() => ({}))) as { result?: { key: string }[] };
    const keys = (listed.result ?? []).map((o) => o.key);
    if (!keys.length) return;
    for (const key of keys) await fetch(`${api}/${encodeURIComponent(key)}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
  }
}

async function onThisMachine(name: string): Promise<Bench> {
  const port = 8797;
  const folder = await mkdtemp(join(tmpdir(), 'uhlaka-bench-worker-'));
  // The local D1 and R2 outside the Worker's folder, which wrangler watches.
  const state = await mkdtemp(join(tmpdir(), 'uhlaka-bench-state-'));
  await buildWorker(folder);
  await Bun.write(join(folder, 'wrangler.json'), JSON.stringify(wranglerSettings(name, { name, id: 'local' }, `${name}-media`)));
  let log = '';
  let dev: ReturnType<typeof Bun.spawn> | null = null;
  const start = async () => {
    dev = Bun.spawn([join(import.meta.dir, '..', 'node_modules', '.bin', 'wrangler'), 'dev', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', state], {
      cwd: folder,
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' },
    });
    for (const stream of [dev.stdout, dev.stderr] as ReadableStream<Uint8Array>[]) {
      void (async () => {
        for await (const chunk of stream) {
          const text = new TextDecoder().decode(chunk);
          log += text;
          // BENCH_DEBUG=1 shows wrangler's log and each page asked while waiting for a change.
          if (process.env.BENCH_DEBUG) process.stderr.write(text.replace(/^(?=.)/gm, 'wrangler: '));
        }
      })();
    }
    for (let i = 0; i < 240; i++) {
      if (await fetch(`http://127.0.0.1:${port}/_/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false)) return;
      await Bun.sleep(500);
    }
    throw new Error(`wrangler dev did not start: ${log.slice(-800)}`);
  };
  await start();
  const stop = async () => {
    dev?.kill();
    await dev?.exited;
  };
  return {
    base: `http://127.0.0.1:${port}`,
    link: log.match(/#link=([A-Za-z0-9_-]+)/)?.[1] ?? '',
    d1: async ({ file, command }) => {
      const answer = await run(['d1', 'execute', name, '--local', '--persist-to', state, '--json', ...(file ? ['--file', file] : ['--command', command ?? ''])], { cwd: folder });
      if (!answer.ok) throw new Error(`D1 refused: ${answer.out.slice(-600)}`);
      return rowsOf(answer.out);
    },
    again: async () => {
      await stop();
      await start();
    },
    cron: async () => void (await fetch(`http://127.0.0.1:${port}/cdn-cgi/local/scheduled?cron=*+*+*+*+*`).then((r) => r.arrayBuffer())),
    remove: async () => {
      await stop();
      await rm(folder, { recursive: true, force: true });
      await rm(state, { recursive: true, force: true });
    },
  };
}

const timed = async (what: () => Promise<unknown>): Promise<number> => {
  const start = performance.now();
  await what();
  return Math.round((performance.now() - start) * 100) / 100;
};

/** Asks `path` until its page holds `text`; how long that took, in ms. */
async function until(base: string, path: string, text: string, limitMs = 120_000): Promise<number> {
  const start = performance.now();
  while (performance.now() - start < limitMs) {
    const answer = await fetch(`${base}${path}`, { headers: { 'cache-control': 'no-cache' } }).catch(() => null);
    const page = answer ? await answer.text() : '';
    if (process.env.BENCH_DEBUG) console.error(`${Math.round(performance.now() - start)} ms ${path} ${answer?.status} ${[...(answer?.headers ?? [])].filter(([k]) => k.startsWith('x-') || k === 'etag' || k === 'cache-control').map((h) => h.join('=')).join(' ')}`);
    if (page.includes(text)) return Math.round(performance.now() - start);
    await Bun.sleep(100);
  }
  throw new Error(`${path} did not show "${text}" within ${limitMs / 1000} s`);
}

async function measure(count: number): Promise<Record<string, unknown>> {
  const name = `${prefix}-${count}`;
  say(`${count.toLocaleString('en')} articles: making ${name}${local ? ' under wrangler dev' : ' on Cloudflare'}…`);
  const site = local ? await onThisMachine(name) : await onAccount(name);
  try {
    const { base } = site;
    const admin = { 'content-type': 'application/json', 'x-uhlaka-request': '1' };
    // The first request starts the site: its tables, its style, the owner's link.
    await fetch(`${base}/`).then((r) => r.arrayBuffer());
    const password = `bench ${crypto.randomUUID()}`;
    const made = await fetch(`${base}/api/link/use`, { method: 'POST', headers: admin, body: JSON.stringify({ secret: site.link, name: 'Bench', email: 'bench@example.com', password, siteName: 'Bench', language: 'en' }) });
    if (!made.ok) throw new Error(`the owner was not made: ${made.status} ${await made.text()}`);
    const cookie = (made.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const call = (method: string, path: string, body?: unknown) => fetch(`${base}${path}`, { method, headers: { ...admin, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

    // The articles, written straight into D1 as bench/site.ts writes them into SQLite.
    const work = await mkdtemp(join(tmpdir(), 'uhlaka-bench-sql-'));
    await (await makeBenchSite(join(work, 'site.db'), count)).close();
    const version = crypto.randomUUID();
    await Bun.write(join(work, 'site.sql'), `${benchSql(join(work, 'site.db'), version).join('\n')}\n`);
    say('writing the articles into D1…');
    await site.d1({ file: join(work, 'site.sql') });
    await rm(work, { recursive: true, force: true });

    // The whole site drawn: until the live build is this version and nothing is left on the queue.
    say('drawing the whole site…');
    const drawStart = performance.now();
    for (;;) {
      await site.cron();
      const [live] = (await site.d1({ command: "SELECT value FROM built_state WHERE name = 'live'" })) as { value: string }[];
      const [paused] = await site.d1({ command: "SELECT 1 AS paused FROM built_state WHERE name = 'paused'" });
      if (live && (JSON.parse(live.value) as { version: string }).version === version && !paused) break;
      if (performance.now() - drawStart > 60 * 60_000) throw new Error('the whole site was not drawn within an hour');
      await Bun.sleep(local ? 1000 : 5000);
    }
    const wholeBuildMs = Math.round(performance.now() - drawStart);
    const [counted] = (await site.d1({ command: 'SELECT COUNT(DISTINCT path) AS files FROM built_files WHERE body IS NOT NULL' })) as { files: number }[];
    const files = Number(counted?.files ?? 0);
    await fetch(`${base}/blog/entry-0/`).then((r) => r.arrayBuffer());

    // An article changed, from the editor's publish until a visitor sees it.
    const opened = (await (await call('GET', '/api/page?kind=posts&slug=entry-7')).json()) as { page: { blocks: { content: { body: { children: { text: string }[] }[] } }[] } };
    const page = opened.page;
    const mark = `changed ${crypto.randomUUID().slice(0, 8)}`;
    (page.blocks[0]?.content.body[0]?.children[0] as { text: string }).text += ` ${mark}`;
    if (!(await call('PUT', '/api/page', { kind: 'posts', page })).ok) throw new Error('the article was not saved');
    const editStart = performance.now();
    if (!(await call('POST', '/api/publish', { kind: 'posts', slug: 'entry-7' })).ok) throw new Error('the article was not published');
    await until(base, '/blog/entry-7/', mark);
    const editMs = Math.round(performance.now() - editStart);

    // An article added, the same.
    const title = `A new article ${crypto.randomUUID().slice(0, 8)}`;
    const fresh = { slug: `entry-${count}`, title, date: new Date().toISOString().slice(0, 10), blocks: [{ id: 'b1', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Written for the bench.' }] }] } }] };
    if (!(await call('PUT', '/api/page', { kind: 'posts', page: fresh, create: true })).ok) throw new Error('the new article was not saved');
    const addStart = performance.now();
    if (!(await call('POST', '/api/publish', { kind: 'posts', slug: fresh.slug })).ok) throw new Error('the new article was not published');
    await until(base, `/blog/${fresh.slug}/`, title);
    const addMs = Math.round(performance.now() - addStart);

    // The round trip to Cloudflare from here, answered before the Worker.
    const trips: number[] = [];
    let where = '';
    for (let i = 0; i < 20 && !local; i++) {
      trips.push(await timed(async () => (where = await fetch(`${base}/cdn-cgi/trace`).then((r) => r.text()))));
    }
    const colo = /colo=(\w+)/.exec(where)?.[1] ?? '';
    const from = /loc=(\w+)/.exec(where)?.[1] ?? '';

    // Pages and searches, one at a time.
    const get = (path: string) => fetch(`${base}${path}`).then((r) => r.arrayBuffer());
    const pages: number[] = [];
    for (let i = 0; i < COUNTS.pages; i++) pages.push(await timed(() => get(`/blog/entry-${(i * 37) % count}/`)));
    const searches: number[] = [];
    for (let i = 0; i < COUNTS.searches; i++) searches.push(await timed(() => get(`/_/search?q=${['harbour', 'oak kitchen', 'number 12', 'winter letter'][i % 4]}`)));

    // Many visitors at once, from another process.
    const loader = Bun.spawn(['bun', join(import.meta.dir, 'load.ts'), base, String(count), String(COUNTS.http), String(COUNTS.atOnce)], { stdout: 'pipe', stderr: 'inherit' });
    const load = JSON.parse(await new Response(loader.stdout).text()) as { requests: number; atOnce: number; failed: number; seconds: number; times: number[] };
    await loader.exited;

    // The Worker sent again, until its first page: a new isolate, as after an update.
    say('sending the Worker again…');
    await site.again();
    const startMs = await timed(() => get('/blog/'));

    return {
      entries: count,
      database: 'd1',
      where: local ? 'wrangler dev' : `Cloudflare ${colo}, asked from ${from}`,
      files,
      wholeBuildMs,
      editMs,
      addMs,
      pageP50Ms: percentile(pages, 0.5),
      pageP95Ms: percentile(pages, 0.95),
      pageP99Ms: percentile(pages, 0.99),
      searchP50Ms: percentile(searches, 0.5),
      searchP95Ms: percentile(searches, 0.95),
      searchP99Ms: percentile(searches, 0.99),
      httpRequests: load.requests,
      httpAtOnce: load.atOnce,
      httpFailed: load.failed,
      httpPerSecond: Math.round(load.requests / load.seconds),
      httpP50Ms: percentile(load.times, 0.5),
      httpP95Ms: percentile(load.times, 0.95),
      httpP99Ms: percentile(load.times, 0.99),
      startMs: Math.round(startMs),
      roundTripMs: trips.length ? percentile(trips, 0.5) : 0,
      uhlaka: ((await Bun.file(join(import.meta.dir, '..', 'package.json')).json()) as { version: string }).version,
      at: new Date().toISOString(),
    };
  } finally {
    if (keep && !local) say(`${name} kept on the account, as asked`);
    else await site.remove();
  }
}

/** The Cloudflare column, as the guide shows it beside a server's: what is not measured on Cloudflare is a dash. */
export function cloudflareTable(all: Record<string, unknown>[]): string {
  const ms = (n: unknown): string => {
    const v = Number(n);
    if (!v) return '—';
    if (v >= 60_000) return `${(v / 60_000).toFixed(1)} min`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)} s`;
    return `${Math.round(v)} ms`;
  };
  const three = (r: Record<string, unknown>, key: string) => `${ms(r[`${key}P50Ms`])} / ${ms(r[`${key}P95Ms`])} / ${ms(r[`${key}P99Ms`])}`;
  const rows: [string, (r: Record<string, unknown>) => string][] = [
    ['Files the site is made of', (r) => Number(r.files).toLocaleString('en')],
    ['The whole site drawn, the first time', (r) => ms(r.wholeBuildMs)],
    ['An article changed, until visitors see it', (r) => ms(r.editMs)],
    ['An article added, until visitors see it', (r) => ms(r.addMs)],
    ['A page served, p50 / p95 / p99', (r) => three(r, 'page')],
    ['A search, p50 / p95 / p99', (r) => three(r, 'search')],
    [`Pages served over HTTP, ${COUNTS.atOnce} visitors at once, per second`, (r) => Number(r.httpPerSecond).toLocaleString('en')],
    ['The same, each page p50 / p95 / p99', (r) => three(r, 'http')],
    ['The Worker sent again, until its first page', (r) => ms(r.startMs)],
    ['The round trip to Cloudflare, before the Worker', (r) => ms(r.roundTripMs)],
  ];
  const head = `| What | ${all.map((r) => `${Number(r.entries).toLocaleString('en')} articles, Cloudflare`).join(' | ')} |`;
  const line = `| --- | ${all.map(() => '---:').join(' | ')} |`;
  return [head, line, ...rows.map(([label, cell]) => `| ${label} | ${all.map(cell).join(' | ')} |`)].join('\n');
}

if (import.meta.main) {
  if (!local && !(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID)) {
    console.error('bench: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are needed (or --local)');
    process.exit(2);
  }
  const results: Record<string, unknown>[] = [];
  for (const size of sizes) results.push(await measure(size));
  await mkdir(join(out, '..'), { recursive: true });
  await Bun.write(out, `${JSON.stringify(results, null, 1)}\n`);
  console.log(cloudflareTable(results));
}

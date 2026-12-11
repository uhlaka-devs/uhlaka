/**
 * The figures published on uhlaka.org (ADR 0111): bench/publish.ts on 1,000,
 * 20,000 and 100,000 entries, each in a process of its own, so that one size's
 * memory does not count in the next.
 *
 *   bun run bench [--sizes=1000,20000] [--gate] [--db=<address>]
 *
 * Writes every size's numbers to bench/results/all.json and prints them as the
 * table the guide "How fast Uhlaka is" shows. To publish a new run, copy
 * all.json to bench/figures.json and the table to that guide, in the same pair
 * of pull requests (ADR 0111 d3).
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const args = process.argv.slice(2);
const sizes = (args.find((a) => a.startsWith('--sizes='))?.slice(8) ?? '1000,20000,100000').split(',').map(Number);
const passed = args.filter((a) => a === '--gate' || a.startsWith('--db='));
const dir = join(import.meta.dir, 'results');
await mkdir(dir, { recursive: true });

type Result = Record<string, number | string | Record<string, number | string>>;
const results: Result[] = [];
let failed = false;
for (const size of sizes) {
  const out = join(dir, `${size}.json`);
  console.error(`bench: ${size.toLocaleString('en')} entries…`);
  const run = Bun.spawn(['bun', join(import.meta.dir, 'publish.ts'), String(size), `--out=${out}`, ...passed], { stdout: 'ignore', stderr: 'inherit' });
  if ((await run.exited) !== 0) failed = true;
  results.push((await Bun.file(out).json()) as Result);
}
await Bun.write(join(dir, 'all.json'), `${JSON.stringify(results, null, 1)}\n`);
console.log(table(results));
if (failed) process.exit(1);

/** The numbers as the guide shows them: seconds or milliseconds, rounded as a reader reads them. */
export function table(all: Result[]): string {
  const ms = (n: unknown): string => {
    const v = Number(n);
    if (v >= 60_000) return `${(v / 60_000).toFixed(1)} min`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)} s`;
    if (v >= 10) return `${Math.round(v)} ms`;
    return `${v < 1 ? v.toFixed(2) : v.toFixed(1)} ms`;
  };
  const rows: [string, (r: Result) => string][] = [
    ['Files the site is made of', (r) => Number(r.files).toLocaleString('en')],
    ['The whole site drawn, the first time', (r) => ms(r.wholeBuildMs)],
    ['An article changed, until visitors see it', (r) => ms(r.editMs)],
    ['An article added, until visitors see it', (r) => ms(r.addMs)],
    ['An article added, until every list it moves is drawn again', (r) => ms(r.addAllMs)],
    ['The site renamed, until visitors see it', (r) => ms(r.siteRenamedMs)],
    ['A link added to the menu, until visitors see it', (r) => ms(r.menuChangedMs)],
    ['The whole site drawn again (a new program, a width of the style)', (r) => ms(r.wholeAgainMs)],
    ['A page served, p50 / p95 / p99', (r) => `${ms(r.pageP50Ms)} / ${ms(r.pageP95Ms)} / ${ms(r.pageP99Ms)}`],
    ['A search, p50 / p95 / p99', (r) => `${ms(r.searchP50Ms)} / ${ms(r.searchP95Ms)} / ${ms(r.searchP99Ms)}`],
    [`Pages served over HTTP, ${all[0]?.httpAtOnce ?? 32} visitors at once, per second`, (r) => Number(r.httpPerSecond).toLocaleString('en')],
    ['The same, each page p50 / p95 / p99', (r) => `${ms(r.httpP50Ms)} / ${ms(r.httpP95Ms)} / ${ms(r.httpP99Ms)}`],
    ['The server started again, until its first page', (r) => ms(r.startMs)],
    ['The most memory the server held', (r) => `${Number(r.rssMb).toLocaleString('en')} MB`],
  ];
  const head = `| What | ${all.map((r) => `${Number(r.entries).toLocaleString('en')} articles`).join(' | ')} |`;
  const line = `| --- | ${all.map(() => '---:').join(' | ')} |`;
  return [head, line, ...rows.map(([name, cell]) => `| ${name} | ${all.map(cell).join(' | ')} |`)].join('\n');
}

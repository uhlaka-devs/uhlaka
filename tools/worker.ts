/**
 * The program built as one Cloudflare Worker (ADR 0116 d1): `src/worker/index.ts`
 * and everything it reaches, the Svelte components compiled for the server and
 * the admin built for the browser, as one ES module with `wrangler.json`
 * beside it.
 *
 *   bun tools/worker.ts [folder]        (dist-worker by default)
 *
 * `node:` modules are left to Cloudflare's Node.js compatibility; `bun` is
 * replaced by what the Worker has (`src/worker/bun.ts` gives the `Bun` global),
 * and what only a server uses of it throws if it is ever reached.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { buildAdmin } from '../src/site/server.ts';
import { svelteServer } from './svelte-plugin.ts';

/** What `import … from 'bun'` gives in the Worker: none of it is reached by a served site. */
const BUN_MODULE = `
const no = (name) => class { constructor() { throw new Error(name + ' is not available on Cloudflare Workers'); } };
export const SQL = no('SQL');
export const RedisClient = no('RedisClient');
export const S3Client = no('S3Client');
export default globalThis.Bun;
`;

/** A module only a server has: anything taken from it throws when used. */
const SERVER_ONLY = (name: string): string => `
const no = () => { throw new Error(${JSON.stringify(name)} + ' is not available on Cloudflare Workers'); };
const module = new Proxy(no, { get: (_, key) => (key === '__esModule' ? true : key === 'default' ? module : no) });
export default module;
export const dlopen = no, FFIType = {}, ptr = no, read = {}, Client = no, utils = {};
`;

/** The settings `wrangler` reads; the installer writes the account's own ids into a copy (ADR 0116 d9). */
export const wranglerSettings = (name: string, database: { name: string; id: string }, bucket: string, queue = `${name}-draw`) => ({
  name,
  main: 'worker.js',
  compatibility_date: '2026-11-01',
  compatibility_flags: ['nodejs_compat'],
  no_bundle: true,
  rules: [
    { type: 'ESModule', globs: ['**/*.js'] },
    { type: 'CompiledWasm', globs: ['**/*.wasm'] },
  ],
  d1_databases: [{ binding: 'DB', database_name: database.name, database_id: database.id }],
  r2_buckets: [{ binding: 'MEDIA', bucket_name: bucket }],
  // The smaller copies of a picture, made once at upload (ADR 0116 d4).
  images: { binding: 'IMAGES' },
  // What a build left to draw (d3): one message at a time, each drawing the next part.
  queues: { producers: [{ binding: 'QUEUE', queue }], consumers: [{ queue, max_batch_size: 1, max_retries: 10 }] },
  // Each extension's code in a Dynamic Worker of its own (d7).
  worker_loaders: [{ binding: 'LOADER' }],
  // The site's clock (d5): one look each minute.
  triggers: { crons: ['* * * * *'] },
  assets: { directory: 'assets', binding: 'ASSETS', run_worker_first: true },
  observability: { enabled: true },
  // Up to five minutes of CPU for one invocation (Workers Paid): a backup of a large site, an import.
  limits: { cpu_ms: 300_000 },
});

/**
 * A Worker may not compile WebAssembly from bytes it holds (Cloudflare forbids
 * code made at run time), so the argon2id that passwords need (ADR 0116 d1)
 * is taken out of `hash-wasm` as files beside the Worker, which Cloudflare
 * compiles when it loads it. Returns each file's name by its length, which
 * `src/worker/bun.ts` uses to hand `hash-wasm` the module already compiled.
 */
async function wasmFiles(folder: string): Promise<Record<number, string>> {
  const lengths: Record<number, string> = {};
  for (const [name, bytes] of Object.entries(await wasmModules())) {
    await Bun.write(join(folder, name), bytes);
    lengths[bytes.length] = name;
  }
  return lengths;
}

/** The WebAssembly the Worker needs, by the file name it is kept under, taken out of `hash-wasm`. */
export async function wasmModules(): Promise<Record<string, Uint8Array>> {
  const source = await Bun.file(new URL('../node_modules/hash-wasm/dist/index.esm.js', import.meta.url).pathname).text();
  const out: Record<string, Uint8Array> = {};
  for (const name of ['argon2', 'blake2b']) {
    const variable = source.match(new RegExp(`var (name\\$?[a-z]*) = "${name}";`))?.[1];
    const data = variable && source.match(new RegExp(`var ${variable.replace('name', 'data').replace('$', '\\$')} = "([A-Za-z0-9+/=]+)"`))?.[1];
    if (!data) throw new Error(`hash-wasm has no ${name} here: its version changed?`);
    out[`${name}.wasm`] = new Uint8Array(Buffer.from(data, 'base64'));
  }
  return out;
}

export async function buildWorker(folder: string): Promise<string> {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const wasm = await wasmFiles(folder);
  const admin = JSON.stringify(Object.fromEntries(await buildAdmin('')));
  const builtAdmin = new URL('../src/site/built-admin.ts', import.meta.url).pathname;
  const result = await Bun.build({
    entrypoints: [new URL('../src/worker/index.ts', import.meta.url).pathname],
    outdir: folder,
    // The fonts the program carries go to the Worker's static assets, read through its ASSETS binding only (ADR 0116 d1).
    naming: { entry: 'worker.js', asset: 'assets/[name]-[hash].[ext]' },
    // 'node', not 'browser': Svelte's server runtime, as a server draws pages, not its browser one.
    target: 'node',
    format: 'esm',
    minify: true,
    sourcemap: 'none',
    external: ['node:*', 'cloudflare:*'],
    define: { 'process.env.NODE_ENV': '"production"', UHLAKA_WASM: JSON.stringify(wasm) },
    plugins: [
      svelteServer,
      {
        name: 'worker',
        setup(b) {
          b.onLoad({ filter: /built-admin\.ts$/ }, ({ path }) => (path === builtAdmin ? { contents: `export const BUILT_ADMIN = ${admin};`, loader: 'js' } : undefined));
          b.onResolve({ filter: /\.wasm$/ }, ({ path }) => ({ path: `./${path.split('/').pop()}`, external: true }));
          b.onResolve({ filter: /^bun$/ }, () => ({ path: 'bun', namespace: 'bun-in-worker' }));
          b.onLoad({ filter: /.*/, namespace: 'bun-in-worker' }, () => ({ contents: BUN_MODULE, loader: 'js' }));
          // Only a server uses these: Linux's socket ban for extensions (ADR 0076 d7) and SFTP to a static host (ADR 0086).
          b.onResolve({ filter: /^(bun:.+|ssh2)$/ }, ({ path }) => ({ path, namespace: 'server-only' }));
          b.onLoad({ filter: /.*/, namespace: 'server-only' }, ({ path }) => ({ contents: SERVER_ONLY(path), loader: 'js' }));
          // Bare Node built-ins, as some packages write them, are Cloudflare's `node:` ones.
          b.onResolve({ filter: /^(fs|path|os|crypto|events|stream|util|buffer|zlib|net|tls|dns|readline|child_process|url|assert|http|https|string_decoder|fs\/promises|dns\/promises)$/ }, ({ path }) => ({ path: `node:${path}`, external: true }));
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs, 'the Worker did not build');
  const file = join(folder, 'worker.js');
  const size = (await Bun.file(file).bytes()).length;
  console.log(`worker.js  ${(size / 1_048_576).toFixed(1)} MB`);
  return file;
}

if (import.meta.main) {
  const folder = process.argv[2] ?? 'dist-worker';
  await buildWorker(folder);
  await Bun.write(join(folder, 'wrangler.json'), `${JSON.stringify(wranglerSettings('uhlaka', { name: 'uhlaka', id: 'local' }, 'uhlaka-media'), null, 2)}\n`);
}

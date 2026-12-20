/**
 * The installer's Cloudflare step (ADR 0116 d9): `uhlaka cloudflare`, run on
 * the owner's own computer, makes a site on their Cloudflare account and
 * sends it new versions.
 *
 *   uhlaka cloudflare [name]                    make the site, or send it this version
 *   uhlaka cloudflare domain <host> [name]      serve it at a domain of the owner's
 *
 * It uses Cloudflare's own tool, `wrangler`: the owner signs in in the
 * browser (`wrangler login`, OAuth), so no token is copied by hand and none
 * is kept by the site. Then it checks the plan (Workers Paid, d1), makes the
 * D1 database, the R2 bucket and the queue, and sends the Worker with its
 * bindings and its cron trigger. What it made is kept in
 * `~/.uhlaka/cloudflare/<name>/site.json`, so the next run sends a new version
 * to the same Worker.
 *
 * The Worker itself is the release's `uhlaka-worker.json`, checked against
 * the release's signed checksums like the program (ADR 0098 d4); run from
 * the sources, it is built on the spot.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isCompiled, releaseProblem, SIGNATURE_FILE } from './update.ts';
import { VERSION } from './version.ts';

/** The version of Cloudflare's tool the installer runs: the one the program is tried with (package.json). */
export const WRANGLER_VERSION = '4.173.1';

/** The release file that holds the Worker, every file of it in one JSON. */
export const WORKER_FILE = 'uhlaka-worker.json';

const REPOSITORY = 'uhlaka-devs/uhlaka';

/** The settings `wrangler` reads; written with the account's own ids (ADR 0116 d9). */
export const wranglerSettings = (name: string, database: { name: string; id: string }, bucket: string, queue = `${name}-draw`, domain = '') => ({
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
  // Mail through Cloudflare's Email Service when the site names no mail server (ADR 0124 d3): any address, from a domain onboarded there.
  send_email: [{ name: 'EMAIL' }],
  // The site's clock (d5): one look each minute.
  triggers: { crons: ['* * * * *'] },
  assets: { directory: 'assets', binding: 'ASSETS', run_worker_first: true },
  observability: { enabled: true },
  // Up to five minutes of CPU for one invocation (Workers Paid): a backup of a large site, an import.
  limits: { cpu_ms: 300_000 },
  ...(domain ? { routes: [{ pattern: domain, custom_domain: true }], vars: { UHLAKA_PUBLIC: `https://${domain}` } } : {}),
});

/** What the installer keeps of a site it made. */
export interface CloudflareSite {
  name: string;
  account: string;
  database: { name: string; id: string };
  bucket: string;
  queue: string;
  /** The `workers.dev` address it answered at. */
  url: string;
  /** A domain of the owner's, when one was added. */
  domain: string;
  /** The first owner's link's secret, given to the Worker as `UHLAKA_SETUP`; kept so the link can be shown again. */
  setup: string;
  /**
   * The site's key for signing in, given to the Worker as `UHLAKA_AUTH_KEY`
   * so it is kept outside D1 (ADR 0106, amended 2026-12-20); made once, and
   * kept here so each update sends the same one. Lost, two-factor sign-in
   * must be turned on again.
   */
  authKey?: string;
  version: string;
}

/** How a command is run: `wrangler` with its words, answered with what it printed. */
export type Run = (args: string[], options?: { cwd?: string; interactive?: boolean; env?: Record<string, string> }) => Promise<{ ok: boolean; out: string }>;

/** A site's name: Cloudflare's names for a Worker, a database and a bucket all take it. */
export const cleanSiteName = (name: string): string => {
  const clean = name.toLowerCase().trim();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(clean)) throw new Error('a site on Cloudflare is named with small letters, digits and "-", at most 40 (uhlaka cloudflare my-site)');
  return clean;
};

/** Where the installer keeps what it made: one folder for each site, on this computer. */
export const cloudflareFolder = (name: string, root = process.env.UHLAKA_CLOUDFLARE_DIR || join(homedir(), '.uhlaka', 'cloudflare')): string => join(root, name);

/**
 * `wrangler`, at the version the program was tried with: the program itself
 * runs it, as Bun (`BUN_BE_BUN=1 uhlaka x wrangler@…`), so nothing else is
 * installed first; from the sources, the one in `node_modules`.
 */
export const wranglerRun: Run = async (args, options = {}) => {
  const command = isCompiled() ? [process.execPath, 'x', `wrangler@${WRANGLER_VERSION}`, ...args] : [join(import.meta.dir, '..', '..', 'node_modules', '.bin', 'wrangler'), ...args];
  const env = { ...process.env, ...(isCompiled() ? { BUN_BE_BUN: '1' } : {}), WRANGLER_SEND_METRICS: 'false', ...options.env };
  if (options.interactive) {
    const child = Bun.spawn(command, { cwd: options.cwd, env, stdio: ['inherit', 'inherit', 'inherit'] });
    return { ok: (await child.exited) === 0, out: '' };
  }
  const child = Bun.spawn(command, { cwd: options.cwd, env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { ok: (await child.exited) === 0, out: `${out}\n${err}` };
};

/** The Worker's files for this version: from the release, checked, or built from the sources. */
export async function workerFiles(options: { fetch?: (url: string) => Promise<Response>; compiled?: boolean; version?: string; keys?: Readonly<Record<string, string>> } = {}): Promise<Map<string, Uint8Array>> {
  if (!(options.compiled ?? isCompiled())) {
    const folder = join(homedir(), '.uhlaka', 'worker-build');
    // Built here from the sources, as `bun tools/worker.ts` builds it; a path the compiled program never bundles.
    const tool = join(import.meta.dir, '..', '..', 'tools', 'worker.ts');
    const { buildWorker } = (await import(tool)) as { buildWorker: (folder: string) => Promise<string> };
    await buildWorker(folder);
    return readFolder(folder);
  }
  const get = options.fetch ?? ((url: string) => fetch(url));
  const tag = `v${options.version ?? VERSION}`;
  const base = `https://github.com/${REPOSITORY}/releases/download/${tag}`;
  const sums = await get(`${base}/checksums.sha256`);
  const signature = await get(`${base}/${SIGNATURE_FILE}`);
  if (!sums.ok) throw new Error(`release ${tag} has no checksums (${sums.status})`);
  const text = await sums.text();
  const problem = releaseProblem(text, signature.ok ? await signature.text() : '', tag, options.keys);
  if (problem) throw new Error(problem);
  const expected = text.split('\n').find((line) => line.trim().endsWith(`  ${WORKER_FILE}`))?.split(/\s+/)[0];
  if (!expected) throw new Error(`release ${tag} has no Worker for Cloudflare; it came with a later version`);
  const bytes = new Uint8Array(await (await get(`${base}/${WORKER_FILE}`)).arrayBuffer());
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== expected) throw new Error(`the download of ${WORKER_FILE} does not match its checksum`);
  return unpackWorker(bytes);
}

/** Every file of a built Worker, in one JSON: what a release carries (`bun tools/worker.ts --pack`). */
export function packWorker(files: Map<string, Uint8Array>, version = VERSION): Uint8Array {
  const out: Record<string, string> = {};
  for (const [name, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) out[name] = Buffer.from(bytes).toString('base64');
  return new TextEncoder().encode(JSON.stringify({ format: 'uhlaka.worker/1', version, files: out }));
}

export function unpackWorker(bytes: Uint8Array): Map<string, Uint8Array> {
  const packed = JSON.parse(new TextDecoder().decode(bytes)) as { format?: string; files?: Record<string, string> };
  if (packed.format !== 'uhlaka.worker/1' || !packed.files) throw new Error(`${WORKER_FILE} is not a Worker of Uhlaka`);
  const files = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(packed.files)) {
    if (name.split('/').some((part) => part === '..' || part === '') || name.startsWith('/')) throw new Error(`${WORKER_FILE} names a file outside its folder: ${name}`);
    files.set(name, new Uint8Array(Buffer.from(data, 'base64')));
  }
  return files;
}

/** The files of a folder, by their path inside it. */
export async function readFolder(folder: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const name of await readdir(folder, { recursive: true })) {
    const path = join(folder, name);
    const file = Bun.file(path);
    if ((await file.exists()) && name !== 'wrangler.json') files.set(name.split('\\').join('/'), await file.bytes());
  }
  return files;
}

/** What the subscriptions say of the Workers plan: `paid`, `free`, or `unknown` when they could not be read. */
export function workersPlan(subscriptions: unknown): 'paid' | 'free' | 'unknown' {
  const list = (subscriptions as { result?: unknown })?.result;
  if (!Array.isArray(list)) return 'unknown';
  const paid = list.some((one) => {
    const said = JSON.stringify(one).toLowerCase();
    return said.includes('workers') && !said.includes('"free"') && /paid|bundled|unbound|standard/.test(said);
  });
  return paid ? 'paid' : 'free';
}

/** What wrangler says while a queue just made is not yet in Cloudflare's lists. */
const QUEUE_NOT_LISTED = /queue "?[a-z0-9-]+"? does not exist|queue name '?[a-z0-9-]+'? is already taken|\[code: 11009\]/i;

const PLAN_NEEDED =
  'Uhlaka on Cloudflare needs the Workers Paid plan ($5 a month): on the free plan a request has 10 ms of CPU, too little to draw a page or check a password. ' +
  'Choose it in Cloudflare\'s dashboard (Workers & Pages → Plans), then run this again. A site that must stay free can be a static site on Cloudflare Pages instead (uhlaka export).';

/**
 * Makes the site, or sends it this version. Asks nothing but Cloudflare's
 * own sign-in; says each step.
 */
export async function cloudflare(
  name: string,
  options: { run?: Run; say?: (line: string) => void; fetch?: typeof fetch; files?: () => Promise<Map<string, Uint8Array>>; account?: string; domain?: string; root?: string; skipPlanCheck?: boolean; wait?: (ms: number) => Promise<void> } = {},
): Promise<CloudflareSite> {
  const run = options.run ?? wranglerRun;
  const say = options.say ?? console.log;
  const site = cleanSiteName(name);
  const folder = cloudflareFolder(site, options.root);
  const statePath = join(folder, 'site.json');
  const kept = existsSync(statePath) ? ((await Bun.file(statePath).json()) as CloudflareSite) : null;

  // 1. Signed in to Cloudflare, in the browser.
  let who = await whoami(run);
  if (!who.loggedIn) {
    say('Sign in to Cloudflare in the browser that opens now.');
    if (!(await run(['login'], { interactive: true })).ok) throw new Error('Cloudflare\'s sign-in did not finish; run this again');
    who = await whoami(run);
    if (!who.loggedIn) throw new Error('not signed in to Cloudflare');
  }
  const accountId = options.account || process.env.CLOUDFLARE_ACCOUNT_ID || kept?.account || (who.accounts.length === 1 ? (who.accounts[0]?.id ?? '') : '');
  if (!accountId) {
    throw new Error(`this sign-in reaches ${who.accounts.length} Cloudflare accounts; say which with --account=<id>:\n${who.accounts.map((a) => `  ${a.id}  ${a.name}`).join('\n')}`);
  }
  const env = { CLOUDFLARE_ACCOUNT_ID: accountId };

  // 2. The plan (d1), asked with the sign-in's own token; when it cannot be read, the upload says it.
  const plan = await planOf(run, accountId, options.fetch ?? fetch);
  // Read from the account's subscriptions by their names; should those names ever mislead, --skip-plan-check leaves it to Cloudflare.
  if (plan === 'free' && !options.skipPlanCheck) throw new Error(`${PLAN_NEEDED}\n(If the plan is chosen already, run it with --skip-plan-check: Cloudflare will still refuse the site if it is not.)`);
  if (plan === 'unknown') say('The plan could not be read; Uhlaka needs Workers Paid, and Cloudflare will say so if it is not chosen.');

  // 3. The database, the bucket and the queue, made once.
  const database = kept?.database ?? { name: site, id: await makeDatabase(run, site, env) };
  const bucket = kept?.bucket ?? `${site}-media`;
  const queue = kept?.queue ?? `${site}-draw`;
  if (!kept) {
    say(`Making the R2 bucket ${bucket} and the queue ${queue}…`);
    await made(run, ['r2', 'bucket', 'create', bucket], env, `the R2 bucket ${bucket}`);
    await made(run, ['queues', 'create', queue], env, `the queue ${queue}`);
  }

  // 4. The Worker's files, its settings, and the first owner's link as its secret.
  const domain = (options.domain ?? kept?.domain ?? '').toLowerCase();
  const worker = join(folder, 'worker');
  await rm(worker, { recursive: true, force: true });
  await mkdir(worker, { recursive: true });
  for (const [path, bytes] of await (options.files ?? (() => workerFiles()))()) {
    await mkdir(join(worker, path, '..'), { recursive: true });
    await Bun.write(join(worker, path), bytes);
  }
  await Bun.write(join(worker, 'wrangler.json'), `${JSON.stringify(wranglerSettings(site, database, bucket, queue, domain), null, 2)}\n`);
  const setup = kept?.setup || Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const secrets = join(folder, 'secrets.json');
  // The key for signing in, outside D1: made once, here, and sent with every update (a site from before gains one, and moves its codes to it).
  const authKey = kept?.authKey || Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  await Bun.write(secrets, JSON.stringify({ UHLAKA_SETUP: setup, UHLAKA_AUTH_KEY: authKey }), { mode: 0o600 });
  say(kept ? `Sending ${VERSION} to ${site}…` : `Sending the site ${site} to Cloudflare…`);
  let sent = await run(['deploy', '--secrets-file', secrets], { cwd: worker, env });
  // A queue just made is not yet in Cloudflare's lists for a while (seen on a real account, 2026-12-11): wrangler then calls it missing, or tries to make it again and is told the name is taken. Sent again once Cloudflare lists it.
  const wait = options.wait ?? ((ms: number) => Bun.sleep(ms));
  for (let tries = 0; !sent.ok && QUEUE_NOT_LISTED.test(sent.out) && tries < 6; tries++) {
    say(`Cloudflare does not list the queue ${queue} yet; sending again in a moment…`);
    await wait(15_000);
    sent = await run(['deploy', '--secrets-file', secrets], { cwd: worker, env });
  }
  await rm(secrets, { force: true });
  if (!sent.ok) {
    if (QUEUE_NOT_LISTED.test(sent.out)) throw new Error(`Cloudflare still does not list the queue ${queue}; run this again in a few minutes. Cloudflare said: ${lastLines(sent.out)}`);
    if (/plan|paid|cpu.?limit|worker.?loader|not entitled|unauthorized to use/i.test(sent.out)) throw new Error(`${PLAN_NEEDED}\n\nCloudflare said: ${lastLines(sent.out)}`);
    throw new Error(`Cloudflare did not take the site: ${lastLines(sent.out)}`);
  }
  const url = sent.out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/)?.[0] ?? kept?.url ?? '';
  const state: CloudflareSite = { name: site, account: accountId, database, bucket, queue, url, domain, setup, authKey, version: VERSION };
  await Bun.write(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });

  const address = domain ? `https://${domain}` : url;
  say(`The site is at ${address || 'the address Cloudflare gave above'}.`);
  if (!kept && address) {
    say(`Open this link to make the owner's account (it works for an hour after the site's first visit): ${address}/admin/#link=${setup}`);
  }
  if (domain && !kept?.domain) say(`Cloudflare serves ${domain} once its DNS is on the same account; it makes the certificate by itself.`);
  return state;
}

/** Every site this computer made on Cloudflare, by name: what `uhlaka update` sends the new version to. */
export async function cloudflareSites(root = process.env.UHLAKA_CLOUDFLARE_DIR || join(homedir(), '.uhlaka', 'cloudflare')): Promise<string[]> {
  if (!existsSync(root)) return [];
  const names: string[] = [];
  for (const name of await readdir(root)) if (existsSync(join(root, name, 'site.json'))) names.push(name);
  return names.sort();
}

/**
 * The JSON `wrangler` printed among its other lines: its warnings (a proxy,
 * a newer version) come before and after it, coloured, and their escape
 * codes carry brackets of their own.
 */
export function jsonIn(text: string, open: '{' | '['): unknown {
  const close = open === '{' ? '}' : ']';
  const lines = text.replace(/\u001b\[[0-9;]*m/g, '').split('\n');
  const start = lines.findIndex((line) => line.trimStart().startsWith(open));
  if (start === -1) return undefined;
  for (let end = lines.length - 1; end >= start; end--) {
    if (!lines[end]?.trimEnd().endsWith(close)) continue;
    try {
      return JSON.parse(lines.slice(start, end + 1).join('\n'));
    } catch {
      // A shorter piece may be the JSON.
    }
  }
  return undefined;
}

const lastLines = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-6)
    .join('\n');

async function whoami(run: Run): Promise<{ loggedIn: boolean; accounts: { id: string; name: string }[] }> {
  const answer = await run(['whoami', '--json']);
  const said = (jsonIn(answer.out, '{') ?? {}) as { loggedIn?: boolean; accounts?: { id: string; name: string }[] };
  return { loggedIn: said.loggedIn === true, accounts: said.accounts ?? [] };
}

async function planOf(run: Run, account: string, get: typeof fetch): Promise<'paid' | 'free' | 'unknown'> {
  try {
    const answer = await run(['auth', 'token', '--json']);
    const token = (jsonIn(answer.out, '{') as { token?: string } | undefined)?.token;
    if (!token) return 'unknown';
    const listed = await get(`https://api.cloudflare.com/client/v4/accounts/${account}/subscriptions`, { headers: { authorization: `Bearer ${token}` } });
    return listed.ok ? workersPlan(await listed.json()) : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function makeDatabase(run: Run, name: string, env: Record<string, string>): Promise<string> {
  await made(run, ['d1', 'create', name], env, `the D1 database ${name}`);
  const listed = await run(['d1', 'list', '--json'], { env });
  const all = jsonIn(listed.out, '[');
  const found = Array.isArray(all) ? (all as { name: string; uuid: string }[]).find((one) => one.name === name)?.uuid : undefined;
  if (found) return found;
  throw new Error(`the D1 database ${name} was not found after it was made`);
}

/** Makes something on Cloudflare; one already there is taken as it is. */
async function made(run: Run, args: string[], env: Record<string, string>, what: string): Promise<void> {
  const answer = await run(args, { env });
  if (!answer.ok && !/already (exists|owned|taken)|already in use|10004|11009/i.test(answer.out)) throw new Error(`${what} could not be made: ${lastLines(answer.out)}`);
}

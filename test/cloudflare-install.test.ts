/**
 * The installer's Cloudflare step (ADR 0116 d9), with Cloudflare's tool
 * answered here: signed in in the browser, the plan checked, the database,
 * the bucket and the queue made once, the Worker sent with the first owner's
 * link as its secret, and the next run sending a new version to the same one.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflare, cloudflareSites, jsonIn, packWorker, type Run, unpackWorker, workerFiles, WRANGLER_VERSION, workersPlan, wranglerRun } from '../src/site/cloudflare.ts';
import { makeKey } from '../src/site/signature.ts';
import { releaseLine, SIGNATURE_FILE, signRelease } from '../src/site/update.ts';

const root = await mkdtemp(join(tmpdir(), 'uhlaka-cloudflare-install-'));
// A machine signed in to Cloudflare (CLOUDFLARE_ACCOUNT_ID in its environment) would choose the account itself;
// these tests answer as Cloudflare would, so the environment's account is put aside while they run.
const ambient = process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
afterAll(async () => {
  if (ambient !== undefined) process.env.CLOUDFLARE_ACCOUNT_ID = ambient;
  await rm(root, { recursive: true, force: true });
});

const UUID = '0b8f6c1e-1d2a-4c3b-9e8f-123456789abc';
const files = async () => new Map([['worker.js', new TextEncoder().encode('export default {}')], ['assets/font.woff2', new Uint8Array([1, 2])]]);

/** Cloudflare's tool as it answers, keeping what it was asked. */
function fakeWrangler(options: { signedIn?: boolean; accounts?: { id: string; name: string }[]; deploy?: { ok: boolean; out: string }; deploys?: { ok: boolean; out: string }[] } = {}) {
  let signedIn = options.signedIn ?? false;
  const asked: string[] = [];
  const seen: { secrets?: string; settings?: Record<string, unknown> } = {};
  const run: Run = async (args, given = {}) => {
    asked.push(args.join(' '));
    const [first, second] = args;
    if (first === 'login') {
      expect(given.interactive).toBe(true);
      signedIn = true;
      return { ok: true, out: '' };
    }
    if (first === 'whoami') return { ok: signedIn, out: JSON.stringify(signedIn ? { loggedIn: true, accounts: options.accounts ?? [{ id: 'acc1', name: 'Elena' }] } : { loggedIn: false }) };
    if (first === 'auth') return { ok: true, out: JSON.stringify({ type: 'oauth', token: 'tok' }) };
    expect(given.env?.CLOUDFLARE_ACCOUNT_ID).toBe('acc1');
    if (first === 'd1' && second === 'list') return { ok: true, out: `[{"name":"shop","uuid":"${UUID}"},{"name":"unread","uuid":"${UUID}"}]` };
    if (first === 'deploy') {
      seen.secrets = await Bun.file(args[2] as string).text();
      seen.settings = (await Bun.file(join(given.cwd as string, 'wrangler.json')).json()) as Record<string, unknown>;
      const next = options.deploys?.shift();
      if (next) return next;
      return options.deploy ?? { ok: true, out: 'Uploaded shop\nDeployed shop triggers\n  https://shop.elena.workers.dev\n  schedule: * * * * *' };
    }
    return { ok: true, out: '' };
  };
  return { run, asked, seen };
}

const paid = (async () => Response.json({ result: [{ rate_plan: { id: 'workers_paid', public_name: 'Workers Paid' } }] })) as unknown as typeof fetch;

describe('uhlaka cloudflare (ADR 0116 d9)', () => {
  test('signs in, makes what the site needs once, sends the Worker and gives the owner\'s link', async () => {
    const lines: string[] = [];
    const wrangler = fakeWrangler();
    const made = await cloudflare('shop', { run: wrangler.run, fetch: paid, files, root, say: (line) => lines.push(line) });
    expect(wrangler.asked).toEqual(['whoami --json', 'login', 'whoami --json', 'auth token --json', 'd1 create shop', 'd1 list --json', 'r2 bucket create shop-media', 'queues create shop-draw', `deploy --secrets-file ${join(root, 'shop', 'secrets.json')}`]);
    expect(made).toMatchObject({ name: 'shop', account: 'acc1', database: { name: 'shop', id: UUID }, bucket: 'shop-media', queue: 'shop-draw', url: 'https://shop.elena.workers.dev' });
    // The key for signing in goes with it, as a secret of the Worker outside D1 (ADR 0106, amended 2026-12-20): 32 bytes.
    expect(JSON.parse(wrangler.seen.secrets as string)).toEqual({ UHLAKA_SETUP: made.setup, UHLAKA_AUTH_KEY: made.authKey });
    expect(Buffer.from(made.authKey ?? '', 'base64url').length).toBe(32);
    expect(wrangler.seen.settings).toMatchObject({ name: 'shop', d1_databases: [{ binding: 'DB', database_name: 'shop', database_id: UUID }], worker_loaders: [{ binding: 'LOADER' }], triggers: { crons: ['* * * * *'] } });
    // The secret is not left on disk; the Worker's files are.
    expect(await Bun.file(join(root, 'shop', 'secrets.json')).exists()).toBe(false);
    expect(await Bun.file(join(root, 'shop', 'worker', 'assets', 'font.woff2')).exists()).toBe(true);
    expect(lines.join('\n')).toContain(`https://shop.elena.workers.dev/admin/#link=${made.setup}`);
    expect(await cloudflareSites(root)).toEqual(['shop']);

    // Again: nothing is made, the same Worker gets this version, with the same link's secret.
    const again = fakeWrangler({ signedIn: true });
    const sent = await cloudflare('shop', { run: again.run, fetch: paid, files, root, say: () => {} });
    expect(again.asked.filter((a) => /create|login/.test(a))).toEqual([]);
    expect(sent.setup).toBe(made.setup);
    expect(JSON.parse(again.seen.secrets as string).UHLAKA_AUTH_KEY).toBe(made.authKey);

    // A domain of the owner's: served there, and the site knows its address.
    const domained = fakeWrangler({ signedIn: true });
    await cloudflare('shop', { run: domained.run, fetch: paid, files, root, domain: 'www.example.com', say: () => {} });
    expect(domained.seen.settings).toMatchObject({ routes: [{ pattern: 'www.example.com', custom_domain: true }], vars: { UHLAKA_PUBLIC: 'https://www.example.com' } });
  });

  test('the free plan is refused before anything is made, and says why', async () => {
    const wrangler = fakeWrangler({ signedIn: true });
    const free = (async () => Response.json({ result: [{ rate_plan: { id: 'free', public_name: 'Free' } }] })) as unknown as typeof fetch;
    await expect(cloudflare('free-site', { run: wrangler.run, fetch: free, files, root, say: () => {} })).rejects.toThrow('Workers Paid');
    expect(wrangler.asked.some((a) => a.includes('create'))).toBe(false);
    // Should the plan's name mislead, the owner may leave it to Cloudflare.
    const anyway = fakeWrangler({ signedIn: true });
    await cloudflare('shop', { run: anyway.run, fetch: free, files, root, skipPlanCheck: true, say: () => {} });
    expect(anyway.asked.some((a) => a.startsWith('deploy'))).toBe(true);
  });

  test('a plan that cannot be read is left to Cloudflare, whose refusal is said plainly', async () => {
    const wrangler = fakeWrangler({ signedIn: true, deploy: { ok: false, out: 'X [ERROR] A request to the Cloudflare API failed: CPU limits are not supported for the Free plan [code: 100328]' } });
    const unread = (async () => new Response('', { status: 403 })) as unknown as typeof fetch;
    await expect(cloudflare('unread', { run: wrangler.run, fetch: unread, files, root, say: () => {} })).rejects.toThrow('needs the Workers Paid plan');
  });

  test("a queue Cloudflare does not list yet is waited for, then the Worker is sent again (seen on a real account)", async () => {
    const lagging = [
      { ok: false, out: "X [ERROR] A request to the Cloudflare API (/accounts/acc1/queues) failed.\nQueue name 'lag-draw' is already taken. Please use a different name and try again. [code: 11009]" },
      { ok: false, out: 'X [ERROR] Queue "lag-draw" does not exist. To create it, run: wrangler queues create lag-draw' },
    ];
    const wrangler = fakeWrangler({ signedIn: true, deploys: [...lagging] });
    const waited: number[] = [];
    const own = await mkdtemp(join(tmpdir(), 'uhlaka-cloudflare-lag-'));
    const made = await cloudflare('shop', { run: wrangler.run, fetch: paid, files, root: own, wait: async (ms) => void waited.push(ms), say: () => {} });
    expect(wrangler.asked.filter((a) => a.startsWith('deploy'))).toHaveLength(3);
    expect(waited).toHaveLength(2);
    expect(made.url).toBe('https://shop.elena.workers.dev');
    // Never listed: said plainly, not as a plan to choose.
    const never = fakeWrangler({ signedIn: true, deploy: lagging[1] });
    await expect(cloudflare('unread', { run: never.run, fetch: paid, files, root: own, wait: async () => {}, say: () => {} })).rejects.toThrow('still does not list the queue unread-draw');
    await rm(own, { recursive: true, force: true });
  });

  test('with several accounts, it asks which', async () => {
    const wrangler = fakeWrangler({ signedIn: true, accounts: [{ id: 'a', name: 'One' }, { id: 'b', name: 'Two' }] });
    await expect(cloudflare('two', { run: wrangler.run, fetch: paid, files, root, say: () => {} })).rejects.toThrow('--account=<id>');
  });

  test('names, the plan, the packed Worker and the version of wrangler', async () => {
    await expect(cloudflare('Not A Name', { files, root })).rejects.toThrow('small letters');
    expect(workersPlan({ result: [{ rate_plan: { id: 'workers_paid' } }] })).toBe('paid');
    expect(workersPlan({ result: [] })).toBe('free');
    expect(workersPlan({ errors: [] })).toBe('unknown');
    const packed = packWorker(await files());
    expect([...unpackWorker(packed).keys()]).toEqual(['assets/font.woff2', 'worker.js']);
    const bad = new TextEncoder().encode(JSON.stringify({ format: 'uhlaka.worker/1', files: { '../evil.js': '' } }));
    expect(() => unpackWorker(bad)).toThrow('outside its folder');
    const pkg = (await Bun.file(join(import.meta.dir, '..', 'package.json')).json()) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies.wrangler).toBe(WRANGLER_VERSION);
  });
});

describe("the Worker's files and Cloudflare's tool", () => {
  const key = makeKey('test-release');
  const keys = { [key.key]: key.jwk.x };
  const packed = packWorker(new Map([['worker.js', new TextEncoder().encode('export default {}')]]), '9.9.9');
  const sha = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  /** A release on GitHub as the program reads it. */
  const release = (sums: string, signature = signRelease(sums, key), worker = packed) => async (url: string) => {
    if (url.endsWith('/checksums.sha256')) return new Response(sums);
    if (url.endsWith(`/${SIGNATURE_FILE}`)) return new Response(signature);
    if (url.endsWith('/uhlaka-worker.json')) return new Response(new Uint8Array(worker));
    return new Response('not found', { status: 404 });
  };

  test("a compiled program takes the release's Worker, only when signed and whole", async () => {
    const sums = `${releaseLine('v9.9.9')}\n${sha(packed)}  uhlaka-worker.json\n`;
    const files = await workerFiles({ compiled: true, version: '9.9.9', keys, fetch: release(sums) });
    expect([...files.keys()]).toEqual(['worker.js']);
    await expect(workerFiles({ compiled: true, version: '9.9.9', keys, fetch: async () => new Response('no', { status: 404 }) })).rejects.toThrow('has no checksums (404)');
    await expect(workerFiles({ compiled: true, version: '9.9.9', keys, fetch: release(sums, signRelease(sums, makeKey('someone-else'))) })).rejects.toThrow();
    const without = `${releaseLine('v9.9.9')}\n${sha(packed)}  uhlaka-linux-x64\n`;
    await expect(workerFiles({ compiled: true, version: '9.9.9', keys, fetch: release(without) })).rejects.toThrow('has no Worker for Cloudflare');
    await expect(workerFiles({ compiled: true, version: '9.9.9', keys, fetch: release(sums, undefined, new Uint8Array([1])) })).rejects.toThrow('does not match its checksum');
  });

  test("Cloudflare's tool from the sources runs and says what it printed", async () => {
    const said = await wranglerRun(['--version']);
    expect(said.ok).toBe(true);
    expect(said.out).toContain(WRANGLER_VERSION);
    expect((await wranglerRun(['no-such-command'], { cwd: root })).ok).toBe(false);
    expect(await wranglerRun(['--version'], { interactive: true })).toEqual({ ok: true, out: '' });
  }, 60_000);
});

test("wrangler's JSON is found among its coloured warnings (a proxy's, found on a real account)", () => {
  const warning = '\u001b[33m▲ \u001b[43;33m[\u001b[43;30mWARNING\u001b[43;33m]\u001b[0m \u001b[1mProxy environment variables detected.\u001b[0m\n\n';
  const list = `${warning}[\n  {\n    "uuid": "u1",\n    "name": "shop"\n  }\n]\n${warning}`;
  expect(jsonIn(list, '[')).toEqual([{ uuid: 'u1', name: 'shop' }]);
  expect(jsonIn(`${warning}{"loggedIn": true, "accounts": []}\n${warning}`, '{')).toEqual({ loggedIn: true, accounts: [] });
  expect(jsonIn(warning, '[')).toBeUndefined();
});

/**
 * The Worker tried as Cloudflare runs it (ADR 0116 d10 step 1): built, started
 * under `wrangler dev` (Cloudflare's own runtime, workerd, on this machine,
 * with a local D1 and R2), then used as an owner would: the first owner's
 * account made from the link in its log, a wrong password refused, the home
 * page written and published, and the page, the stylesheet and a font served.
 *
 * It starts Cloudflare's runtime, so it runs only when asked:
 *
 *   UHLAKA_TEST_WORKER=1 bun test test/worker-runtime.test.ts
 *
 * as CI does on every pull request.
 */
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildWorker, wranglerSettings } from '../tools/worker.ts';

test.skipIf(!process.env.UHLAKA_TEST_WORKER)('the Worker, in Cloudflare\'s runtime, makes the owner and serves the published home page', async () => {

  const PORT = 8799;
  const base = `http://127.0.0.1:${PORT}`;
  const folder = await mkdtemp(join(tmpdir(), 'uhlaka-worker-'));
  // The local D1 and R2 outside the Worker's folder, which wrangler watches: a write there would restart it.
  const state = await mkdtemp(join(tmpdir(), 'uhlaka-worker-state-'));
  await buildWorker(folder);
  await Bun.write(join(folder, 'wrangler.json'), JSON.stringify(wranglerSettings('uhlaka-try', { name: 'uhlaka-try', id: 'local' }, 'uhlaka-try-media')));

  const wrangler = new URL('../node_modules/.bin/wrangler', import.meta.url).pathname;
  const dev = Bun.spawn([wrangler, 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', state], {
    cwd: folder,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' },
  });
  let log = '';
  const keep = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) log += new TextDecoder().decode(chunk);
  };
  void keep(dev.stdout);
  void keep(dev.stderr);

  const fail = async (why: string): Promise<never> => {
    console.error(`The Worker failed: ${why}\n--- wrangler's log, last lines ---\n${log.split('\n').slice(-40).join('\n')}`);
    dev.kill();
    await rm(folder, { recursive: true, force: true });
    await rm(state, { recursive: true, force: true });
    throw new Error(why);
  };
  const check = (ok: boolean, why: string) => (ok ? undefined : fail(why));

  for (let i = 0; ; i++) {
    if (i > 240) await fail('wrangler dev did not start within two minutes');
    if (process.env.UHLAKA_TRY_DEBUG && i % 20 === 0) console.error(`waiting ${i / 2}s; log: ${log.slice(-300)}`);
    if (await fetch(`${base}/_/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false)) break;
    await Bun.sleep(500);
  }

  const admin = { 'content-type': 'application/json', 'x-uhlaka-request': '1' };
  const call = (method: string, path: string, body?: unknown, cookie = '') =>
    fetch(`${base}${path}`, { method, headers: { ...admin, ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

  // The first owner's link, from the log, as `wrangler tail` shows it on Cloudflare.
  const link = log.match(/#link=([A-Za-z0-9_-]+)/)?.[1] ?? (await fail('no link for the first owner in the log'));
  const password = 'a long enough password 123';
  const made = await call('POST', '/api/link/use', { secret: link, name: 'Owner', email: 'owner@example.com', password, siteName: 'On Workers', language: 'en' });
  await check(made.ok, `the owner's account was not made: ${made.status} ${await made.text()}`);
  const cookie = (made.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  await check((await call('POST', '/api/session', { email: 'owner@example.com', password: 'not the password 1' })).status === 401, 'a wrong password was not refused');
  await check((await call('POST', '/api/session', { email: 'owner@example.com', password })).ok, 'the right password was refused');

  const home = { slug: '', title: 'Home', description: 'A site on Cloudflare Workers.', blocks: [{ id: 'h1', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Served by a Worker, kept in D1.' }] }] } }] };
  await check((await call('PUT', '/api/page', { kind: 'page', page: home }, cookie)).ok, 'the home page was not saved');
  const published = await call('POST', '/api/publish', { slug: '', kind: 'page' }, cookie);
  await check(published.ok, `the home page was not published: ${await published.text()}`);

  let page = '';
  for (let i = 0; i < 40 && !page.includes('Served by a Worker, kept in D1.'); i++) {
    page = await fetch(`${base}/`).then((r) => r.text());
    if (!page.includes('Served by a Worker')) await Bun.sleep(250);
  }
  await check(page.includes('Served by a Worker, kept in D1.') && page.includes('<title>'), `the home page was not served: ${page.slice(0, 200)}`);
  await check((await fetch(`${base}/assets/site.css`)).ok, 'the stylesheet was not served');
  const css = await fetch(`${base}/admin/admin.css`).then((r) => r.text());
  const font = css.match(/url\(["']?([^"')]+\.woff2)/)?.[1] ?? (await fail('the admin names no font'));
  const bytes = new Uint8Array(await (await fetch(`${base}${font}`)).arrayBuffer());
  await check(new TextDecoder().decode(bytes.slice(0, 4)) === 'wOF2', `the font ${font} was not served`);

  dev.kill();
  await rm(folder, { recursive: true, force: true });
  await rm(state, { recursive: true, force: true });
  expect(page).toContain('Served by a Worker, kept in D1.');
}, 240_000);

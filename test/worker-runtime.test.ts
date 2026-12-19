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
import { deflateSync } from 'node:zlib';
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

  // A change says it comes from the admin's own address, as a browser does (ADR 0106, amended 2026-12-18).
  const admin = { 'content-type': 'application/json', 'x-uhlaka-request': '1', origin: base };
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

  // Step 2 (d4): a picture uploaded to R2 gets its smaller copies from the Images binding, as WebP.
  const uploaded = await fetch(`${base}/api/media?label=wide.png`, { method: 'POST', headers: { 'x-uhlaka-request': '1', origin: base, cookie }, body: png(1000, 500) });
  await check(uploaded.ok, `the picture was not uploaded: ${uploaded.status} ${await uploaded.clone().text()}`);
  const listed = ((await (await call('GET', '/api/media', undefined, cookie)).json()) as { media: { path: string; width: number; height: number; variants: number[] }[] }).media;
  const item = listed.find((m) => m.path.endsWith('.png')) ?? (await fail('the picture is not in the library'));
  await check(item.width === 1000 && item.height === 500, `the picture's size was not read: ${JSON.stringify(item)}`);
  await check(item.variants.includes(480) && item.variants.includes(960), `the smaller copies were not made: ${JSON.stringify(item.variants)}`);
  const copy = await fetch(`${base}${item.path.replace(/\.png$/, '-480.webp')}`);
  const copyBytes = new Uint8Array(await copy.arrayBuffer());
  await check(copy.ok && new TextDecoder().decode(copyBytes.slice(8, 12)) === 'WEBP', `the copy at 480 was not served as WebP: ${copy.status}`);

  // Step 3 (d6): mail over Cloudflare's sockets, to a mail server on this machine.
  const smtp = fakeSmtp();
  await check((await call('PUT', '/api/mail', { host: '127.0.0.1', port: smtp.port, security: 'plain', user: '', password: '', from: 'site@example.com' }, cookie)).ok, 'the mail settings were not saved');
  const sent = await call('POST', '/api/mail/test', { to: 'reader@example.com' }, cookie);
  await check(sent.ok, `the test message was not sent: ${sent.status} ${await sent.clone().text()}`);
  await check(smtp.got.some((m) => m.includes('RCPT TO:<reader@example.com>')), `the mail server got no message: ${smtp.got.join(' | ')}`);
  smtp.stop();

  // Step 3 (d5): the cron trigger runs one look of the site's clock.
  const ticked = await fetch(`${base}/cdn-cgi/local/scheduled?cron=*+*+*+*+*`);
  await check(ticked.ok, `the cron trigger failed: ${ticked.status}`);
  await Bun.sleep(500);
  await check(!/The clock could not publish|scheduled.*Error/i.test(log), 'the clock failed on its cron trigger');

  // Step 4 (d8): a backup made by hand goes to R2, is listed, read back and put back.
  const backedUp = await call('POST', '/api/backups', {}, cookie);
  await check(backedUp.ok, `the backup was not made: ${backedUp.status} ${await backedUp.clone().text()}`);
  const shown = (await backedUp.json()) as { last: { ok: boolean; error: string }; files: { name: string; size: number }[]; folder: string };
  await check(shown.last.ok && shown.folder === 'R2' && shown.files[0]?.name.startsWith('manual-') === true, `the backup is not in R2: ${JSON.stringify(shown)}`);
  const file = new Uint8Array(await (await fetch(`${base}/api/backups/file?name=${shown.files[0]?.name}`, { headers: { cookie, 'x-uhlaka-request': '1' } })).arrayBuffer());
  await check(file[0] === 0x1f && file[1] === 0x8b && file.length === shown.files[0]?.size, 'the backup file is not the gzip that was listed');
  const restored = await call('POST', `/api/backups/restore?name=${shown.files[0]?.name}`, {}, cookie);
  await check(restored.ok && ((await restored.clone().json()) as { restored: number }).restored > 10, `the backup was not put back: ${await restored.text()}`);
  await check((await fetch(`${base}/`).then((r) => r.text())).includes('Served by a Worker, kept in D1.'), 'the site was not there after the backup was put back');

  dev.kill();
  await rm(folder, { recursive: true, force: true });
  await rm(state, { recursive: true, force: true });
  expect(page).toContain('Served by a Worker, kept in D1.');
}, 240_000);

test.skipIf(!process.env.UHLAKA_TEST_WORKER)("an extension's code runs in a Dynamic Worker of its own, with no network, asking the site for the rest (ADR 0116 d7)", async () => {
  const PORT = 8798;
  const folder = await mkdtemp(join(tmpdir(), 'uhlaka-dynamic-'));
  const built = await Bun.build({
    entrypoints: [new URL('./fixtures/dynamic-extension-worker.ts', import.meta.url).pathname],
    outdir: folder,
    naming: 'worker.js',
    target: 'browser',
    format: 'esm',
    external: ['cloudflare:*'],
  });
  expect(built.success).toBe(true);
  await Bun.write(join(folder, 'wrangler.json'), JSON.stringify({ name: 'uhlaka-dynamic', main: 'worker.js', compatibility_date: '2026-11-01', no_bundle: true, worker_loaders: [{ binding: 'LOADER' }] }));
  const wrangler = new URL('../node_modules/.bin/wrangler', import.meta.url).pathname;
  const dev = Bun.spawn([wrangler, 'dev', '--port', String(PORT), '--ip', '127.0.0.1'], { cwd: folder, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' } });
  let log = '';
  void (async () => {
    for await (const chunk of dev.stdout) log += new TextDecoder().decode(chunk);
  })();
  void (async () => {
    for await (const chunk of dev.stderr) log += new TextDecoder().decode(chunk);
  })();
  try {
    const ask = async (action: string) => {
      for (let i = 0; i < 240; i++) {
        const answer = await fetch(`http://127.0.0.1:${PORT}/?action=${action}`).catch(() => null);
        if (answer) return (await answer.json().catch(async () => ({ text: await answer.text() }))) as { done: { ok: boolean; value?: unknown; error?: string }; asked: string[]; loaded: { actions?: string[]; error?: string } };
        await Bun.sleep(500);
      }
      throw new Error(`wrangler dev did not start: ${log.slice(-2000)}`);
    };
    const counted = await ask('count');
    expect(counted.loaded.actions).toEqual(['count', 'online', 'broken']);
    expect(counted.asked).toEqual(['list', 'site']);
    expect(counted.done).toEqual({ t: 'done', id: 1, ok: true, value: { rows: 2, site: 'On Workers', input: { asked: 'count' } } } as never);
    const online = await ask('online');
    expect(String(online.done.value)).toStartWith('refused:');
    const broken = await ask('broken');
    expect(broken.done.ok).toBe(false);
    expect(broken.done.error).toContain('it broke');
  } finally {
    dev.kill();
    await rm(folder, { recursive: true, force: true });
  }
}, 240_000);

/** A PNG of one colour, `width` by `height`: what an upload sends. */
function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const crc = (bytes: Uint8Array): number => Bun.hash.crc32(bytes);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set([40, 120 + (x % 100), 200], y * (1 + width * 3) + 1 + x * 3);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A mail server on this machine that takes every message and keeps what it was told. */
function fakeSmtp(): { port: number; got: string[]; stop: () => void } {
  const got: string[] = [];
  const server = Bun.listen<{ data: boolean }>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        socket.data = { data: false };
        socket.write('220 fake ESMTP\r\n');
      },
      data(socket, chunk) {
        const text = new TextDecoder().decode(chunk);
        got.push(text);
        if (socket.data.data) {
          if (text.includes('\r\n.\r\n')) {
            socket.data.data = false;
            socket.write('250 kept\r\n');
          }
          return;
        }
        for (const line of text.split('\r\n').filter(Boolean)) {
          if (line.startsWith('DATA')) {
            socket.data.data = true;
            socket.write('354 go on\r\n');
          } else if (line.startsWith('QUIT')) socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      },
    },
  });
  return { port: server.port, got, stop: () => server.stop(true) };
}

/**
 * End to end: the media library's files moved to an S3 storage and back
 * (ADR 0100 d2), from the owner's media screen, against a storage that runs
 * here.
 *
 *   node e2e/media-storage.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`✗ ${message}`);
  console.log(`✓ ${message}`);
};
const PORT = 4396;
/** A PNG of one pixel. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** An S3 storage that keeps what it is sent in memory, with its keys under /files/ and a public address at /public/. */
function fakeS3() {
  const objects = new Map();
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      if (url.pathname.startsWith('/public/')) {
        const found = objects.get(decodeURIComponent(url.pathname.slice('/public/'.length)));
        return found ? response.writeHead(200).end(found) : response.writeHead(404).end();
      }
      const key = decodeURIComponent(url.pathname.replace(/^\/files\/?/, ''));
      if (request.method === 'PUT') {
        objects.set(key, Buffer.concat(chunks));
        return response.writeHead(200, { etag: '"x"' }).end();
      }
      if (request.method === 'DELETE') {
        objects.delete(key);
        return response.writeHead(204).end();
      }
      if (!key) {
        const prefix = url.searchParams.get('prefix') ?? '';
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
        return response.writeHead(200, { 'content-type': 'application/xml' }).end(
          `<?xml version="1.0"?><ListBucketResult><Name>files</Name><Prefix>${prefix}</Prefix><KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k).length}</Size></Contents>`).join('')}</ListBucketResult>`,
        );
      }
      const found = objects.get(key);
      if (!found) return response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
      response.writeHead(200, { 'content-length': String(found.length), etag: '"x"' });
      return request.method === 'HEAD' ? response.end() : response.end(found);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, objects, port: server.address().port })));
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-media-storage-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  const s3 = await fakeS3();
  const editor = spawn('bun', ['src/site/cli.ts', 'edit', db, String(PORT)], { cwd: root });
  editor.stderr.on('data', (chunk) => process.stderr.write(chunk));
  const url = await new Promise((resolve, reject) => {
    let out = '';
    editor.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
      if (found) resolve(found[0]);
    });
    editor.on('exit', () => reject(new Error('the editor stopped')));
  });
  const token = url.split('token=')[1];
  const site = `http://127.0.0.1:${PORT}`;
  const added = await (await fetch(`${site}/api/media?label=dot.png`, { method: 'POST', headers: { 'x-uhlaka-token': token }, body: PNG })).json();
  const name = added.item.name;

  const browser = await coverage.launch(chromium, 'media-storage');
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page.locator('[data-nav="media"]').click();
    await page.locator('[data-media-storage="disk"]').waitFor();
    assert((await page.locator('[data-media-storage-where]').textContent()).includes('site-media'), 'the owner is told the folder the files are kept in, beside the site');

    await page.locator('[data-media-storage-open]').click();
    const field = (key) => page.locator(`[data-media-storage-field="${key}"]`);
    await field('endpoint').fill(`http://127.0.0.1:${s3.port}`);
    await field('bucket').fill('files');
    await field('accessKeyId').fill('key');
    await field('secretAccessKey').fill('secret');
    await field('publicUrl').fill(`http://127.0.0.1:${s3.port}/elsewhere`);
    assert(await page.locator('[data-media-storage-move]').isDisabled(), 'the files are not moved before the storage is tested');
    await page.locator('[data-media-storage-test]').click();
    await page.locator('[data-media-storage-tested].bad').waitFor();
    assert(true, 'a public address that is not the bucket is said so by "Test"');
    await field('publicUrl').fill(`http://127.0.0.1:${s3.port}/public`);
    await page.locator('[data-media-storage-test]').click();
    await page.locator('[data-media-storage-tested].good').waitFor();
    assert(s3.objects.size === 0, 'the test leaves nothing in the bucket');

    await page.locator('[data-media-storage-move]').click();
    await page.locator('[data-media-storage="s3"]').waitFor();
    await page.locator('[data-media-storage-moving]', { hasText: 'All the files are moved.' }).waitFor();
    assert(s3.objects.has(`media/${name}`), 'every file is moved to the bucket, under its folder');
    if (shots) await page.screenshot({ path: join(shots, 'media-storage.png'), fullPage: true });
    const served = await fetch(`${site}/media/${name}`, { headers: { 'x-uhlaka-token': token } });
    assert(served.status === 200 && Buffer.from(await served.arrayBuffer()).equals(PNG), "a file is still sent at the site's own address, read from the bucket");
    assert(await field('bucket').isDisabled(), 'the bucket cannot be changed while the files are in it');

    await field('region').fill('eu');
    await page.locator('[data-media-storage-save]').click();
    await page.waitForFunction(() => document.querySelector('[data-media-storage-save]') && !document.querySelector('[data-media-storage-save]').disabled);
    await page.locator('[data-media-storage-back]').click();
    await page.locator('[data-media-storage="disk"]').waitFor();
    await page.locator('[data-media-storage-moving]', { hasText: 'All the files are moved.' }).waitFor();
    assert(![...s3.objects.keys()].some((k) => k.startsWith('media/')), 'moved back, the files leave the bucket');
    assert((await (await fetch(`${site}/media/${name}`)).arrayBuffer()).byteLength === PNG.length, 'and are sent from the server again');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    editor.kill();
    s3.server.close();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe media files move to an S3 storage and back.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

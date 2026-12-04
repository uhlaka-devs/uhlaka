/**
 * Deploy as static site in a real browser (ADR 0086, 0087): a static site
 * opens at its host's screen, the host in three steps, Netlify's key tested
 * and its sites listed (a small Netlify in this script), the same for
 * Cloudflare Pages and GitHub Pages, GitHub's branch and the warning of a
 * site under a repository's name; an account on a server, by SFTP (its key
 * kept) and by FTPS (a certificate trusted by its fingerprint), with the
 * warning of plain FTP; a folder set and
 * uploaded to from the top bar; the files kept in a storage of their own (a
 * small S3 here), its r2.dev warning and its Test, the pages pointing to it; the panel's steps, Publish with Cancel and
 * with the button, a check that stops an upload. A dynamic site sees none of it.
 *
 *   node e2e/upload.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4451;

function edit(db, env = {}, port = PORT) {
  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, String(port)], { cwd: root, env: { ...process.env, ...env } });
  const url = new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
      if (found) resolve(found[0]);
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });
  return { server, url };
}

/** Netlify as far as the settings speak to it: the account, the sites, a new one. */
function fakeNetlify() {
  const sites = [{ id: 's1', name: 'atelier-nord', ssl_url: 'https://atelier-nord.netlify.app' }];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      const send = (status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (request.headers.authorization !== 'Bearer good') return send(401, { message: 'Access Denied' });
      const path = request.url.replace(/^\/api\/v1/, '');
      if (path === '/user') return send(200, { full_name: 'Ana' });
      if (path.startsWith('/sites?')) return send(200, sites);
      if (request.method === 'POST' && path === '/sites') {
        const made = { id: 's2', name: JSON.parse(Buffer.concat(chunks).toString()).name, ssl_url: 'https://atelier-nord-2.netlify.app' };
        sites.push(made);
        return send(200, made);
      }
      return send(404, { message: 'Not Found' });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

/** Cloudflare as far as the settings speak to it: the accounts, the projects, a new one. */
function fakeCloudflare() {
  const projects = [{ name: 'atelier-nord', subdomain: 'atelier-nord.pages.dev' }];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      const send = (status, result, errors = []) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ success: status < 300, result, errors }));
      if (request.headers.authorization !== 'Bearer good') return send(403, null, [{ message: 'Authentication error' }]);
      const path = request.url.replace(/^\/client\/v4/, '');
      if (path.startsWith('/accounts?')) return send(200, [{ id: 'acc1', name: 'Ana' }]);
      if (request.method === 'GET' && path === '/accounts/acc1/pages/projects') return send(200, projects);
      if (request.method === 'POST' && path === '/accounts/acc1/pages/projects') {
        const { name } = JSON.parse(Buffer.concat(chunks).toString());
        if (projects.some((p) => p.name === name)) return send(409, null, [{ message: 'A project with this name already exists' }]);
        const made = { name, subdomain: `${name}.pages.dev` };
        projects.push(made);
        return send(200, made);
      }
      const one = projects.find((p) => path === `/accounts/acc1/pages/projects/${p.name}`);
      if (one) return send(200, one);
      return send(404, null, [{ message: 'Not Found' }]);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

/** GitHub as far as the settings speak to it: the account and the repositories it may write to. */
function fakeGithub() {
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      const send = (status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (request.headers.authorization !== 'Bearer good') return send(401, { message: 'Bad credentials' });
      if (request.url === '/user') return send(200, { login: 'ana', name: 'Ana' });
      if (request.url.startsWith('/user/repos')) return send(200, [{ full_name: 'ana/atelier-nord', permissions: { push: true } }, { full_name: 'ana/ana.github.io', permissions: { push: true } }, { full_name: 'ion/read-only', permissions: { push: false } }]);
      if (request.url.startsWith('/repos/ana/')) return send(200, { full_name: request.url.split('/').slice(2, 4).join('/') });
      return send(404, { message: 'Not Found' });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

/** An S3 storage as far as Bun's client speaks to it, and the public address it serves the bucket at. */
function fakeS3() {
  const objects = new Map();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      const url = new URL(request.url, 'http://x');
      if (url.pathname.startsWith('/public/')) {
        const found = objects.get(decodeURIComponent(url.pathname.slice('/public/'.length)));
        return found ? response.writeHead(200).end(found) : response.writeHead(404).end('Not found');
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
      const prefix = url.searchParams.get('prefix') ?? '';
      const items = [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k).length}</Size></Contents>`);
      response.writeHead(200, { 'content-type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>files</Name><Prefix>${prefix}</Prefix><KeyCount>${items.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${items.join('')}</ListBucketResult>`);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, objects, port: server.address().port })));
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-upload-'));
  const db = join(dir, 'site.db');
  const out = join(dir, 'out');
  const shots = process.argv[2];
  cli('init', db, '--mode=files', '--start=demo');
  // A page with a picture from the library, for the storage of the files.
  execFileSync('bun', ['-e', `
    const { Store } = await import('./src/site/store.ts');
    const store = await Store.open(process.argv.at(-1));
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
    const image = await store.addMedia(png, 'pixel.png');
    await store.publish((await store.savePage({ slug: 'gallery', title: 'Gallery', blocks: [{ type: 'image', content: { image: { src: image.path, alt: 'A dot' } } }] })).slug);
    await store.close();`, db], { cwd: root });
  const s3 = await fakeS3();
  cli('init', join(dir, 'served.db'), '--start=demo');
  const netlify = await fakeNetlify();
  // An SFTP and an FTPS server, in a process of their own (test/fixtures/remote-servers.ts).
  const remotes = spawn('bun', ['test/fixtures/remote-servers.ts'], { cwd: root });
  const ports = await new Promise((resolve) => remotes.stdout.once('data', (chunk) => resolve(JSON.parse(String(chunk)))));
  const cloudflare = await fakeCloudflare();
  const github = await fakeGithub();
  const editor = edit(db, {
    UHLAKA_NETLIFY_API: `http://127.0.0.1:${netlify.port}/api/v1`,
    UHLAKA_CLOUDFLARE_API: `http://127.0.0.1:${cloudflare.port}/client/v4`,
    UHLAKA_GITHUB_API: `http://127.0.0.1:${github.port}`,
  });
  const url = await editor.url;

  const browser = await coverage.launch(chromium, 'upload');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    // A static site with no host opens where the host is set; Settings says nothing of the kind.
    await page.locator('[data-screen="deploy"] [data-deploy]').waitFor();
    assert((await page.locator('[data-topbar] [data-upload-settings]').count()) === 1, 'a static site opens at its host, and its top bar asks for one');
    assert((await page.locator('[data-deploy-host]:disabled').count()) === 0 && (await page.locator('[data-deploy-host]').count()) === 5, 'every host may be chosen: Netlify, Cloudflare Pages, GitHub Pages, an account on a server, a folder');
    if (shots) await page.screenshot({ path: join(shots, 'upload-first.png') });

    // Netlify: the key, tested; the sites listed, a new one made, its address offered.
    await page.locator('[data-deploy-host="netlify"]').click();
    await page.locator('[data-deploy-token]').fill('bad');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').waitFor();
    assert((await page.locator('[data-deploy-tested]').textContent()).includes('401'), 'a refused key is said, with Netlify\'s answer');
    await page.locator('[data-deploy-token]').fill('good');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: 'Ana' }).waitFor();
    assert(true, 'Test names the account the key belongs to');
    await page.locator('[data-deploy-next]').click();
    await page.locator('[data-deploy-sites]').click();
    await page.locator('[data-deploy-site]').selectOption('s1');
    await page.locator('[data-deploy-address]').filter({ hasText: 'atelier-nord.netlify.app' }).waitFor();
    await page.locator('[data-deploy-new-site]').click();
    await page.locator('[data-deploy-address]').filter({ hasText: 'atelier-nord-2.netlify.app' }).waitFor();
    assert((await page.locator('[data-deploy-site]').inputValue()) === 's2', 'a new site is made with the site\'s name, and chosen');
    if (shots) await page.screenshot({ path: join(shots, 'upload-first-host.png') });
    await page.locator('[data-deploy-save]').click();
    await page.locator('[data-topbar] [data-upload-bar]').filter({ hasText: 'Netlify' }).waitFor();
    assert(true, 'saved, the top bar shows Upload to Netlify');

    // Cloudflare Pages: its own key, its own lines, the accounts named, the projects listed.
    await page.locator('[data-deploy-step="1"]').click();
    await page.locator('[data-deploy-host="cloudflare"]').click();
    assert((await page.locator('[data-deploy-token]').inputValue()) === '', 'another host starts without the old one\'s key');
    assert((await page.locator('[data-deploy] .steps a').getAttribute('href')).includes('dash.cloudflare.com'), 'the key\'s lines lead to Cloudflare');
    await page.locator('[data-deploy-token]').fill('bad');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: '403' }).waitFor();
    await page.locator('[data-deploy-token]').fill('good');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: 'Ana' }).waitFor();
    assert(true, 'Cloudflare: a refused key is said, a good one names the account');
    if (shots) await page.screenshot({ path: join(shots, 'upload-cloudflare-key.png') });
    await page.locator('[data-deploy-next]').click();
    await page.locator('[data-deploy-sites]').click();
    await page.locator('[data-deploy-site]').selectOption('acc1/atelier-nord');
    await page.locator('[data-deploy-address]').filter({ hasText: 'atelier-nord.pages.dev' }).waitFor();
    await page.locator('[data-deploy-new-site]').click();
    await page.locator('[data-deploy-address]').filter({ hasText: /atelier-nord-\w{6}\.pages\.dev/ }).waitFor();
    assert((await page.locator('[data-deploy-site]').inputValue()).startsWith('acc1/'), 'Cloudflare: the projects listed, a new one made and chosen');
    assert((await page.locator('[data-deploy-branch], [data-deploy-under-name]').count()) === 0, 'Cloudflare asks for no branch and warns of no path');
    if (shots) await page.screenshot({ path: join(shots, 'upload-cloudflare-site.png') });

    // GitHub Pages: the key, the repositories it may write to, the branch, the warning of a path under the repository's name.
    await page.locator('[data-deploy-step="1"]').click();
    await page.locator('[data-deploy-host="github"]').click();
    assert((await page.locator('[data-deploy] .steps a').getAttribute('href')).includes('github.com'), 'the key\'s lines lead to GitHub');
    await page.locator('[data-deploy-token]').fill('good');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: 'ana' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'upload-github-key.png') });
    await page.locator('[data-deploy-next]').click();
    await page.locator('[data-deploy-sites]').click();
    // The list comes from GitHub: read once it is there, not while the button still waits.
    await page.locator('[data-deploy-site] option', { hasText: 'ana/atelier-nord' }).waitFor({ state: 'attached' });
    const repos = await page.locator('[data-deploy-site] option').allTextContents();
    assert(repos.includes('ana/atelier-nord') && !repos.includes('ion/read-only'), 'GitHub: only the repositories the key may write to');
    await page.locator('[data-deploy-site]').selectOption('ana/atelier-nord');
    await page.locator('[data-deploy-address]').filter({ hasText: 'ana.github.io/atelier-nord' }).waitFor();
    assert((await page.locator('[data-deploy-under-name]').textContent()).includes('ana.github.io') && (await page.locator('[data-deploy-use-address]').count()) === 0, 'a site under the repository\'s name is warned of, and its address is not offered as the site\'s');
    await page.locator('[data-deploy-branch]').fill('site');
    if (shots) await page.screenshot({ path: join(shots, 'upload-github-site.png') });
    await page.locator('[data-deploy-site]').selectOption('ana/ana.github.io');
    await page.locator('[data-deploy-address]').filter({ hasText: 'https://ana.github.io' }).waitFor();
    assert((await page.locator('[data-deploy-under-name]').count()) === 0, 'the owner\'s own repository serves from the root, and is not warned of');
    await page.locator('[data-deploy-save]').click();
    await page.locator('[data-topbar] [data-upload-bar]').filter({ hasText: 'GitHub Pages' }).waitFor();
    assert(true, 'saved, the top bar shows Upload to GitHub Pages');

    // An account on a server: SFTP first, its key met at the test and kept.
    await page.locator('[data-deploy-step="1"]').click();
    await page.locator('[data-deploy-host="ftp"]').click();
    assert((await page.locator('[data-deploy-protocol="sftp"]').getAttribute('aria-checked')) === 'true' && (await page.locator('[data-deploy-step]').count()) === 2, 'an account on a server starts on SFTP, in two steps');
    await page.locator('[data-deploy-server]').fill('127.0.0.1');
    await page.locator('[data-deploy-port]').fill(String(ports.sftp));
    await page.locator('[data-deploy-user]').fill('ana');
    await page.locator('[data-deploy-use-key]').click();
    await page.locator('[data-deploy-private-key]').waitFor();
    await page.locator('[data-deploy-use-key]').click();
    await page.locator('[data-deploy-token]').fill('pw');
    await page.locator('[data-deploy-remote-folder]').fill('public_html');
    await page.locator('[data-deploy-label]').fill('atelier-nord.ro');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: 'ana@127.0.0.1' }).waitFor();
    assert((await page.locator('[data-deploy-pin]').textContent()).includes('SHA256:'), 'SFTP: Test reaches the server, and its key is kept');
    if (shots) await page.screenshot({ path: join(shots, 'upload-sftp.png') });
    await page.locator('[data-deploy-save]').click();
    await page.locator('[data-topbar] [data-upload-bar]').filter({ hasText: 'atelier-nord.ro' }).waitFor();
    assert(true, 'saved, the top bar shows Upload to atelier-nord.ro');

    // Plain FTP is said to be unencrypted; FTPS with a certificate this computer does not trust, trusted by its fingerprint.
    await page.locator('[data-deploy-protocol="ftp"]').click();
    assert((await page.locator('[data-deploy-plain]').count()) === 1 && (await page.locator('[data-deploy-use-key]').count()) === 0, 'plain FTP is warned of, and takes no private key');
    await page.locator('[data-deploy-protocol="ftps"]').click();
    await page.locator('[data-deploy-port]').fill(String(ports.ftps));
    await page.locator('[data-deploy-token]').fill('pw');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-untrusted]').waitFor();
    assert((await page.locator('[data-deploy-tested]').textContent()).includes('ftp.example.test'), 'FTPS: a certificate made for another name is said, with the name');
    if (shots) await page.screenshot({ path: join(shots, 'upload-ftps-untrusted.png') });
    await page.locator('[data-deploy-trust]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: 'ana@127.0.0.1' }).waitFor();
    assert((await page.locator('[data-deploy-pin]').count()) === 1, 'trusted by its fingerprint, FTPS works');

    // Settings says nothing of the kind of site or the host; the host has a screen of its own.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-screen="settings"]').waitFor();
    assert((await page.locator('[data-deploy-reach], [data-deploy]').count()) === 0, 'Settings says nothing of the kind or the host');
    await page.locator('[data-nav="deploy"]').click();
    await page.locator('[data-screen="deploy"] [data-deploy]').waitFor();
    if (await page.locator('[data-deploy-step="3"]').count()) await page.locator('[data-deploy-step="3"]').click();
    if (await page.locator('[data-deploy-use-address]').count()) await page.locator('[data-deploy-use-address]').click();
    if (shots) await page.screenshot({ path: join(shots, 'upload-netlify.png') });

    // A folder: its step, a test, saved; the key of Netlify forgotten with it.
    await page.locator('[data-deploy-step="1"]').click();
    await page.locator('[data-deploy-host="folder"]').click();
    await page.locator('[data-deploy-folder]').fill(out);
    await page.locator('[data-deploy-label]').fill('atelier-nord.ro');
    await page.locator('[data-deploy-test]').click();
    await page.locator('[data-deploy-tested]').filter({ hasText: out }).waitFor();
    await page.locator('[data-deploy-save]').click();
    await page.locator('[data-deploy-note]').waitFor();

    // The top bar: changes not uploaded, the button, and the panel's steps.
    const bar = page.locator('[data-topbar]');
    await bar.locator('[data-upload-now]').filter({ hasText: 'atelier-nord.ro' }).waitFor();
    await bar.locator('[data-upload-now]').click();
    await page.locator('[data-upload-result="ok"]:visible').waitFor();
    assert((await page.locator('[data-upload-row="done"]:visible').count()) === 3, 'the panel marks the check, the files prepared and the files sent');
    assert(existsSync(join(out, 'index.html')) && existsSync(join(out, '.uhlaka-upload.json')), 'the site is in the folder, with the list of what was sent');
    if (shots) await page.screenshot({ path: join(shots, 'upload-done.png') });
    await page.locator('[data-upload-close]:visible').click();
    await bar.locator('[data-upload-done]').waitFor();
    await page.locator('[data-deploy-history] [data-upload-record="ok"]').first().waitFor();
    assert(true, 'everything is uploaded, and the upload is in the history');
    assert((await page.locator('[data-deploy-storage], [data-deploy-over]').count()) === 0, 'a site the host takes is not offered a storage of its own');
    assert(existsSync(join(out, 'media')), 'without a storage of their own, the files go to the host');

    // The files in a storage of their own (d9), set before: its r2.dev address warned of, its Test, the pages pointing to it.
    const token = url.match(/token=(\w+)/)[1];
    const admin = (path, method = 'GET', body) =>
      fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'x-uhlaka-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
    const current = await admin('/api/upload');
    await admin('/api/upload', 'PUT', { settings: { ...current.settings, storage: { on: true, endpoint: `http://127.0.0.1:${s3.port}`, bucket: 'files', region: 'auto', accessKeyId: 'id', secretAccessKey: 'secret', prefix: '', publicUrl: 'https://pub-0123.r2.dev' } } });
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-nav="deploy"]').click();
    await page.locator('[data-deploy-storage]').waitFor();
    assert((await page.locator('[data-deploy-storage-trial]').count()) === 1, 'an r2.dev address is said to be for trying, not for a site');
    assert((await page.locator('[data-storage="secretAccessKey"]').inputValue()) === '***', 'the storage\'s secret is shown as ***');
    await page.locator('[data-storage="publicUrl"]').fill(`http://127.0.0.1:${s3.port}/public`);
    assert((await page.locator('[data-deploy-storage-trial]').count()) === 0, 'an address of one\'s own is not warned of');
    await page.locator('[data-deploy-storage-test]').click();
    await page.locator('[data-deploy-storage-tested]').filter({ hasText: '/public' }).waitFor();
    assert(s3.objects.size === 0, 'Test wrote a file, read it back from the public address, and removed it');
    if (shots) await page.screenshot({ path: join(shots, 'upload-storage.png') });
    await page.locator('[data-deploy-save]').click();
    await page.locator('[data-deploy-note]').waitFor();
    await bar.locator('[data-upload-now]').click();
    await page.locator('[data-upload-result="ok"]:visible').waitFor();
    await page.locator('[data-upload-close]:visible').click();
    const stored = [...s3.objects.keys()];
    assert(stored.length === 1 && stored[0].startsWith('media/') && stored[0].endsWith('.png'), 'the picture went to the storage');
    assert(readFileSync(join(out, 'gallery/index.html'), 'utf8').includes(`http://127.0.0.1:${s3.port}/public/${stored[0]}`) && !existsSync(join(out, 'media')), 'the page points to the storage, and the host has no files of the library');

    // Publish in the editor: the snackbar says it goes by itself, and Cancel holds it.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-list] a, [data-list] button').filter({ hasText: 'About' }).first().click();
    await page.locator('header.bar').waitFor();
    await page.evaluate(() => {
      const input = [...document.querySelectorAll('aside input')].find((i) => i.value === 'About');
      input.value = 'About us';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('header.bar .status[data-state="saved"]').waitFor();
    await page.locator('header.bar button.primary').last().click();
    await page.locator('[data-published-cancel]').click();
    await page.locator('[data-published-upload]').waitFor();
    assert(true, 'after Publish, Cancel holds the upload and offers the button');
    await page.locator('header.bar [data-upload-pending]').waitFor();
    await page.locator('[data-published-upload]').click();
    await page.locator('[data-upload-result="ok"]:visible').waitFor();
    assert(readFileSync(join(out, 'about/index.html'), 'utf8').includes('About us'), 'the change reached the folder');
    await page.locator('[data-upload-close]:visible').click();

    // A link that leads nowhere stops it at the check, and the panel says where.
    // (The storage turned off first: the command below waits for nothing this script serves.)
    const set = await admin('/api/upload');
    await admin('/api/upload', 'PUT', { settings: { ...set.settings, storage: { ...set.settings.storage, on: false } } });
    cli('upload', db);
    // The about page taken down behind the editor's back, and the site's version moved, as a publish would.
    execFileSync('bun', ['-e', `const { Database } = require('bun:sqlite'); const d = new Database(process.argv.at(-1)); d.run("UPDATE pages SET published = NULL WHERE slug = 'about'"); d.run("UPDATE meta SET value = '\\"broken\\"' WHERE key = 'published:version'");`, db], { cwd: root });
    await page.locator('header.bar [data-back]').click();
    await page.evaluate(() => history.replaceState(null, '', location.href.replace(/[#&]at=[^&#]*/, '')));
    await page.reload();
    await page.locator('[data-topbar] [data-upload-blocked]').waitFor();
    assert(true, 'a site that cannot be built says why, in the top bar');

    // What a static host will not do is said where it is chosen (ADR 0086 d7).
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-list] a, [data-list] button').filter({ hasText: 'About' }).first().click();
    await page.locator('header.bar').waitFor();
    const formButton = page.locator('[data-add="form"]');
    assert(
      (await formButton.getAttribute('data-needs-server')) === 'forms' && (await page.locator('[data-add="search"]').getAttribute('data-needs-server')) === 'search' && (await page.locator('[data-add="text"][data-needs-server]').count()) === 0,
      'Add a block marks the form and the search, and only them',
    );
    assert((await formButton.getAttribute('title')).includes('static host'), 'each with one line why');
    await formButton.click();
    const canvas = page.frameLocator('iframe');
    await canvas.locator('.cms-needs[data-needs-server="forms"]').waitFor();
    assert(true, 'a form on the page shows a band, in the editor only');
    if (shots) await page.screenshot({ path: join(shots, 'static-marks.png') });
    await canvas.locator('[data-needs-choose]').click();
    await page.locator('[data-screen="settings"] [data-forms-to]').waitFor();
    assert(await page.locator('[data-forms-to] input[value="uhlaka"]').evaluate((el) => el === document.activeElement), 'Choose where messages go opens Settings at Where messages go');

    // A static site on this computer is told to keep a copy elsewhere (ADR 0086 d8).
    await page.locator('[data-topbar] [data-site-alone]').waitFor();
    await page.locator('[data-nav="deploy"]').click();
    await page.locator('[data-deploy-step="2"]').click();
    await page.locator('[data-deploy-alone]').waitFor();
    assert(true, 'the last step of the host says the site exists only on this computer');
    if (shots) await page.screenshot({ path: join(shots, 'static-alone-host.png') });
    await page.locator('[data-deploy-keep-copy]').click();
    await page.locator('[data-backup-alone]').waitFor();
    await page.locator('[data-backup-keep-copy]').click();
    await page.locator('[data-backup-folder]').fill(join(dir, 'synced'));
    await page.locator('[data-backup-folder-test]').click();
    await page.locator('[data-backup-folder-tested].good').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'static-alone-backups.png') });
    await page.locator('[data-backup-save]').click();
    await page.locator('[data-backup-note]').waitFor();
    await page.locator('[data-topbar] [data-site-alone]').waitFor({ state: 'detached' });
    assert((await page.locator('[data-backup-alone]').count()) === 0, 'a copy in a folder set, neither the top bar nor Backups says it any more');
    await page.locator('[data-backup-now]').click();
    await page.locator('[data-backup-last="ok"]').filter({ hasText: join(dir, 'synced') }).waitFor();
    assert(readdirSync(join(dir, 'synced')).some((name) => name.endsWith('.uhlaka-backup')), 'Back up now writes a copy in the folder');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    editor.server.kill();
  }

  // A dynamic site: nothing of hosts anywhere. `uhlaka` on one's computer: a static site, at its host.
  const served = edit(join(dir, 'served.db'), {}, PORT + 1);
  const later = spawn('bun', ['src/site/cli.ts', `--port=${PORT + 2}`], { cwd: root, env: { ...process.env, UHLAKA_SITE: join(dir, 'bare.db') } });
  const laterUrl = new Promise((resolve) => {
    let said = '';
    later.stdout.on('data', (chunk) => {
      said += chunk;
      const found = said.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
      if (found) resolve(found[0]);
    });
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(await served.url);
    await page.locator('[data-nav="pages"]').waitFor();
    assert((await page.locator('[data-nav="deploy"], [data-topbar], [data-deploy]').count()) === 0, 'a dynamic site shows no host screen and no top bar');
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-screen="settings"]').waitFor();
    assert((await page.locator('[data-deploy-reach]').count()) === 0, 'and its Settings has no switch');

    await page.goto(await laterUrl);
    await page.locator('[data-screen="deploy"] [data-deploy-host="netlify"]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-topbar] [data-upload-settings]').click();
    await page.locator('[data-screen="deploy"] [data-deploy-host="netlify"]').waitFor();
    assert(true, 'a site made by `uhlaka` on this computer is static: it opens at its host, and the top bar leads there');
  } finally {
    await browser.close();
    served.server.kill();
    later.kill();
    netlify.server.close();
    remotes.kill();
    cloudflare.server.close();
    github.server.close();
    s3.server.close();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nDeploy as static site works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

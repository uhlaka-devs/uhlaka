/**
 * Deploy as static site in a real browser (ADR 0086): a new site's first
 * screen asks how visitors reach it, then the host in three steps, Netlify's
 * key tested and its sites listed (a small Netlify in this script); its own
 * screen in the navigation, a folder set and uploaded to from the top bar,
 * the panel's steps, Publish with Cancel and with the button, a check that
 * stops an upload. A served site sees none of it.
 *
 *   node e2e/upload.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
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

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-upload-'));
  const db = join(dir, 'site.db');
  const out = join(dir, 'out');
  const shots = process.argv[2];
  cli('init', db, '--if-new');
  cli('init', join(dir, 'served.db'), '--if-new');
  cli('init', join(dir, 'later.db'), '--if-new');
  const netlify = await fakeNetlify();
  const editor = edit(db, { UHLAKA_NETLIFY_API: `http://127.0.0.1:${netlify.port}/api/v1` });
  const url = await editor.url;

  const browser = await coverage.launch(chromium, 'upload');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    // The first screen: files are offered on one's own computer, served is one click away.
    await page.locator('[data-site-mode]').waitFor();
    assert((await page.locator('[data-deploy-reach="files"]').getAttribute('aria-checked')) === 'true', 'on this computer, the first screen offers files on a host');
    await page.locator('[data-deploy-reach="served"]').click();
    await page.locator('[data-site-mode-served]').waitFor();
    await page.locator('[data-deploy-reach="files"]').click();
    await page.locator('[data-deploy-loses]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'upload-first.png') });
    await page.locator('[data-site-mode-next]').click();
    assert((await page.locator('[data-deploy-host="cloudflare"]').isDisabled()) && !(await page.locator('[data-deploy-host="netlify"]').isDisabled()), 'the hosts of later steps are shown and cannot be chosen yet');
    assert(await page.locator('[data-deploy-save]').isDisabled(), 'Done waits for a host');
    await page.locator('[data-site-mode-back]').click();
    await page.locator('[data-site-mode-next]').click();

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
    await page.locator('[data-topbar] [data-upload-bar]').waitFor();
    assert((await page.locator('[data-topbar]').textContent()).includes('Netlify'), 'Done opens the admin, and the top bar shows Upload to Netlify');

    // Settings carries no choice of the way; the host has a screen of its own.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-screen="settings"]').waitFor();
    assert((await page.locator('[data-deploy-reach], [data-deploy]').count()) === 0, 'Settings says nothing of the way or the host');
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
    cli('upload', db);
    // The about page taken down behind the editor's back, and the site's version moved, as a publish would.
    execFileSync('bun', ['-e', `const { Database } = require('bun:sqlite'); const d = new Database(process.argv.at(-1)); d.run("UPDATE pages SET published = NULL WHERE slug = 'about'"); d.run("UPDATE meta SET value = '\\"broken\\"' WHERE key = 'published:version'");`, db], { cwd: root });
    await page.locator('header.bar [data-back]').click();
    await page.evaluate(() => history.replaceState(null, '', location.href.replace(/[#&]at=[^&#]*/, '')));
    await page.reload();
    await page.locator('[data-topbar] [data-upload-blocked]').waitFor();
    assert(true, 'a site that cannot be built says why, in the top bar');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    editor.server.kill();
  }

  // A site whose owner chooses served on the first screen: nothing of hosts anywhere after it.
  const served = edit(join(dir, 'served.db'), {}, PORT + 1);
  const later = edit(join(dir, 'later.db'), {}, PORT + 2);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(await served.url);
    await page.locator('[data-deploy-reach="served"]').click();
    await page.locator('[data-site-mode-served]').click();
    await page.locator('[data-nav="pages"]').waitFor();
    assert((await page.locator('[data-site-mode], [data-nav="deploy"], [data-topbar]').count()) === 0, 'a served site shows no host screen and no top bar after its first screen');
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-screen="settings"]').waitFor();
    assert((await page.locator('[data-deploy-reach]').count()) === 0, 'and its Settings has no switch');
    await page.reload();
    await page.locator('[data-nav="pages"]').waitFor();
    assert((await page.locator('[data-site-mode]').count()) === 0, 'the first screen is asked once');

    // Files with the host left for later: the top bar leads to it.
    await page.goto(await later.url);
    await page.locator('[data-site-mode-next]').click();
    await page.locator('[data-deploy-later]').click();
    await page.locator('[data-topbar] [data-upload-settings]').click();
    await page.locator('[data-screen="deploy"] [data-deploy-host="netlify"]').waitFor();
    assert(true, 'a host chosen later is asked for in the top bar, which leads to its screen');
  } finally {
    await browser.close();
    served.server.kill();
    later.server.kill();
    netlify.server.close();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nDeploy as static site works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

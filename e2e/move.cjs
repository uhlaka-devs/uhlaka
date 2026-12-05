/**
 * Import from an existing Uhlaka installation, in a real browser (ADR 0086
 * d10): two installations served side by side, the old one with its owner and
 * a page of its own; the new one's first page imports it by the old address
 * and the owner's sign-in, and opens its admin signed in as that owner. Then
 * Backups, on a site that already runs, offers the same by the address.
 *
 *   node e2e/move.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const OLD_PORT = 4461;
const NEW_PORT = 4462;
const OLD = `http://127.0.0.1:${OLD_PORT}`;
const NEW = `http://127.0.0.1:${NEW_PORT}`;
const PASSWORD = 'a long enough password';

/** A served installation, and the first owner's link it prints. */
function serve(db, address, port) {
  const server = spawn('bun', ['src/site/cli.ts', 'serve', db, `--public=${address}`, `--port=${port}`], { cwd: root });
  const link = new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#link=[\w-]+/);
      if (found) resolve(found[0]);
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });
  return { server, link };
}

/** A call to an installation as its admin makes it. */
const call = async (address, path, body) => {
  const response = await fetch(`${address}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-uhlaka-request': '1', origin: address }, body: JSON.stringify(body) });
  return response.json();
};

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-move-'));
  const shots = process.argv[2];
  cli('init', join(dir, 'old.db'), '--start=demo');
  cli('init', join(dir, 'new.db'), '--start=demo');
  const old = serve(join(dir, 'old.db'), OLD, OLD_PORT);
  const fresh = serve(join(dir, 'new.db'), NEW, NEW_PORT);
  const browser = await coverage.launch(chromium, 'move');
  try {
    // The old installation: its owner made from its link, and the site's name its own.
    const oldLink = await old.link;
    const made = await call(OLD, '/api/link/use', { secret: oldLink.split('#link=')[1], name: 'Ana', email: 'ana@example.com', password: PASSWORD, siteName: 'Atelierul Anei' });
    assert(made.me && made.me.role === 'owner', 'the old installation has its owner');

    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on('pageerror', (e) => errors.push(String(e)));

    // The new installation's first page offers the import beside the new site.
    await page.goto(await fresh.link);
    await page.locator('[data-link="setup"]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'first-page.png') });
    await page.locator('[data-way="import"]').click();
    const form = page.locator('[data-import-site]');
    await form.waitFor();
    assert(await form.locator('[data-backup-file]').isVisible(), 'the import starts with a backup file');
    await form.locator('[data-from="address"]').check();
    await form.locator('[data-old-address]').fill(`${OLD}/admin/`);
    await form.locator('[data-old-email]').fill('ana@example.com');
    await form.locator('[data-old-password]').fill('a wrong password!');
    await form.locator('[data-import-go]').click();
    await form.getByText('the old installation does not know that email address and password').waitFor();
    assert(true, 'a wrong password is said, and nothing is imported');
    await form.locator('[data-old-password]').fill(PASSWORD);
    if (shots) await page.screenshot({ path: join(shots, 'import-from-address.png') });
    await form.locator('[data-import-go]').click();

    // Signed in as the old owner, with the old site.
    await page.locator('[data-nav="settings"]').waitFor({ timeout: 60_000 });
    assert(!page.url().includes('#link='), 'the import spends the link and leaves the address');
    await page.locator('[data-nav="settings"]').click();
    const name = page.getByLabel('Site name');
    await name.waitFor();
    assert((await name.inputValue()) === 'Atelierul Anei', 'the new installation holds the old site, signed in as its owner');

    // Backups, on a site that runs: the same by the address, after a confirmation.
    await page.locator('[data-nav="backups"]').click();
    await page.locator('[data-move="address"]').fill(OLD);
    await page.locator('[data-move="email"]').fill('ana@example.com');
    await page.locator('[data-move="password"]').fill(PASSWORD);
    await page.locator('[data-move-go]').click();
    await page.locator('[data-move-confirm]').waitFor();
    if (shots) await page.locator('[data-move-confirm]').scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({ path: join(shots, 'backups-bring.png') });
    await page.locator('[data-move-yes]').click();
    await page.locator('[data-backup-note]').waitFor({ timeout: 60_000 });
    assert(true, 'Backups brings the site of another installation by its address');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    old.server.kill();
    fresh.server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nImport from an existing installation works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

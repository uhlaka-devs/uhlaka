/**
 * A site moved by its address, in a real browser (ADR 0161): the address is
 * given, the site read, what would come looked at, and then brought.
 *
 *   node e2e/import-address.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-address-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  execFileSync('bun', ['src/site/cli.ts', 'init', db, '--start=empty'], { cwd: root });
  const server = spawn('bun', ['e2e/fixtures/old-site.ts', db, '4398'], { cwd: root });
  const url = await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
      if (found) resolve(found[0]);
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });
  const browser = await coverage.launch(chromium, 'import-address');
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.locator('[data-nav="import"]').click();
    const screen = page.locator('[data-list="import"]');

    await screen.locator('[data-import-address]').fill('nowhere.example');
    assert(await screen.locator('[data-import-read]').isDisabled(), 'a site is not read before its owner says it is theirs');
    await screen.locator('[data-import-mine]').check();
    if (shots) await page.screenshot({ path: join(shots, 'import-address.png') });
    await screen.locator('[data-import-read]').click();
    await screen.locator('[role="alert"]').waitFor();
    assert((await screen.locator('[role="alert"]').innerText()).includes('404'), 'a site that does not answer is said in words');

    await screen.locator('[data-import-address]').fill('florile-anei.example');
    await screen.locator('[data-import-read]').click();
    await screen.locator('[data-import-reading]').waitFor();
    assert(true, 'the screen says how far the reading is');
    await screen.locator('[data-import-reading] ~ button').click();
    await screen.locator('[data-import-address]').waitFor();
    await screen.locator('[data-import-read]:enabled').waitFor();
    assert((await screen.locator('[data-import-preview]').count()) === 0, 'stopped, nothing is offered');
    await screen.locator('[data-import-read]').click();
    const preview = screen.locator('[data-import-preview]');
    await preview.waitFor();
    const counts = (await preview.locator('.counts').innerText()).replace(/\s+/g, ' ');
    assert(counts.includes('5 pages') && counts.includes('1 posts'), `what would come is shown first (${counts})`);
    assert((await preview.locator('.notes').innerText()).includes('2 product pages left out'), 'with what would not');
    if (shots) await page.screenshot({ path: join(shots, 'import-address-plan.png'), fullPage: true });

    await screen.locator('[data-import-other-site]').click();
    await screen.locator('[data-import-address]').waitFor();
    await screen.locator('[data-import-read]').click();
    await preview.waitFor();
    assert(true, 'another site may be chosen instead');

    // Left and come back to: the plan is still there.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-nav="import"]').click();
    await preview.waitFor();
    assert(await preview.locator('[data-import-settings]').isChecked(), 'a new site is offered the old name and menu');
    await preview.locator('[data-import-run]').click();
    const done = screen.locator('[data-import-done]');
    await done.waitFor();
    assert((await done.locator('p').first().innerText()).includes('5 pages and 1 posts'), 'it is brought, and the report says so');
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-list="page"] tr', { hasText: 'Servicii' }).first().waitFor();
    assert(true, 'the pages are in the admin at once');
    if (shots) {
      await page.goto(`${new URL(url).origin}/`);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: join(shots, 'import-address-home.png'), fullPage: true });
    }
    assert(errors.filter((e) => !e.includes('400')).length === 0, `no errors in the browser console ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nA site is moved by its address from the admin.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

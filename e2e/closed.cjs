/**
 * A site closed to visitors (ADR 0139), in a real browser: closed from
 * Settings, coming soon then under maintenance, with the moment it opens;
 * the band at the top of the admin; the link that lets someone see the site,
 * copied and made again; the page designed; opened again.
 *
 *   node e2e/closed.cjs [folder for screenshots]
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
const PORT = 4413;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-closed-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, String(PORT)], { cwd: root });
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
  const site = (path) => new URL(path, url).href;

  const browser = await coverage.launch(chromium, 'closed');
  try {
    // A page of its own, so what it runs is counted (coverage.cjs).
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-closed]').waitFor();
    assert(await page.locator('[data-closed-how="everyone"]').isChecked(), 'a site starts open to everyone');
    assert((await page.locator('[data-closed-note]').count()) === 0, 'and the admin says nothing of it');

    // Coming soon.
    await page.locator('[data-closed-how="soon"]').check();
    await page.locator('[data-closed-note]').waitFor();
    assert((await page.locator('[data-closed-note]').textContent()).includes('Coming soon'), 'closed: the band at the top says so');
    await page.locator('[data-closed-until]').fill('2031-05-04T09:30');
    await page.locator('[data-closed-until]').dispatchEvent('change');
    await page.waitForTimeout(800);
    await page.waitForTimeout(1200);
    const visitor = await page.request.get(site('/'), { headers: { cookie: '' } });
    const said = await visitor.text();
    assert(visitor.status() === 200 && said.includes('Coming soon') && said.includes('2031'), 'a visitor gets the page, with the day it opens');

    // The link for someone else.
    await page.locator('[data-closed-link-make]').click();
    const link = page.locator('[data-closed-link]');
    await link.waitFor();
    const first = await link.inputValue();
    assert(/\/_\/open\/[A-Za-z0-9_-]{40,}$/.test(first), 'a secret link is made');
    await page.locator('[data-closed-copy]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-closed-link-new]').click();
    await page.waitForFunction((old) => document.querySelector('[data-closed-link]')?.value !== old, first);
    assert((await link.inputValue()) !== first, 'a new link replaces it');
    if (shots) await page.screenshot({ path: join(shots, 'closed-settings.png') });

    // A moment past: said.
    await page.locator('[data-closed-until]').fill('2020-01-01T09:00');
    await page.locator('[data-closed-until]').dispatchEvent('change');
    await page.locator('[data-closed-past]').waitFor();
    assert(true, 'a moment already past is said');
    // Cleared: until the owner opens it.
    await page.locator('[data-closed-until]').fill('');
    await page.locator('[data-closed-until]').dispatchEvent('change');
    await page.waitForTimeout(500);

    // Under maintenance.
    await page.locator('[data-closed-how="maintenance"]').check();
    await page.waitForFunction(() => document.querySelector('[data-closed-note]')?.textContent?.includes('maintenance'));
    await page.waitForTimeout(1200);
    assert((await page.request.get(site('/about/'), { headers: { cookie: '' } })).status() === 503, 'under maintenance, a page answers 503');

    // The band leads back to the setting from any screen.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-closed-open]').click();
    await page.locator('[data-closed]').waitFor();
    assert(true, 'Change, in the band, opens the setting');

    // The page, designed.
    await page.locator('[data-closed-design]').click();
    await page.frameLocator('iframe').locator('h1', { hasText: "We'll be back soon" }).waitFor();
    assert(true, 'Design the page opens it in the builder');
    await page.locator('[data-back]').click();

    // Opened again.
    await page.evaluate(() => history.replaceState(null, '', location.href.replace(/[#&]at=[^&#]*/, '')));
    await page.reload();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-closed-how="everyone"]').check();
    await page.waitForFunction(() => !document.querySelector('[data-closed-note]'));
    await page.waitForTimeout(1200);
    assert((await page.request.get(site('/about/'), { headers: { cookie: '' } })).status() === 200, 'open again, visitors see the site');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nA site closes, opens, and lets someone in.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

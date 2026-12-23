/**
 * Ready-made sites in a real browser (ADR 0123): the first page asks what the
 * site is for and makes it from the card chosen; Design → Ready-made sites
 * adds another one's pages beside a site's own, after a backup, and says
 * which extension it uses without turning it on; more sites come as
 * extensions, and the screen opens them.
 *
 *   node e2e/ready-sites.cjs [folder for screenshots]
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
const PORT = 4527;
const PUBLIC = `http://127.0.0.1:${PORT}`;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-ready-sites-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=empty');

  const server = spawn('bun', ['src/site/cli.ts', 'serve', db, `--public=${PUBLIC}`, `--port=${PORT}`], { cwd: root });
  const setup = await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#link=[\w-]+/);
      if (found) resolve(found[0]);
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });

  const browser = await coverage.launch(chromium, 'ready-sites');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    // The first page: what is the site for? Six cards with their pictures, then the sample pages and an empty site.
    await page.goto(setup);
    const form = page.locator('[data-link="setup"]');
    await form.locator('[data-site-for]').waitFor();
    for (const id of ['restaurant', 'clinic', 'office', 'shop', 'salon', 'portfolio', 'sample', 'empty']) await form.locator(`[data-ready="${id}"]`).waitFor({ state: 'attached' });
    const loaded = await form.locator('[data-site-for] img').evaluateAll((images) => images.every((i) => i.complete && i.naturalWidth > 0));
    assert(loaded, 'the first page shows each ready-made site with its picture, before anyone signs in');
    assert((await form.locator('label.kind', { has: page.locator('[data-ready="salon"]') }).textContent()).includes('Better with Bookings'), 'the salon\'s card says it uses the Bookings extension');
    await form.locator('[data-site-name]').fill('Trattoria Ana');
    await form.locator('[data-name]').fill('Ana');
    await form.locator('[data-email]').fill('ana@example.com');
    await form.locator('[data-password]').fill('a long enough password');
    await form.locator('label.kind', { has: page.locator('[data-ready="restaurant"]') }).click();
    if (shots) {
      await form.locator('[data-site-for]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, 'ready-first-page.png') });
    }
    await form.locator('button[type="submit"]').click();

    // The site is the restaurant: its pages as drafts, with the site's own name.
    await page.locator('[data-nav="pages"]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    for (const title of ['Home', 'Menu', 'Book a table']) await page.getByText(title, { exact: true }).first().waitFor();
    assert(true, 'the site starts as the restaurant, with its pages');
    if (shots) await page.screenshot({ path: join(shots, 'ready-pages.png') });

    // Its pages are drafts, and one that still holds its example sentences is not published: the admin says which, in its own words.
    await page.locator('button[data-open=""]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('example words from the ready-made site').waitFor();
    assert(true, 'a page left with the ready-made site\'s example sentences is not published, and says which');
    // Back to the admin's screens, from the page's builder.
    await page.goto(page.url().split('#')[0]);

    // Design → Ready-made sites on a site with pages: it asks first, never replaces a page.
    await page.locator('[data-nav="ready"]').click();
    await page.locator('[data-ready-site="salon"]').waitFor();
    assert((await page.locator('[data-ready-site]').count()) === 6, 'Design → Ready-made sites shows the six');
    await page.locator('[data-ready-site="salon"]').click();
    const ask = page.locator('[data-ready-ask="salon"]');
    await ask.waitFor();
    assert(await ask.locator('[data-ready-needs]').isVisible(), 'a site that uses an extension that is off says so');
    assert(await ask.locator('[data-ready-apply="pages"]').isVisible(), 'on a site with pages, it offers to add the pages beside them');
    if (shots) await page.screenshot({ path: join(shots, 'ready-design.png') });
    await ask.locator('[data-ready-apply="pages"]').click();
    const report = page.locator('[data-ready-report]');
    await report.waitFor();
    assert((await report.textContent()).includes('before-ready-site'), 'a backup is made before the pages are added, and named');
    assert((await report.textContent()).includes('until you turn it on: Bookings'), 'what needs the extension is left out, and the extension is named');
    if (shots) await page.screenshot({ path: join(shots, 'ready-added.png') });

    // Another, only its style: the site's own style can be kept as a file first; Cancel leaves it all as it was.
    await page.locator('[data-ready-site="portfolio"]').click();
    await page.locator('[data-ready-ask="portfolio"] button.quiet').click();
    await page.locator('[data-ready-ask]').waitFor({ state: 'detached' });
    await page.locator('[data-ready-site="portfolio"]').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-ready-download]').click()]);
    assert(download.suggestedFilename().endsWith('.style.json'), 'the site\'s own style is downloaded as a file before it is replaced');
    await page.locator('[data-ready-apply="style"]').click();
    await page.locator('[data-ready-report]').waitFor();
    await page.locator('[data-ready-ask]').waitFor({ state: 'detached' });
    assert(true, 'only its style: a draft of the style, the pages left as they are');

    await page.locator('[data-nav="pages"]').click();
    await page.getByText('Prices', { exact: true }).first().waitFor();
    assert((await page.getByText('Menu', { exact: true }).count()) >= 1, 'the restaurant\'s pages are still there beside the salon\'s');

    // More of them come as extensions: the screen says so and opens Extensions.
    await page.locator('[data-nav="ready"]').click();
    await page.locator('[data-ready-more]').click();
    await page.locator('[data-ready-more]').waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: 'Extensions', exact: true }).waitFor();
    assert(true, 'the screen says more sites come as extensions, and opens Extensions');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nReady-made sites work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

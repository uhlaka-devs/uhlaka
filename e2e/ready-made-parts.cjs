/**
 * Ready-made parts and pages in a real browser (ADR 0107 d1): the Ready-made
 * tab of "Add a block" draws each part in the site's style, a click puts a copy
 * on the page as one step to undo, and a new page starts from a ready-made page.
 *
 *   node e2e/ready-made-parts.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
// A new site has no content type (ADR 0093); these steps drive a blog, so the site gets one.
const withBlog = (db) => execFileSync('bun', ['e2e/fixtures/blog.ts', db], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4481;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-ready-parts-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  withBlog(db);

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

  const browser = await coverage.launch(chromium, 'ready-made-parts');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // The Ready-made tab: parts in groups, each drawn in the site's style.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open=""]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    const before = await canvas.locator('main > section.b').count();
    await page.locator('[data-left-tab="ready"]').click();
    await page.locator('[data-ready-group="top"]').waitFor();
    await page.locator('[data-ready="hero"] iframe').waitFor();
    await page.frameLocator('[data-ready="hero"] iframe').locator('h1', { hasText: 'Say in one sentence what you do' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'ready-made-tab.png') });
    assert(true, 'the Ready-made tab shows each part drawn in the site\'s style');

    // The search finds a part by its name or its group; one it does not find is said.
    await page.locator('[data-ready-search]').fill('team');
    assert((await page.locator('[data-ready]').count()) === 1, 'the search finds a part by its group');
    await page.locator('[data-ready-search]').fill('nothing like this');
    await page.locator('[data-no-ready]').waitFor();
    await page.locator('[data-ready-search]').fill('');
    assert(true, 'a search that finds nothing says so');

    // A click copies it onto the page, after the band chosen, as one step to undo.
    await canvas.locator('section.b').first().click();
    await page.locator('[data-ready="team-three"]').click();
    await canvas.locator('h2', { hasText: 'Our team' }).waitFor();
    assert((await canvas.locator('main > section.b').count()) === before + 2, 'a part of two blocks puts both on the page');
    await stored();
    await page.locator('[data-undo]').click();
    await canvas.locator('h2', { hasText: 'Our team' }).waitFor({ state: 'detached' });
    assert(true, 'one undo takes the whole part away');
    await page.locator('[data-ready="contact-form"]').click();
    await canvas.locator('form').first().waitFor();
    await stored();
    assert(true, 'the contact part shows the site\'s form');
    await page.locator('[data-left-tab="blocks"]').click();
    await page.locator('[data-add="hero"]').waitFor();

    // A new page starts from a ready-made page; a landing page takes its layout.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-new="page"]').click();
    await page.locator('[data-list="page"] input[type="text"]').fill('Spring offer');
    await page.locator('[data-new-start]').selectOption('landing');
    if (shots) await page.screenshot({ path: join(shots, 'start-from.png') });
    await page.locator('[data-list="page"] button[type="submit"]').click();
    await canvas.locator('h1', { hasText: 'Say in one sentence what you do' }).waitFor();
    await canvas.locator('h2', { hasText: 'Questions people ask' }).waitFor();
    assert((await canvas.locator('.site-header').count()) === 0, 'a landing page starts with its parts, in the Landing page layout');
    assert((await page.locator('[data-page-layout]').inputValue()) === 'landing', 'its layout is the landing page\'s');
    await stored();
    // The header over its hero, chosen for this page alone (ADR 0117 d5).
    await page.locator('[data-page-over]').selectOption('no');
    await canvas.locator('[data-over="no"]').waitFor();
    await stored();
    assert((await page.locator('[data-page-over]').inputValue()) === 'no', 'a page that opens with a hero chooses whether the header lies over it');
    await page.locator('[data-page-over]').selectOption('');
    await canvas.locator('[data-over]').waitFor({ state: 'detached' });
    await stored();
    if (shots) await page.screenshot({ path: join(shots, 'landing-page.png') });
    // Its example words, left as they are, are not published (ADR 0107 d1).
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('This page still has example words', { exact: false }).waitFor();
    assert(true, 'a page with example words left as they were is not published, and says which');


    // Another ready-made page keeps the layout chosen for it.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-new="page"]').click();
    await page.locator('[data-list="page"] input[type="text"]').fill('Our people');
    await page.locator('[data-new-start]').selectOption('about');
    await page.locator('[data-list="page"] button[type="submit"]').click();
    await canvas.locator('h2', { hasText: 'Our team' }).waitFor();
    assert((await canvas.locator('.site-header').count()) === 1, 'another ready-made page keeps the layout chosen');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nReady-made parts work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

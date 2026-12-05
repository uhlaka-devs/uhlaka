/**
 * A block filled from the entry or the site (ADR 0107 d7), in a real browser:
 * on a page, the owner chooses that a text block shows the site's phone
 * number, and the canvas draws the number from Settings; in a section, which
 * may be shown in any entry, the entry's own values are offered too.
 *
 *   node e2e/filled-from.cjs [folder for screenshots]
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
const PORT = 4485;
const PHONE = '+40 721 000 000';
const para = (words) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } });

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-from-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  // A blog, so that a section has entries it may be shown in.
  execFileSync('bun', ['e2e/fixtures/blog.ts', db], { cwd: root, encoding: 'utf8' });
  execFileSync(
    'bun',
    [
      '-e',
      `import { Store } from './src/site/store.ts';
       const store = await Store.open(${JSON.stringify(db)});
       await store.setSite({ ...(await store.site()), business: { phone: ${JSON.stringify(PHONE)} } });
       await store.savePage({ slug: 'contact', title: 'Contact', blocks: ${JSON.stringify([para('Call us on our number.')])} });
       await store.close();`,
    ],
    { cwd: root },
  );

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

  const browser = await coverage.launch(chromium, 'filled-from');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // On a page: the site's own values only.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="contact"]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    await canvas.locator('main section.b', { hasText: 'Call us on our number.' }).click({ position: { x: 4, y: 4 } });
    assert((await page.locator('[data-from-panel] select').count()) === 0, 'a closed panel draws none of its choices');
    await page.locator('[data-from-panel] summary').click();
    const body = page.locator('[data-from="body"]');
    await body.waitFor();
    assert((await body.locator('optgroup').count()) === 1, 'on a page, only the site\'s own values are offered');
    await body.selectOption('site:phone');
    await stored();
    await canvas.locator('main section.b', { hasText: PHONE }).waitFor();
    assert(true, 'the block shows the phone number from Settings');
    if (shots) await page.screenshot({ path: join(shots, 'filled-from.png') });
    await body.selectOption('');
    await stored();
    await canvas.locator('main section.b', { hasText: 'Call us on our number.' }).waitFor();
    assert(true, '"As written here" puts the block\'s own words back');

    // In a section, which may be shown in an entry: the entry's values too.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="sections"]').click();
    await page.locator('[data-new="section"]').click();
    await page.locator('[data-section-name]').fill('Byline');
    await page.locator('[data-section-name]').press('Enter');
    await page.locator('.builder:not([hidden])').waitFor();
    await page.locator('[data-add="text"]').click();
    await page.locator('[data-from-panel] summary').click();
    const inSection = page.locator('[data-from="body"]');
    await inSection.waitFor();
    assert((await inSection.locator('optgroup').count()) === 2, 'in a section, the entry\'s values are offered as well as the site\'s');
    await inSection.selectOption('field:title');
    await stored();
    assert((await inSection.inputValue()) === 'field:title', 'and the entry\'s title is kept as the block\'s source');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nA block filled from the entry or the site works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

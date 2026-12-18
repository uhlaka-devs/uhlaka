/**
 * Content and the site before beta 1 (ADR 0147), in a real browser: a post
 * moved to another address and put behind a password, a page for one
 * category with its words in another language, the business's profiles in
 * the header, and the site's picture behind a page that is not boxed.
 *
 *   node e2e/content-before-beta.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const PORT = 4611;
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const fixture = (name, db) => execFileSync('bun', [`e2e/fixtures/${name}.ts`, db], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-content-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  fixture('blog', db);
  fixture('content-before-beta', db);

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

  const browser = await coverage.launch(chromium, 'content-before-beta');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('iframe');
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // d1: a post at another address, the old one kept as a redirect.
    await page.locator('[data-nav="posts"]').click();
    await page.locator('[data-list="post"] tbody tr button', { hasText: 'How we choose wood' }).click();
    await canvas.locator('main').waitFor();
    const address = page.locator('[data-entry-address]');
    await address.waitFor();
    assert((await address.inputValue()) === 'how-we-choose-wood', "the post's address is in its panel");
    await address.fill('choosing-wood');
    const moved = page.waitForResponse((r) => r.url().endsWith('/api/move'));
    await address.press('Tab');
    assert((await moved).ok(), 'a post moves to the address typed');
    await page.waitForFunction(() => document.querySelector('[data-entry-address]')?.value === 'choosing-wood');
    await address.fill('a-table-for-twelve');
    const refused = page.waitForResponse((r) => r.url().endsWith('/api/move'));
    await address.press('Tab');
    assert((await refused).status() === 400, 'an address another post has is refused');
    await page.waitForFunction(() => document.querySelector('[data-entry-address]')?.value === 'choosing-wood');
    assert(true, 'and the field says where the post still is');

    // d2: the post behind a password.
    await page.locator('[data-lock-state="open"]').waitFor();
    assert((await page.locator('[data-lock-state]').innerText()).length > 0, 'the post has a Password part, as a page has');
    await page.locator('[data-lock-password]').fill('open sesame');
    await page.locator('[data-lock-set]').click();
    await page.locator('[data-lock-state="closed"]').waitFor();
    assert(true, 'the post is put behind a password');
    if (shots) await page.screenshot({ path: join(shots, 'entry-address-and-password.png') });
    await page.locator('[data-lock-remove]').click();
    await page.locator('[data-lock-state="open"]').waitFor();
    assert(true, 'and opened to everyone again');
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-redirect$="/how-we-choose-wood/"]').first().waitFor();
    assert(true, 'the old address is listed among the redirects');

    // d4, d5: a page for the category "Projects", and its words in Romanian.
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-template="posts"]').click();
    await page.locator('[data-template-tab="entry"]').click();
    await page.locator('[data-category-new]').fill('Projects');
    await page.locator('[data-category-make]').click();
    await canvas.locator('.b-entry').first().waitFor();
    assert((await page.locator('aside h2').filter({ hasText: 'Projects' }).count()) >= 1, 'the page of a category opens in the builder, named for it');
    await page.locator('[data-add="contact"]').click();
    await canvas.locator('.b-contact').waitFor();
    await saved();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-template="posts"]').click();
    await page.locator('[data-template-tab="entry"]').click();
    await page.locator('[data-category-page="projects"]').click();
    assert(true, 'the category page is listed under its type, and opens again');
    await canvas.locator('.b-contact').waitFor();
    await page.locator('[data-template-words]').waitFor();
    const word = page.locator('[data-template-word]').first();
    await word.fill('Scrie-ne');
    await page.locator('[data-template-words-save]').click();
    await page.locator('[data-template-words] [role="status"]').waitFor();
    assert(true, "the category page's words are written in Romanian");
    if (shots) await page.screenshot({ path: join(shots, 'category-page.png') });
    await page.locator('[data-back]').click();

    // d7: the business's profiles in the header, and the picture behind a page not boxed.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-business] > summary').click();
    const profiles = page.locator('[data-business-profiles]');
    assert((await profiles.inputValue()).includes('https://instagram.com/atelier'), "the business's pages elsewhere are in its details");
    await profiles.fill('https://instagram.com/atelier\nhttp://not-safe.example\nhttps://www.linkedin.com/company/atelier');
    await profiles.press('Tab');
    await page.waitForFunction(() => document.querySelector('[data-business-profiles]')?.value === 'https://instagram.com/atelier\nhttps://www.linkedin.com/company/atelier');
    assert(true, 'only https addresses are kept');
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="about"]').click();
    await canvas.locator('main').waitFor();
    await page.locator('[data-design-mode]').click();
    await page.locator('[data-design-part="header"]').click();
    await page.locator('[data-site-social]').check();
    await canvas.locator('.social-wide a', { hasText: 'LinkedIn' }).waitFor();
    assert(true, 'the header shows the links, named by their service');
    if (shots) await page.screenshot({ path: join(shots, 'header-social.png') });
    await page.locator('[data-design-part="style"]').click();
    await page.locator('[data-page-look]').waitFor();
    assert((await page.locator('[data-page-look]').innerText()).includes('Picture behind the page'), 'a page not boxed offers a picture behind it');
    await page.locator('[data-page-boxed]').check();
    await page.waitForFunction(() => document.querySelector('[data-page-look]')?.innerText.includes('Picture around the box'));
    assert(true, 'and around the box once it is boxed');
    await page.locator('[data-page-boxed]').uncheck();
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

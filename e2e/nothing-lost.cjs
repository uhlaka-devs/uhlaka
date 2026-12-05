/**
 * Nothing lost, in a real browser (ADR 0098): a link to preview a draft,
 * made, copied, opened and stopped; and two windows on one page, where the
 * second save is refused until its writer takes theirs or keeps their own.
 *
 *   node e2e/nothing-lost.cjs [folder for screenshots]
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
const PORT = 4397;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-nothing-lost-'));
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

  const browser = await coverage.launch(chromium, 'nothing-lost');
  try {
    const errors = [];
    const open = async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(url);
      await page.locator('button[data-open="about"]').click();
      await page.locator('.builder:not([hidden])').waitFor();
      await page.frameLocator('iframe').locator('main').waitFor();
      return page;
    };
    const first = await open();

    // A preview link (d3): made, copied, opened without an account, and stopped.
    await first.locator('[data-preview-make]').click();
    const link = await first.locator('[data-preview-url]').inputValue();
    assert(link.includes('/_/preview/'), 'a preview link is made for the page');
    await first.locator('[data-preview-copy]').click();
    await first.locator('[data-preview-copy]', { hasText: 'Copied' }).waitFor();
    assert((await first.evaluate(() => navigator.clipboard.readText())) === link, 'and copied');
    const shown = await first.request.get(link);
    assert(shown.status() === 200 && (await shown.text()).includes('A preview of a draft'), 'it opens the draft, saying it is one');
    await first.locator('[data-preview-stop]').click();
    await first.getByText('Every preview link made so far no longer opens.').waitFor();
    assert((await first.request.get(link)).status() === 404, 'stopped, it opens nothing');

    // Two windows on one page (d1): the second save is refused, and keeping one's own keeps the other among the versions.
    const second = await open();
    const saved = (page) => page.waitForResponse((r) => /\/api\/(v1\/)?page$/.test(new URL(r.url()).pathname) && r.request().method() === 'PUT');
    let answer = saved(second);
    await second.locator('[data-description]').fill('Written in the second window.');
    assert((await answer).ok(), 'the second window saves first');
    answer = saved(first);
    await first.locator('[data-description]').fill('Written in the first window.');
    assert((await answer).status() === 409, 'the first window\'s save is refused');
    await first.locator('[data-save-conflict]').waitFor();
    assert((await first.locator('[data-save-conflict]').innerText()).includes('in another window'), 'and it says it was saved in another window');
    if (shots) await first.screenshot({ path: join(shots, 'save-conflict.png') });
    answer = saved(first);
    await first.locator('[data-keep-mine]').click();
    assert((await answer).ok(), 'keeping one\'s own saves it');
    await first.locator('[data-save-conflict]').waitFor({ state: 'detached' });

    // The second window now saves over the first: it takes theirs, and its own is kept.
    answer = saved(second);
    await second.locator('[data-description]').fill('Written again in the second window.');
    assert((await answer).status() === 409, 'the other window is refused in turn');
    const reopened = second.waitForResponse((r) => /\/api\/(v1\/)?page$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET');
    await second.locator('[data-take-theirs]').click();
    await reopened;
    await second.locator('[data-save-conflict]').waitFor({ state: 'detached' });
    assert((await second.locator('[data-description]').inputValue()) === 'Written in the first window.', 'taking theirs shows their page');
    await second.locator('[data-versions-show]').click();
    await second.locator('[data-version]').nth(1).waitFor();
    assert((await second.locator('[data-version]').count()) >= 2, 'and both pages set aside are among the versions');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nNothing is lost.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

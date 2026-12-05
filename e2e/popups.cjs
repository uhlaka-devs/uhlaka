/**
 * Pop-ups (ADR 0107 d4), in a real browser: a section turned into a pop-up in
 * its settings, from closed lists, and published; on the site it opens by
 * itself, takes the focus, closes with Escape, is not shown again in the same
 * visit (kept in localStorage, never a cookie), and a hero's button opens it.
 *
 *   node e2e/popups.cjs [folder for screenshots]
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
const PORT = 4483;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-popups-'));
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

  const browser = await coverage.launch(chromium, 'popups');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // A section, written in the builder like any other.
    await page.locator('[data-nav="sections"]').click();
    await page.locator('[data-new="section"]').click();
    await page.locator('[data-section-name]').fill('Spring offer');
    await page.locator('[data-section-name]').press('Enter');
    await page.locator('.builder:not([hidden])').waitFor();
    await page.locator('[data-add="hero"]').click();
    await canvas.locator('h1').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Ten percent off');
    await stored();

    // Shown as a pop-up: where, when, how often, how it looks.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="sections"]').click();
    assert((await page.locator('[data-section="spring-offer"] [data-popup-shown]').innerText()) === 'No', 'the list says a section is not a pop-up');
    await page.locator('[data-open-section="spring-offer"]').click();
    await page.locator('[data-popup-panel]').waitFor();
    await page.locator('[data-popup-on]').check();
    await page.locator('[data-popup-when]').waitFor();
    assert((await page.locator('[data-popup-when]').inputValue()) === '5s', 'a new pop-up opens 5 seconds after the page');
    await page.locator('[data-popup-where]').selectOption('layout');
    await page.locator('[data-popup-layout]').selectOption('sidebar');
    await page.locator('[data-popup-where]').selectOption('pages');
    await page.locator('[data-popup-page=""]').check();
    await page.locator('[data-popup-page=""]').uncheck();
    await page.locator('[data-popup-where]').selectOption('all');
    await page.locator('[data-popup-when]').selectOption('now');
    await page.locator('[data-popup-often]').selectOption('visit');
    await page.locator('[data-popup-look]').selectOption('side');
    await page.locator('[data-popup-look]').selectOption('box');
    await stored();
    if (shots) await page.screenshot({ path: join(shots, 'popup-settings.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="sections"]').click();
    await page.locator('[data-section="spring-offer"] [data-popup-shown]', { hasText: 'On every page' }).waitFor();
    assert(true, 'a section is made a pop-up in its settings, and the list says where and when');

    // The home page: a hero's button leads to the pop-up by its name; in the editor no pop-up opens.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open=""]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    await canvas.locator('main > section.b').first().click();
    await page.locator('[data-add="hero"]').click();
    await canvas.locator('main h1').first().waitFor();
    await page.getByLabel('Button text').first().fill('See the offer');
    await page.getByLabel('Where it goes (for example /contact/)').first().fill('#popup-spring-offer');
    await stored();
    assert((await canvas.locator('.popup').count()) === 0, 'no pop-up in the editor');
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();

    // On the site.
    const site = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    site.on('pageerror', (e) => errors.push(String(e)));
    await site.goto(new URL('/', url).href);
    const popup = site.locator('#popup-spring-offer');
    await site.waitForFunction(() => document.querySelector('#popup-spring-offer')?.matches(':popover-open'));
    assert(await popup.locator('h1', { hasText: 'Ten percent off' }).isVisible(), 'on arrival the pop-up opens by itself, with the section\'s words');
    assert((await site.evaluate(() => document.activeElement?.id)) === 'popup-spring-offer', 'the focus moves into it');
    if (shots) await site.waitForTimeout(400).then(() => site.screenshot({ path: join(shots, 'popup-site.png') }));
    await site.keyboard.press('Escape');
    await site.waitForFunction(() => !document.querySelector('#popup-spring-offer').matches(':popover-open'));
    assert(true, 'Escape closes it');
    assert((await site.evaluate(() => typeof JSON.parse(localStorage.getItem('uhlaka-popup:popup-spring-offer') || 'null')?.at)) === 'number', 'that it was seen is kept on the visitor\'s device');
    assert((await site.evaluate(() => document.cookie)) === '', 'and never in a cookie');
    await site.reload();
    await site.waitForTimeout(400);
    assert(!(await site.evaluate(() => document.querySelector('#popup-spring-offer').matches(':popover-open'))), 'once each visit: it does not open again on the next page');
    await site.locator('main button[data-opens="spring-offer"]').click();
    await site.waitForFunction(() => document.querySelector('#popup-spring-offer').matches(':popover-open'));
    assert(true, 'the hero\'s button opens it');
    await popup.locator('.popup-close').click();
    await site.waitForFunction(() => !document.querySelector('#popup-spring-offer').matches(':popover-open'));
    assert(true, 'its close button closes it');
    await site.locator('main button[data-opens="spring-offer"]').click();
    await site.waitForFunction(() => document.querySelector('#popup-spring-offer').matches(':popover-open'));
    await site.mouse.click(5, 450);
    await site.waitForFunction(() => !document.querySelector('#popup-spring-offer').matches(':popover-open'));
    assert(true, 'a click outside closes it');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nPop-ups work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

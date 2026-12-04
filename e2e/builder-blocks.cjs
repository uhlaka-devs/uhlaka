/**
 * The blocks ADR 0107 d2 adds, in a real browser: tabs with their own panel,
 * features with an icon chosen from the set, numbers, a countdown with its
 * date chosen in the author's time, a divider, and a gallery shown one by one.
 * Then the published page: one tab open at a time without script, and the
 * countdown counted by the site's small script.
 *
 *   node e2e/builder-blocks.cjs [folder for screenshots]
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
const PORT = 4482;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-builder-blocks-'));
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

  const browser = await coverage.launch(chromium, 'builder-blocks');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Bucharest' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open=""]').click();
    await page.locator('.builder:not([hidden])').waitFor();

    // Tabs: two to start with, each a group holding words; their own panel adds, names and removes tabs.
    await canvas.locator('main > section.b').first().click();
    await page.locator('[data-add="tabs"]').click();
    await canvas.locator('.b-tabs .tab-title', { hasText: 'First tab' }).waitFor();
    assert((await canvas.locator('.b-tabs .tab').count()) === 2, 'tabs start with two tabs, each shown open in the editor');
    await page.locator('[data-field-choice="look"]').selectOption('stack');
    await page.locator('[data-tab-add]').click();
    await canvas.locator('.b-tabs .tab').nth(2).waitFor();
    assert((await canvas.locator('.b-tabs .tab').count()) === 3, 'a tab added in the panel adds its group on the page');
    await page.locator('[data-tab-title="0"]').fill('Opening hours');
    await canvas.locator('.b-tabs .tab-title', { hasText: 'Opening hours' }).waitFor();
    await page.locator('[data-tab-remove="2"]').click();
    await canvas.locator('.b-tabs .tab').nth(2).waitFor({ state: 'detached' });
    assert((await canvas.locator('.b-tabs .tab').count()) === 2, 'a tab removed takes its group with it');
    await page.locator('[data-field-choice="look"]').selectOption('tabs');
    await stored();
    if (shots) await page.screenshot({ path: join(shots, 'tabs-panel.png') });

    // With the tabs selected, a new block goes after them, not inside.
    await page.locator('[data-add="features"]').click();
    await canvas.locator('main > section.b-features').waitFor();
    assert(true, 'with tabs selected, a new block goes after them');

    // Features: an icon chosen from the set, drawn on the page.
    await page.locator('[data-field-choice="look"]').selectOption('list');
    await page.locator('[data-field-icons] [data-icon="rocket"]').first().check({ force: true });
    await canvas.locator('.features-list').waitFor();
    await canvas.locator('.feature-icon svg').first().waitFor();
    await stored();
    if (shots) await page.screenshot({ path: join(shots, 'features-icons.png') });
    assert(true, 'a feature\'s icon is chosen from the set and drawn on the page');

    // Numbers.
    await page.locator('[data-add="numbers"]').click();
    await canvas.locator('.b-numbers .number-text', { hasText: '350' }).waitFor();
    assert(true, 'numbers show their figures');

    // A countdown, its end chosen in the author's own time.
    await page.locator('[data-add="countdown"]').click();
    await canvas.locator('[data-empty="countdown"]').waitFor();
    const soon = new Date(Date.now() + 2 * 86_400_000 + 3 * 3_600_000);
    const typed = await page.evaluate((t) => {
      const d = new Date(t);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    }, soon.getTime());
    await page.locator('[data-field-moment="until"]').fill(typed);
    await page.locator('[data-field-moment="until"]').dispatchEvent('change');
    await canvas.locator('.countdown time').waitFor();
    assert((await page.locator('.hint', { hasText: 'Europe/Bucharest' }).count()) === 1, 'the countdown says it is chosen in the author\'s time zone');
    await page.locator('[data-field-choice="end"]').selectOption('text');
    await stored();

    // A divider, and a gallery shown one by one.
    await page.locator('[data-add="divider"]').click();
    await canvas.locator('hr.divider').waitFor();
    await page.locator('[data-field-choice="look"]').selectOption('space');
    await canvas.locator('div.divider').waitFor();
    assert((await canvas.locator('section.b-divider').boundingBox()).height > 10, 'a divider of only space still has room to click in the editor');
    await page.locator('[data-add="gallery"]').click();
    await page.locator('[data-field-check="slide"]').check();
    await stored();
    assert(true, 'a divider and a gallery shown one by one are chosen in their panels');

    // Values for a phone (ADR 0107 d3): with the page shown as a phone, the six rows edit the phone's value only.
    await canvas.locator('main > section.b-features').click();
    await page.getByRole('tab', { name: 'Style' }).click();
    const padding = () => canvas.locator('main > section.b-features').evaluate((el) => getComputedStyle(el).paddingTop);
    const wide = await padding();
    await page.locator('[data-device="phone"]').click();
    await page.locator('[data-phone-hint]').waitFor();
    assert((await page.locator('select[data-style][data-phone]').count()) >= 4, 'on a phone the rows a phone may change are marked');
    const before = await padding();
    await page.locator('select[data-style="paddingBlock"][data-phone]').selectOption({ index: 1 });
    await page.waitForFunction(([b]) => getComputedStyle(document.querySelector('.canvas > iframe').contentDocument.querySelector('main > section.b-features')).paddingTop !== b, [before]);
    if (shots) await page.screenshot({ path: join(shots, 'phone-values.png') });
    await page.locator('[data-device="wide"]').click();
    assert((await page.locator('select[data-style][data-phone]').count()) === 0, 'on a wide screen the rows edit the wide values again');
    await page.waitForFunction(([w]) => getComputedStyle(document.querySelector('.canvas > iframe').contentDocument.querySelector('main > section.b-features')).paddingTop === w, [wide]);
    assert(true, 'a phone\'s value changes the block on a phone only');
    await page.getByRole('tab', { name: 'Content' }).click();
    await stored();

    // Published, on the site: tabs open one at a time without script; the countdown counts.
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    const site = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Bucharest' });
    site.on('pageerror', (e) => errors.push(String(e)));
    await site.goto(new URL('/', url).href);
    assert((await site.locator('.tabs details[open]').count()) === 1, 'on the site the first tab starts open');
    await site.locator('.tabs summary').nth(1).click();
    assert((await site.locator('.tabs details[open]').count()) === 1, 'opening another closes the first: one at a time');
    await site.locator('.countdown .countdown-part').first().waitFor();
    assert((await site.locator('.countdown .countdown-part strong').first().innerText()) === '2', 'the site\'s script counts the days left');
    assert((await site.locator('script[src="/assets/site.js"]').count()) === 1, 'a page with a countdown links the site\'s script');
    assert((await site.locator('svg.icon').count()) >= 1, 'the feature\'s icon is in the page as SVG');
    if (shots) await site.screenshot({ path: join(shots, 'site-new-blocks.png'), fullPage: true });
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe new blocks work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

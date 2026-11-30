/**
 * The content types an extension brings (ADR 0089 d1), in a real browser:
 * the owner reads that it brings them, installs it, names them in the step
 * that comes before it is turned on, and finds them at the top of the side
 * menu, under Content types (ADR 0094).
 *
 *   node e2e/extension-types.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4461;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-extension-types-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db);
  const packed = join(dir, 'courses.uhlaka-extension');
  writeFileSync(
    packed,
    JSON.stringify({
      format: 'uhlaka.extension/5',
      manifest: {
        name: 'courses',
        displayName: 'Courses',
        version: '1.0.0',
        types: [
          { trait: 'course', name: 'Courses', singular: 'Course', categories: true },
          { trait: 'lesson', name: 'Lessons', singular: 'Lesson' },
        ],
      },
      code: '',
    }),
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

  const browser = await coverage.launch(chromium, 'extension-types');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-file]').setInputFiles(packed);
    assert((await page.locator('[data-offer-types]').innerText()).includes('Courses, Lessons'), 'before it is installed, the owner reads the types it would make');
    await page.locator('[data-accept]').click();

    // Installed off, and the step that names its types comes at once: nothing is made yet.
    const step = page.locator('[data-extension="courses"] [data-name-types]');
    await step.waitFor();
    assert(!(await page.locator('[data-extension="courses"] [data-extension-on]').isChecked()), 'an extension that brings types is installed off');
    assert((await step.locator('[data-name-type="course"] [data-name-type-name]').inputValue()) === 'Courses', 'each type is offered with the name it proposes');
    assert((await page.locator('[data-nav-type]').count()) === 0, 'and nothing is made before the owner confirms');
    await step.getByRole('button', { name: 'Cancel' }).click();
    await step.waitFor({ state: 'detached' });

    // Turned on, the step comes again; the owner writes their own names.
    await page.locator('[data-extension="courses"] [data-extension-on]').click();
    await step.waitFor();
    assert(!(await page.locator('[data-extension="courses"] [data-extension-on]').isChecked()), 'turning it on asks for the names first');
    await step.locator('[data-name-type="course"] [data-name-type-name]').fill('Workshops');
    await step.locator('[data-name-type="course"] [data-name-type-singular]').fill('Workshop');
    await step.getByText('/workshops/').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-name-types.png') });
    await step.locator('[data-name-types-confirm]').click();
    await page.locator('[data-nav="workshops"]').waitFor();
    assert(await page.locator('[data-extension="courses"] [data-extension-on]').isChecked(), 'confirmed, it is on');
    const listed = await page.locator('nav.rail [data-nav-type]').evaluateAll((all) => all.map((e) => e.getAttribute('data-nav-type')));
    assert(listed.join(',') === 'workshops,lessons', 'its types are made under the owner\'s names, at the top of the side menu');

    // Off and on again: the types are there, so nothing is asked.
    await page.locator('[data-extension="courses"] [data-extension-on]').uncheck();
    await page.locator('[data-extension="courses"] [data-extension-where]').waitFor({ state: 'detached' });
    await page.locator('[data-extension="courses"] [data-extension-on]').check();
    await page.locator('[data-extension="courses"] [data-extension-where]').waitFor();
    assert((await step.count()) === 0 && (await page.locator('nav.rail [data-nav-type]').count()) === 2, 'turned on again, it asks nothing and makes nothing new');

    // The shop, a part of Uhlaka, asks the same way for the name of what it sells.
    await page.locator('[data-part="shop"] [data-part-on]').click();
    const shop = page.locator('[data-part="shop"] [data-name-types]');
    await shop.waitFor();
    assert(!(await page.locator('[data-part="shop"] [data-part-on]').isChecked()), 'turning the shop on asks the name of what it sells first');
    await shop.locator('[data-name-type-name]').fill('Wines');
    await shop.locator('[data-name-type-singular]').fill('Wine');
    await shop.locator('[data-name-types-confirm]').click();
    await page.locator('[data-nav="wines"]').waitFor();
    assert(await page.locator('[data-part="shop"] [data-part-on]').isChecked(), 'confirmed, the shop is on, and sells Wines from the side menu');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe types an extension or the shop brings work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

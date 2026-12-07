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
  cli('init', db, '--start=demo');
  const packed = join(dir, 'courses.uhlaka-extension');
  writeFileSync(
    packed,
    JSON.stringify({
      format: 'uhlaka.extension/5',
      manifest: {
        name: 'courses',
        displayName: 'Courses',
        version: '1.0.0',
        actions: [{ name: 'learners', label: 'Learners' }],
        types: [
          {
            trait: 'course',
            name: 'Courses',
            singular: 'Course',
            categories: true,
            fields: [{ key: 'lessons', label: 'Lessons', kind: 'entries', to: 'lesson', many: true }],
            parts: [{ id: 'lessons', label: 'The lessons of this course', shows: 'links', field: 'lessons' }],
            columns: [{ id: 'learners', label: 'Learners', action: 'learners' }],
            // Its own ready-made templates (ADR 0090 d5), after the program's.
            templates: {
              list: [{ id: 'catalogue', name: 'Course catalogue', line: 'Boxes with a button', list: { look: 'cards', more: true, where: [{ field: 'x' }] } }],
              entry: [{ id: 'syllabus', name: 'Syllabus first', line: 'The lessons before the text', entry: { cover: 'above', section: 'never' }, parts: { lessons: 'before', unknown: 'after' } }],
            },
          },
          { trait: 'lesson', name: 'Lessons', singular: 'Lesson', fields: [{ key: 'course', label: 'Course', kind: 'entries', to: 'course' }] },
        ],
      },
      code: 'export const actions = { learners: async (input) => ({ values: Object.fromEntries(input.entries.map((slug) => [slug, 12])) }) };',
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

    // What its traits add (ADR 0089 step 4): fields in a section of their own, a part of the entry, a column.
    const canvas = page.frameLocator('iframe');
    await page.locator('[data-nav="lessons"]').click();
    await page.locator('[data-new="lessons"]').click();
    await page.getByPlaceholder('Page title').fill('Clay');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="workshops"]').click();
    await page.locator('[data-new="workshops"]').click();
    await page.getByPlaceholder('Page title').fill('Pottery');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    const section = page.locator('[data-trait-fields]');
    assert((await section.locator(':scope > legend').innerText()) === 'Workshop', 'the fields of its trait are in a section named by the type');
    const lessons = section.locator('[data-entry-field="lessons"]');
    await lessons.locator('[data-linked-add]').click();
    await lessons.locator('[data-linked-find]').fill('cla');
    await lessons.locator('[data-linked-pick="clay"]').click();
    await canvas.locator('[data-entry-part="trait:lessons"] a[href="/lessons/clay/"]').waitFor();
    assert((await canvas.locator('[data-entry-part="trait:lessons"] h2').innerText()) === 'The lessons of this course', 'the part of the entry is drawn by the site, after the entry');
    if (shots) await page.screenshot({ path: join(shots, 'extension-trait-fields.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="workshops"]').click();
    await page.locator('[data-column="courses/learners"]').waitFor();
    assert((await page.locator('[data-column-of="courses/learners:pottery"]').innerText()) === '12', 'the list has the column its action answers');
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-template="workshops"]').click();
    await page.locator('[data-template-tab="entry"]').click();
    // Its own ready-made entry template, after the program's, places its part too (ADR 0090 d5).
    const from = page.locator('[data-ready-from="courses/course"]');
    assert((await from.innerText()) === 'From the Courses extension', 'the extension\'s ready-made templates come after the program\'s, under its name');
    await page.locator('[data-ready="courses:syllabus"]').click();
    await page.locator('.status[data-state="saved"]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-ready-made.png') });
    assert((await page.locator('[data-ready-in-use]').getAttribute('data-ready-in-use')) === 'courses:syllabus' && (await page.locator('[data-ready-in-use]').innerText()) === 'In use: Syllabus first', 'applied, it is in use by its own name');
    assert((await page.locator('[data-type-part="lessons"]').inputValue()) === 'before', 'and it placed the part before the entry\'s blocks');
    await page.locator('[data-ready="showcase"]').click();
    await page.locator('[data-ready-undo] button').click();
    await page.locator('[data-ready-in-use="courses:syllabus"]').waitFor();
    await page.locator('[data-template-tab="list"]').click();
    await page.locator('[data-ready="courses:catalogue"]').click();
    await page.locator('[data-ready-in-use="courses:catalogue"]').waitFor();
    assert((await page.locator('[data-ready-undo]').innerText()).startsWith('Course catalogue applied.'), 'its list template applies like the program\'s, with Undo');
    await page.locator('[data-template-tab="entry"]').click();
    await page.locator('[data-type-part="lessons"]').selectOption('after');
    await page.locator('.status[data-state="saved"]').waitFor();
    await page.locator('[data-type-part="lessons"]').selectOption('before');
    await page.locator('.status[data-state="saved"]').waitFor();
    assert((await page.locator('[data-type-part="lessons"]').inputValue()) === 'before', 'its template places the part before the entry\'s blocks');
    // The lessons type brings none: only the program's.
    await page.locator('[data-template-type]').selectOption('lessons');
    await page.locator('[data-ready="reading"]').waitFor();
    assert((await page.locator('[data-ready-from]').count()) === 0, 'a type whose trait brings none shows only the program\'s');

    // The shop, a part of Uhlaka, asks the same way for the name of what it sells.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="extensions"]').click();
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

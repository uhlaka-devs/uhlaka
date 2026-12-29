/**
 * The library of documents in Media (ADR 0169), driven in a real browser:
 * categories made, renamed, moved and refused when they hold something; a
 * PDF uploaded into the category shown; its details changed (title, address,
 * category, withdrawn, who may open it); a new version uploaded and an
 * earlier one brought back; files dropped whose names documents already have
 * becoming new versions after the list "before the files are saved"; a folder
 * uploaded. Each step is checked by the admin's API and the site's address.
 *
 *   node e2e/document-library.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const pdf = (words) => Buffer.from(`%PDF-1.7\n% ${words}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  const folder = join(dir, 'Forms 2026');
  mkdirSync(folder);
  writeFileSync(join(folder, 'Parking permit.pdf'), pdf('parking'));
  writeFileSync(join(folder, 'Dog licence.pdf'), pdf('dogs'));
  // A folder inside it becomes a category inside the one shown (ADR 0169 d5).
  mkdirSync(join(folder, 'Archive'));
  writeFileSync(join(folder, 'Archive', 'Old permit.pdf'), pdf('old permit'));

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, '4397'], { cwd: root });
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
  const token = url.split('#token=')[1];
  const origin = new URL(url).origin;

  const browser = await coverage.launch(chromium, 'document-library');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const ask = (path) => page.evaluate(async ([p, t]) => (await fetch(p, { headers: { 'x-uhlaka-token': t } })).json(), [path, token]);
    const documents = async () => (await ask('/api/documents')).documents;
    const categories = async () => (await ask('/api/documents/categories')).categories ?? (await ask('/api/documents')).categories;
    const open = async (path) => (await fetch(origin + path, { redirect: 'manual' })).status;

    await page.goto(url);
    await page.locator('[data-list="page"]').waitFor();
    await page.locator('[data-nav="media"]').click();
    await page.locator('[data-list="media"]').waitFor();

    // The first document: no category yet, so the categories are offered once there is one.
    assert((await page.locator('[data-document-categories]').count()) === 0, 'without documents, Media offers no categories');
    await page.locator('[data-library-file]').setInputFiles({ name: 'Welcome.pdf', mimeType: 'application/pdf', buffer: pdf('welcome') });
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Welcome' }).waitFor();

    // Categories: two at the top, one inside, one renamed and moved, one deleted.
    await page.locator('[data-document-categories] summary').click();
    const addCategory = async (name, parent = '') => {
      await page.locator('[data-document-category-name]').fill(name);
      if (parent) await page.locator('[data-document-category-parent]').selectOption({ label: parent });
      else await page.locator('[data-document-category-parent]').selectOption('');
      await page.locator('[data-document-category-add]').click();
      await page.locator('[data-document-category-row]').filter({ hasText: name }).waitFor();
    };
    await addCategory('Forms');
    await addCategory('Taxes');
    await addCategory('Old papers');
    await addCategory('Local', 'Taxes');
    assert((await page.locator('[data-document-category-row]').count()) === 4, 'categories are made, one inside another');
    const taxes = page.locator('[data-document-category-row]').filter({ hasText: /^Taxes/ });
    await taxes.getByRole('button', { name: 'Rename' }).click();
    const editing = page.locator('[data-document-category-row] form');
    assert((await editing.locator('option').allTextContents()).every((o) => !o.includes('Local')), 'a category cannot be moved into one inside it');
    await editing.locator('input').fill('Taxes and fees');
    await editing.locator('select').selectOption({ label: 'Forms' });
    await editing.getByRole('button', { name: 'Save' }).click();
    await page.locator('[data-document-category-row]').filter({ hasText: 'Taxes and fees' }).locator('button').first().waitFor();
    let rows = await page.locator('[data-document-category-row] > span').allTextContents();
    assert(rows.join('|') === 'Forms|Taxes and fees|Local|Old papers', `a category is renamed and moved, with the one inside it (${rows.join('|')})`);
    await page.locator('[data-document-category-row]').filter({ hasText: 'Old papers' }).getByRole('button', { name: 'Delete the category' }).click();
    await page.locator('[data-document-category-row]').filter({ hasText: 'Old papers' }).waitFor({ state: 'detached' });
    await page.locator('[data-document-category-row]').filter({ hasText: /^Forms/ }).getByRole('button', { name: 'Delete the category' }).click();
    assert((await page.locator('[data-document-categories] [role="alert"]').innerText()).includes('holds other categories'), 'a category that holds another is not deleted');
    const all = await categories();
    const id = (name) => all.find((c) => c.name === name)?.id;
    if (shots) await page.locator('[data-document-categories]').screenshot({ path: join(shots, 'document-categories.png') });

    // A PDF uploaded while a category is shown goes into it, at an address of its name.
    await page.locator('[data-media-category]').selectOption(id('Local'));
    await page.locator('[data-library-file]').setInputFiles({ name: 'Local taxes 2026.pdf', mimeType: 'application/pdf', buffer: pdf('taxes one') });
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Local taxes 2026' }).waitFor();
    let doc = (await documents()).find((d) => d.name === 'local-taxes-2026.pdf');
    assert(doc && doc.category === id('Local') && doc.published, 'the document is uploaded into the category shown, published, at a fixed address');
    assert((await open('/media/documents/local-taxes-2026.pdf')) === 200, 'the site answers at /media/documents/<name>');
    await page.locator('[data-media-category]').selectOption(id('Forms'));
    assert((await page.locator('[data-list="media"] [data-media-item]').count()) === 1, 'a category shows the documents of the categories inside it too');
    await page.locator('[data-media-category]').selectOption('-');
    assert((await page.locator('[data-list="media"] [data-media-item]').count()) === 1, 'Without a category shows only the one without');
    await page.locator('[data-media-category]').selectOption('');

    // Its details: title, address, category, withdrawn, who may open it.
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Local taxes 2026' }).locator('[data-media-open]').click();
    const details = page.locator('[data-document]');
    await details.locator('[data-document-title]').waitFor();
    assert((await details.locator('[data-document-versions] li').count()) === 1, 'a new document has one version');
    await details.locator('[data-document-title]').fill('Local taxes and fees 2026');
    await details.locator('[data-document-name]').fill('taxes-2026.pdf');
    await details.locator('[data-document-category]').selectOption(id('Taxes and fees'));
    await details.locator('[data-document-save]').click();
    await details.getByRole('status').waitFor();
    doc = (await documents()).find((d) => d.name === 'taxes-2026.pdf');
    assert(doc && doc.title === 'Local taxes and fees 2026' && doc.category === id('Taxes and fees'), 'its title, address and category are saved');
    assert((await open('/media/documents/local-taxes-2026.pdf')) === 301, 'the address it had sends visitors on to the new one');
    await details.locator('[data-document-published]').uncheck();
    await details.locator('[data-document-who]').selectOption('signed');
    await details.locator('[data-document-save]').click();
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Withdrawn' }).waitFor();
    doc = (await documents()).find((d) => d.name === 'taxes-2026.pdf');
    assert(!doc.published && doc.limit?.who === 'signed', 'it is withdrawn and kept for signed-in visitors, and the list says so');
    assert((await open('/media/documents/taxes-2026.pdf')) === 404, 'a withdrawn document is not served');
    await details.locator('[data-document-published]').check();
    await details.locator('[data-document-who]').selectOption('');
    await details.locator('[data-document-save]').click();
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Withdrawn' }).waitFor({ state: 'detached' });

    // A new version keeps the address; an earlier one is brought back.
    await details.locator('[data-document-version-file]').setInputFiles({ name: 'taxes.pdf', mimeType: 'application/pdf', buffer: pdf('taxes two, longer than the first') });
    await details.locator('[data-document-versions] li').nth(1).waitFor();
    assert((await details.locator('[data-document-versions] li').count()) === 2 && (await details.locator('[data-document-versions] strong').count()) === 1, 'a new version is added, and the newest is the current one');
    if (shots) await page.locator('[data-media-details]').screenshot({ path: join(shots, 'document-details.png') });
    await details.locator('[data-document-restore]').click();
    await page.waitForFunction(async ([o]) => (await (await fetch(o + '/media/documents/taxes-2026.pdf')).text()).includes('taxes one'), [origin]);
    assert(true, 'the earlier version is brought back, at the same address');

    // Files whose names documents already have: the list before they are saved.
    await page.locator('[data-library-file]').setInputFiles([
      { name: 'taxes-2026.pdf', mimeType: 'application/pdf', buffer: pdf('taxes three') },
      { name: 'Opening hours.pdf', mimeType: 'application/pdf', buffer: pdf('hours') },
    ]);
    const plan = page.locator('[data-documents-plan]');
    await plan.waitFor();
    assert((await plan.locator('[data-documents-plan-will="version"]').count()) === 1 && (await plan.locator('[data-documents-plan-will="new"]').count()) === 1, 'a file named as a document becomes its new version, the other a new document');
    if (shots) await plan.screenshot({ path: join(shots, 'documents-plan.png') });
    await plan.locator('select').selectOption(id('Forms'));
    await plan.locator('[data-documents-plan-go]').click();
    await plan.waitFor({ state: 'detached' });
    const after = await documents();
    assert(after.find((d) => d.name === 'opening-hours.pdf')?.category === id('Forms'), 'the new one goes into the category chosen there');
    assert((await ask('/api/documents/one?name=taxes-2026.pdf')).document.history.length === 3, 'the other is a third version of the document');
    await page.locator('[data-library-file]').setInputFiles({ name: 'opening-hours.pdf', mimeType: 'application/pdf', buffer: pdf('hours again') });
    await plan.waitFor();
    await plan.getByRole('button', { name: 'Cancel' }).click();
    await plan.waitFor({ state: 'detached' });
    assert((await ask('/api/documents/one?name=opening-hours.pdf')).document.history.length === 1, 'Cancel saves nothing');

    // A whole folder.
    await page.locator('[data-media-category]').selectOption(id('Forms'));
    await page.locator('[data-library-folder-file]').setInputFiles(folder);
    await page.locator('[data-list="media"] [data-media-item]').filter({ hasText: 'Dog licence' }).waitFor();
    const forms = (await documents()).filter((d) => d.category === id('Forms')).map((d) => d.name).sort();
    assert(forms.join(',') === 'dog-licence.pdf,opening-hours.pdf,parking-permit.pdf', `a folder is uploaded into the category shown (${forms.join(',')})`);
    const archive = (await ask('/api/documents')).categories.find((c) => c.name === 'Archive');
    assert(archive && archive.parent === id('Forms'), 'a folder inside it becomes a category inside the one shown');
    assert((await documents()).some((d) => d.name === 'old-permit.pdf' && d.category === archive.id), 'and its files go there');

    // A category that holds documents is not deleted.
    await page.locator('[data-document-category-row]').filter({ hasText: 'Local' }).getByRole('button', { name: 'Delete the category' }).click();
    await page.locator('[data-document-category-row]').filter({ hasText: 'Local' }).waitFor({ state: 'detached' });
    await page.locator('[data-document-category-row]').filter({ hasText: 'Taxes and fees' }).getByRole('button', { name: 'Delete the category' }).click();
    assert((await page.locator('[data-document-categories] [role="alert"]').innerText()).includes('holds documents'), 'a category that holds documents is not deleted');
    assert(errors.length === 0, `no script errors (${errors.join(' | ')})`);
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe library of documents works end to end.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

/**
 * An extension in a real browser (ADR 0026): installed from its file after the
 * owner has read what it asks for, its screen kept, what it offers on a block
 * and on a page run in the builder, then removed with what it kept.
 *
 *   node e2e/extensions.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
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
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-extensions-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  const packed = execFileSync('bun', ['tools/pack-extension.ts', 'test/fixtures/extension', dir], { cwd: root, encoding: 'utf8' }).trim().split('  ')[1];
  const seer = execFileSync('bun', ['tools/pack-extension.ts', 'test/fixtures/describer', dir], { cwd: root, encoding: 'utf8' }).trim().split('  ')[1];

  const people = join(dir, 'letters');
  mkdirSync(people);
  writeFileSync(join(people, 'manifest.json'), JSON.stringify({
    name: 'letters', displayName: 'Letters', description: 'Asks people brought from another service.', publisher: 'uhlaka tests', version: '1.0.0', uhlakaMinVersion: '0.1.0', uhlakaMaxVersion: '2.0.0', uses: ['mail'],
    collections: [{ name: 'kept', label: 'Kept', fields: [{ key: 'email', label: 'E-mail', kind: 'text' }] }],
    actions: [{ name: 'bring', label: 'Bring a list', uses: ['mail'], writes: ['kept'], ask: [{ key: 'people', label: 'The list', kind: 'people' }] }],
    mails: [{ name: 'ask', subject: 'Still?', text: 'Open {link}' }],
    views: [{ spec: 'uhlaka.view/1', id: 'bring', title: 'Bring a list', place: 'people', type: 'form', action: 'bring', submit: 'Bring them' }],
  }));
  writeFileSync(join(people, 'index.ts'), "export const actions = { bring: async ({ people }, host) => { for (const p of people) await host.collections.insert('kept', { email: p.email }); return { added: people.length }; } };\n");
  const letters = execFileSync('bun', ['tools/pack-extension.ts', people, dir], { cwd: root, encoding: 'utf8' }).trim().split('  ')[1];

  // The list of extensions (ADR 0096 d3), served here as a mirror would: version 1.1.0 of the same extension, signed by an author's key.
  execFileSync('bun', ['tools/extension-key.ts', 'author-e2e', dir], { cwd: root });
  const newer = JSON.parse(readFileSync(packed, 'utf8'));
  newer.manifest.version = '1.1.0';
  const source = join(dir, 'newer');
  mkdirSync(source);
  writeFileSync(join(source, 'manifest.json'), JSON.stringify(newer.manifest));
  writeFileSync(join(source, 'index.ts'), readFileSync(join(root, 'test/fixtures/extension/index.ts'), 'utf8'));
  const signed = execFileSync('bun', ['tools/pack-extension.ts', source, dir, '--key', join(dir, 'author-e2e.key.json')], { cwd: root, encoding: 'utf8' }).trim().split('  ');
  const listPort = PORT + 1;
  const under = `http://127.0.0.1:${listPort}/releases/download/`;
  const list = {
    format: 'uhlaka.catalog/1',
    extensions: [{ name: 'shout', displayName: 'Shout', description: 'Says everything louder', publisher: 'uhlaka tests', version: '1.1.0', uhlakaMinVersion: '0.1.0', uhlakaMaxVersion: '2.0.0', url: `${under}shout-v1.1.0/shout.uhlaka-extension`, sha256: signed[0], changes: [{ version: '1.1.0', notes: 'Louder still.' }] }],
  };
  const lister = createServer((req, res) => {
    if (req.url === '/releases/download/catalog/catalog.json') return res.end(JSON.stringify(list));
    if (req.url === '/releases/download/shout-v1.1.0/shout.uhlaka-extension') return res.end(readFileSync(signed[1]));
    res.statusCode = 404;
    res.end();
  }).listen(listPort, '127.0.0.1');

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, String(PORT)], { cwd: root, env: { ...process.env, UHLAKA_CATALOG_URL: `${under}catalog/catalog.json` } });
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

  const browser = await coverage.launch(chromium, 'extensions');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('iframe');
    await page.goto(url);

    // Installed only after the owner has read what it asks for.
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-no-extensions]').waitFor();
    // The parts of Uhlaka are listed above, off until turned on (ADR 0076 d6).
    await page.locator('[data-part="visitors"]').waitFor();
    assert(!(await page.locator('[data-part="shop"] [data-part-on]').isChecked()) && !(await page.locator('[data-part="visitors"] [data-part-on]').isChecked()), 'the shop and visitor accounts are listed as parts, both off');
    if (shots) await page.screenshot({ path: join(shots, 'extension-parts.png') });
    await page.locator('[data-extension-file]').setInputFiles(packed);
    const asks = await page.locator('[data-asks]').innerText();
    assert(asks.includes('api.shout.example') && asks.includes('Settings: Key') && asks.includes('“Louder” on a block') && asks.includes("see the site's pictures, for: Look"), 'before it is installed, the owner reads what it asks for, the pictures it would see among it');
    if (shots) await page.screenshot({ path: join(shots, 'extension-offer.png') });
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="shout"]').waitFor();
    assert((await page.locator('[data-offer]').count()) === 0, 'accepted, it is installed and listed');

    // Off, it has no screen; on again, its screen keeps its settings, and a secret is never shown again.
    await page.locator('[data-extension-on]').uncheck();
    await page.locator('[data-extension-place]').first().waitFor({ state: 'detached' });
    await page.locator('[data-extension-on]').check();
    // Extensions opens nothing: it says where each screen shows, and the link goes there (ADR 0089 d2).
    assert((await page.locator('[data-extension="shout"] [data-extension-where]').innerText()).includes('Settings: Settings'), 'Extensions says where its screens show');
    await page.locator('[data-extension-place="shout.settings"]').click();
    await page.locator('[data-screen="settings"] [data-placed="shout/shout.settings"]').waitFor();
    assert(!(await page.locator('[data-placed="shout/shout.settings"]').innerText()).includes('Shout'), 'its screen is a section of Settings, without the extension\'s name');
    await page.locator('[data-extension-add]').click();
    await page.locator('[data-extension-save]').click();
    await page.getByText('Name is needed').waitFor();
    await page.locator('[data-field="name"]').fill('Main');
    await page.locator('[data-field="key"]').fill('sk-very-secret');
    await page.locator('[data-field="style"]').selectOption('stars');
    await page.locator('[data-field="loud"]').uncheck();
    await page.locator('[data-extension-save]').click();
    await page.locator('[data-row]').waitFor();
    const row = await page.locator('[data-row]').innerText();
    assert(row.includes('Main') && row.includes('••••••') && !row.includes('sk-very-secret'), 'its screen keeps a row; the secret is never shown again');
    await page.locator('[data-extension-edit]').click();
    assert((await page.locator('[data-field="key"]').inputValue()) === '', 'changing a row does not show the secret either');
    await page.locator('[data-field="name"]').fill('Main settings');
    await page.locator('[data-extension-save]').click();
    await page.getByText('Main settings').waitFor();
    assert((await page.locator('[data-row] .badge[data-tone="warning"]').innerText()) === 'stars', 'a field the screen shows as a badge has the tone it gives its value');

    // Its screen's buttons run its actions. A button shows only on a row that meets its condition.
    assert((await page.locator('[data-view-button^="rotate/"]').count()) === 0, 'a row that is not loud has no "New key"');
    await page.locator('[data-extension-edit]').click();
    await page.locator('[data-field="loud"]').check();
    await page.locator('[data-extension-save]').click();
    await page.locator('[data-view-button^="rotate/"]').click();
    await page.getByText('Make a new key?').waitFor();
    await page.locator('[data-ask="note"]').fill('lost');
    await page.locator('[data-view-sure]').click();
    const rowId = await page.locator('[data-row]').getAttribute('data-row');
    await page.locator('[data-reveal]', { hasText: `sk-${rowId}-4` }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-reveal.png') });
    assert(true, 'it asks what the action asks, then for a yes, and shows once what the answer reveals');

    // A button opens another screen; an action's answer can too.
    await page.locator('[data-view-button="shout.log/"]').click();
    await page.locator('[data-view-id="shout.log"] [data-row]', { hasText: 'lost' }).waitFor();
    assert((await page.locator('[data-extension-add]').count()) === 0, 'the log is read, and has no form to add to it');
    await page.locator('[data-extension-delete]').click();
    await page.locator('[data-extension-delete-sure]').click();
    await page.locator('[data-view-id="shout.log"] [data-row]').waitFor({ state: 'detached' });
    assert(true, 'a row goes only after a second yes');
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-place="shout.settings"]').click();
    await page.locator('[data-placed="shout/shout.settings"] [data-view-button="open/"]').click();
    await page.locator('[data-view-id="shout.log"]').waitFor();
    assert(true, 'an action that answers with a view opens it');

    // Tabs: one view at a time; a form over an action asks its questions and runs it.
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-place="shout.more"]').click();
    await page.locator('[data-placed="shout/shout.more"] [data-view-id="shout.log"]').waitFor();
    await page.locator('[data-view-tab="1"]').click();
    await page.locator('[data-view-form="rotate"] [data-ask="note"]').fill('again');
    await page.locator('[data-view-submit]').click();
    await page.locator('[data-reveal]', { hasText: 'sk-none-5' }).waitFor();
    await page.locator('[data-view-tab="0"]').click();
    await page.locator('[data-view-id="shout.log"] [data-row]', { hasText: 'again' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-tabs.png') });
    assert(true, "tabs show one view at a time, and an action's form runs it");

    // In the builder: on the block being edited, and on the page, each answer is a change like any other.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open=""]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    const before = await canvas.locator('h1').innerText();
    await canvas.locator('h1').click();
    await page.locator('[data-extension-action="shout/louder"]').click();
    await canvas.locator('h1', { hasText: `*${before}*` }).waitFor();
    assert(true, 'what it offers on a block changes that block on the page');
    if (shots) await page.screenshot({ path: join(shots, 'extension-block.png') });
    await page.locator('button[title="Undo"]').click();
    await canvas.locator('h1', { hasText: new RegExp(`^${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).waitFor();
    assert(true, 'and is undone like any change');
    await page.locator('[data-back]').click();
    await page.locator('button[data-open="about"]').click();
    await page.locator('[data-extension-tools="page"]').waitFor();
    await page.locator('[data-extension-action="shout/title"]').click();
    await page.locator('[data-ask="language"]').selectOption('en');
    await page.locator('[data-run]').click();
    await page.locator('.doc', { hasText: '*About* (en)' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-page.png') });
    assert(true, 'what it offers on a page asks its question, then changes the page');

    // What was published before is kept, and brought back as a change.
    await page.locator('.bar button.primary').click();
    await page.waitForFunction(() => document.querySelector('.bar button.primary')?.disabled);
    await page.locator('[data-versions-show]').click();
    await page.locator('[data-version]').first().waitFor();
    assert((await page.locator('[data-version]').first().innerText()).includes('*About* (en)'), 'the publication is listed, newest first');
    await page.locator('[data-version]').last().locator('[data-version-restore]').click();
    await page.locator('.doc', { hasText: /^About$/ }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'versions.png') });
    assert(true, 'an older one comes back into the editor, as a change to publish or undo');

    // With a second language, an action for each language fills in every translation of the page (ADR 0034).
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-language-new]').fill('ro');
    const siteSaved = page.waitForResponse((r) => r.url().endsWith('/api/site') && r.request().method() === 'PUT');
    await page.locator('[data-language-add]').click();
    await siteSaved;
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="about"]').click();
    await page.locator('[data-extension-action="shout/stamp"][data-each-language]').click();
    await page.locator('[data-each-said]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'extension-each-language.png') });
    await page.locator('[data-back]').click();
    await page.locator('button[data-open="ro/about"]').click();
    await page.locator('.doc', { hasText: '[ro] About' }).waitFor();
    assert((await page.locator('[data-extension-action="shout/stamp"][data-each-language]').count()) === 0, 'it made the translation; on a translation it is an action like any other');
    await page.locator('[data-extension-action="shout/stamp"]').click();
    await page.locator('.doc', { hasText: '[ro] [ro] About' }).waitFor();
    assert(true, 'run there, it changes that translation as a change to look at');

    // A block an extension adds to the site's pages (ADR 0062 d6): offered in the list by its own name, drawn on the page.
    const news = join(dir, 'news.uhlaka-extension');
    writeFileSync(
      news,
      JSON.stringify({
        format: 'uhlaka.extension/3',
        manifest: {
          name: 'news',
          displayName: 'Newsletter',
          version: '1.0.0',
          collections: [{ name: 'events', label: 'Events', fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }, { key: 'starts', label: 'Starts', kind: 'datetime' }] }],
          actions: [{ name: 'signup', label: 'Sign up' }, { name: 'numbers', label: 'Numbers' }],
          routes: [{ path: 'signup', action: 'signup', methods: ['POST'] }],
          views: [
            { spec: 'uhlaka.view/1', id: 'news.report', title: 'Report', type: 'report', action: 'numbers' },
            { spec: 'uhlaka.view/1', id: 'news.calendar', title: 'Calendar', type: 'calendar', collection: 'events', date: 'starts', name: 'title' },
          ],
          blocks: [{ name: 'signup', label: 'Newsletter sign-up', fields: [{ key: 'email', label: 'E-mail', kind: 'email', required: true }, { key: 'agree', label: 'I want it', kind: 'consent' }], submit: 'Sign up', route: 'signup' }],
        },
        code: `export const actions = {
          signup: async () => null,
          numbers: async (input) => ({ totals: [{ label: 'Visitors', value: input.range === '7' ? 7 : 1 }], chart: { labels: ['Mon', 'Tue'], series: [{ label: 'Visitors', values: [1, 2] }] }, lists: [{ title: 'Pages', rows: [{ label: '/', value: 3 }] }] }),
        };`,
      }),
    );
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-file]').setInputFiles(news);
    assert((await page.locator('[data-asks]').innerText()).includes("add blocks to the site's pages: Newsletter sign-up"), 'before it is installed, the owner reads the blocks it adds');
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="news"]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="about"]').click();
    await page.locator('[data-add-extension="news/signup"]').click();
    await canvas.locator('form[data-extension-block="news/signup"] input[name="email"]').waitFor();
    assert((await page.locator('[data-field-extension]').inputValue()) === 'news/signup', 'its block is in the list by its own name, drawn on the page, and named in the block\'s settings');
    assert((await page.locator('[data-block-group="forms"] [data-add-extension="news/signup"]').count()) === 1 && (await page.locator('[data-block-group="extensions"]').count()) === 0, 'a block of the third format is listed with the forms, and Add a block has no group of extensions');
    if (shots) await page.screenshot({ path: join(shots, 'extension-public-block.png') });
    await page.locator('button[title="Undo"]').click();
    await canvas.locator('form[data-extension-block]').waitFor({ state: 'detached' });

    // Its screens (ADR 0062 d7): a report from what an action answers, for the time chosen; a calendar of its rows by month.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-place="news.report"]').click();
    // A report of the third format is a tab of Statistics, beside the visits.
    await page.locator('[data-stats-tab="news/news.report"]').click();
    await page.locator('[data-report-total="0"]', { hasText: '1' }).waitFor();
    await page.locator('[data-report-range="7"]').click();
    await page.locator('[data-report-total="0"]', { hasText: '7' }).waitFor();
    assert((await page.locator('[data-report-chart] rect').count()) === 2 && (await page.locator('[data-report-list="0"]').innerText()).includes('/'), 'a report shows its numbers, chart and lists for the time chosen');
    if (shots) await page.screenshot({ path: join(shots, 'extension-report.png') });
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-place="news.calendar"]').click();
    const today = new Date().toISOString().slice(0, 10);
    await page.locator(`[data-calendar-add="${today}"]`).click();
    assert((await page.locator('[data-field="starts"]').inputValue()) === `${today}T09:00`, 'a row added on a day starts on that day');
    await page.locator('[data-field="title"]').fill('Workshop');
    await page.locator('[data-extension-save]').click();
    await page.locator(`[data-day="${today}"] [data-calendar-row]`, { hasText: '09:00 Workshop' }).waitFor();
    await page.locator('[data-calendar-later]').click();
    await page.locator('[data-calendar-row]').waitFor({ state: 'detached' });
    await page.locator('[data-calendar-earlier]').click();
    await page.locator('[data-calendar-row]').click();
    assert((await page.locator('[data-field="title"]').inputValue()) === 'Workshop', 'a calendar shows its rows on their days, by month, and opens them');
    if (shots) await page.screenshot({ path: join(shots, 'extension-calendar.png') });
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="about"]').click();

    // Removed, with what it kept.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="extensions"]').click();
    for (const name of ['news', 'shout']) {
      await page.locator(`[data-extension="${name}"] [data-extension-remove]`).click();
      await page.locator('[data-extension-remove-sure]').click();
      await page.locator(`[data-extension="${name}"]`).waitFor({ state: 'detached' });
    }
    await page.locator('[data-no-extensions]').waitFor();
    assert(true, 'removed, it is gone with what it kept');

    // The list of extensions (ADR 0096 d3): the version installed from a file, and a newer one out, updated with one click.
    assert((await page.locator('[data-catalog="shout"]').innerText()).includes('1.1.0'), 'the list offers an extension that is not installed');
    await page.locator('[data-extension-file]').setInputFiles(packed);
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="shout"]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-catalog="shout"] [data-catalog-newer]').waitFor();
    assert((await page.locator('[data-catalog="shout"] [data-catalog-get]').count()) === 0, 'the list sends an installed extension to its own card');
    // The update is on the installed extension's own card.
    await page.locator('[data-extension="shout"] [data-extension-newer]').waitFor();
    await page.locator('[data-extension="shout"] summary').click();
    assert((await page.locator('[data-extension="shout"]').innerText()).includes('Louder still.'), 'a newer version is out, with what changed since');
    if (shots) await page.screenshot({ path: join(shots, 'extension-list.png') });
    await page.locator('[data-extension="shout"] [data-extension-update]').click();
    const signer = page.locator('[data-extension="shout"] [data-signed]');
    assert((await signer.getAttribute('data-signed')) === 'new' && (await signer.innerText()).includes('author-e2e'), 'the update is offered with who signed it: a key this site does not know yet');
    if (shots) await page.screenshot({ path: join(shots, 'extension-update-offer.png') });
    await page.locator('[data-extension="shout"] [data-accept]').click();
    await page.locator('[data-key="author-e2e"]').waitFor();
    assert((await page.locator('[data-extension="shout"]').innerText()).includes('1.1.0') && (await page.locator('[data-catalog="shout"] [data-catalog-newer]').count()) === 0 && (await page.locator('[data-extension="shout"] [data-extension-update]').count()) === 0, 'updated, the key it was signed by is trusted, and nothing newer is out');
    await page.locator('[data-key="author-e2e"] [data-key-remove]').click();
    await page.locator('[data-key="author-e2e"]').waitFor({ state: 'detached' });
    await page.locator('[data-extension="shout"] [data-extension-remove]').click();
    await page.locator('[data-extension-remove-sure]').click();
    await page.locator('[data-no-extensions]').waitFor();
    assert(true, 'a trusted key is removed, and so is the extension');

    // Pictures described by an extension (ADR 0119): one uploaded before it is installed waits for the button in Media; one uploaded after is described by itself.
    const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const picture = (name, n) => {
      const file = join(dir, name);
      writeFileSync(file, Buffer.concat([dot, Buffer.from([n, 0, 0, 0])]));
      return file;
    };
    await page.locator('[data-nav="media"]').click();
    await page.locator('[data-library-file]').setInputFiles(picture('before.png', 1));
    await page.locator('[data-media-item]').first().waitFor();
    assert((await page.locator('[data-media-describe]').count()) === 0, 'without an extension that describes pictures, Media offers no button for it');
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-file]').setInputFiles(seer);
    assert((await page.locator('[data-asks]').innerText()).includes('describe each picture uploaded'), 'before it is installed, the owner reads that it describes the pictures uploaded');
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="seer"]').waitFor();
    assert((await page.locator('[data-extension="seer"] [data-extension-where]').innerText()).includes('Describe every picture without a description'), 'Extensions says it works in Media');
    await page.locator('[data-nav="media"]').click();
    await page.locator('[data-media-describe]').waitFor();
    assert((await page.locator('[data-media-described]').innerText()).includes('1 without a description'), 'Media counts the pictures without a description, and names who writes them');
    await page.locator('[data-media-describe-all]').click();
    await page.getByText('Described 1. Check them', { exact: false }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'media-describe.png') });
    await page.locator('[data-media-open]').first().click();
    assert((await page.locator('[data-media-alt]').inputValue()).startsWith('A picture of before'), 'the picture is described, and its words can be changed in its details');
    await page.locator('[data-library-file]').setInputFiles(picture('after.png', 2));
    const described = async () => {
      for (let i = 0; i < 40; i++) {
        const alt = await page.evaluate(async () => {
          const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
          const answer = await fetch('/api/media', { headers: { 'x-uhlaka-token': token, 'x-uhlaka-request': '1' } }).then((r) => r.json()).catch(() => ({ media: [] }));
          return (answer.media ?? []).find((m) => m.label === 'after.png')?.alt ?? '';
        });
        if (alt) return alt;
        await page.waitForTimeout(250);
      }
      return '';
    };
    assert((await described()).startsWith('A picture of after'), 'a picture uploaded is described in the background');
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension="seer"] [data-extension-remove]').click();
    await page.locator('[data-extension-remove-sure]').click();
    await page.locator('[data-extension="seer"]').waitFor({ state: 'detached' });

    // A list of people brought from another service (ADR 0159): read, those who left there left out, and sent once the owner says they agreed.
    await page.locator('[data-extension-file]').setInputFiles(letters);
    assert((await page.locator('[data-asks]').innerText()).includes('take a list of people you bring from another service'), 'before it is installed, the owner reads that it takes a list of people');
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="letters"] [data-extension-on]').check();
    await page.locator('[data-nav="people-letters-bring"]').click();
    await page.locator('[data-people-file]').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('Email Address,First Name,Status\nana@example.com,Ana,subscribed\ndan@example.com,Dan,unsubscribed\neva@example.com,Eva,subscribed\n') });
    assert((await page.locator('[data-people-found]').innerText()).startsWith('2 ') && (await page.locator('[data-people-left]').innerText()).startsWith('1 '), 'the file is read: two can be asked, and one who unsubscribed there is left out');
    assert(await page.locator('[data-people-bring]').isDisabled(), 'nothing is sent until the owner says these people agreed');
    await page.locator('[data-people-agreed]').check();
    if (shots) await page.screenshot({ path: join(shots, 'extension-people.png') });
    await page.locator('[data-people-bring]').click();
    assert((await page.locator('[data-people-done]').innerText()).startsWith('2 people will be asked'), 'they are brought, to be asked once each');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
    lister.close();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nExtensions work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

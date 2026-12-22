/**
 * Notes between colleagues, in a real browser (ADR 0160): an editor leaves a
 * note on a block for the owner; the owner sees it counted in the menu, opens
 * it from the list, sees the mark on the block, answers it and marks it done;
 * the editor, with the page still open, hears of it; a contributor reads and
 * answers notes on a page they may not change.
 *
 *   node e2e/notes.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const withBlog = (db) => execFileSync('bun', ['e2e/fixtures/blog.ts', db], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4431;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'a long enough password';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-notes-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  withBlog(db);
  execFileSync(
    'bun',
    [
      '-e',
      `const { Store } = await import('./src/site/store.ts');
       const store = await Store.open(process.argv[1]);
       for (const [email, name, role] of [['olga@example.com', 'Olga', 'owner'], ['ana@example.com', 'Ana Pop', 'editor'], ['mihai@example.com', 'Mihai', 'contributor']])
         await store.addUser({ email, name, role, password: '${PASSWORD}' });
       await store.close();`,
      db,
    ],
    { cwd: root },
  );
  const server = spawn('bun', ['src/site/cli.ts', 'serve', db, `--public=${PUBLIC}`, `--port=${PORT}`], { cwd: root });
  await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('Sign in there')) resolve();
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });

  const browser = await coverage.launch(chromium, 'notes');
  try {
    const errors = [];
    const enter = async (email) => {
      // A page of its own context, opened through the browser so what it runs is counted (coverage.cjs).
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`${PUBLIC}/admin/`);
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="password"]').fill(PASSWORD);
      await page.locator('button[type="submit"]').first().click();
      await page.locator('[data-nav="media"]').waitFor();
      return page;
    };
    const shot = async (page, name) => {
      if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
    };

    // Ana leaves a note on the page's first block, for Olga.
    const ana = await enter('ana@example.com');
    await ana.locator('button[data-open="about"]').click();
    const canvas = ana.frameLocator('iframe');
    const block = canvas.locator('[data-b]').first();
    await block.waitFor();
    await ana.locator('[data-notes-mode]').click();
    await ana.locator('[data-notes-panel]').waitFor();
    assert((await ana.locator('[data-note-target]').getAttribute('data-note-target')) === '', 'a note is about the whole page until a block is chosen');
    await block.click({ position: { x: 5, y: 5 } });
    const id = await block.getAttribute('data-b');
    await ana.locator(`[data-note-target="${id}"]`).waitFor();
    await ana.locator('[data-note-text]').fill('Is this still what we say about ourselves?');
    await ana.locator('[data-note-to]').selectOption({ label: 'Olga' });
    await ana.locator('[data-note-add]').click();
    await canvas.locator(`.cms-note[data-note-of="${id}"]`).waitFor();
    assert((await ana.locator('[data-notes-mode]').innerText()).includes('(1)'), 'the note is kept, counted in the bar and marked on its block');
    await shot(ana, 'notes-panel');

    // Olga: counted in the menu, first in the list, opened with the notes beside the page.
    const olga = await enter('olga@example.com');
    assert((await olga.locator('[data-nav="notes"]').innerText()).includes('(1)'), 'the owner sees that a note waits');
    await olga.locator('[data-nav="notes"]').click();
    await olga.locator('[data-notes-waiting] [data-note]').waitFor();
    await shot(olga, 'notes-list');
    await olga.locator('[data-note-open="about"]').click();
    await olga.locator('[data-notes-panel] [data-note]').waitFor();
    const mark = olga.frameLocator('iframe').locator('.cms-note');
    await mark.waitFor();
    await olga.locator('[data-notes-close]').click();
    await mark.click();
    await olga.locator('[data-notes-panel]').waitFor();
    assert((await olga.locator('[data-note-target]').getAttribute('data-note-target')) === id, 'the mark on the block opens its notes and selects the block');
    await olga.locator('[data-note-reply]').click();
    await olga.locator('[data-note-answer-text]').fill('Yes, but shorter.');
    await olga.locator('[data-note-send]').click();
    await olga.locator('[data-note-answer]').waitFor();
    await shot(olga, 'notes-answer');
    assert(!(await olga.locator('[data-nav="notes"]').innerText()).includes('('), 'once answered, it no longer waits for her');

    // Ana's builder hears of the answer by itself, at its next look (every 20 seconds, or when the tab is seen again).
    await ana.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await ana.locator('[data-note-answer]', { hasText: 'Yes, but shorter.' }).waitFor();
    assert(true, 'the answer reaches the builder still open');
    await ana.locator('[data-note-settle]').click();
    await ana.locator('[data-notes-done]').waitFor();
    await canvas.locator('.cms-note').waitFor({ state: 'detached' });
    assert(true, 'marked done, it leaves the block');

    // From the address an email gives; a contributor takes part on a page they may not change.
    const mihai = await enter('mihai@example.com');
    await mihai.goto(`${PUBLIC}/admin/#at=notes/page/about`);
    await mihai.reload();
    await mihai.locator('[data-notes-panel]').waitFor();
    await mihai.locator('[data-note-text]').fill('There is a typo in the last sentence.');
    await mihai.locator('[data-note-add]').click();
    await mihai.locator('[data-notes-panel] [data-note]').first().waitFor();
    // Their own words: changed, then deleted by a second press.
    await mihai.locator('[data-note-edit]').first().click();
    await mihai.locator('[data-note-edit-text]').fill('There are two typos.');
    await mihai.locator('[data-note-save]').click();
    await mihai.locator('.words', { hasText: 'There are two typos.' }).waitFor();
    await mihai.locator('[data-note-remove]').first().click();
    await mihai.locator('[data-note-remove]').first().click();
    await mihai.locator('.words', { hasText: 'There are two typos.' }).waitFor({ state: 'detached' });
    assert(true, 'a contributor leaves, changes and deletes a note of their own');

    assert(errors.length === 0, `no errors in the admin${errors.length ? `: ${errors.join('; ')}` : ''}`);
  } finally {
    await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

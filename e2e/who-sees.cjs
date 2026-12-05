/**
 * Who sees a block, and when (ADR 0107 d6), in a real browser: the owner
 * chooses, under a block's content, that only visitors not signed in see it,
 * and that another shows only until a date already past; the editor still
 * draws both, each with who sees it in words; the published page a visitor
 * gets has neither in its HTML where they do not apply.
 *
 *   node e2e/who-sees.cjs [folder for screenshots]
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
const para = (words) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] } });

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-who-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  execFileSync(
    'bun',
    [
      '-e',
      `import { Store } from './src/site/store.ts';
       const store = await Store.open(${JSON.stringify(db)});
       await store.setVisitorSettings({ on: true, signup: 'open', levels: [{ id: 'gold', name: 'Gold' }] });
       await store.savePage({ slug: 'club', title: 'Club', blocks: ${JSON.stringify([para('Sign up to read more.'), para('Winter sale, ten percent off.'), para('Open to all.')])} });
       await store.publish('club');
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

  const browser = await coverage.launch(chromium, 'who-sees');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Europe/Bucharest' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="club"]').click();
    await page.locator('.builder:not([hidden])').waitFor();

    // The first block: only visitors not signed in.
    await canvas.locator('main section.b', { hasText: 'Sign up to read more.' }).click({ position: { x: 4, y: 4 } });
    await page.locator('[data-who-panel] summary').click();
    await page.locator('[data-who-people]').selectOption('guests');
    await stored();
    await canvas.locator('main section.b[data-who="Visitors not signed in"]').waitFor();
    assert(true, 'a block for visitors not signed in is drawn in the editor, with who sees it in words');

    // The second: until a day already past.
    await canvas.locator('main section.b', { hasText: 'Winter sale' }).click({ position: { x: 4, y: 4 } });
    await page.locator('[data-who-panel] summary').click();
    await page.locator('[data-who-until]').fill('2020-01-31T18:00');
    await page.locator('[data-who-until]').dispatchEvent('change');
    await stored();
    const said = await canvas.locator('main section.b', { hasText: 'Winter sale' }).getAttribute('data-who');
    assert(/^Until /.test(said ?? ''), `a block shown until a date says so in the editor ("${said}")`);
    if (shots) await page.screenshot({ path: join(shots, 'who-sees-editor.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();

    // On the site, a visitor not signed in.
    const site = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    site.on('pageerror', (e) => errors.push(String(e)));
    const answer = await site.goto(new URL('/club/', url).href);
    const html = await answer.text();
    assert(html.includes('Sign up to read more.'), 'a visitor not signed in sees the block for them');
    assert(!html.includes('Winter sale'), 'a block past its date is not in the HTML at all');
    assert(!html.includes('uhlaka:who'), 'and the page carries no marks');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nWho sees a block works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

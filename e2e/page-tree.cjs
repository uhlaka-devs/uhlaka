/**
 * The page's tree, a block copied, a style copied, a block kept for later
 * (ADR 0107 d8), in a real browser: the owner picks a block in the tree and
 * it is selected on the canvas; drags it in the tree to another place; copies
 * a block and pastes it; keeps one under a name and adds it back from
 * "Ready-made", under "Mine". Then the whole page is duplicated (ADR 0128).
 *
 *   node e2e/page-tree.cjs [folder for screenshots]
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
const PORT = 4484;
const para = (words, more = {}) => ({ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: words }] }] }, ...more });
const blocks = [
  para('Alpha words.', { style: { background: { token: 'surface' } } }),
  para('Beta words.'),
  para('Gamma words.'),
  { id: 'box', type: 'group', content: {}, children: [para('Inner words.')] },
];

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-tree-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  execFileSync(
    'bun',
    [
      '-e',
      `import { Store } from './src/site/store.ts';
       const store = await Store.open(${JSON.stringify(db)});
       await store.savePage({ slug: 'notes', title: 'Notes', blocks: ${JSON.stringify(blocks)} });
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

  const browser = await coverage.launch(chromium, 'page-tree');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('.canvas > iframe');
    const stored = () => page.locator('.status[data-state="saved"]').waitFor();
    const order = async () => (await page.locator('[data-tree-block] span').allTextContents()).map((s) => s.trim());
    await page.goto(url);
    await page.locator('[data-nav="pages"]').click();
    await page.locator('button[data-open="notes"]').click();
    await page.locator('.builder:not([hidden])').waitFor();

    // The tree: a click selects the block on the canvas.
    await page.locator('[data-left-tab="tree"]').click();
    await page.locator('[data-page-tree]').waitFor();
    assert((await order()).join('|') === 'Alpha words.|Beta words.|Gamma words.|Inner words.', 'the tree lists the page\'s blocks in order');
    await page.locator('[data-tree-block]', { hasText: 'Gamma words.' }).click();
    await canvas.locator('main section.b.cms-selected', { hasText: 'Gamma words.' }).waitFor();
    assert(true, 'a block picked in the tree is selected on the canvas');

    // Dragging in the tree moves the block.
    await page.locator('[data-tree-block]', { hasText: 'Alpha words.' }).dragTo(page.locator('[data-tree-block]', { hasText: 'Gamma words.' }), { targetPosition: { x: 10, y: 30 } });
    await stored();
    assert((await order()).join('|') === 'Beta words.|Gamma words.|Alpha words.|Inner words.', 'a block dragged in the tree moves on the page');
    // Into a group: dropped on the middle of the group's row.
    const box = page.locator('[data-tree-block="box"]');
    const height = (await box.boundingBox()).height;
    await page.locator('[data-tree-block]', { hasText: 'Gamma words.' }).dragTo(box, { targetPosition: { x: 10, y: height / 2 } });
    await stored();
    const inBox = (await page.locator('li:has(> [data-tree-block="box"]) [data-tree-block] span').allTextContents()).map((s) => s.trim());
    assert(inBox.join('|') === 'Inner words.|Gamma words.', `a block dropped on a group goes inside it, last (${inBox.join('|')})`);

    // A style copied from one block and pasted onto another.
    await page.locator('[data-tree-block]', { hasText: 'Alpha words.' }).click();
    await page.locator('[data-copy-style]').click();
    await page.locator('[data-tree-block]', { hasText: 'Beta words.' }).click();
    await page.locator('[data-paste-style]:not([disabled])').click();
    await stored();
    await page.locator('[data-block-tools-said]').waitFor();
    assert(true, 'a style copied from one block is pasted onto another');

    // Copy and paste a block.
    await page.locator('[data-tree-block]', { hasText: 'Beta words.' }).click();
    await page.locator('[data-copy-block]').click();
    await page.locator('[data-paste-block]:not([disabled])').click();
    await stored();
    assert((await order()).filter((s) => s === 'Beta words.').length === 2, 'a copied block is pasted right after the one selected');
    assert((await canvas.locator('main section.b', { hasText: 'Beta words.' }).count()) === 2, 'and the canvas draws both');

    // Keep a block for later, then add it back from "Ready-made".
    await page.locator('[data-keep-block]').click();
    await page.locator('[data-keep-name]').fill('My note');
    await page.locator('[data-keep-save]').click();
    await page.locator('[data-block-tools-said]').waitFor();
    await page.locator('[data-left-tab="ready"]').click();
    await page.locator('[data-ready-mine]', { hasText: 'My note' }).click();
    await stored();
    await page.locator('[data-left-tab="tree"]').click();
    assert((await order()).filter((s) => s === 'Beta words.').length === 3, 'a kept block is added back from "Mine"');
    await page.locator('[data-left-tab="ready"]').click();
    await page.locator('[data-ready-forget]').click();
    await page.locator('[data-ready-mine]').waitFor({ state: 'detached' });
    assert(true, 'a kept block is forgotten; the pages that used it keep their copy');
    if (shots) await page.screenshot({ path: join(shots, 'page-tree.png') });

    // The whole page duplicated from the list of pages (ADR 0128): a draft of its own, opened in the builder.
    await page.locator('[data-left-tab="tree"]').click();
    const before = await order();
    await page.locator('[data-back]').click();
    await page.locator('button[data-duplicate="notes"]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    await page.locator('[data-left-tab="tree"]').click();
    await page.locator('[data-page-tree]').waitFor();
    assert((await order()).join('|') === before.join('|'), 'a duplicated page has the same blocks');
    await page.locator('[data-back]').click();
    await page.locator('button[data-open="notes-copy"]').waitFor();
    assert(/not published/i.test(await page.locator('[data-status-of="notes-copy"]').textContent()), 'the copy is listed as a draft');
    assert((await page.locator('button[data-open="notes-copy"]').textContent()).trim() === 'Notes (copy)', 'the copy is named after the page');
    // And from the builder, the page open is duplicated too.
    await page.locator('button[data-open="notes-copy"]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    await page.locator('[data-duplicate-page]').click();
    // The copy is saved, then opened in the builder; going back before that is reopened over the list.
    await page.waitForFunction(() => location.hash.includes('edit/page/notes-copy-copy'));
    await page.locator('[data-back]').click();
    await page.locator('button[data-open="notes-copy-copy"]').waitFor();
    assert(true, 'the page open in the builder is duplicated from its settings');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe page\'s tree, copy and paste, and kept blocks work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

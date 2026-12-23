/**
 * A site written from its description in a real browser (ADR 0157): "Describe
 * it" on the first page leads to the box in the admin; with no extension that
 * writes one it says what it needs; with one, the owner describes, looks at
 * each page, asks for a change and takes the site, every page a draft.
 *
 *   node e2e/describe-site.cjs [folder for screenshots]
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
const PORT = 4561;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const WORDS = 'We are a family bakery in Cluj: sourdough bread, pies and birthday cakes to order. Open Monday to Saturday, 7:00 to 19:00. Phone 0722 123 456.';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-describe-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db);

  const server = spawn('bun', ['src/site/cli.ts', 'serve', db, `--public=${PUBLIC}`, `--port=${PORT}`], { cwd: root });
  const setup = await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const found = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#link=[\w-]+/);
      if (found) resolve(found[0]);
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });

  const browser = await coverage.launch(chromium, 'describe-site');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto(setup);
    const form = page.locator('[data-link="setup"]');
    await form.locator('[data-site-name]').fill('Ana\'s bakery');
    await form.locator('[data-name]').fill('Ana');
    await form.locator('[data-email]').fill('ana@example.com');
    await form.locator('[data-password]').fill('a long enough password');
    await form.locator('label.kind', { has: page.locator('[data-ready="describe"]') }).click();
    if (shots) {
      await form.locator('[data-ready="describe"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, 'describe-first-page.png') });
    }
    await form.locator('button[type="submit"]').click();
    const box = page.locator('[data-describe]');
    await box.waitFor();
    assert(await box.locator('[data-describe-extensions]').isVisible(), '"Describe it" opens the box in the admin, which says what it needs and leads to Extensions');

    // An extension that writes one, installed as any is.
    const file = join(dir, 'drafter.uhlaka-extension');
    execFileSync('bun', ['-e', `const { packExtension } = await import('./tools/pack-extension.ts'); const made = await packExtension('test/fixtures/drafter', ${JSON.stringify(dir)}); await Bun.write(${JSON.stringify(file)}, Bun.file(made.file));`], { cwd: root });
    cli('extension', db, 'install', file, '--yes');
    await page.reload();
    await box.locator('[data-describe-words]').fill(WORDS);
    if (shots) await page.screenshot({ path: join(shots, 'describe-ask.png') });
    await box.locator('[data-describe-go]').click();
    const frame = page.frameLocator('[data-describe-preview]');
    await frame.getByRole('heading', { name: 'Bread worth waking up for' }).waitFor();
    assert(await frame.locator('.hero img, img').first().evaluate((i) => i.complete && i.naturalWidth > 0), 'the site is shown before it is taken, with its picture');
    assert((await box.locator('[data-describe-fill]').textContent()).includes('what clients say'), 'what the owner did not say is listed as theirs to fill in');
    assert((await box.locator('[data-describe-check]').textContent()).includes('500 loaves'), 'a number the owner did not say is listed to check');
    if (shots) await page.screenshot({ path: join(shots, 'describe-look.png'), fullPage: true });
    await box.locator('[data-describe-page="baking"]').click();
    await frame.getByText('Sourdough bread').first().waitFor();
    assert(true, 'each of its pages can be looked at');

    await box.locator('[data-describe-change]').fill('Fresh from the oven');
    await box.locator('[data-describe-again]').click();
    await frame.getByRole('heading', { name: 'Fresh from the oven' }).waitFor();
    assert(true, 'asked to be different, it is written again');
    await page.reload();
    await frame.getByRole('heading', { name: 'Fresh from the oven' }).waitFor();
    assert(true, 'it is still there when the owner comes back');

    await box.locator('[data-describe-take="new"]').click();
    await page.locator('[data-ready-report]').waitFor();
    await box.locator('[data-describe-words]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    for (const title of ['Home', 'What we bake', 'Contact']) await page.getByText(title, { exact: true }).first().waitFor();
    assert((await fetch(PUBLIC).then((r) => r.text())).includes('Fresh from the oven') === false, 'taken, its pages are drafts: visitors see none of it');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nA site written from its description works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

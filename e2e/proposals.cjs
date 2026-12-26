/**
 * Proposals, in a real browser (ADR 0166): an editor who changes a page, adds
 * one, takes one away and changes the footer and the style in one proposal,
 * with nothing on the site changed; the whole of it seen at one link without
 * an account; the owner who accepts it in one click, is told what changed on
 * the site since, and takes it back.
 *
 *   node e2e/proposals.cjs [folder for screenshots]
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
const PORT = 4466;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'a long enough password';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-proposals-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  execFileSync(
    'bun',
    [
      '-e',
      `const { Store } = await import('./src/site/store.ts');
       const store = await Store.open(process.argv[1]);
       for (const [email, name, role] of [['olga@example.com', 'Olga', 'owner'], ['ana@example.com', 'Ana Pop', 'editor']])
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

  const browser = await coverage.launch(chromium, 'proposals');
  try {
    const errors = [];
    const signIn = async (email) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('dialog', (dialog) => void dialog.accept());
      await page.goto(`${PUBLIC}/admin/`);
      const form = page.locator('[data-sign-in]');
      await form.locator('[data-email]').fill(email);
      await form.locator('[data-password]').fill(PASSWORD);
      await form.locator('button[type="submit"]').click();
      await page.locator('[data-nav="media"]').waitFor();
      return page;
    };
    const visitor = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
    const shot = async (page, name) => {
      if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
    };
    /** The site is drawn again beside the visits: asked until the page is as expected. */
    const until = async (path, status, footer) => {
      for (let i = 0; i < 100; i++) {
        const response = await visitor.goto(`${PUBLIC}${path}`);
        if (response.status() === status && (await visitor.locator('footer', { hasText: footer }).count())) return;
        await visitor.waitForTimeout(100);
      }
    };
    const saved = (page) => page.locator('.bar .status[data-state="saved"]').waitFor();

    // An editor starts a proposal, and is in it: only what it may change, and nothing to publish.
    const ana = await signIn('ana@example.com');
    assert((await ana.locator('[data-nav="style"]').count()) === 0, 'an editor does not change the style of the site itself');
    await ana.locator('[data-nav="proposals"]').click();
    await ana.locator('[data-proposals-none]').waitFor();
    await ana.locator('[data-proposal-title]').fill('A clearer site');
    await ana.locator('[data-proposal-note]').fill('One page less, a new one for prices, and a warmer look.');
    await ana.locator('[data-proposal-start]').click();
    await ana.locator('[data-proposal-band]', { hasText: 'A clearer site' }).waitFor();
    for (const hidden of ['settings', 'proposals', 'sections', 'trash']) assert((await ana.locator(`[data-nav="${hidden}"]`).count()) === 0, `${hidden} is not part of a proposal`);

    // A new page, a page taken away.
    await ana.locator('[data-new="page"]').click();
    await ana.getByPlaceholder(/title/i).fill('Prices');
    await ana.locator('[data-list="page"] form button[type="submit"]').click();
    await ana.locator('.builder:not([hidden])').waitFor();
    assert((await ana.locator('.bar button.primary').count()) === 1 && (await ana.locator('[data-proposal-tag]').count()) === 1, 'inside a proposal the builder has nothing to publish');
    await ana.locator('[data-add="hero"]').click();
    await saved(ana);
    await ana.locator('[data-back]').click();
    await ana.locator('[data-open="about"]').click();
    await ana.locator('.builder:not([hidden]) aside.right button.danger').click();
    await ana.locator('[data-list="page"]').waitFor();
    assert((await ana.locator('[data-open="about"]').count()) === 0, 'a page taken away is gone from the proposal');

    // The footer and the style, which an editor changes only here.
    await ana.locator('[data-nav="footer"]').click();
    await ana.locator('[data-site-footer]').fill('Made with care in Cluj');
    await ana.frameLocator('iframe').locator('footer', { hasText: 'Made with care in Cluj' }).waitFor();
    await ana.locator('[data-design-part="style"]').click();
    assert((await ana.locator('[data-design-part="templates"]').count()) === 0, 'the templates are not part of a proposal');
    // A ready-made style, chosen for the proposal: the canvas is drawn in it.
    const colour = () => ana.frameLocator('iframe').locator('body').evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).fontFamily}`);
    const was = await colour();
    await ana.locator('[data-styles] [data-style]').nth(3).click();
    if (await ana.locator('[data-style-replace]').count()) await ana.locator('[data-style-replace]').click();
    for (let i = 0; i < 40 && (await colour()) === was; i++) await ana.waitForTimeout(100);
    assert((await colour()) !== was, 'the canvas shows the style of the proposal');
    await shot(ana, '1-inside-a-proposal');

    // Nothing on the site changed.
    await visitor.goto(`${PUBLIC}/about/`);
    assert(!(await visitor.content()).includes('Made with care in Cluj') && (await visitor.title()) !== 'Page not found', 'visitors see the site as it was');
    await ana.locator('[data-proposal-finish]').click();
    await ana.locator('[data-proposal="A clearer site"][data-proposal-state="sent"]').waitFor();
    assert((await ana.locator('[data-proposal-accept]').count()) === 0, 'an editor sends a proposal, and does not accept it');

    // The owner sees it waits, and what it changes; the link shows all of it without an account.
    const olga = await signIn('olga@example.com');
    await olga.locator('[data-nav="proposals"]', { hasText: '(1)' }).click();
    const card = olga.locator('[data-proposal="A clearer site"]');
    await card.waitFor();
    for (const what of ['Prices', 'Footer', 'Style']) assert((await card.locator('.changes', { hasText: what }).count()) === 1, `the owner is told it changes ${what}`);
    await card.locator('[data-proposal-preview]').click();
    const link = await card.locator('[data-proposal-url]').inputValue();
    await shot(olga, '2-the-owner-decides');
    await visitor.goto(link);
    assert((await visitor.locator('.proposal-note', { hasText: 'A clearer site' }).count()) === 1, 'the preview says it is a proposal');
    assert((await visitor.locator('footer', { hasText: 'Made with care in Cluj' }).count()) === 1, 'with its footer');
    await shot(visitor, '3-the-preview');
    await visitor.locator('header a', { hasText: 'Prices' }).first().click();
    await visitor.waitForURL(/\/_\/preview\/.+\/prices\/$/);
    assert((await visitor.locator('.proposal-note').count()) === 1, 'its links stay inside the preview');

    // Something changed on the site since: the owner is asked, then accepts all of it at once.
    await olga.evaluate(async () => {
      const headers = { 'x-uhlaka-request': '1', 'content-type': 'application/json' };
      const { site } = await (await fetch('/api/state', { headers })).json();
      await fetch('/api/site', { method: 'PUT', headers, body: JSON.stringify({ site: { ...site, footer: 'Changed by hand' } }) });
    });
    await card.locator('[data-proposal-accept]').click();
    await card.locator('[data-proposal-moved]', { hasText: 'Footer' }).waitFor();
    await shot(olga, '4-changed-since');
    assert(true, 'what changed on the site since is named before it is replaced');
    await card.locator('[data-proposal-anyway]').click();
    await olga.locator('[data-proposal-state="accepted"]').waitFor();
    assert((await card.locator('.changes li', { hasText: 'About' }).count()) === 1 && (await card.locator('.changes li', { hasText: 'Prices' }).innerText()).includes('new'), 'and still says what it changed');
    await until('/prices/', 200, 'Made with care in Cluj');
    assert((await visitor.locator('footer', { hasText: 'Made with care in Cluj' }).count()) === 1, 'accepted, all of it is on the site');
    assert((await visitor.goto(`${PUBLIC}/about/`)).status() === 404, 'and the page it took away is not');
    await shot(olga, '5-accepted');

    // Taken back: as it was.
    await card.locator('[data-proposal-back]').click();
    await olga.locator('[data-proposal-state="back"]').waitFor();
    await until('/about/', 200, 'Changed by hand');
    assert((await visitor.locator('footer', { hasText: 'Changed by hand' }).count()) === 1, 'taken back, the site is as it was before');
    assert((await visitor.goto(`${PUBLIC}/prices/`)).status() === 404, 'and the page it added is gone');

    // A refused one says why.
    await olga.locator('[data-proposal-title]').fill('Another idea');
    await olga.locator('[data-proposal-start]').click();
    // Starting one reloads the admin: the footer is opened in the proposal, not on the screen before it.
    await olga.locator('[data-proposal-band]', { hasText: 'Another idea' }).waitFor();
    await olga.locator('[data-nav="footer"]').click();
    await olga.locator('[data-site-footer]').fill('Another footer');
    await olga.frameLocator('iframe').locator('footer', { hasText: 'Another footer' }).waitFor();
    await olga.locator('[data-proposal-finish]').click();
    const other = olga.locator('[data-proposal="Another idea"]');
    await other.locator('[data-proposal-refuse]').click();
    await other.locator('[data-proposal-refuse-note]').fill('Not now.');
    await other.locator('[data-proposal-refuse-now]').click();
    await other.locator('[data-proposal-answer]', { hasText: 'Not now.' }).waitFor();
    assert(true, 'a refused proposal keeps the reason');
    await other.locator('[data-proposal-delete]').click();
    await other.waitFor({ state: 'detached' });
    assert(await card.isVisible(), 'one deleted leaves the others');

    assert(errors.length === 0, `no errors in the browser${errors.length ? `: ${errors.join('; ')}` : ''}`);
  } catch (error) {
    if (shots) for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: join(shots, `failure-${i}.png`) }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nProposals work.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

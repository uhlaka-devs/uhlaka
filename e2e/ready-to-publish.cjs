/**
 * "Ready to publish" in a real browser (ADR 0162): a site with drafts and
 * mistakes is read as it would be published, and each finding is fixed from
 * the list, until nothing is left.
 *
 *   node e2e/ready-to-publish.cjs [folder for screenshots]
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
const PORT = 4467;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-ready-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=empty');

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
  const token = url.split('token=')[1];
  const api = async (method, path, body) => {
    const response = await fetch(new URL(path, url), { method, headers: { 'x-uhlaka-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  };
  const text = (id, ...children) => ({ id, type: 'text', content: { body: [{ type: 'paragraph', children }] } });
  const site = (path) => new URL(path, url).href;

  const browser = await coverage.launch(chromium, 'ready-to-publish');
  try {
    const picture = await drawnPicture(browser);
    const upload = await fetch(new URL('/api/v1/media?label=chair.png', url), { method: 'POST', headers: { 'x-uhlaka-token': token, 'content-type': 'image/png' }, body: picture });
    const src = (await upload.json()).item?.path;
    assert(!!src, 'a picture is in the library, with no words');
    await api('PUT', '/api/page', {
      page: {
        slug: '',
        title: 'Home',
        blocks: [
          text('b_first', { text: 'Read about ' }, { text: 'our workshop', href: '/workshop/' }, { text: ' and ' }, { text: 'our prices', href: '/pricez/' }),
          { id: 'b_picture', type: 'image', content: { image: { src, alt: '' } } },
          { ...text('b_pale', { text: 'Pale words' }), style: { color: { value: '#cccccc' }, background: { value: '#ffffff' } } },
        ],
      },
    });
    await api('POST', '/api/publish', { slug: '' });
    await api('PUT', '/api/page', { create: true, page: { slug: 'workshop', title: 'Workshop', blocks: [text('b_above', { text: 'We make chairs.' }), text('b_vague', { text: 'For prices, ' }, { text: 'click here', href: '/' })] } });
    await api('PUT', '/api/page', { create: true, page: { slug: 'prices', title: 'Prices', blocks: [text('b_prices', { text: 'A chair is 100 euro.' })] } });

    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-to-check]').click();
    const summary = page.locator('[data-check-summary]');
    const left = (needs, looks) => page.locator(`[data-check-summary][data-needs="${needs}"][data-looks="${looks}"]`).waitFor();
    await left(2, 3);
    assert(true, `a small site is read as the screen opens (${await summary.innerText()})`);
    const ids = await page.locator('[data-finding]').evaluateAll((items) => items.map((li) => li.dataset.finding));
    assert(ids.sort().join() === 'broken,contrast,unnamed,unpublished,vague', `each finding is listed once (${ids.join(', ')})`);
    if (shots) await page.screenshot({ path: join(shots, 'ready-to-publish.png'), fullPage: true });

    // A page visitors are led to, still a draft: published from here.
    await page.locator('[data-finding="unpublished"] [data-fix-go]').click();
    await left(1, 3);
    assert((await page.request.get(site('/workshop/'))).status() === 200, 'the draft visitors are led to is published from the list');

    // A link that leads nowhere: refused without a real address, then led elsewhere everywhere at once.
    const broken = page.locator('[data-finding="broken"]');
    await broken.locator('[data-fix-value]').fill('pricez');
    await broken.locator('[data-fix-go]').click();
    await broken.locator('[data-finding-refused]').waitFor();
    await broken.locator('[data-fix-value]').fill('/prices/');
    await broken.locator('[data-fix-go]').click();
    // Prices is a draft: the link now leads to a page to publish.
    await page.locator('[data-finding="unpublished"]', { hasText: 'Prices' }).waitFor();
    assert((await broken.count()) === 0, 'a wrong link is led elsewhere from the list');
    await page.locator('[data-waiting="page/prices"] [data-waiting-publish]').click();
    await left(0, 3);

    // A picture's words, and a block's colours.
    const unnamed = page.locator('[data-finding="unnamed"]');
    await unnamed.locator('[data-fix-value]').fill('An oak chair');
    await unnamed.locator('[data-fix-go]').click();
    await left(0, 2);
    await page.locator('[data-finding="contrast"] [data-fix-go]').click();
    await left(0, 1);
    let home = '';
    for (let i = 0; i < 20 && !home.includes('An oak chair'); i++) {
      if (home) await page.waitForTimeout(250);
      home = await (await page.request.get(site('/'))).text();
    }
    assert(home.includes('alt="An oak chair"') && home.includes('href="/prices/"') && !home.includes('#cccccc'), 'visitors see what was fixed, at once');

    // What needs the page itself opens it, on the block.
    await page.locator('[data-finding="vague"] [data-finding-open="/workshop/"]').click();
    await page.locator('.builder:not([hidden])').waitFor();
    const chosen = page.frameLocator('iframe').locator('.cms-selected');
    await chosen.waitFor();
    assert((await chosen.innerText()).includes('click here'), 'the page is opened on the block the finding is about');
    if (shots) await page.screenshot({ path: join(shots, 'ready-to-publish-open.png') });

    const { page: workshop } = await api('GET', '/api/page?slug=workshop');
    workshop.blocks[1].content.body[0].children[1].text = 'see our prices';
    await api('PUT', '/api/page', { page: workshop });
    await api('POST', '/api/publish', { slug: 'workshop' });
    await page.goto('about:blank');
    await page.goto(url);
    await page.locator('[data-nav="check"]').click();
    await left(0, 0);
    assert((await summary.innerText()).startsWith('Ready') && (await page.locator('[data-check-waiting]').count()) === 0, 'with nothing left, the screen says the site is ready');
    if (shots) await page.screenshot({ path: join(shots, 'ready-to-publish-done.png') });
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nReady to publish works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

/** A small picture drawn by the browser, so the test carries none. */
async function drawnPicture(browser) {
  const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
  await page.setContent('<body style="margin:0;background:linear-gradient(135deg,#c89b6d,#5b3a1e)"></body>');
  const shot = await page.screenshot();
  await page.close();
  return shot;
}

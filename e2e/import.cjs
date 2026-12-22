/**
 * A WordPress site brought in from the admin, in a real browser (ADR 0012):
 * choose the file, look at what would come, tick a kind of entry a plugin
 * added, run it, and read the exported files; then a WooCommerce shop
 * (ADR 0136), with its questions; then products from a CSV, their list taken
 * out, and prices and stock changed with it (ADR 0158).
 *
 *   node e2e/import.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
// A new site has no content type (ADR 0093); these steps drive a blog, so the site gets one.
const withBlog = (db) => execFileSync('bun', ['e2e/fixtures/blog.ts', db], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-import-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  withBlog(db);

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

  const browser = await coverage.launch(chromium, 'import');
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.locator('[data-nav="import"]').click();
    const screen = page.locator('[data-list="import"]');

    // A file that is not an export: said in words, nothing offered.
    await page.locator('[data-import-file]').setInputFiles({ name: 'notes.xml', mimeType: 'text/xml', buffer: Buffer.from('<notes><note>hello</note></notes>') });
    await screen.locator('[role="alert"]').waitFor();
    assert((await screen.locator('[role="alert"]').innerText()).includes('not a WordPress export'), 'a file that is not a WordPress export is refused, in words');
    assert((await screen.locator('[data-import-preview]').count()) === 0, 'and nothing is offered for it');
    errors.length = 0;

    await page.locator('[data-import-file]').setInputFiles(join(root, 'test/fixtures/wordpress.xml'));
    const preview = screen.locator('[data-import-preview]');
    await preview.waitFor();
    const counts = (await preview.locator('.counts').innerText()).replace(/\s+/g, ' ');
    assert(counts.includes('4 pages') && counts.includes('2 posts') && counts.includes('2 images'), `the file is read and counted before anything is written (${counts})`);
    assert((await preview.locator('.notes li').count()) > 5, 'what would not come over is said before the import, not after');
    if (shots) await page.screenshot({ path: join(shots, 'admin-import.png'), fullPage: true });

    await preview.locator('[data-import-type="product"]').check();
    await preview.locator('.counts li', { hasText: 'Product' }).waitFor();
    assert(await preview.locator('[data-import-type="product"]').isChecked(), 'a kind of entry a plugin added can be ticked, and is counted');
    // A category kept as a section of its own: its posts leave the blog. Ticked, counted, then left as it was.
    await preview.locator('[data-import-category="news"]').check();
    await preview.locator('.counts li', { hasText: 'News' }).waitFor();
    assert((await preview.locator('.counts').innerText()).replace(/\s+/g, ' ').includes('1 posts'), 'a category can be made a section of its own, and its posts leave the blog');
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-category.png'), fullPage: true });
    await preview.locator('[data-import-category="news"]').uncheck();
    await preview.locator('.counts li', { hasText: 'News' }).waitFor({ state: 'detached' });
    await preview.locator('[data-import-images]').uncheck();
    await preview.locator('[data-import-run]').click();
    const done = screen.locator('[data-import-done]');
    await done.waitFor();
    const summary = await done.locator('p').first().innerText();
    assert(summary.includes('2 posts') && summary.includes('1 entry of another type came too'), `the report is on the screen (${summary})`);
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-done.png'), fullPage: true });

    // The admin knows about what came, without being opened again.
    await page.locator('[data-nav="product"]').click();
    await page.locator('[data-list="product"] tr', { hasText: 'Chair' }).waitFor();
    await page.locator('[data-nav="posts"]').click();
    await page.locator('[data-list="post"] tr', { hasText: 'Hello world' }).waitFor();
    assert(true, 'the imported posts and the new content type are in the admin at once');
    assert((await page.locator('.rail strong').innerText()) === 'Atelier Nord', 'the site kept its own name');

    // The report is still there on coming back, until another import is asked for.
    await page.locator('[data-nav="import"]').click();
    await done.waitFor();
    await done.getByRole('button').click();
    await screen.locator('[data-import-choose]').waitFor();
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-nav="import"]').click();
    await screen.locator('[data-import-choose]').waitFor();
    assert((await done.count()) === 0, 'the report goes away when another import is asked for');

    // A WooCommerce shop (ADR 0136): offered, ticked, with what the file does not say asked.
    await page.locator('[data-import-file]').setInputFiles(join(root, 'test/fixtures/woocommerce.xml'));
    const shop = screen.locator('[data-import-shop]');
    await shop.waitFor();
    assert(await shop.isChecked(), 'a WooCommerce shop in the file is offered, ticked');
    assert((await screen.locator('label:has([data-import-shop])').innerText()).includes('6 products, 4 coupons and 2 reviews'), 'with what it holds counted');
    assert((await screen.locator('[data-import-currency]').inputValue()) === 'RON', "the old prices' currency is the shop's own until changed");
    await shop.uncheck();
    await screen.locator('[data-import-currency]').waitFor({ state: 'detached' });
    await screen.locator('.notes li', { hasText: 'of a WooCommerce shop not imported' }).waitFor();
    assert(true, 'unticked, its products are named as left out');
    await shop.check();
    await screen.locator('[data-import-prices]').selectOption('without');
    await screen.locator('[data-import-weight]').selectOption('g');
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-woocommerce.png'), fullPage: true });
    await screen.locator('[data-import-images]').uncheck();
    await screen.locator('[data-import-run]').click();
    await done.waitFor();
    assert((await done.innerText()).includes('From the shop: 6 products, 3 coupons and 2 reviews.'), 'the shop comes: products, coupons and reviews');
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-woocommerce-done.png'), fullPage: true });
    await page.locator('[data-nav="reviews"]').click();
    await page.locator('[data-review]', { hasText: 'Lovely mug!' }).waitFor();
    assert((await page.locator('[data-review]', { hasText: 'Lovely mug!' }).innerText()).includes('Brought from the old shop'), 'a review brought says so on the Reviews screen');

    // Products from a CSV (ADR 0158): Shopify's file, its new products brought.
    await page.locator('[data-nav="import"]').click();
    await done.getByRole('button').click();
    await page.locator('[data-import-file]').setInputFiles(join(root, 'test/fixtures/shopify-products.csv'));
    const csv = screen.locator('[data-import-csv]');
    await csv.waitFor();
    assert((await csv.locator('[data-import-new]').innerText()) === '2' && (await csv.locator('[data-import-here]').innerText()) === '1', "Shopify's file is read: two products are new, and one is known by its code, before anything is written");
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-csv.png'), fullPage: true });
    await csv.locator('[data-import-images]').uncheck();
    await csv.locator('[data-import-run]').click();
    await done.waitFor();
    assert((await done.innerText()).includes('2 products were added.'), 'and they come');

    // Their list taken out, a price and a stock changed in it, and brought back.
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-list="products"] tr', { hasText: 'Linen shirt' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'admin-products-csv.png') });
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-products-csv]').click()]);
    const list = readFileSync(await download.path(), 'utf8');
    assert(list.includes('MUG-1') && list.includes('SH-M-B') && list.includes('Blue mug'), 'the list of products is downloaded as a CSV, one line for each combination');
    await page.locator('[data-nav="import"]').click();
    await done.getByRole('button').click();
    await page.locator('[data-import-file]').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('code;price;stock\nMUG-1;55,00;40\nNOT-HERE;1,00;1\n') });
    await csv.waitFor();
    assert((await csv.locator('[data-import-here]').innerText()) === '1' && !(await csv.locator('[data-import-new-prices]').isChecked()) && !(await csv.locator('[data-import-new-stock]').isChecked()), 'a product already here is found by its code, and nothing of it changes until ticked');
    await csv.locator('[data-import-new-prices]').check();
    await csv.locator('[data-import-new-stock]').check();
    if (shots) await page.screenshot({ path: join(shots, 'admin-import-csv-change.png'), fullPage: true });
    await csv.locator('[data-import-run]').click();
    await done.waitFor();
    assert((await done.innerText()).includes('1 product already here was changed.'), 'ticked, the product is changed');
    await page.locator('[data-nav="products"]').click();
    const [after] = await Promise.all([page.waitForEvent('download'), page.locator('[data-products-csv]').click()]);
    const mug = readFileSync(await after.path(), 'utf8').split('\n').find((line) => line.includes('MUG-1')) ?? '';
    assert(mug.includes(',55.00,') && mug.includes(',MUG-1,40,'), `its price and stock are the file's (${mug.slice(0, 120)})`);
    assert(errors.length === 0, `no errors in the browser console ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }

  const out = join(dir, 'out');
  cli('export', db, out);
  assert(readFileSync(join(out, 'blog/hello-world/index.html'), 'utf8').includes('First <strong>post</strong>'), 'an imported post is exported at its address');
  assert(readFileSync(join(out, 'product/chair/index.html'), 'utf8').includes('Chair'), 'so is an entry of the content type the import added');
  assert(readFileSync(join(out, '2024/01/hello-world/index.html'), 'utf8').includes('url=/blog/hello-world/'), 'and the old address leads to the new one');
  assert(readFileSync(join(out, 'index.html'), 'utf8').includes('Solid wood furniture, made to measure'), 'the home page the site already had is still its home page');
  assert(readFileSync(join(out, 'products/blue-mug/index.html'), 'utf8').includes('Blue mug'), 'a product of the WooCommerce shop is exported at its address');
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe import works from the admin.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

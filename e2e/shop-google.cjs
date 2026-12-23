/**
 * Google Shopping in a real browser (ADR 0165): turned on in Settings → Shop,
 * with the address to give Google and what is left out and why; a product's
 * barcode refused when it is wrong and kept when it is right; the file Google
 * reads; and the combination an address from Google names, chosen on the
 * product's page.
 *
 *   node e2e/shop-google.cjs [folder for screenshots]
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
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-shop-google-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');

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
  const site = (path) => new URL(path, url).href;
  const headers = { 'x-uhlaka-token': new URL(url).hash.match(/token=(\w+)/)[1] };

  const browser = await coverage.launch(chromium, 'shop-google');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    const fresh = async () => {
      await page.evaluate(() => history.replaceState(null, '', location.href.replace(/[#&]at=[^&#]*/, '')));
      await page.reload();
    };
    const shot = async (name, on = page) => {
      if (shots) await on.screenshot({ path: join(shots, `${name}.png`) });
    };
    await page.goto(url);
    await page.locator('[data-nav="settings"]').waitFor();
    const send = async (method, path, data) => {
      const answer = await page.request.fetch(site(path), { method, headers, data });
      if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`);
      return answer.json();
    };
    await send('PUT', '/api/shop', { on: true, products: { name: 'Products', singular: 'Product' }, seller: { country: 'RO' }, shipping: [{ id: 'm1', name: 'Courier', price: '20', free: '', pickup: '' }] });
    const { site: now } = await send('GET', '/api/state');
    await send('PUT', '/api/site', { site: { ...now, url: 'https://shop.example' } });
    const cover = { src: 'https://img.example/one.jpg', alt: 'One' };
    for (const entry of [
      { slug: 'mug', title: 'Clay mug', cover, product: { price: '50' } },
      { slug: 'tee', title: 'Linen tee', cover, product: { price: '60', options: [{ name: 'Size', values: ['S', 'M'] }], variants: { M: { price: '70' } } } },
      { slug: 'voucher', title: 'Voucher', cover, product: { price: '100', giftCard: true } },
    ]) {
      await send('PUT', '/api/page', { page: { blocks: [], ...entry }, kind: 'products' });
      await send('POST', '/api/publish', { slug: entry.slug, kind: 'products' });
    }
    await fresh();

    // Settings → Shop: on, the address, and what is left out.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-google]').check();
    await page.locator('[data-shop-google-report]').waitFor();
    assert((await page.locator('[data-shop-google-feed="en"]').inputValue()) === 'https://shop.example/google-products.xml', 'the settings give the address for Google');
    await page.locator('[data-shop-google-out] summary').click();
    assert((await page.locator('[data-shop-google-out] li').allInnerTexts()).join().includes('Voucher: a gift card'), 'and say what is left out, and why');
    await page.locator('[data-shop-google]').scrollIntoViewIfNeeded();
    await shot('google-settings');

    // A product's barcode: a wrong one is said and not kept, a right one is.
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-open="mug"]').click();
    const code = page.locator('[data-product-gtin]');
    await code.fill('4006381333932');
    await code.blur();
    await page.locator('[data-product-gtin-bad]').waitFor();
    assert(true, 'a barcode with a wrong digit is said');
    await code.fill('4006381333931');
    await code.blur();
    await page.locator('[data-product-gtin-bad]').waitFor({ state: 'detached' });
    await page.locator('[data-product-brand]').fill('Atelier');
    await page.locator('[data-product-brand]').blur();
    await page.locator('.status[data-state="saved"]').waitFor();
    await code.scrollIntoViewIfNeeded();
    await shot('google-product');
    await send('POST', '/api/publish', { kind: 'products', slug: 'mug' });

    // The file Google reads.
    let feed = '';
    for (let i = 0; i < 20 && !feed.includes('4006381333931'); i++) {
      await page.waitForTimeout(500);
      feed = await (await page.request.get(site('/google-products.xml'))).text();
    }
    assert(feed.includes('<g:gtin>4006381333931</g:gtin>') && feed.includes('<g:brand>Atelier</g:brand>'), 'the file says the barcode and the brand');
    assert((feed.match(/<item>/g) ?? []).length === 3 && !feed.includes('Voucher'), 'each combination is an item; what is left out is not there');

    // The address Google is given for a combination has it chosen.
    const link = /<g:link>([^<]*variant=M)</.exec(feed)[1];
    const buyer = await browser.newPage();
    buyer.on('pageerror', (e) => errors.push(String(e)));
    await buyer.goto(site(new URL(link).pathname + new URL(link).search));
    assert((await buyer.locator('form.buy select[name="variant"]').inputValue()) === 'M', 'the combination pressed on Google is chosen on the page');
    await buyer.goto(site(new URL(link).pathname));
    assert((await buyer.locator('form.buy select[name="variant"]').inputValue()) === '', 'without it, the visitor chooses');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nGoogle Shopping works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

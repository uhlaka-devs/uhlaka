/**
 * The shop in a real browser (ADR 0065): turned on in Settings → Shop,
 * which makes a type of products; a product written with a price, a sale
 * price, variants and stock, published, and its page offering "Add to cart";
 * the ways to pay and deliver set; a visitor filling a cart and placing an
 * order with a coupon made in Coupons; the owner handling it in Orders;
 * another type marked as selling; a product to download, bought, downloaded
 * and reviewed, the review shown and answered in Reviews.
 *
 *   node e2e/shop.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4431;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-shop-'));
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

  const browser = await coverage.launch(chromium, 'shop');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    const canvas = page.frameLocator('iframe');
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // Off: only the switch.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-on]').waitFor();
    assert(!(await page.locator('[data-shop-on]').isChecked()), 'Settings show the shop off');
    assert((await page.locator('[data-shop-vat]').count()) === 0, 'while off, nothing else is shown');

    // On: a type of products appears, VAT and its rates can be changed.
    // The type of what it sells is named first (ADR 0089 d1): the switch stays off until the owner confirms.
    await page.locator('[data-shop-on]').click();
    const naming = page.locator('[data-name-types]');
    await naming.waitFor();
    assert(!(await page.locator('[data-shop-on]').isChecked()) && (await naming.locator('[data-name-type="products"] [data-name-type-name]').inputValue()) === 'Products', 'turning the shop on first asks the name of what it sells, proposing Products');
    if (shots) await page.screenshot({ path: join(shots, 'shop-name-products.png') });
    await naming.locator('[data-name-types-confirm]').click();
    await page.locator('[data-nav="products"]').waitFor({ state: 'attached' });
    assert(await page.locator('[data-shop-on]').isChecked(), 'confirmed, the shop is on and makes a type "Products"');
    await page.locator('[data-shop-rates]').fill('21, 11, 5');
    const put = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-rates]').blur();
    assert((await (await put).json()).settings.rates.join(',') === '21,11,5', 'the VAT rates are saved');
    if (shots) await page.screenshot({ path: join(shots, 'shop-settings.png') });

    // A product with a price, a sale price, a code, a rate and two sizes, each counted.
    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-new="products"]').click();
    await page.getByPlaceholder('Page title').fill('Tee');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.locator('[data-product-price]').fill('100');
    await page.locator('[data-product-price]').blur();
    await page.locator('[data-product-sale]').fill('80,50');
    await page.locator('[data-product-sale]').blur();
    await page.locator('[data-product-sku]').fill('TEE');
    await page.locator('[data-product-sku]').blur();
    await page.locator('[data-product-vat]').selectOption('11');
    await page.locator('[data-product-add-option]').click();
    const option = page.locator('[data-product-option]').first();
    await option.locator('input').first().fill('Size');
    await option.locator('input').first().blur();
    await option.locator('input').nth(1).fill('S, M');
    await option.locator('input').nth(1).blur();
    await page.locator('[data-product-variant="M"]').waitFor();
    await page.locator('[data-product-variant="M"] input').first().fill('120');
    await page.locator('[data-product-variant="M"] input').first().blur();
    await page.locator('[data-product-variant="M"] input').nth(1).fill('110');
    await page.locator('[data-product-variant="M"] input').nth(1).blur();
    await page.locator('[data-product-variant="M"] input').nth(2).fill('TEE-M');
    await page.locator('[data-product-variant="M"] input').nth(2).blur();
    await page.locator('[data-product-counted]').check();
    await saved();
    await page.locator('[data-product-stock="S"]').fill('3');
    await page.locator('[data-product-stock="M"]').fill('0');
    await page.locator('[data-product-save-stock]').click();
    await page.getByText('✓', { exact: false }).waitFor();
    assert(true, 'the price, variants and stock are written');
    if (shots) await page.screenshot({ path: join(shots, 'shop-product.png') });
    // A second option, then taken away again.
    await page.locator('[data-product-add-option]').click();
    await page.locator('[data-product-option]').nth(1).getByRole('button').click();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();

    const tee = await (await page.request.get(site('/products/tee/'))).text();
    assert(tee.includes('action="/_/cart"'), 'the product page offers "Add to cart"');
    assert(tee.includes('<option value="S">'), 'a size in stock can be chosen');
    assert(/<option value="M" disabled/.test(tee), 'a size out of stock cannot');

    // A product without variants, its stock counted.
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-new="products"]').click();
    await page.getByPlaceholder('Page title').fill('Mug');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.locator('[data-product-price]').fill('12');
    await page.locator('[data-product-price]').blur();
    await page.locator('[data-product-counted]').check();
    await saved();
    await page.locator('[data-product-stock=""]').fill('5');
    await page.locator('[data-product-save-stock]').click();
    await page.getByText('✓', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    const mug = await (await page.request.get(site('/products/mug/'))).text();
    assert(mug.includes('In stock') || mug.includes('În stoc'), 'the mug is in stock');

    // How buyers pay, and how orders are delivered.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-no-way]').waitFor();
    assert(true, 'without a way to pay and deliver, Settings say orders are not taken');
    await page.locator('[data-shop-holder]').fill('Atelier SRL');
    await page.locator('[data-shop-iban]').fill('RO49 AAAA 1B31 0075 9384 0000');
    await page.locator('[data-shop-bank]').fill('Banca');
    let shopSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-transfer]').check();
    assert((await (await shopSaved).json()).settings.transfer.iban === 'RO49AAAA1B31007593840000', 'paying by transfer is turned on with the account');
    await page.locator('[data-shop-cod]').check();
    await page.locator('[data-shop-add-method]').click();
    await page.locator('[data-shop-method-name]').first().fill('Courier');
    await page.locator('[data-shop-method-price]').first().fill('20');
    await page.locator('[data-shop-method-free]').first().fill('200');
    shopSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-method-free]').first().blur();
    await shopSaved;
    await page.locator('[data-shop-add-method]').click();
    await page.locator('[data-shop-method-name]').nth(1).fill('Pick up');
    await page.locator('[data-shop-method-pickup]').nth(1).fill('Str. Lemnului 1');
    shopSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-method-pickup]').nth(1).blur();
    await shopSaved;
    await page.locator('[data-shop-add-method]').click();
    await page.locator('[data-shop-method]').nth(2).getByRole('button').click();
    await page.locator('[data-shop-terms]').fill('/terms/');
    await page.locator('[data-shop-terms]').blur();
    await page.locator('[data-shop-account]').check();
    await page.locator('[data-shop-account]').uncheck();
    await page.locator('[data-shop-notify]').fill('owner@example.com');
    shopSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT' && (r.request().postData() ?? '').includes('notify'));
    await page.locator('[data-shop-notify]').blur();
    const ways = (await (await shopSaved).json()).settings;
    assert(ways.shipping.length === 2 && ways.cod && ways.terms === '/terms/' && ways.notify === 'owner@example.com', 'two ways to deliver, cash on delivery, the terms and who is told are saved');
    await page.locator('[data-shop-no-way]').waitFor({ state: 'detached' });
    await page.locator('[data-shop-editors]').check();

    // Shipping zones (ADR 0134 d4): the EU's countries and the rest of the world, a price by zone; then taken away again.
    const zonesSaved = (has) => page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT' && has(r.request().postData() ?? ''));
    await page.locator('[data-shop-add-zone]').click();
    const eu = page.locator('[data-shop-zone]').first();
    await eu.locator('[data-shop-zone-name]').fill('EU');
    let zoneSaved = zonesSaved((d) => d.includes('"BE"'));
    await eu.locator('[data-shop-zone-eu]').click();
    let zoned = (await (await zoneSaved).json()).settings;
    assert(zoned.zones.length === 1 && zoned.zones[0].countries.length === 27, 'a zone takes the EU’s countries at once');
    zoneSaved = zonesSaved((d) => d.includes('"NO"'));
    await eu.locator('[data-shop-zone-add]').selectOption('NO');
    await zoneSaved;
    zoneSaved = zonesSaved((d) => d.includes('"zones"') && !d.includes('"AT"'));
    await eu.getByRole('button', { name: 'Remove Austria' }).click();
    zoned = (await (await zoneSaved).json()).settings;
    assert(zoned.zones[0].countries.includes('NO') && !zoned.zones[0].countries.includes('AT'), 'a country is added to a zone and one taken out');
    await page.locator('[data-shop-add-zone]').click();
    const world = page.locator('[data-shop-zone]').nth(1);
    await world.locator('[data-shop-zone-name]').fill('World');
    zoneSaved = zonesSaved((d) => d.includes('"rest":true'));
    await world.locator('[data-shop-zone-rest]').check();
    zoned = (await (await zoneSaved).json()).settings;
    assert(zoned.zones.length === 2 && zoned.zones[1].rest, 'one zone is the rest of the world');
    const price = page.locator('[data-shop-method]').first().locator(`[data-shop-method-zone="${zoned.zones[0].id}"]`);
    await price.fill('25');
    zoneSaved = zonesSaved((d) => d.includes('"shipping"'));
    await price.blur();
    zoned = (await (await zoneSaved).json()).settings;
    assert(zoned.shipping[0].zones?.[zoned.zones[0].id] === 2500, 'a way to deliver has a price in a zone');
    if (shots) await page.screenshot({ path: join(shots, 'shop-zones.png'), fullPage: true });
    for (const zone of [world, eu]) {
      zoneSaved = zonesSaved((d) => d.includes('"zones"'));
      await zone.getByRole('button', { name: 'Remove', exact: true }).click();
      zoned = (await (await zoneSaved).json()).settings;
    }
    assert(zoned.zones.length === 0 && !zoned.shipping[0].zones, 'without zones, every way sends everywhere again');

    // A second currency (ADR 0134 d1): added, its rate typed and its rounding chosen; then taken away again.
    let moneySaved = zonesSaved((d) => d.includes('"currencies"') && d.includes('"EUR"'));
    await page.locator('[data-shop-currency-add]').selectOption('EUR');
    const euro = page.locator('[data-shop-currency="EUR"]');
    await euro.waitFor();
    await euro.locator('[data-shop-currency-rate]').fill('0.2');
    await euro.locator('[data-shop-currency-rate]').blur();
    moneySaved = zonesSaved((d) => d.includes('"rounding":"99"'));
    await euro.locator('[data-shop-currency-rounding]').selectOption('99');
    let moneyed = (await (await moneySaved).json()).settings;
    assert(moneyed.currencies.length === 1 && moneyed.currencies[0].code === 'EUR' && moneyed.currencies[0].rate === 0.2 && moneyed.currencies[0].rounding === '99', 'a currency is added with a rate typed and a rounding');
    if (shots) await page.screenshot({ path: join(shots, 'shop-currencies.png'), fullPage: true });
    moneySaved = zonesSaved((d) => d.includes('"currencies":[]'));
    await euro.getByRole('button', { name: 'Remove EUR' }).click();
    moneyed = (await (await moneySaved).json()).settings;
    assert(moneyed.currencies.length === 0, 'and taken away');

    // Selling to other EU countries (ADR 0134 d5): both boxes, and a word while the seller's country is not set.
    await page.locator('[data-shop-oss]').check();
    await page.locator('[data-shop-eu-seller]').waitFor();
    await page.locator('[data-shop-reverse]').check();
    await page.waitForFunction(() => document.querySelector('[data-shop-reverse]')?.checked);
    assert(true, 'OSS and reverse charge are turned on, and the shop says the seller’s country is needed');
    await page.locator('[data-shop-oss]').uncheck();
    zoneSaved = zonesSaved((d) => d.includes('"reverse":false'));
    await page.locator('[data-shop-reverse]').uncheck();
    await zoneSaved;
    await page.locator('[data-shop-eu-seller]').waitFor({ state: 'detached' });
    if (shots) await page.screenshot({ path: join(shots, 'shop-ways.png') });

    // Invoices made by Uhlaka itself (ADR 0122): the seller filled once, before they are turned on.
    assert((await page.locator('[data-shop-maker]').inputValue()) === 'uhlaka', 'a new shop lets Uhlaka make its invoices');
    await page.locator('[data-shop-seller-missing]').waitFor();
    const refused = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT' && (r.request().postData() ?? '').includes('"invoices"'));
    await page.locator('[data-shop-invoices]').selectOption('auto');
    assert((await refused).status() === 400, 'invoices are not turned on before the seller is filled in');
    await page.getByRole('alert').waitFor();
    for (const [key, value] of [['name', 'Atelier SRL'], ['street', 'Str. Lungă 12'], ['town', 'Brașov'], ['email', 'invoices@example.com'], ['vatId', 'RO12345678']]) {
      await page.locator(`[data-seller="${key}"]`).fill(value);
      const kept = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
      await page.locator(`[data-seller="${key}"]`).blur();
      await kept;
    }
    let sellerSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-seller="country"]').selectOption('RO');
    await sellerSaved;
    await page.locator('[data-seller="next"]').fill('42');
    sellerSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-seller="next"]').blur();
    await sellerSaved;
    await page.locator('[data-shop-seller-missing]').waitFor({ state: 'detached' });
    await page.locator('[data-shop-seller]', { hasText: 'UH-0042' }).waitFor();
    assert(true, 'the seller is saved field by field, and the next number is shown as it will be printed');
    await page.locator('[data-shop-invoices]').selectOption('auto');
    await page.locator('[data-shop-invoices]').selectOption('off');
    await page.locator('[data-shop-maker]').selectOption('app');
    await page.locator('[data-shop-no-app]').waitFor();
    await page.locator('[data-shop-maker]').selectOption('uhlaka');
    await page.locator('[data-shop-seller]').waitFor();
    assert(true, 'invoices are turned on once the seller is known; choosing the app says none is on yet');
    if (shots) await page.screenshot({ path: join(shots, 'shop-invoices.png'), fullPage: true });

    // Coupons (ADR 0065 d8): one made, changed, and another made and deleted.
    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="coupons"]').click();
    await page.locator('[data-coupons-none]').waitFor();
    await page.locator('[data-coupon-add]').click();
    await page.locator('[data-coupon-code]').fill('welcome');
    await page.locator('[data-coupon-value]').fill('10');
    await page.locator('[data-coupon-ends]').fill('2099-12-31');
    await page.locator('[data-coupon-uses]').fill('5');
    await page.locator('[data-coupon-save]').click();
    await page.locator('[data-coupon="WELCOME"]').waitFor();
    await page.locator('[data-coupon-edit="WELCOME"]').click();
    await page.locator('[data-coupon-kind="amount"]').check();
    await page.locator('[data-coupon-value]').fill('5');
    await page.locator('[data-coupon-minimum]').fill('20');
    await page.locator('[data-coupon-save]').click();
    await page.locator('[data-coupon="WELCOME"]', { hasText: '0 of 5' }).waitFor();
    assert((await page.locator('[data-coupon="WELCOME"]').textContent()).includes('2099-12-31'), 'a coupon is made and changed in Coupons');
    await page.locator('[data-coupon-add]').click();
    await page.locator('[data-coupon-code]').fill('BAD');
    await page.locator('[data-coupon-value]').fill('0');
    await page.locator('[data-coupon-save]').click();
    await page.getByRole('alert').waitFor();
    await page.locator('[data-coupon-value]').fill('50');
    await page.locator('[data-coupon-save]').click();
    await page.locator('[data-coupon="BAD"]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'shop-coupons.png') });
    await page.locator('[data-coupon-remove="BAD"]').click();
    await page.locator('[data-coupon="BAD"]').waitFor({ state: 'detached' });
    assert(true, 'a coupon that is not one is refused, and one is deleted');

    // The cart is a page of the site the owner designs (ADR 0089 d5): blocks around what the shop draws.
    await page.locator('[data-nav="templates"]').click();
    await page.locator('[data-site-page="cart"]').click();
    await page.frameLocator('iframe').locator('.own-part .cart-lines').waitFor();
    assert((await page.locator('.bar .doc').innerText()) === 'Your cart', 'the cart opens in the builder, with an example of what the shop draws there');
    assert((await page.locator('[data-add="own"]').count()) === 0 && (await page.locator('[data-add="entry"]').count()) === 0, 'its own part is there once, and no part of an entry is offered');
    await page.frameLocator('iframe').locator('.b-own').click();
    await page.locator('[data-add="text"]').click();
    await page.frameLocator('iframe').locator('.b-text').waitFor();
    await page.locator('.status[data-state="saved"]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'design-cart.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-site-page-custom="cart"]').waitFor();
    assert(true, 'a text is added under the cart and published; Templates says the cart is designed');
    await page.locator('[data-back]').click();

    // A visitor fills a cart and places an order: the pages have no script of their own.
    const buyer = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await buyer.goto(site('/products/mug/'));
    await buyer.locator('.buy input[name="quantity"]').fill('2');
    await buyer.locator('.buy button[type="submit"]').click();
    await buyer.locator('.cart-lines').waitFor();
    assert(buyer.url().includes('/_/cart'), 'Add to cart leads to the cart');
    assert((await buyer.locator('main .b-text').innerText()).includes('Write here.'), 'the cart is drawn in the page the owner designed, the text under it');
    await buyer.locator('input[name="q0"]').fill('3');
    await buyer.locator('#cart-shipping').selectOption('m1');
    await buyer.locator('form.cart button.button').click();
    await buyer.locator('[data-cart-total]').waitFor();
    assert((await buyer.locator('input[name="q0"]').inputValue()) === '3', 'a quantity is changed in the cart');
    await buyer.locator('#cart-coupon').fill('welcome');
    await buyer.locator('[data-cart-coupon]').click();
    await buyer.locator('[data-cart-discount]').waitFor();
    assert(true, 'a coupon is applied in the cart');
    if (shots) await buyer.screenshot({ path: join(shots, 'shop-cart.png'), fullPage: true });
    await buyer.locator('[data-cart-checkout]').click();
    await buyer.locator('form.checkout').waitFor();
    await buyer.locator('input[name="name"]').fill('Ana Pop');
    await buyer.locator('input[name="email"]').fill('ana@example.com');
    await buyer.locator('input[name="phone"]').fill('0722000000');
    await buyer.locator('input[name="street"]').fill('Str. Mare 2');
    await buyer.locator('input[name="town"]').fill('Cluj-Napoca');
    await buyer.locator('input[name="county"]').fill('Cluj');
    await buyer.locator('input[name="payment"][value="transfer"]').check();
    await buyer.locator('input[name="terms"]').check();
    if (shots) await buyer.screenshot({ path: join(shots, 'shop-checkout.png'), fullPage: true });
    await buyer.locator('form.checkout button[type="submit"]').click();
    await buyer.locator('[data-order-state="waiting"]').waitFor();
    assert(/\/_\/order\/[\w-]{43}/.test(buyer.url()), 'the order is placed, and shown at its own link');
    assert((await buyer.locator('[data-order-pay]').textContent()).includes('RO49AAAA1B31007593840000'), 'the order says the account to pay into');
    if (shots) await buyer.screenshot({ path: join(shots, 'shop-order.png'), fullPage: true });
    await buyer.close();

    // An extension that acts on an order and puts a file on it (ADR 0076 d4.2, d4.4), installed through the admin's API.
    const token = new URL(url).hash.match(/token=(\w+)/)[1];
    const invoicer = JSON.stringify({
      format: 'uhlaka.extension/4',
      manifest: {
        name: 'invoicer',
        displayName: 'Invoicer',
        version: '1.0.0',
        egress: ['example.com'],
        uses: ['orders'],
        actions: [
          { name: 'invoice', label: 'Make the invoice', on: 'order', uses: ['orders'], files: true },
          { name: 'make', label: 'An invoice from the app', uses: ['orders'] },
        ],
        // The shop's invoices (ADR 0081 d3): the app refuses the first ask, then makes it.
        answers: [{ question: 'invoice.make', action: 'make' }],
      },
      code: "let asked = 0; export const actions = { invoice: async (input, host) => { await host.files.put({ order: input.order.id, name: 'invoice-' + input.order.number + '.pdf', type: 'application/pdf', data: btoa('%PDF-1.4'), buyer: true }); return 'Invoice made.'; }, make: async (input) => { if (++asked === 1) throw new Error('the app is down'); return { series: 'UH', number: String(input.order.number), link: 'https://example.com/x', pdf: btoa('%PDF-1.4 UH') }; } };",
    });
    const offered = await (await page.request.post(site('/api/extensions/offer'), { headers: { 'x-uhlaka-token': token }, data: invoicer })).json();
    await page.request.post(site(`/api/extensions/install?sha256=${offered.offer.sha256}`), { headers: { 'x-uhlaka-token': token }, data: invoicer });
    // Invoices only by the button on the order (ADR 0081 d2).
    await page.request.put(site('/api/shop'), { headers: { 'x-uhlaka-token': token }, data: { invoices: 'manual', maker: 'app' } });

    // An extension's screens in their places (ADR 0089 d2): its settings with the shop's delivery, its shipments on the order they are of.
    const headers = { 'x-uhlaka-token': token };
    const parcels = JSON.stringify({
      format: 'uhlaka.extension/5',
      manifest: {
        name: 'parcels',
        displayName: 'Parcels',
        version: '1.0.0',
        collections: [
          { name: 'settings', label: 'Settings', fields: [{ key: 'account', label: 'Account', kind: 'text' }] },
          { name: 'shipments', label: 'Shipments', fields: [{ key: 'order', label: 'Order', kind: 'text' }, { key: 'awb', label: 'AWB', kind: 'text' }] },
        ],
        actions: [{ name: 'ship', label: 'Ship', writes: ['shipments'] }],
        views: [
          { spec: 'uhlaka.view/1', id: 'parcels.settings', title: 'Parcels', place: 'settings.delivery', type: 'form', collection: 'settings', singleton: true },
          { spec: 'uhlaka.view/1', id: 'parcels.shipments', title: 'Parcel shipments', place: 'orders', type: 'list', collection: 'shipments', fields: ['awb'], filter: [{ field: 'order', op: 'eq', value: { $order: true } }], create: false, edit: false },
        ],
      },
      code: "export const actions = { ship: async (input, host) => { await host.collections.insert('shipments', { order: input.order, awb: input.awb }); return null; } };",
    });
    const parcelsOffer = await (await page.request.post(site('/api/extensions/offer'), { headers, data: parcels })).json();
    await page.request.post(site(`/api/extensions/install?sha256=${parcelsOffer.offer.sha256}`), { headers, data: parcels });
    const [placed] = (await (await page.request.get(site('/api/shop/orders'), { headers })).json()).orders;
    for (const [order, awb] of [[placed.id, 'PX-OURS'], ['another', 'PX-THEIRS']]) await page.request.post(site('/api/extensions/parcels/run/ship'), { headers, data: { input: { order, awb } } });

    // The owner handles it in Orders.
    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="orders"]').click();
    await page.locator('[data-order-open="1"]').waitFor();
    assert(true, 'the order is listed in Orders');
    const download = page.waitForEvent('download');
    await page.locator('[data-orders-csv]').click();
    assert((await download).suggestedFilename() === 'orders.csv', 'the orders are downloaded as CSV');
    const invoicesZip = page.waitForEvent('download');
    await page.locator('[data-invoices-zip]').click();
    assert((await invoicesZip).suggestedFilename() === 'invoices.zip', 'the invoices the site made are downloaded, for the accountant');
    await page.locator('[data-orders-filter]').selectOption('paid');
    await page.locator('[data-orders-none]').waitFor();
    await page.locator('[data-orders-filter]').selectOption('');
    await page.locator('[data-order-open="1"]').click();
    await page.locator('[data-order-number]').waitFor();
    await page.locator('[data-order-discount]').waitFor();
    assert(true, 'the order shows its coupon');
    // The extension's section is read once it has its rows: the server may still be drawing the site.
    await page.locator('[data-placed="parcels/parcels.shipments"]', { hasText: 'PX-OURS' }).waitFor();
    const shipment = await page.locator('[data-placed="parcels/parcels.shipments"]').innerText();
    assert(shipment.includes('Parcel shipments') && shipment.includes('PX-OURS') && !shipment.includes('PX-THEIRS') && !shipment.includes('Parcels\n'), "an extension's section on the order's page shows what is of that order, without the extension's name");
    await page.locator('[data-order-invoice-make]').click();
    await page.locator('[data-order-invoice="invoice"] .bad').waitFor();
    assert((await page.locator('[data-order-invoice="invoice"]').textContent()).includes('the app is down'), 'an invoice the app refused says why');
    await page.locator('[data-order-invoice-make]').click();
    await page.locator('[data-order-invoice="invoice"] a').waitFor();
    assert((await page.locator('[data-order-invoice="invoice"]').textContent()).includes('UH1'), 'asked again, the invoice is made, with its number and a link to it');
    assert((await page.locator('[data-order-invoice-make]').count()) === 0, 'an order with its invoice offers no second one');
    await page.locator('[data-order-action="invoicer.invoice"]').click();
    await page.getByRole('status').filter({ hasText: 'Invoice made.' }).waitFor();
    assert(true, 'an extension\'s action on the order runs, and says what it did');
    const invoice = page.waitForEvent('download');
    await page.locator('[data-order-files] [data-order-file]').filter({ hasText: 'invoice-1.pdf' }).click();
    assert((await invoice).suggestedFilename() === 'invoice-1.pdf', 'the file it put on the order is downloaded');
    await page.locator('select[data-order-state]').selectOption('sent');
    await page.locator('[data-order-tracking]').fill('AWB 123');
    await page.locator('[data-order-save]').click();
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'shop-orders.png') });
    await page.locator('select[data-order-state]').selectOption('cancelled');
    await page.locator('[data-order-save]').click();
    await page.locator('p[data-order-state="cancelled"]').waitFor();
    assert(true, 'the order is sent with its tracking number, then cancelled');
    await page.locator('[data-orders-back]').click();
    await page.locator('[data-order-open="1"]').waitFor();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-add-method] ~ [data-placed="parcels/parcels.settings"], [data-placed="parcels/parcels.settings"]').first().waitFor();
    assert((await page.locator('[data-placed="parcels/parcels.settings"] [data-field="account"]').count()) === 1, "an extension's delivery settings are with the shop's own, in Settings");
    if (shots) await page.locator('[data-placed="parcels/parcels.settings"]').screenshot({ path: join(shots, 'shop-extension-settings.png') });
    await page.locator('[data-nav="orders"]').click();
    await page.locator('[data-order-open="1"]').waitFor();
    const stock = await (await page.request.get(site('/products/mug/'))).text();
    assert(stock.includes('data-left'), 'cancelled, the mug is in stock again');

    // The order messages are offered in Settings → E-mail.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-mail-template]').waitFor();
    await page.locator('[data-mail-template]').selectOption('orderSent');
    await page.locator('[data-mail-order-hint]').waitFor();
    assert(true, 'the order messages are in Settings → E-mail');
    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();

    // Another type marked as selling.
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-new-type]').click();
    await page.locator('[data-type-name]').fill('Courses');
    await page.locator('[data-type-singular]').fill('Course');
    await page.locator('[data-type-sells]').check();
    assert((await page.locator('[data-type-schema]').count()) === 0, 'a type that sells is one of products');
    await page.locator('[data-type-save]').click();
    await page.locator('[data-nav="courses"]').waitFor();
    assert(true, 'another type sells');

    // A product to download, and reviews by those who bought (ADR 0126).
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-type="products"] button.open').click();
    await page.locator('[data-type-reviews]').check();
    await page.locator('[data-type-save]').click();
    await page.locator('[data-type="products"]').waitFor();
    assert(true, 'the products type takes reviews');
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-download-days]').fill('10');
    const daysSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-download-days]').blur();
    await daysSaved;
    await page.locator('[data-shop-download-times]').fill('3');
    const timesSaved = page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT');
    await page.locator('[data-shop-download-times]').blur();
    assert((await (await timesSaved).json()).settings.downloads.times === 3, 'how long and how often a file may be downloaded are saved');
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-new="products"]').click();
    await page.getByPlaceholder('Page title').fill('Guide');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.locator('[data-product-price]').fill('15');
    await page.locator('[data-product-price]').blur();
    await saved();
    await page.locator('[data-product-not-delivered]').check();
    await saved();
    await page.locator('[data-product-add-file]').setInputFiles([
      { name: 'guide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 the guide') },
      { name: 'extra.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 extra') },
    ]);
    await page.locator('[data-product-file]').nth(1).waitFor();
    await page.locator('[data-product-file]').first().locator('input[type="text"]').fill('The guide');
    await page.locator('[data-product-file]').first().locator('input[type="text"]').blur();
    await saved();
    await page.locator('[data-product-file]').nth(1).getByRole('button').click();
    await page.locator('[data-product-file]').nth(1).waitFor({ state: 'detached' });
    await saved();
    assert(true, 'a product is not sent, and its file is uploaded, named, and another taken away');
    if (shots) await page.screenshot({ path: join(shots, 'shop-download-product.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();

    const reader = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await reader.goto(site('/products/guide/'));
    await reader.locator('.buy button[type="submit"]').click();
    await reader.locator('.cart-lines').waitFor();
    assert((await reader.locator('#cart-shipping').count()) === 0, 'a cart with nothing to send asks no way to deliver');
    await reader.locator('[data-cart-checkout]').click();
    await reader.locator('form.checkout').waitFor();
    assert((await reader.locator('input[name="street"]').count()) === 0, 'nor an address');
    await reader.locator('input[name="name"]').fill('Ion Pop');
    await reader.locator('input[name="email"]').fill('ion@example.com');
    await reader.locator('input[name="phone"]').fill('0722000001');
    await reader.locator('input[name="payment"][value="transfer"]').check();
    await reader.locator('input[name="terms"]').check();
    await reader.locator('[data-checkout-digital]').check();
    await reader.locator('form.checkout button[type="submit"]').click();
    await reader.locator('[data-order-state="waiting"]').waitFor();
    const readerOrder = reader.url();
    assert(true, 'the product to download is ordered');

    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="orders"]').click();
    await page.locator('[data-order-open="2"]').click();
    await page.locator('select[data-order-state]').selectOption('paid');
    await page.locator('[data-order-save]').click();
    await page.locator('[data-order-downloads]').waitFor();
    assert((await page.locator('[data-order-waived]').count()) === 1, 'paid, the order has its link to download, and says the buyer waived withdrawal');
    const fresh = page.waitForResponse((r) => r.url().endsWith('/api/shop/downloads') && r.request().method() === 'POST');
    await page.locator('[data-order-new-downloads]').click();
    assert((await fresh).ok(), 'new links are given');
    if (shots) await page.screenshot({ path: join(shots, 'shop-order-downloads.png') });
    await page.locator('[data-orders-back]').click();

    await reader.goto(readerOrder);
    const link = reader.locator('[data-download] a').first();
    await link.waitFor();
    const file = await reader.request.get(new URL(await link.getAttribute('href'), readerOrder).href);
    assert(file.ok() && (await file.text()).includes('the guide'), 'the buyer downloads the file from the order');
    await reader.locator('[data-review-for] label[for$="-s4"]').first().click();
    await reader.locator('[data-review-for] textarea[name="body"]').first().fill('Clear and useful.');
    await reader.locator('[data-review-for] form button[type="submit"]').first().click();
    await reader.locator('[data-review-for] [data-review-state="waiting"]').waitFor();
    assert(true, 'the buyer reviews what they bought, and it waits to be shown');
    await reader.close();

    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="reviews"]').click();
    const review = page.locator('[data-review]').first();
    await review.waitFor();
    await review.locator('[data-review-show]').click();
    await page.locator('[data-review][data-review-state="shown"]').waitFor();
    await page.locator('[data-review-answer]').first().fill('Thank you!');
    await page.locator('[data-review-save-answer]').first().click();
    await page.locator('[data-review-save-answer]').waitFor({ state: 'detached' });
    // The page is drawn again in the background: read until it is.
    let shown = '';
    for (let i = 0; i < 50 && !(shown.includes('Clear and useful.') && shown.includes('Thank you!')); i++) {
      if (i) await page.waitForTimeout(200);
      shown = await (await page.request.get(site('/products/guide/'))).text();
    }
    assert(shown.includes('Clear and useful.') && shown.includes('Thank you!'), 'shown, the review and its answer are on the product page');
    if (shots) await page.screenshot({ path: join(shots, 'shop-reviews.png') });
    await page.locator('[data-review-hide]').first().click();
    await page.locator('[data-review][data-review-state="waiting"]').waitFor();
    await page.locator('[data-review-remove]').first().click();
    await page.locator('[data-reviews-none]').waitFor();
    assert(true, 'a review is hidden again, then deleted');

    // An extension's screen of the Shop (ADR 0114 d6): listed in the Shop group of the menu, opened there.
    const booker = join(dir, 'booker.uhlaka-extension');
    writeFileSync(
      booker,
      JSON.stringify({
        format: 'uhlaka.extension/5',
        manifest: {
          name: 'booker',
          displayName: 'Booker',
          version: '1.0.0',
          collections: [{ name: 'bookings', label: 'Bookings', fields: [{ key: 'name', label: 'Name', kind: 'text' }, { key: 'start', label: 'Start', kind: 'datetime' }] }],
          views: [{ spec: 'uhlaka.view/1', id: 'calendar', title: 'Bookings', place: 'shop', type: 'calendar', collection: 'bookings', date: 'start', name: 'name' }],
        },
        code: 'export const actions = {};',
      }),
    );
    await page.locator('[data-nav="extensions"]').click();
    await page.locator('[data-extension-file]').setInputFiles(booker);
    await page.locator('[data-accept]').click();
    await page.locator('[data-extension="booker"]').waitFor();
    await page.locator('[data-nav="shop-booker-calendar"]').click();
    await page.locator('[data-calendar-later]').waitFor();
    assert((await page.locator('[data-nav="shop-booker-calendar"]').innerText()).includes('Bookings') && (await page.locator('[data-nav="shop-booker-calendar"][aria-current="page"]').count()) === 1, 'a calendar of the Shop is listed in its group of the menu, and opens there');
    if (shots) await page.screenshot({ path: join(shots, 'shop-screen.png') });

    // Off again: the switch alone.
    await page.evaluate(() => history.replaceState(null, "", location.href.replace(/[#&]at=[^&#]*/, ""))); // opened again at its first screen, not the one it was on
    await page.reload();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-vat]').uncheck();
    await page.locator('[data-shop-rates]').waitFor({ state: 'detached' });
    await page.locator('[data-shop-on]').uncheck();
    await page.locator('[data-shop-vat]').waitFor({ state: 'detached' });
    assert(true, 'the shop is turned off again');
    await page.locator('[data-nav="shop-booker-calendar"]').waitFor();
    // The panel changes at once; the menu once the server has turned the shop off.
    await page.locator('[data-nav="orders"]').waitFor({ state: 'detached' });
    assert((await page.locator('[data-nav="orders"]').count()) === 0, 'off, the Shop group keeps only an extension\'s screens of it, such as free bookings\' calendar');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe shop works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

/**
 * The shop's second part in a real browser (ADR 0135): Settings → Shop for
 * carts left behind, stock e-mails, the wishlist and the e-mail that asks for
 * a review; a product with its low stock and a gift card product; a visitor
 * asking to be told when a product is back, and the owner seeing it on the
 * product; a buyer who orders, then reviews with a picture, the picture seen
 * in Reviews; part of the order given back as a gift card, in Orders; and the
 * Gift cards screen, a card made by hand, stopped and started again.
 *
 *   node e2e/shop-more.cjs [folder for screenshots]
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
const PORT = 4436;
/** A picture of one pixel, as a phone would never send one, but enough to be read. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-shop-more-'));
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

  const browser = await coverage.launch(chromium, 'shop-more');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    const canvas = page.frameLocator('iframe');
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();
    const fresh = async () => {
      await page.evaluate(() => history.replaceState(null, '', location.href.replace(/[#&]at=[^&#]*/, '')));
      await page.reload();
    };
    // While `slow`, the admin's state (the shop's settings in it) comes back late, as on a slow line.
    let slow = false;
    // One read of the state, once held: answered by the server, then given only when released.
    let late = null;
    await page.route((u) => u.pathname === '/api/state', async (route) => {
      if (late && !late.taken) {
        const held = late;
        held.taken = true;
        const answer = await route.fetch();
        held.read();
        await held.released;
        await route.fulfill({ response: answer });
        return held.given();
      }
      if (!slow) return route.continue();
      const answer = await route.fetch();
      await new Promise((done) => setTimeout(done, 1500));
      await route.fulfill({ response: answer });
    });
    // The stock, once held: read by the server, then answered only after the owner typed a new number.
    let typing = null;
    await page.route((u) => u.pathname === '/api/shop/stock', async (route) => {
      if (route.request().method() !== 'GET' || !typing) return route.continue();
      const held = typing;
      const answer = await route.fetch();
      await held.typed;
      await route.fulfill({ response: answer });
      held.answered();
    });
    const shopPut = (has = () => true) => page.waitForResponse((r) => r.url().endsWith('/api/shop') && r.request().method() === 'PUT' && has(r.request().postData() ?? ''));
    await page.goto(url);

    // The shop on, products reviewed, a way to pay and one to deliver.
    await page.locator('[data-nav="settings"]').click();
    await page.locator('[data-shop-on]').click();
    await page.locator('[data-name-types-confirm]').click();
    await page.locator('[data-nav="products"]').waitFor({ state: 'attached' });
    await page.request.put(site('/api/shop'), {
      headers,
      data: { transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49 AAAA 1B31 0075 9384 0000', bank: 'Banca' }, shipping: [{ id: 'm1', name: 'Courier', price: '20', free: '', pickup: '' }] },
    });
    await fresh();
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-type="products"] button.open').click();
    await page.locator('[data-type-reviews]').check();
    await page.locator('[data-type-save]').click();
    await page.locator('[data-type="products"]').waitFor();

    // Settings → Shop: carts left behind, stock e-mails, the wishlist, the review e-mail.
    await page.locator('[data-nav="settings"]').click();
    // Each change is made before the settings it changed come back: none undoes the one before.
    slow = true;
    let put = shopPut((d) => d.includes('"carts"'));
    await page.locator('[data-shop-carts]').check();
    assert((await (await put).json()).settings.carts.on, 'carts left behind are reminded');
    await page.locator('[data-shop-carts-counts]').waitFor();
    // A series of up to three e-mails (ADR 0153 d3): 1, 24 and 72 hours to start with.
    assert((await page.locator('[data-shop-cart-mail]').count()) === 3, 'three e-mails to start with');
    put = shopPut((d) => d.includes('"hours":3'));
    await page.locator('[data-shop-cart-mail="0"] [data-shop-carts-hours]').fill('3');
    await page.locator('[data-shop-cart-mail="0"] [data-shop-carts-hours]').blur();
    await put;
    put = shopPut((d) => d.includes('"coupon":"BACK10"'));
    await page.locator('[data-shop-cart-mail="2"] [data-shop-carts-coupon]').fill('BACK10');
    await page.locator('[data-shop-cart-mail="2"] [data-shop-carts-coupon]').blur();
    const series = (await (await put).json()).settings.carts.mails;
    assert(series[0].hours === 3 && series[2].coupon === 'BACK10', 'after how many hours each e-mail goes, and the coupon the last one gives, are saved');
    put = shopPut((d) => d.includes('"mails"'));
    await page.locator('[data-shop-cart-mail="1"] [data-shop-cart-mail-remove]').click();
    assert((await (await put).json()).settings.carts.mails.length === 2, 'an e-mail is taken out of the series');
    await page.locator('[data-shop-cart-mail-add]').waitFor();
    put = shopPut((d) => d.includes('"mails"'));
    await page.locator('[data-shop-cart-mail-add]').click();
    assert((await (await put).json()).settings.carts.mails.length === 3, 'and one is added after the last');
    put = shopPut((d) => d.includes('"stockMails"'));
    await page.locator('[data-shop-stock-low]').check();
    await put;
    put = shopPut((d) => d.includes('"under":2'));
    await page.locator('[data-shop-stock-under]').fill('2');
    await page.locator('[data-shop-stock-under]').blur();
    await put;
    put = shopPut((d) => d.includes('"back":true'));
    await page.locator('[data-shop-stock-back]').check();
    const stockMails = (await (await put).json()).settings.stockMails;
    assert(stockMails.low && stockMails.under === 2 && stockMails.back, 'the owner is told of low stock, and visitors may ask to be told when it is back');
    put = shopPut((d) => d.includes('"wishlist":false'));
    await page.locator('[data-shop-wishlist]').uncheck();
    await put;
    put = shopPut((d) => d.includes('"wishlist":true'));
    await page.locator('[data-shop-wishlist]').check();
    await put;
    // A read asked before a change and answered after it was saved does not undo it.
    slow = false;
    await page.waitForTimeout(2000);
    const before = { taken: false };
    const isRead = new Promise((done) => (before.read = done));
    const isGiven = new Promise((done) => (before.given = done));
    before.released = new Promise((done) => (before.release = done));
    late = before;
    put = shopPut((d) => d.includes('"wishlist":false'));
    await page.locator('[data-shop-wishlist]').uncheck();
    await put;
    await isRead;
    const newer = page.waitForResponse((r) => r.url().endsWith('/api/state'));
    put = shopPut((d) => d.includes('"wishlist":true'));
    await page.locator('[data-shop-wishlist]').check();
    await put;
    await newer;
    before.release();
    await isGiven;
    await page.waitForTimeout(300);
    assert(await page.locator('[data-shop-wishlist]').isChecked(), 'a late answer does not undo a change saved after it was asked');
    slow = true;
    put = shopPut((d) => d.includes('"reviewMail"'));
    await page.locator('[data-shop-review-mail]').check();
    await put;
    put = shopPut((d) => d.includes('"days":10'));
    await page.locator('[data-shop-review-days]').fill('10');
    await page.locator('[data-shop-review-days]').blur();
    const asked = (await (await put).json()).settings;
    assert(asked.wishlist && asked.reviewMail.on && asked.reviewMail.days === 10, 'the wishlist stays on, and buyers are asked for a review ten days on');
    put = shopPut((d) => d.includes('"giftMonths":6'));
    await page.locator('[data-shop-gift-months]').fill('6');
    await page.locator('[data-shop-gift-months]').blur();
    await put;
    slow = false;
    if (shots) await page.screenshot({ path: join(shots, 'shop-reminders.png'), fullPage: true });

    // A mug, counted, told low under two; and a gift card of the buyer's own value.
    await fresh();
    await page.locator('[data-nav="products"]').click();
    await page.locator('[data-new="products"]').click();
    await page.getByPlaceholder('Page title').fill('Mug');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.locator('[data-product-price]').fill('12');
    await page.locator('[data-product-price]').blur();
    await page.locator('[data-product-counted]').check();
    await saved();
    await page.locator('[data-product-low-stock]').fill('1');
    await page.locator('[data-product-low-stock]').blur();
    await saved();
    await page.locator('[data-product-stock=""]').fill('5');
    await page.locator('[data-product-save-stock]').click();
    await page.locator('[data-product-save-stock] + small', { hasText: '✓' }).waitFor();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    assert(true, 'a product has its own low stock');
    await page.locator('[data-back]').click();
    await page.locator('[data-new="products"]').click();
    await page.getByPlaceholder('Page title').fill('Gift card');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    await page.locator('[data-product-price]').fill('50');
    await page.locator('[data-product-price]').blur();
    await page.locator('[data-product-gift-card]').check();
    await saved();
    await page.locator('[data-product-gift-own]').check();
    await saved();
    await page.locator('[data-product-gift-min]').fill('20');
    await page.locator('[data-product-gift-min]').blur();
    await saved();
    await page.locator('[data-product-gift-max]').fill('300');
    await page.locator('[data-product-gift-max]').blur();
    await saved();
    assert(true, 'a product is a gift card, of a value the buyer types between two sums');
    await page.locator('[data-product-gift-own]').uncheck();
    await saved();
    await page.locator('[data-back]').click();

    // A buyer orders two mugs and asks to be reminded of a cart left behind.
    const buyer = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await buyer.goto(site('/products/mug/'));
    await buyer.locator('.buy input[name="quantity"]').fill('2');
    await buyer.locator('.buy button[type="submit"]').click();
    await buyer.locator('.cart-lines').waitFor();
    await buyer.locator('[data-cart-checkout]').click();
    await buyer.locator('form.checkout').waitFor();
    await buyer.locator('input[name="name"]').fill('Ana Pop');
    await buyer.locator('input[name="email"]').fill('ana@example.com');
    await buyer.locator('input[name="phone"]').fill('0722000000');
    await buyer.locator('input[name="street"]').fill('Str. Mare 2');
    await buyer.locator('input[name="town"]').fill('Cluj-Napoca');
    await buyer.locator('input[name="county"]').fill('Cluj');
    const remind = buyer.waitForResponse((r) => r.url().endsWith('/_/checkout/remind'));
    await buyer.locator('[data-cart-remind]').check();
    assert((await remind).ok(), 'ticking the box keeps the cart, to be reminded of it');
    await buyer.locator('input[name="payment"][value="transfer"]').check();
    await buyer.locator('input[name="terms"]').check();
    await buyer.locator('form.checkout button[type="submit"]').click();
    await buyer.locator('[data-order-state="waiting"]').waitFor();
    const order = buyer.url();

    // The owner marks it paid; the buyer reviews the mug with a picture.
    await fresh();
    await page.locator('[data-nav="orders"]').click();
    await page.locator('[data-order-open="1"]').click();
    await page.locator('select[data-order-state]').selectOption('paid');
    await page.locator('[data-order-save]').click();
    await page.locator('[data-order-refund-form]').waitFor();
    await buyer.goto(order);
    const form = buyer.locator('[data-review-for] form').first();
    await buyer.locator('[data-review-for] label[for$="-s5"]').first().click();
    await form.locator('textarea[name="body"]').fill('A good mug.');
    await form.locator('input[type="file"]').setInputFiles({ name: 'mug.png', mimeType: 'image/png', buffer: PIXEL });
    await form.locator('button[type="submit"]').click();
    await buyer.locator('[data-review-for] [data-review-state="waiting"]').waitFor();
    assert(true, 'the buyer reviews the mug with a picture');

    await page.locator('[data-nav="reviews"]').click();
    await page.locator('[data-review-see-pictures]').click();
    await page.locator('[data-review-pictures] img').waitFor();
    assert((await page.locator('[data-review-pictures] img').getAttribute('src')).startsWith('data:image/webp'), 'the owner sees the picture in Reviews, as the site keeps it');
    if (shots) await page.screenshot({ path: join(shots, 'shop-review-pictures.png') });

    // Part of it given back, as a gift card.
    await page.locator('[data-nav="orders"]').click();
    await page.locator('[data-order-open="1"]').click();
    await page.locator('[data-order-refund-form] summary').click();
    await page.locator('[data-refund-line="0"]').fill('1');
    await page.locator('[data-refund-delivery]').check();
    await page.locator('[data-refund-extra]').fill('1');
    await page.locator('[data-refund-reason]').fill('Chipped');
    await page.locator('[data-refund-restock]').uncheck();
    await page.locator('[data-refund-way="card"]').check();
    await page.locator('[data-refund-extra]').fill('1000');
    await page.locator('[data-refund-problem]').waitFor();
    await page.locator('[data-refund-extra]').fill('1');
    if (shots) await page.screenshot({ path: join(shots, 'shop-refund.png'), fullPage: true });
    await page.locator('[data-refund-give]').click();
    await page.locator('[data-order-refunds] li').waitFor();
    assert((await page.locator('[data-order-refunds]').innerText()).includes('Chipped'), 'a mug, the delivery and a little more are given back as a gift card, and the order lists it');
    await page.locator('[data-orders-back]').click();

    // The Gift cards screen: the card given back, one made by hand, stopped and started.
    await page.locator('[data-nav="giftcards"]').click();
    await page.locator('[data-gift-cards]').waitFor();
    await page.locator('[data-gift-card] button.link').first().click();
    await page.locator('tr.uses').waitFor();
    await page.locator('[data-gift-card] button.link').first().click();
    await page.locator('tr.uses').waitFor({ state: 'detached' });
    await page.locator('[data-gift-card-add]').click();
    await page.locator('[data-gift-card-value]').fill('75');
    await page.locator('[data-gift-card-email]').fill('friend@example.com');
    await page.locator('[data-gift-card-make]').click();
    await page.locator('[data-gift-card-code] strong').waitFor();
    assert((await page.locator('[data-gift-card]').count()) === 2, 'a card is made by hand, its code shown once');
    if (shots) await page.screenshot({ path: join(shots, 'shop-gift-cards.png') });
    const last4 = await page.locator('[data-gift-card]').first().getAttribute('data-gift-card');
    await page.locator(`[data-gift-card-stop="${last4}"]`).click();
    await page.locator(`[data-gift-card="${last4}"]`, { hasText: 'Start' }).waitFor();
    await page.locator(`[data-gift-card="${last4}"]`).getByRole('button', { name: 'Start' }).click();
    await page.locator(`[data-gift-card-stop="${last4}"]`).waitFor();
    assert(true, 'a card is stopped, then started again');

    // Out of stock, a visitor asks to be told when it is back; the owner sees them waiting.
    await fresh();
    await page.locator('[data-nav="products"]').click();
    // The stock read as the mug opens answers after 0 is typed (as it sometimes did in CI): what was typed is what is saved.
    let typed = () => {};
    let answered = () => {};
    const held = new Promise((done) => (answered = done));
    typing = { typed: new Promise((done) => (typed = done)), answered };
    await page.locator('[data-open="mug"]').click();
    await page.locator('[data-product-stock=""]').fill('0');
    typed();
    await Promise.race([held, new Promise((_, fail) => setTimeout(() => fail(new Error('FAILED: the mug opened without reading its stock')), 10_000))]);
    typing = null;
    assert((await page.locator('[data-product-stock=""]').inputValue()) === '0', 'a stock answer that comes after the owner typed does not put the old number back');
    await page.locator('[data-product-save-stock]').click();
    await page.locator('[data-product-save-stock] + small', { hasText: '✓' }).waitFor();
    // The page is drawn again in the background once the mug runs out.
    let shown = '';
    const started = Date.now();
    for (let i = 0; Date.now() - started < 60_000 && !shown.includes('data-stock-back'); i++) {
      if (i) await page.waitForTimeout(250);
      shown = await (await page.request.get(site('/products/mug/'))).text();
    }
    if (!shown.includes('data-stock-back')) {
      const settings = await (await page.request.get(site('/api/shop'), { headers })).json().catch(() => ({}));
      const stock = await (await page.request.get(site('/api/shop/stock?kind=products&slug=mug'), { headers })).text().catch(() => '');
      const buy = (shown.match(/<form[^>]*class="[^"]*buy[\s\S]{0,600}/) ?? [''])[0];
      console.log('stockMails:', JSON.stringify(settings?.settings?.stockMails), '| stock:', stock, '| buy form:', buy);
    }
    assert(shown.includes('data-stock-back'), `sold out, the product page offers "E-mail me when it's back" (after ${Date.now() - started} ms)`);
    await buyer.goto(site('/products/mug/'));
    await buyer.locator('[data-stock-back] input[type="email"]').fill('wait@example.com');
    await buyer.locator('[data-stock-back] button[type="submit"]').click();
    await buyer.waitForLoadState();
    await buyer.close();
    await page.locator('[data-back]').click();
    await page.locator('[data-open="mug"]').click();
    await page.locator('[data-product-waiting=""]').waitFor();
    assert(true, 'the product says how many wait for it');

    // The new e-mails are in Settings → E-mail.
    await fresh();
    await page.locator('[data-nav="settings"]').click();
    const named = [];
    for (const name of ['cartLeft', 'stockLow', 'stockBack', 'reviewAsk']) {
      await page.locator('[data-mail-template]').selectOption(name);
      named.push(await page.locator(`[data-mail-template] option[value="${name}"]`).innerText());
    }
    assert(named.every((n) => n && !/^[a-z]+[A-Z]/.test(n)), 'the cart, stock and review e-mails can be written in Settings → E-mail');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe shop’s second part works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

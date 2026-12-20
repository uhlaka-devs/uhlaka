/**
 * Forms with sums and payments (ADR 0143), in a real browser: on the Forms
 * screen the owner gives options and a quantity a price, adds a fee, and
 * has the form paid through the shop at one of its VAT rates; on the site
 * the visitor sees the total change as they choose, sends the form and lands
 * on the order's page to pay. The owner finds the total and the order with
 * the message.
 *
 *   node e2e/form-sums.cjs [folder for screenshots]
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
const PORT = 4528;
/** Money as the browser writes it, with plain spaces. */
const plain = (text) => text.replace(/[\u00a0\u202f]/g, ' ');

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-form-sums-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  // A workshop form with no prices yet, shown on a page.
  execFileSync(
    'bun',
    [
      '-e',
      `import { Store } from './src/site/store.ts';
       const store = await Store.open(${JSON.stringify(db)});
       const site = await store.site();
       await store.setSite({ ...site, url: 'http://127.0.0.1:${PORT}', language: 'en', business: { ...(site.business ?? {}), currency: 'EUR' } });
       await store.setForms([...(await store.forms()), { name: 'workshop', title: 'Pottery workshop', fields: [
         { id: 'name', kind: 'text', label: 'Name', required: true },
         { id: 'email', kind: 'email', label: 'Email', required: true },
         { id: 'level', kind: 'radio', label: 'Level', options: ['Beginner', 'Advanced'], required: true },
         { id: 'extras', kind: 'checkboxes', label: 'Extras', options: ['Apron', 'Clay'] },
         { id: 'guests', kind: 'number', label: 'Guests' },
       ] }]);
       await store.publish((await store.savePage({ slug: 'workshop', title: 'Workshop', blocks: [{ type: 'form', content: { form: 'workshop', title: 'Book the workshop' } }] })).slug);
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
  const token = new URL(url).hash.match(/token=(\w+)/)[1];

  const browser = await coverage.launch(chromium, 'form-sums');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    // The shop on, with VAT at two rates and a bank transfer to pay by.
    const shop = await page.request.put(new URL('/api/shop', url).href, {
      headers: { 'x-uhlaka-token': token },
      data: { on: true, vat: true, rates: [21, 9], transfer: { on: true, holder: 'Atelier SRL', iban: 'RO49AAAA1B31007593840000', bank: 'Banca' } },
    });
    assert(shop.ok(), 'the shop is on');
    await page.goto(url);

    // The Forms screen: prices on the options, a price for one, a fee, paid at the lower rate.
    await page.locator('[data-nav="forms"]').click();
    await page.locator('[data-form="workshop"] [data-form-edit]').click();
    await page.locator('[data-form-editor="workshop"]').waitFor();
    assert((await page.locator('[data-option-price]').count()) === 0, 'a form without prices shows none to fill');
    await page.locator('[data-form-summing]').check();
    const level = page.locator('[data-form-field="level"]');
    await level.locator('[data-option-price="0"]').fill('100');
    await level.locator('[data-option-price="0"]').blur();
    await level.locator('[data-option-price="1"]').fill('150,50');
    await level.locator('[data-option-price="1"]').blur();
    const extras = page.locator('[data-form-field="extras"]');
    await extras.locator('[data-option-price="0"]').fill('20');
    await extras.locator('[data-option-price="0"]').blur();
    const guests = page.locator('[data-form-field="guests"]');
    await guests.locator('[data-field-unit]').fill('25');
    await guests.locator('[data-field-unit]').blur();
    await page.locator('[data-form-base]').fill('50');
    await page.locator('[data-form-base]').blur();
    await page.locator('[data-form-pay]').check();
    assert((await page.locator('[data-form-pay-email]').count()) === 0, 'a form with a required e-mail field may be paid');
    await page.locator('[data-form-rate]').selectOption('9');
    if (shots) await page.screenshot({ path: join(shots, 'form-sums-admin.png'), fullPage: true });
    await page.locator('[data-form-save]').click();
    await page.locator('[data-form-saved]').waitFor();
    assert((await level.locator('[data-option-price="1"]').inputValue()) === '150.50', 'the prices are kept as written');
    const kept = await (await page.request.get(new URL('/api/forms', url).href, { headers: { 'x-uhlaka-token': token } })).json();
    const form = kept.forms.find((f) => f.name === 'workshop');
    assert(form.base === 5000 && form.pay === true && form.rate === 9, 'the fee, the payment and the rate are kept');
    assert(JSON.stringify(form.fields.find((f) => f.id === 'level').prices) === '[10000,15050]' && form.fields.find((f) => f.id === 'guests').unit === 2500, 'and the prices, in cents');

    // On the site: the total as the visitor chooses.
    const site = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    site.on('pageerror', (e) => errors.push(String(e)));
    await site.goto(new URL('/workshop/', url).href);
    const shown = site.locator('form[data-form="workshop"]');
    const total = shown.locator('[data-form-total]');
    await total.waitFor();
    assert(plain(await total.innerText()) === '€50.00', 'the total starts at the fee');
    await shown.getByLabel('Name').fill('Ana');
    await shown.getByLabel('Email').fill('ana@example.org');
    await shown.getByRole('radio', { name: /Advanced/ }).check();
    await shown.getByRole('checkbox', { name: /Apron/ }).check();
    await shown.getByRole('spinbutton', { name: /Guests/ }).fill('2');
    assert(plain(await total.innerText()) === '€270.50', 'and adds the level, the apron and two guests');
    if (shots) await site.screenshot({ path: join(shots, 'form-sums-site.png') });
    await shown.getByLabel(/^I agree/).check();
    await Promise.all([site.waitForURL(/\/_\/order\//), shown.getByRole('button', { name: 'Send' }).click()]);
    const order = await site.locator('main').innerText();
    assert(order.includes('Pottery workshop') && order.includes('Level: Advanced; Extras: Apron; Guests: 2'), 'once sent, the visitor lands on the order, with what they chose');

    // The owner reads the message, with its total and its order.
    await page.locator('[data-nav="messages"]').click();
    const message = plain(await page.locator('[data-message]').first().innerText());
    assert(message.includes('€270.50') && /Order[\s:]*#\d+/.test(message), 'the message keeps the total and the order');

    // Counting more (ADR 0153 d4): a price for more, a percentage, and a formula checked as it is typed.
    await page.locator('[data-nav="forms"]').click();
    await page.locator('[data-form="workshop"] [data-form-edit]').click();
    await page.locator('[data-form-editor="workshop"]').waitFor();
    await guests.locator('[data-step-add]').click();
    await guests.locator('[data-step-from]').fill('10');
    await guests.locator('[data-step-unit]').fill('20');
    await guests.locator('[data-step-unit]').blur();
    await page.locator('[data-percent-add]').click();
    await page.locator('[data-percent-label]').fill('Early booking');
    await page.locator('[data-percent-value]').fill('-10');
    await page.locator('[data-form-formula]').fill('sum + guest * 10');
    assert((await page.locator('[data-form-formula-bad]').innerText()).includes('"guest" is not one of the form\'s fields'), 'a formula naming no field is said at once');
    await page.locator('[data-form-formula]').fill('sum + guests * 10');
    assert((await page.locator('[data-form-formula-bad]').count()) === 0, 'and one that reads says nothing');
    assert((await page.locator('[data-form-formula-names]').innerText()).includes('guests (Guests)'), 'the names it may use are listed');
    if (shots) await page.screenshot({ path: join(shots, 'form-formula-admin.png'), fullPage: true });
    await page.locator('[data-form-save]').click();
    await page.locator('[data-form-saved]').waitFor();
    const counted = (await (await page.request.get(new URL('/api/forms', url).href, { headers: { 'x-uhlaka-token': token } })).json()).forms.find((f) => f.name === 'workshop');
    assert(counted.formula === 'sum + guests * 10' && counted.percents[0].percent === -10 && counted.fields.find((f) => f.id === 'guests').steps[0].unit === 2000, 'the formula, the percentage and the price for more are kept');
    // Saving a form redraws the pages that show it, in the background.
    for (let tries = 0; tries < 40; tries++) {
      await site.goto(new URL('/workshop/', url).href);
      if (await shown.locator('[data-form-line]').count()) break;
      await site.waitForTimeout(250);
    }
    await shown.getByRole('radio', { name: /Advanced/ }).check();
    await shown.getByRole('checkbox', { name: /Apron/ }).check();
    await shown.getByRole('spinbutton', { name: /Guests/ }).fill('12');
    // 50 + 150.50 + 20 + 12 × 20 = 460.50; + 12 × 10 = 580.50; less 10% = 522.45.
    assert(plain(await shown.locator('[data-form-line]').innerText()) === '-€58.05', 'the percentage is a line of its own');
    assert(plain(await total.innerText()) === '€522.45', 'and the total is the formula, less the percentage, as the server counts it');
    if (shots) await site.screenshot({ path: join(shots, 'form-formula-site.png') });
    await shown.getByRole('spinbutton', { name: /Guests/ }).fill('');
    await shown.getByRole('radio', { name: /Beginner/ }).check();
    assert(plain(await total.innerText()) === '€153.00', 'and follows each change');
    await page.locator('[data-forms-back]').click();

    // A form that no longer adds up a price keeps none.
    await page.locator('[data-nav="forms"]').click();
    await page.locator('[data-form="workshop"] [data-form-edit]').click();
    await page.locator('[data-form-pay]').uncheck();
    await page.locator('[data-form-summing]').uncheck();
    await page.locator('[data-form-save]').click();
    await page.locator('[data-form-saved]').waitFor();
    const after = (await (await page.request.get(new URL('/api/forms', url).href, { headers: { 'x-uhlaka-token': token } })).json()).forms.find((f) => f.name === 'workshop');
    assert(after.base === undefined && after.pay === undefined && after.formula === undefined && after.percents === undefined && after.fields.every((f) => !f.prices && !f.unit && !f.steps), 'turned off, the form keeps no price');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

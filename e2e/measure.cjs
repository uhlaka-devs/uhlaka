/**
 * Statistics, adverts and a chat from outside services (ADR 0156) in a real
 * browser. The services themselves are stand-ins: their scripts' addresses
 * are answered here, and what the page would tell them is read from the
 * queues their own scripts read. The ids written in Settings; the bar asked
 * before anything is requested; Refuse, Accept and one purpose alone; the
 * choice kept and taken back; a product, the cart, checkout and an order told
 * without the order's address; the chat put on the page only once asked for.
 *
 *   node e2e/measure.cjs [folder for screenshots]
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
const PORT = 4457;
const CRISP = '01234567-89ab-cdef-0123-456789abcdef';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-measure-'));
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
  const token = url.split('#token=')[1];
  const site = (path) => new URL(path, url).href;
  const api = async (method, path, body) => {
    const r = await fetch(site(path), { method, headers: { 'x-uhlaka-token': token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.json();
  };

  const browser = await coverage.launch(chromium, 'measure');
  try {
    // The owner writes the ids.
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const wrong = [];
    admin.on('pageerror', (e) => wrong.push(String(e)));
    await admin.goto(url);
    await admin.locator('[data-nav="settings"]').click();
    const box = admin.locator('[data-site-services]');
    await box.locator('summary').click();
    const write = async (kind, value) => {
      await admin.locator(`[data-service="${kind}"]`).fill(value);
      await admin.locator(`[data-service="${kind}"]`).blur();
    };
    await write('analytics', '<script>alert(1)</script>');
    await box.locator('[role=alert]').waitFor({ timeout: 5000 });
    assert(true, 'code in place of an id is said to be wrong');
    await write('analytics', 'G-ABC1234567');
    await write('ads', 'AW-123456789/AbC-D_efGhIj');
    assert((await admin.locator('[data-service="adsLabel"]').inputValue()) === 'AbC-D_efGhIj', 'an id with its label fills both');
    await write('meta', '123456789012345');
    await admin.locator('[data-service-chat="crisp"]').check();
    await write('crisp', CRISP);
    const read = async () => { const r = await api('GET', '/api/state'); return (r.site ?? r).services; };
    let kept = await read();
    for (let i = 0; i < 40 && !kept?.crisp; i++) {
      await admin.waitForTimeout(250);
      kept = await read();
    }
    assert(JSON.stringify(kept) === JSON.stringify({ analytics: 'G-ABC1234567', ads: 'AW-123456789', adsLabel: 'AbC-D_efGhIj', meta: '123456789012345', crisp: CRISP }), 'the ids are kept, and nothing else');
    if (shots) {
      await box.scrollIntoViewIfNeeded();
      await admin.screenshot({ path: join(shots, 'measure-settings.png') });
    }
    assert(!wrong.length, `no errors in the admin ${wrong.join('; ')}`);

    // A shop with a mug.
    await api('PUT', '/api/shop', { on: true, cod: true, shipping: [{ name: 'Courier', price: '20' }], terms: '/terms/' });
    execFileSync('bun', ['-e', `const { Store } = await import('./src/site/store.ts'); const s = await Store.open(process.argv[1]); await s.saveEntry('products', { title: 'Mug', product: { price: '50' } }); await s.publishEntry('products', 'mug'); for (const p of await s.pages()) await s.publish(p.slug);`, db], { cwd: root });

    const visit = async (options = {}) => {
      const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
      const asked = [];
      const errors = [];
      await context.route(/^https:\/\//, (route) => {
        asked.push(route.request().url());
        const chat = route.request().url().startsWith('https://go.crisp.chat');
        return route.fulfill({ contentType: chat ? 'text/html' : 'text/javascript', body: chat ? '<p>The chat</p>' : '' });
      });
      if (options.gpc) await context.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      return { context, page, asked, errors };
    };
    const google = (page) => page.evaluate(() => (window.dataLayer ?? []).map((a) => [...a].map((x) => (x instanceof Date ? 'now' : x))));
    const meta = (page) => page.evaluate(() => (window.fbq ? window.fbq.queue.map((a) => [...a]) : []));
    const bar = '[data-measure-ask]';

    // Refused.
    const a = await visit();
    await a.page.goto(site('/'));
    await a.page.locator(bar).waitFor();
    const size = async (at) => a.page.locator(at).evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).fontSize, e.offsetHeight].join());
    assert((await size('[data-measure-yes]')) === (await size('[data-measure-no]')), 'Accept and Refuse look alike');
    if (shots) await a.page.screenshot({ path: join(shots, 'measure-bar.png') });
    assert(a.asked.length === 0, 'before a choice, no service is asked for anything');
    await a.page.locator('[data-measure-no]').click();
    await a.page.reload();
    await a.page.locator('[data-measure-settings]').waitFor();
    assert((await a.page.locator(bar).count()) === 0 && a.asked.length === 0, 'refused: not asked again, and nothing requested');
    // Changed: statistics alone.
    await a.page.locator('[data-measure-settings]').click();
    await a.page.locator('[data-measure-choose]').click();
    assert(!(await a.page.locator('[data-measure-choice="stats"]').isChecked()) && !(await a.page.locator('[data-measure-choice="ads"]').isChecked()), 'neither purpose is ticked for the visitor');
    await a.page.locator('[data-measure-choice="stats"]').check();
    if (shots) await a.page.screenshot({ path: join(shots, 'measure-choose.png') });
    await a.page.locator('[data-measure-save]').click();
    await a.page.waitForFunction(() => window.dataLayer?.length);
    const only = await google(a.page);
    assert(only[0][2].analytics_storage === 'granted' && only[0][2].ad_storage === 'denied' && !only.some((e) => e[1] === 'AW-123456789') && (await meta(a.page)).length === 0, 'statistics alone: Google is told so, and no advert service is loaded');
    assert(!a.asked.some((u) => u.includes('facebook')), 'nothing asked of Meta');
    // Taken back.
    await a.page.evaluate(() => { document.cookie = '_ga=GA1.1.1; path=/'; });
    await a.page.locator('[data-measure-settings]').click();
    await Promise.all([a.page.waitForEvent('load'), a.page.locator('[data-measure-no]').click()]);
    await a.page.locator('[data-measure-settings]').waitFor();
    assert(!(await a.page.evaluate(() => document.cookie)).includes('_ga') && (await google(a.page)).length === 0, 'taken back: the cookies are deleted and nothing is loaded');
    assert(!a.errors.length, `no errors ${a.errors.join('; ')}`);
    await a.context.close();

    // A browser that says no by itself.
    const n = await visit({ gpc: true });
    await n.page.goto(site('/'));
    await n.page.locator('[data-measure-settings]').waitFor();
    assert((await n.page.locator(bar).count()) === 0 && n.asked.length === 0, 'Global Privacy Control is a refusal');
    await n.context.close();

    // Agreed, then bought.
    const b = await visit();
    await b.page.goto(site('/products/mug/'));
    await b.page.locator('[data-measure-yes]').click();
    await b.page.waitForFunction(() => window.fbq);
    let said = await google(b.page);
    assert(said.some((e) => e[0] === 'config' && e[1] === 'AW-123456789') && b.asked.some((u) => u.startsWith('https://www.googletagmanager.com/gtag/js?id=G-ABC1234567')) && b.asked.some((u) => u.startsWith('https://connect.facebook.net/')), 'agreed: the services are loaded');
    const seen = said.find((e) => e[1] === 'view_item');
    assert(seen?.[2].value === 50 && seen[2].currency === 'RON' && seen[2].items[0].item_name === 'Mug', 'the product seen is told');
    assert((await meta(b.page)).some((e) => e[1] === 'ViewContent' && e[2].content_ids[0] === 'products/mug'), 'and to Meta');
    await b.page.evaluate(() => { window.addEventListener('pagehide', () => sessionStorage.setItem('seen', JSON.stringify([...window.dataLayer].map((x) => [...x])))); });
    await b.page.locator('form.buy [name=quantity]').fill('2');
    await b.page.locator('form.buy button[type=submit]').click();
    await b.page.waitForURL(/\/_\/cart/);
    const added = JSON.parse(await b.page.evaluate(() => sessionStorage.getItem('seen'))).find((e) => e[1] === 'add_to_cart');
    assert(added?.[2].value === 100 && added[2].items[0].quantity === 2, 'a product put in the cart is told');
    assert((await google(b.page)).length === 0, 'no service on the cart');
    const measured = async () => {
      await b.page.waitForFunction(() => document.querySelector('iframe[src="/_/measure"]')?.contentWindow?.dataLayer?.length);
      const frame = b.page.frames().find((f) => f.url().endsWith('/_/measure'));
      return { google: await google(frame), meta: await meta(frame), referrer: await frame.evaluate(() => document.referrer), top: await google(b.page) };
    };
    await b.page.goto(site('/_/checkout'));
    const checkout = await measured();
    assert(checkout.google.some((e) => e[1] === 'begin_checkout') && checkout.meta.some((e) => e[1] === 'InitiateCheckout') && checkout.top.length === 0, 'checkout begun is told from the empty page, not from the checkout');
    for (const [name, value] of Object.entries({ name: 'Ana Pop', email: 'ana@example.com', phone: '0722 000 000', street: 'Str. Mare 2', town: 'Cluj', county: 'Cluj', postcode: '400000' })) await b.page.locator(`main [name="${name}"]`).first().fill(value);
    for (const at of ['shipping', 'payment']) await b.page.locator(`main [name="${at}"]`).first().check();
    await b.page.locator('main [name="terms"]').check();
    await b.page.locator('main form:has([name="terms"]) button[type=submit]').last().click();
    await b.page.waitForURL(/\/_\/order\//);
    const secret = new URL(b.page.url()).pathname.split('/')[3];
    const order = await measured();
    const bought = order.google.find((e) => e[1] === 'purchase');
    const conversion = order.google.find((e) => e[1] === 'conversion');
    assert(bought?.[2].value === 120 && bought[2].transaction_id, 'the order is told: its number and total');
    assert(conversion?.[2].send_to === 'AW-123456789/AbC-D_efGhIj' && conversion[2].value === 120, 'and to Google Ads as a conversion');
    assert(order.meta.some((e) => e[1] === 'Purchase' && e[2].value === 120), 'and to Meta');
    const everything = JSON.stringify([order, b.asked]);
    assert(!everything.includes(secret) && !/ana@|Ana Pop|0722/.test(everything) && order.referrer === '', 'never the order’s secret address, nor who bought');
    await b.page.reload();
    const again = await measured();
    assert(!again.google.some((e) => e[1] === 'purchase'), 'opened again, it is not told twice');
    // On to a public page: where the visitor was is not said.
    await b.page.goto(site('/_/cart'));
    await b.page.evaluate(() => { location.href = '/'; });
    await b.page.waitForFunction(() => window.fbq);
    assert(!(await b.page.evaluate(() => document.referrer)).includes('/_/'), 'nor that they came from the cart');
    assert(!b.errors.length, `no errors ${b.errors.join('; ')}`);

    // The chat: nothing from it until Load.
    const before = b.asked.filter((u) => u.includes('crisp')).length;
    await b.page.locator('[data-chat-open]').click();
    await b.page.locator('[data-chat-load]').waitFor();
    if (shots) await b.page.screenshot({ path: join(shots, 'measure-chat.png') });
    assert(before === 0 && !b.asked.some((u) => u.includes('crisp')), 'the chat is asked for nothing before Load');
    await b.page.locator('[data-chat-load]').click();
    await b.page.frameLocator('[data-chat] iframe').getByText('The chat').waitFor();
    assert(true, 'then it opens in its frame');
    await b.page.locator('[data-chat-close]').click();
    assert(!(await b.page.locator('[data-chat]').isVisible()), 'and closes');
    await b.context.close();

    // A phone.
    const p = await visit({ viewport: { width: 390, height: 780 } });
    await p.page.goto(site('/'));
    await p.page.locator(bar).waitFor();
    assert(await p.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'on a phone nothing sticks out');
    if (shots) await p.page.screenshot({ path: join(shots, 'measure-phone.png') });
    await p.context.close();
  } finally {
    await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('All good.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

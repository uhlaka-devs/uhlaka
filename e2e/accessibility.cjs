/**
 * What the site draws, checked against WCAG 2.1 AA (ADR 0132): a site with
 * every block, every ready-made part, a form with every kind of field, a
 * pop-up, a blog with comments, a community, visitor accounts and the shop
 * (e2e/fixtures/everything.ts), visited as a visitor in each ready-made style,
 * in light and in dark, wide and 320 pixels wide. Every page and every state
 * a visitor reaches (a cart full, checkout and its errors, the order, an
 * account signed in, a form's errors, a pop-up and the menu open) is run
 * through axe-core with the rules of WCAG 2.0 and 2.1, A and AA: any finding
 * fails (d1). Then what a machine cannot find, by pressing keys (d2): the
 * skip link, the focus seen on everything reached by Tab, the pop-up and the
 * menu opened and closed from the keyboard, a carousel moved by the arrows,
 * nothing wider than the screen at 320 pixels, nothing moving for a visitor
 * who asked for less. Each ready-made site (ADR 0123) is read the same way,
 * published whole in its own style. Last, the admin (d6): every screen of its
 * menu, a list's first item open, and the editor with its blocks chosen, in
 * light and in dark: any finding fails there too, as on the site.
 *
 *   node e2e/accessibility.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4491;
const SMTP = 2591;
/** The ready-made sites' own editors, one port each. */
const READY_PORT = 4601;
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
/** The rules of WCAG 2.0 and 2.1, levels A and AA (ADR 0132 d1). */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const STYLES = ['plain', 'blueprint', 'studio'];

/** A mail server on this machine that keeps what it is given, as e2e/visitors.cjs. */
function mailServer(mails) {
  const server = net.createServer((socket) => {
    let data = false;
    let text = '';
    socket.on('error', () => {});
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n')) {
        if (data) {
          if (line === '.') {
            data = false;
            const [head, body = ''] = text.split('\r\n\r\n');
            mails.push({ head, text: Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8') });
            text = '';
            socket.write('250 kept\r\n');
          } else text += `${line}\r\n`;
        } else if (/^EHLO/i.test(line)) socket.write('250 test\r\n');
        else if (/^(MAIL|RCPT)/i.test(line)) socket.write('250 ok\r\n');
        else if (/^DATA/i.test(line)) {
          data = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      }
    });
  });
  server.listen(SMTP, '127.0.0.1');
  return server;
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-a11y-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  const mails = [];
  const smtp = mailServer(mails);
  cli('init', db, '--start=demo');
  execFileSync('bun', ['e2e/fixtures/everything.ts', db, String(SMTP)], { cwd: root, encoding: 'utf8' });

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, String(PORT)], { cwd: root, env: { ...process.env, UHLAKA_SMTP: '', UHLAKA_MAIL_FROM: '' } });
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
  const token = new URL(url).hash.replace('#token=', '');
  const api = async (method, path, body) => {
    const response = await fetch(site(path), { method, headers: { 'x-uhlaka-token': token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
  const waitForMail = async (count) => {
    for (let i = 0; i < 80 && mails.length < count; i++) await new Promise((r) => setTimeout(r, 250));
    return mails[count - 1];
  };

  const browser = await coverage.launch(chromium, 'accessibility');
  /** Every finding, by rule and page, with where it was seen. */
  const found = new Map();
  const errors = [];
  /** axe-core on what the page shows now; the page's own CSP is passed by, since axe is put in by the test. */
  const check = async (page, what) => {
    await page.evaluate(AXE);
    const result = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] }), WCAG);
    for (const v of result.violations) {
      const key = `${v.id} on ${what}`;
      if (!found.has(key)) console.log(`found  ${v.id} on ${what} (${page.__as})`);
      if (!found.has(key)) found.set(key, { rule: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`), seen: [] });
      found.get(key).seen.push(page.__as);
    }
    return result.violations.length;
  };
  // Read with less motion asked for: a block caught half-way through appearing is not a colour of the site. What moves is checked below (d2).
  const open = async (as, options = {}) => {
    const context = await browser.newContext({ bypassCSP: true, reducedMotion: 'reduce', viewport: { width: as.width, height: 800 }, colorScheme: as.scheme, deviceScaleFactor: shots ? 2 : 1, ...options });
    const page = await context.newPage();
    page.__as = `${as.style}, ${as.scheme}, ${as.width}px`;
    page.on('pageerror', (e) => errors.push(String(e)));
    return page;
  };

  const PAGES = [
    '/',
    '/about/',
    '/contact/',
    '/everything/',
    '/ready-made/',
    '/community/',
    '/blog/',
    '/blog/a-table-for-twelve/',
    '/products/',
    '/products/oak-stool/',
    '/products/plans-for-a-table/',
    '/products/gift-card/',
    '/_/cart',
    '/_/account',
    '/_/account/signup',
    '/_/account/forgot',
    '/_/search?q=oak',
    '/_/search?q=nothing+like+this',
    '/nothing-here/',
  ];

  try {
    let visitors = 0;
    for (const style of STYLES) {
      await api('PUT', '/api/style', { style: JSON.parse(readFileSync(join(root, 'styles', `${style}.json`), 'utf8')) });
      await api('POST', '/api/style/publish', {});
      for (const [scheme, width] of [
        ['light', 1280],
        ['dark', 1280],
        ['light', 320],
        ['dark', 320],
      ]) {
        const as = { style, scheme, width };
        // Every page as it is first seen.
        const page = await open(as);
        for (const path of PAGES) {
          await page.goto(site(path));
          await check(page, path);
          // 1.4.10: at 320 pixels nothing needs a sideways scroll.
          if (width === 320) {
            const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            if (wide > 0) found.set(`reflow on ${path}`, { rule: 'reflow (1.4.10)', impact: 'serious', help: `the page is ${wide}px wider than the screen`, nodes: [], seen: [page.__as] });
          }
        }

        // The pop-up, open.
        await page.goto(site('/everything/'));
        // Opened from the keyboard, as d2 asks; the mouse stays away, so nothing is drawn hovered.
        await page.mouse.move(0, 0);
        await page.locator('.hero [popovertarget="popup-offer"]').focus();
        await page.keyboard.press('Enter');
        await page.locator('#popup-offer:popover-open').waitFor();
        await check(page, 'a pop-up open');
        await page.keyboard.press('Escape');

        // The menu, open on a phone.
        if (width === 320) {
          await page.locator('label.menu-button').click();
          await check(page, 'the menu open on a phone');
        }

        // A form's errors, as the server answers them (the browser's own checks put aside).
        await page.goto(site('/everything/'));
        await Promise.all([
          page.waitForNavigation(),
          page.locator('.b-form form.form').first().evaluate((form) => {
            form.noValidate = true;
            form.requestSubmit();
          }),
        ]);
        await check(page, 'a form sent with its errors');

        // A comment form, and a post with a comment.
        await page.goto(site('/blog/a-table-for-twelve/'));
        await check(page, 'a post with a comment');

        // The cart, full; checkout; its errors; the order.
        await page.goto(site('/products/oak-stool/'));
        await page.locator('form.buy select[name="variant"]').selectOption('45 cm');
        await page.locator('form.buy button[type="submit"]').click();
        await page.waitForURL(/\/_\/cart/);
        await check(page, 'the cart with a product');
        await page.goto(site('/products/plans-for-a-table/'));
        await page.locator('form.buy button[type="submit"]').click();
        await page.waitForURL(/\/_\/cart/);
        await page.goto(site('/_/checkout'));
        await check(page, 'checkout');
        await Promise.all([
          page.waitForNavigation(),
          page.locator('form.checkout').evaluate((form) => {
            form.noValidate = true;
            form.requestSubmit();
          }),
        ]);
        await check(page, 'checkout sent with its errors');
        await page.goto(site('/_/checkout'));
        const form = page.locator('form.checkout');
        await form.locator('input[name="name"]').fill('Ana Pop');
        await form.locator('input[name="email"]').fill('ana@example.com');
        await form.locator('input[name="phone"]').fill('0722 000 000');
        await form.locator('input[name="shipping"][value="m2"]').check();
        await form.locator('input[name="payment"]').first().check();
        for (const box of await form.locator('input[type="checkbox"][required]').all()) await box.check();
        await Promise.all([page.waitForURL(/\/_\/order\//), form.locator('button[type="submit"]').click()]);
        await check(page, 'the order placed');

        // A visitor's account: made and confirmed the first time, signed in after.
        const email = 'ana@example.com';
        if (!visitors++) {
          await page.goto(site('/_/account/signup'));
          await page.locator('input[name="name"]').fill('Ana');
          await page.locator('input[name="email"]').fill(email);
          await page.locator('input[name="password"]').fill('long enough pass');
          await page.locator('input[name="consent"]').check();
          await Promise.all([page.waitForNavigation(), page.locator('main button[type="submit"]').click()]);
          await check(page, 'an account made, waiting for its address');
          let confirm;
          for (let i = 0; i < 480 && !confirm; i++) {
            confirm = mails.find((m) => m.head.includes(`To: ${email}`) && /\/_\/account\/link\?k=/.test(m.text));
            if (!confirm) await new Promise((r) => setTimeout(r, 250));
          }
          assert(!!confirm, 'the confirmation reaches the visitor');
          await page.goto(site(/https?:\/\/\S+\/_\/account\/link\?k=\S+/.exec(confirm.text)[0].replace(/^https?:\/\/[^/]+/, '')));
          await check(page, 'an address confirmed');
          await Promise.all([page.waitForNavigation(), page.locator('main button[type="submit"]').click()]);
        } else {
          await page.goto(site('/_/account'));
          const withPassword = page.locator('form[action^="/_/account/signin"]');
          await withPassword.locator('input[name="email"]').fill(email);
          await withPassword.locator('input[name="current"]').fill('long enough pass');
          await Promise.all([page.waitForNavigation(), withPassword.locator('button[type="submit"]').click()]);
        }
        await check(page, 'My account');
        await page.goto(site('/community/'));
        await check(page, 'the community, signed in');
        await page.context().close();

        // Signing in, with a wrong password.
        const other = await open(as);
        await other.goto(site('/_/account'));
        const withPassword = other.locator('form[action^="/_/account/signin"]');
        await withPassword.locator('input[name="email"]').fill(email);
        await withPassword.locator('input[name="current"]').fill('not the password');
        await Promise.all([other.waitForNavigation(), withPassword.locator('button[type="submit"]').click()]);
        await check(other, 'signing in refused');
        // Asking for a code by e-mail (ADR 0138 d3): the page that asks for it.
        await other.goto(site('/_/account'));
        const withCode = other.locator('form[action^="/_/account/code"]');
        await withCode.locator('input[name="email"]').fill(email);
        await Promise.all([other.waitForNavigation(), withCode.locator('button[type="submit"]').click()]);
        await check(other, 'a code asked for');
        await other.context().close();
      }
      // The site closed to visitors (ADR 0139): the page they get, coming soon and under maintenance, with a countdown and a form around its own part.
      const until = { at: new Date(Date.now() + 3 * 86400_000).toISOString(), zone: 'Europe/Bucharest' };
      await api('PUT', '/api/page?kind=site:closed', {
        page: {
          blocks: [
            { id: 'b_closed_own', type: 'own', content: {} },
            { id: 'b_closed_count', type: 'countdown', content: { title: 'We open in', until, end: 'hide' } },
            { id: 'b_closed_form', type: 'form', content: { form: 'contact' } },
          ],
        },
      });
      await api('POST', '/api/publish?kind=site:closed', {});
      for (const how of ['soon', 'maintenance']) {
        await api('PUT', '/api/closed', { closed: { how, until } });
        // A publication shows within a second.
        await new Promise((r) => setTimeout(r, 1500));
        for (const [scheme, width] of [
          ['light', 1280],
          ['dark', 1280],
          ['light', 320],
          ['dark', 320],
        ]) {
          const page = await open({ style, scheme, width });
          await page.goto(site('/about/'));
          await check(page, `the site closed (${how})`);
          if (width === 320) {
            const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            if (wide > 0) found.set(`reflow on the site closed (${how})`, { rule: 'reflow (1.4.10)', impact: 'serious', help: `the page is ${wide}px wider than the screen`, nodes: [], seen: [page.__as] });
          }
          if (shots && style === STYLES[STYLES.length - 1] && width === 1280 && scheme === 'light') await page.screenshot({ path: join(shots, `closed-${how}.png`) });
          await page.context().close();
        }
      }
      await api('PUT', '/api/closed', { closed: null });
      await new Promise((r) => setTimeout(r, 1500));
      console.log(`ok  ${style}: every page and state checked, light and dark, wide and on a phone`);
    }
    await waitForMail(0);

    // What a machine cannot find (d2), by pressing keys as a visitor does, in the last style checked.
    {
      const as = { style: STYLES[STYLES.length - 1], scheme: 'light', width: 1280 };
      const page = await open(as);
      await page.goto(site('/everything/'));
      await page.keyboard.press('Tab');
      const skip = await page.evaluate(() => {
        const el = document.activeElement;
        const box = el.getBoundingClientRect();
        return { link: el.matches('a.skip-link'), seen: box.top >= 0 && box.bottom <= innerHeight && box.width > 1, href: el.getAttribute('href') };
      });
      assert(skip.link && skip.seen && skip.href === '#main', 'the first Tab reaches "Skip to content", and it is seen once it has the focus');
      await page.keyboard.press('Enter');
      assert(await page.evaluate(() => document.activeElement === document.querySelector('main')), 'and it takes the focus to the page\'s main part');

      // Everything Tab reaches shows where the focus is (2.4.7), in the order it is read.
      await page.goto(site('/everything/'));
      const unseen = [];
      let stops = 0;
      for (let i = 0; i < 120; i++) {
        await page.keyboard.press('Tab');
        const at = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const style = getComputedStyle(el);
          let ring = (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
          // A carousel that has the focus but is not focused itself: one of its dots has it, ringed by the stylesheet.
          if (el.matches('.slides') && !el.matches(':focus-visible')) ring = [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => rule.cssText.includes('::scroll-marker:focus-visible')));
          // A control drawn by its label (the menu's checkbox) shows the focus on the label.
          const label = el.id ? document.querySelector(`label[for="${el.id}"]`) : null;
          const labelRing = label ? getComputedStyle(label).outlineStyle !== 'none' : false;
          return { what: `${el.tagName.toLowerCase()}${el.getAttribute('type') ? `[type=${el.getAttribute('type')}]` : ''}${el.getAttribute('name') ? `[name=${el.getAttribute('name')}]` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`, seen: ring || labelRing, inFooter: !!el.closest('footer') };
        });
        if (!at) break;
        stops += 1;
        if (!at.seen) unseen.push(at.what);
        if (at.inFooter) break;
      }
      assert(stops > 20 && unseen.length === 0, `every one of the ${stops} places Tab reaches shows the focus (${unseen.slice(0, 5).join('; ')})`);

      // A pop-up: opened from the keyboard, the focus moves into it, Escape closes it and gives the focus back.
      await page.locator('.hero [popovertarget="popup-offer"]').focus();
      await page.keyboard.press('Enter');
      await page.locator('#popup-offer:popover-open').waitFor();
      assert(await page.waitForFunction(() => document.querySelector('#popup-offer').contains(document.activeElement), null, { timeout: 3000 }).then(() => true, () => false), 'a pop-up opened from the keyboard takes the focus');
      await page.keyboard.press('Escape');
      assert(await page.waitForFunction(() => !document.querySelector('#popup-offer:popover-open') && document.activeElement?.matches('[popovertarget="popup-offer"]'), null, { timeout: 3000 }).then(() => true, () => false), 'Escape closes it and gives the focus back to its button');

      // A carousel: reached by Tab, moved by the arrow keys, never by itself.
      const slides = page.locator('.gallery.slides');
      await slides.focus();
      const before = await slides.evaluate((el) => el.scrollLeft);
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(400);
      assert((await slides.evaluate((el) => el.scrollLeft)) > before, 'a carousel takes the focus and moves with the arrow keys');
      assert((await slides.getAttribute('aria-label')) === 'Our work, one by one', 'and is named by its title');

      // A long list of documents (ADR 0169 d9): a page at a time, searched and turned from the keyboard.
      const list = page.locator('[data-documents]');
      const visible = () => list.locator('li:not([hidden])').count();
      assert((await visible()) === 25, 'a long list of documents shows 25 at a time');
      await list.locator('[data-documents-next]').focus();
      await page.keyboard.press('Enter');
      assert((await visible()) === 2 && (await list.locator('[data-documents-shown]').innerText()).startsWith('26'), 'Next shows the rest, and says which');
      await list.locator('[data-documents-search]').focus();
      await page.keyboard.type('form 1');
      const kept = await visible();
      assert(kept === 11 && (await list.locator('[data-documents-pages]').isHidden()), `a search by title keeps what matches, on one page (${kept})`);
      await page.keyboard.type('x');
      assert((await list.locator('[data-documents-none]').isVisible()) && (await visible()) === 0, 'and says when nothing does');
      await page.context().close();
    }

    // The menu on a phone, opened and closed from the keyboard.
    {
      const page = await open({ style: STYLES[STYLES.length - 1], scheme: 'light', width: 320 });
      await page.goto(site('/'));
      await page.locator('#site-menu').focus();
      await page.keyboard.press('Space');
      assert(await page.locator('.site-nav nav a').first().isVisible(), 'on a phone, Space on the menu button opens the menu');
      await page.keyboard.press('Tab');
      assert(await page.evaluate(() => !!document.activeElement?.closest('.site-nav')), 'and the next Tab is in it');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Space');
      assert(!(await page.locator('.site-nav nav a').first().isVisible()), 'Shift+Tab and Space close it again');
      await page.context().close();
    }

    // Less motion asked for: nothing moves, on a page with every block.
    {
      const page = await open({ style: STYLES[STYLES.length - 1], scheme: 'light', width: 1280 });
      await page.goto(site('/everything/'));
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
      await page.waitForTimeout(300);
      // The header filling in with its colour over a hero (uh-fill) is a colour, not a motion: it stays, so the header can be read.
      const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.animationName !== 'uh-fill').map((a) => `${a.animationName ?? a.constructor.name} on ${a.effect?.target?.className ?? ''}`));
      assert(moving.length === 0, `for a visitor who asked for less motion, nothing on the page moves (${moving.slice(0, 5).join('; ')})`);
      await page.context().close();
    }

    // Each ready-made site (ADR 0123), published whole, in its own style and colours: the pages a beginner starts from.
    for (const [n, id] of ['restaurant', 'clinic', 'office', 'shop', 'salon', 'portfolio'].entries()) {
      const readyDb = join(dir, `ready-${id}.db`);
      cli('init', readyDb, `--start=${id}`);
      const paths = JSON.parse(execFileSync('bun', ['e2e/fixtures/ready-site.ts', readyDb], { cwd: root, encoding: 'utf8' }));
      const readyServer = spawn('bun', ['src/site/cli.ts', 'edit', readyDb, String(READY_PORT + n)], { cwd: root });
      const readyUrl = await new Promise((resolve, reject) => {
        let out = '';
        readyServer.stdout.on('data', (chunk) => {
          out += chunk;
          const at = out.match(/http:\/\/127\.0\.0\.1:\d+\/admin\/#token=\w+/);
          if (at) resolve(at[0]);
        });
        readyServer.stderr.on('data', (chunk) => process.stderr.write(chunk));
        readyServer.on('exit', () => reject(new Error(`the editor of the ready-made site ${id} stopped`)));
      });
      try {
        for (const [scheme, width] of [
          ['light', 1280],
          ['dark', 1280],
          ['light', 320],
          ['dark', 320],
        ]) {
          const page = await open({ style: `ready-made site ${id}`, scheme, width });
          for (const path of paths) {
            const response = await page.goto(new URL(path, readyUrl).href);
            if (response.status() !== 200) found.set(`missing ${id} ${path}`, { rule: 'page not served', impact: 'serious', help: `${path} answered ${response.status()}`, nodes: [], seen: [page.__as] });
            await check(page, `${id} ${path}`);
            if (width === 320) {
              const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
              if (wide > 0) found.set(`reflow on ${id} ${path}`, { rule: 'reflow (1.4.10)', impact: 'serious', help: `the page is ${wide}px wider than the screen`, nodes: [], seen: [page.__as] });
            }
          }
          await page.context().close();
        }
        console.log(`ok  the ready-made site ${id} read: ${paths.length} pages, light and dark, wide and 320 pixels`);
      } finally {
        readyServer.kill();
      }
    }

    // The admin (d6), held to the same rules since beta 1: every screen its menu reaches, the first item of a list
    // opened, and the editor with each of the first blocks chosen, light and wide, then dark on a phone. Any finding fails.
    const screens = new Set();
    for (const [scheme, width] of [
      ['light', 1440],
      ['dark', 390],
    ]) {
      const page = await browser.newPage({ bypassCSP: true, reducedMotion: 'reduce', colorScheme: scheme, viewport: { width, height: 900 } });
      page.on('pageerror', (error) => errors.push(`admin ${scheme}: ${error.message}`));
      page.__as = `the admin, ${scheme}, ${width}px`;
      const adminCheck = async (what) => {
        await page.evaluate(AXE);
        // The canvas is the site, checked above; the admin around it is checked here.
        const result = await page.evaluate((tags) => window.axe.run({ exclude: [['iframe']] }, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] }), WCAG);
        for (const v of result.violations) {
          const key = `${v.id} on admin ${what}`;
          const seen = found.get(key) ?? { rule: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')}: ${n.html.slice(0, 160)}`), seen: [] };
          seen.seen.push(page.__as);
          found.set(key, seen);
        }
        screens.add(what);
      };
      const home = async () => {
        await page.goto('about:blank');
        await page.goto(url);
        await page.locator('[data-nav="pages"]').first().waitFor();
      };
      await home();
      const navs = await page.locator('nav [data-nav]').evaluateAll((items) => [...new Set(items.map((b) => b.dataset.nav))]);
      for (const nav of navs) {
        // Some screens (the style, the header) leave the menu for the builder, so each starts from the admin's door.
        await home();
        const button = page.locator(`[data-nav="${nav}"]`).first();
        if (!(await button.isVisible())) continue;
        await button.click();
        await page.waitForTimeout(400);
        // "Ready to publish" reads the whole site first: what it lists is checked, not the empty screen.
        if (nav === 'check') await page.locator('[data-check-summary]').waitFor();
        await adminCheck(nav);
        for (const item of ['[data-order-open]', '[data-media-open]', '[data-list] [data-open]']) {
          const first = page.locator(item).first();
          if (!(await first.isVisible())) continue;
          await first.click();
          await page.waitForTimeout(400);
          await adminCheck(`${nav}, its first item open`);
          break;
        }
      }
      // The editor on the page with every block, then each of its first blocks chosen in the tree: the inspector changes with the block.
      await home();
      await page.locator('[data-nav="pages"]').first().click();
      await page.locator('button[data-open="everything"]').click();
      await page.locator('.builder:not([hidden])').waitFor();
      await page.frameLocator('.canvas > iframe').locator('main section.b').first().waitFor({ state: 'attached' });
      await adminCheck('editor');
      const tree = page.locator('[data-left-tab="tree"]');
      if (await tree.isVisible()) {
        await tree.click();
        const blocks = page.locator('[data-tree-block]');
        await blocks.first().waitFor();
        const count = Math.min(await blocks.count(), 8);
        for (let i = 0; i < count; i++) {
          await blocks.nth(i).click();
          await page.frameLocator('.canvas > iframe').locator('.cms-selected').first().waitFor({ state: 'attached' });
          await page.waitForTimeout(200);
          await adminCheck(`editor, block ${i + 1} chosen`);
        }
      }
      await page.close();
    }
    assert(['pages', 'check', 'media', 'settings', 'products', 'orders', 'style', 'editor', 'editor, block 8 chosen'].every((s) => screens.has(s)), `the admin's screens are read, light and dark (${screens.size}: ${[...screens].join(', ')})`);
    // The site check's Accessibility part (d4) and the statement it offers (d5), from the owner's side.
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(url);
      await page.locator('[data-nav="check"]').first().click();
      await page.locator('[data-check-group="access"]').waitFor();
      const problems = await page.locator('[data-check-group="access"] [data-finding]').evaluateAll((items) => items.map((li) => `${li.dataset.finding}: ${li.innerHTML}`));
      assert(['skipped', 'vague', 'contrast'].every((p) => problems.some((line) => line.startsWith(`${p}:`) && line.includes('/owner-mistakes/'))), `the site check lists a level skipped, a link that says only "here" and a block's pale colours (${problems.join(' | ')})`);
      await page.locator('[data-check-statement-make]').click();
      await page.locator('iframe').waitFor();
      const saved = await api('GET', '/api/state');
      assert((saved.pages ?? []).some((p) => p.slug === 'accessibility'), 'Start an accessibility statement makes the page, as a draft, and opens it');
      await page.close();
    }

    const list = [...found.values()];
    for (const f of list) console.log(`\n${f.rule} (${f.impact}): ${f.help}\n  on ${[...found].find(([, v]) => v === f)[0].split(' on ')[1]}, ${f.seen.length}x (${[...new Set(f.seen)].slice(0, 4).join('; ')})\n  ${f.nodes.join('\n  ')}`);
    assert(list.length === 0, `no page or state breaks a rule of WCAG 2.1 A or AA (${list.length} found)`);
    assert(errors.length === 0, `no script error (${errors.slice(0, 3).join('; ')})`);
  } finally {
    await browser.close();
    server.kill();
    smtp.close();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * ADR 0149, in a real browser: files dropped onto the page, the site's own
 * addresses offered for a link, an entry's title typed on the page, the
 * style's own Undo, a ready-made style seen on the page before choosing it,
 * and a menu item dragged. Each step is checked by what the server keeps.
 *
 *   node e2e/editor-beta.cjs [folder for screenshots]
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

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-beta-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  execFileSync('bun', ['e2e/fixtures/blog.ts', db], { cwd: root, encoding: 'utf8' });

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, '4412'], { cwd: root });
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

  const browser = await coverage.launch(chromium, 'editor-beta');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    const canvas = page.frameLocator('iframe');
    const frame = () => page.frames().find((f) => f.url().endsWith('/preview'));
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();
    const api = (path) => page.evaluate(async ([p, t]) => (await fetch(p, { headers: { 'x-uhlaka-token': t } })).json(), [path, token]);

    await page.locator('[data-list="page"] [data-open=""]').waitFor();
    await page.locator('[data-open=""]').click();
    await canvas.locator('h1').first().waitFor();
    const stored = async () => {
      await saved();
      return (await api('/api/page?slug=')).page.blocks;
    };
    const before = (await stored()).length;

    // d1. Two pictures and a PDF dropped at the end of the page: a gallery and a list of files.
    await frame().evaluate(async () => {
      const picture = async (colour) => {
        const c = document.createElement('canvas');
        c.width = 300;
        c.height = 200;
        const g = c.getContext('2d');
        g.fillStyle = colour;
        g.fillRect(0, 0, 300, 200);
        return new File([await new Promise((done) => c.toBlob(done, 'image/png'))], `${colour}-wall.png`, { type: 'image/png' });
      };
      const pdf = new File(['%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'], 'price-list.pdf', { type: 'application/pdf' });
      const data = new DataTransfer();
      for (const file of [await picture('red'), await picture('teal'), pdf]) data.items.add(file);
      const last = [...document.querySelectorAll('#cms-root [data-b]')].filter((b) => !b.parentElement.closest('[data-b]')).pop();
      const box = last.getBoundingClientRect();
      const at = { clientX: box.left + box.width / 2, clientY: box.bottom - 2, bubbles: true, cancelable: true, dataTransfer: data };
      last.dispatchEvent(new DragEvent('dragover', at));
      last.dispatchEvent(new DragEvent('drop', at));
    });
    await page.waitForFunction(() => /added to the page/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 20000 });
    let blocks = await stored();
    const gallery = blocks.find((b) => b.type === 'gallery');
    const files = blocks.find((b) => b.type === 'files');
    assert(blocks.length === before + 2, `the drop added two blocks (${before} → ${blocks.length})`);
    assert(gallery?.content.images.length === 2 && gallery.content.images.every((i) => /^\/media\/[a-f0-9]{32}\.png$/.test(i.image.src)), 'two pictures dropped became one gallery, uploaded to the library');
    assert(gallery.content.images[0].image.alt.length > 0, 'each picture is offered words from its file name');
    assert(/^\/media\/documents\/price-list\.pdf$/.test(files?.content.items[0]?.file.src) && files.content.items[0].file.label === 'price-list', 'the PDF became a list of files, named after it');

    // d1. A picture dropped onto a picture block takes its place there.
    await page.locator('[data-add="image"]').click();
    await saved();
    await frame().evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = c.height = 120;
      c.getContext('2d').fillRect(0, 0, 120, 120);
      const data = new DataTransfer();
      data.items.add(new File([await new Promise((done) => c.toBlob(done, 'image/png'))], 'logo-black.png', { type: 'image/png' }));
      const block = document.querySelector('#cms-root [data-type="image"]');
      block.scrollIntoView({ block: 'center' });
      const box = block.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.top + box.height / 2, bubbles: true, cancelable: true, dataTransfer: data };
      block.dispatchEvent(new DragEvent('dragover', at));
      block.dispatchEvent(new DragEvent('drop', at));
    });
    await page.waitForFunction(() => /1 file\(s\) added/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 20000 });
    blocks = await stored();
    const images = blocks.filter((b) => b.type === 'image');
    assert(images.length === 1 && /^\/media\/[a-f0-9]{32}\.png$/.test(images[0].content.image?.src ?? '') && blocks.length === before + 3, 'dropped onto a picture block, the picture fills it and no block is added');
    if (shots) await page.screenshot({ path: join(shots, 'dropped.png') });

    // ADR 0154 d5. A picture dropped onto the gallery is added to it, a PDF onto the list of files to that list.
    for (const [type, name, kind] of [['gallery', 'blue-wall.png', 'image/png'], ['files', 'menu.pdf', 'application/pdf']]) {
      await frame().evaluate(async ([type, name, kind]) => {
        let file;
        if (kind === 'image/png') {
          const c = document.createElement('canvas');
          c.width = c.height = 80;
          c.getContext('2d').fillRect(0, 0, 80, 80);
          file = new File([await new Promise((done) => c.toBlob(done, 'image/png'))], name, { type: kind });
        } else file = new File(['%PDF-1.4\n% a menu\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'], name, { type: kind });
        const data = new DataTransfer();
        data.items.add(file);
        const block = document.querySelector(`#cms-root [data-type="${type}"]`);
        block.scrollIntoView({ block: 'center' });
        const box = block.getBoundingClientRect();
        const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, cancelable: true, dataTransfer: data };
        block.dispatchEvent(new DragEvent('dragover', at));
        block.dispatchEvent(new DragEvent('drop', at));
      }, [type, name, kind]);
      const count = (b) => (type === 'gallery' ? b.content.images.length : b.content.items.length);
      for (let i = 0; i < 100 && count((await stored()).find((b) => b.type === type)) < 2 + (type === 'gallery' ? 1 : 0); i++) await page.waitForTimeout(200);
    }
    blocks = await stored();
    assert(blocks.length === before + 3, 'dropped onto a gallery or a list of files, no block is added');
    assert(blocks.find((b) => b.type === 'gallery').content.images.length === 3, 'the picture went into the gallery, after its two');
    const listed = blocks.find((b) => b.type === 'files').content.items.map((i) => i.file.label).join(',');
    assert(listed === 'price-list,menu', `the PDF went into the list of files, after the first (${listed})`);

    // ADR 0154 d7. A video the site keeps gives its own poster: a moment of it drawn and kept in the library.
    await frame().evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 90;
      const g = c.getContext('2d');
      const recorder = new MediaRecorder(c.captureStream(10), { mimeType: 'video/webm' });
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      const done = new Promise((r) => (recorder.onstop = r));
      recorder.start();
      for (let i = 0; i < 12; i++) {
        g.fillStyle = i < 6 ? 'navy' : 'orange';
        g.fillRect(0, 0, 160, 90);
        await new Promise((r) => setTimeout(r, 100));
      }
      recorder.stop();
      await done;
      const data = new DataTransfer();
      data.items.add(new File(parts, 'workshop.webm', { type: 'video/webm' }));
      const last = [...document.querySelectorAll('#cms-root [data-b]')].filter((b) => !b.parentElement.closest('[data-b]')).pop();
      last.scrollIntoView({ block: 'center' });
      const box = last.getBoundingClientRect();
      const at = { clientX: box.left + box.width / 2, clientY: box.bottom - 2, bubbles: true, cancelable: true, dataTransfer: data };
      last.dispatchEvent(new DragEvent('dragover', at));
      last.dispatchEvent(new DragEvent('drop', at));
    });
    for (let i = 0; i < 100 && !(await stored()).some((b) => b.type === 'video'); i++) await page.waitForTimeout(200);
    await page.locator('[data-poster-from] summary').click();
    await page.waitForFunction(() => (document.querySelector('[data-poster-video]')?.readyState ?? 0) >= 2, null, { timeout: 20000 });
    await page.locator('[data-poster-keep]').click();
    let poster = '';
    for (let i = 0; i < 100 && !poster; i++) {
      poster = (await stored()).find((b) => b.type === 'video')?.content.poster?.src ?? '';
      if (!poster) await page.waitForTimeout(200);
    }
    assert(/^\/media\/[a-f0-9]{32}\.(jpg|jpeg|webp|avif)$/.test(poster), `a moment of the video became its poster, kept in the library (${poster})`);

    // d3. The formatting bar's link offers the site's pages and posts by name.
    const links = await frame().evaluate(() => [...document.querySelectorAll('#cms-links option')].map((o) => [o.value, o.label]));
    assert(links.some(([href, label]) => href === '/blog/a-table-for-twelve/' && /A table for twelve/.test(label)), `a post is offered by its title (${links.length} places)`);
    assert(links.some(([href, label]) => href === '/' && /^Page:/.test(label)), 'and the pages');
    assert(await page.locator('#popup-links option[value="/blog/"]').count() === 1, "and the admin's address fields offer the same, a type's list among them");

    // d7. Undo for the style: a ready-made style chosen, then undone.
    await page.locator('[data-design-mode]').click();
    const styleNow = async () => (await api('/api/state')).siteStyle.name;
    const first = await styleNow();
    const other = ['Plain', 'Blueprint', 'Studio'].find((n) => n !== first);
    const third = ['Plain', 'Blueprint', 'Studio'].find((n) => n !== first && n !== other);

    // d8. Seen on the page before it is chosen.
    await page.locator(`[data-style-try="${third}"]`).click();
    await page.waitForFunction((name) => document.querySelector('iframe').contentDocument.getElementById('cms-style').href.includes(`try=${name}`), third);
    await page.locator('[data-style-trying]').waitFor();
    assert((await styleNow()) === first, `${third} is shown on the page, and nothing is saved`);
    if (shots) await page.screenshot({ path: join(shots, 'style-trying.png') });
    await page.locator('[data-style-try-back]').click();
    await page.waitForFunction(() => !document.querySelector('iframe').contentDocument.getElementById('cms-style').href.includes('try='));
    assert(true, 'Back to my style shows the site\'s own again');

    await page.locator(`.card[data-style="${other}"]`).click();
    const replace = page.locator('[data-style-replace]');
    if (await replace.isVisible().catch(() => false)) await replace.click();
    await page.waitForFunction(async ([name, t]) => (await (await fetch('/api/state', { headers: { 'x-uhlaka-token': t } })).json()).siteStyle.name === name, [other, token]);
    assert(await page.locator('[data-undo-style]').isEnabled(), `${other} chosen, and the bar's Undo is the style's while Design is open`);
    await page.locator('[data-undo-style]').click();
    await page.waitForFunction(async ([name, t]) => (await (await fetch('/api/state', { headers: { 'x-uhlaka-token': t } })).json()).siteStyle.name === name, [first, token]);
    assert(true, `Undo brings ${first} back`);
    await page.locator('[data-redo-style]').click();
    await page.waitForFunction(async ([name, t]) => (await (await fetch('/api/state', { headers: { 'x-uhlaka-token': t } })).json()).siteStyle.name === name, [other, token]);
    assert(true, 'and Redo takes it again');

    // d3. A menu item dragged to the end of the menu.
    await page.locator('[data-nav="header"]').click().catch(async () => {
      await canvas.locator('[data-site="header"]').first().click();
    });
    await page.locator('[data-menu-customise]').click();
    const labels = () => page.locator('[data-menu-level="1"] > li > .row [data-menu-label]').evaluateAll((all) => all.map((i) => i.value || i.placeholder));
    const order = await labels();
    assert(order.length >= 3, `the menu has items to drag (${order.join(', ')})`);
    // The drag as the browser sends it: started on the first item's handle, over and onto the last item's lower half.
    await page.evaluate(() => {
      const all = [...document.querySelectorAll('[data-menu-level="1"] > li')];
      const target = all[all.length - 1];
      const box = target.getBoundingClientRect();
      const data = new DataTransfer();
      const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 30, clientY: box.bottom - 6 };
      all[0].querySelector('[data-menu-grip]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
      target.dispatchEvent(new DragEvent('dragover', at));
      target.dispatchEvent(new DragEvent('drop', at));
      all[0].querySelector('[data-menu-grip]').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }));
    });
    await page.waitForTimeout(200);
    const after = await labels();
    assert(after[after.length - 1] === order[0] && after[0] === order[1], `dragged to the end (${after.join(', ')})`);
    const kept = async () => {
      await saved();
      const menu = (await api('/api/state')).site.menu;
      return Array.isArray(menu) ? menu.map((n) => JSON.stringify(n.target)) : [];
    };
    for (let i = 0; i < 40; i++) {
      const menu = await kept();
      if (menu.length === order.length && menu[0] !== menu[menu.length - 1] && menu.length) break;
      await page.waitForTimeout(100);
    }
    const menu = await kept();
    assert(menu.length === order.length && /Home|"slug":""/.test(menu[menu.length - 1]), `the menu is kept as arranged (${menu.join(' ')})`);
    await page.locator('[data-design-mode]').click();

    // d5. An entry's title typed on the page.
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="posts"]').click();
    await page.locator('[data-open="a-table-for-twelve"]').click();
    const title = canvas.locator('h1[data-edit-title]');
    await title.waitFor();
    await title.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('A table for fourteen');
    await page.keyboard.press('Enter');
    // The title is kept with the entry's next save, a moment after the typing stops.
    let post = { title: '' };
    for (let i = 0; i < 50; i++) {
      await saved();
      post = (await api('/api/page?kind=posts&slug=a-table-for-twelve')).page;
      if (post.title === 'A table for fourteen') break;
      await page.waitForTimeout(100);
    }
    assert(post.title === 'A table for fourteen', `the title typed on the page is the entry's (${post.title})`);
    assert((await title.textContent()) === 'A table for fourteen', 'Enter adds no line to it');

    assert(errors.length === 0, `no script errors (${errors.join(' | ')})`);
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe editor pieces of ADR 0149 work end to end.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

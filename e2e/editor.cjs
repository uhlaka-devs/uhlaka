/**
 * The editor, driven in a real browser from the first click to the exported
 * file: add a block, type on the page, style it with a token and with a free
 * value, change the style, build on it in the style builder, format text,
 * upload an image, drag blocks, publish, export. Each step is checked by what it
 * left behind (the stored document, the exported HTML), not by what the
 * screen said.
 *
 *   node e2e/editor.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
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
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  withBlog(db);

  const server = spawn('bun', ['src/site/cli.ts', 'edit', db, '4398'], { cwd: root });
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

  const browser = await coverage.launch(chromium, 'editor');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: 'dark' });
    // A dark computer: Studio, which follows the visitor (ADR 0074), is drawn in its own dark colours.
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(url);
    const canvas = page.frameLocator('iframe');
    // The admin opens on the list of pages; choosing one opens the builder.
    await page.locator('[data-list="page"] [data-open=""]').waitFor();
    assert((await page.locator('[data-list="page"] tbody tr').count()) >= 2, 'the admin opens on the list of pages');
    assert(!(await page.locator('iframe').isVisible()), 'the builder is not shown until a page is chosen');
    await page.locator('[data-open=""]').click();
    await canvas.locator('h1').waitFor();
    assert((await canvas.locator('h1').innerText()).includes('Solid wood'), 'the canvas shows the real home page');
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();

    // Type directly on the page.
    await canvas.locator('h1').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Furniture that lasts <b>longer</b>');
    await saved();
    if (shots) await page.screenshot({ path: join(shots, 'editor-typing.png') });

    // Add a block after the selected one and write in it.
    await page.locator('[data-add="text"]').click();
    const prose = canvas.locator('.b-text .prose');
    await prose.waitFor();
    await prose.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Every piece is drawn first.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Then it is built.');
    await saved();
    assert((await canvas.locator('section.b').nth(1).getAttribute('class')).includes('b-text'), 'the new block sits right after the selected one');

    // Move it down, then style it: one token, one free value, one refused value.
    await canvas.locator('.cms-bar button[data-action="down"]').click();
    await canvas.locator('section.b').nth(2).locator('.prose').waitFor();
    await page.getByRole('tab', { name: 'Style' }).click();
    await page.locator('select[data-style="background"]').selectOption('token:surface');
    await page.locator('select[data-style="paddingBlock"]').selectOption('$custom');
    await page.locator('input[data-custom="paddingBlock"]').fill('7rem');
    await page.locator('select[data-style="color"]').selectOption('$custom');
    await page.locator('input[data-custom="color"]').fill('red;}body{display:none');
    assert(await page.getByText('Not a valid value').isVisible(), 'a value that is not a colour is refused where it is typed');
    await saved();
    await page.waitForTimeout(400);
    if (shots) await page.screenshot({ path: join(shots, 'editor-plain.png') });

    // The same page, as a phone and a tablet show it.
    const frameWidth = () => page.locator('iframe').evaluate((f) => f.getBoundingClientRect().width);
    const wideFrame = await frameWidth();
    await page.locator('[data-device="phone"]').click();
    await page.waitForFunction(() => document.querySelector('iframe').getBoundingClientRect().width <= 390);
    assert((await page.locator('[data-device="phone"]').getAttribute('aria-pressed')) === 'true', 'the phone is shown as chosen');
    assert(await canvas.locator('.menu-button').isVisible(), 'as on a phone, the menu folds behind its button');
    if (shots) await page.screenshot({ path: join(shots, 'editor-phone.png') });
    await page.locator('[data-device="tablet"]').click();
    await page.waitForFunction(() => Math.abs(document.querySelector('iframe').getBoundingClientRect().width - 820) < 2);
    await page.locator('[data-device="wide"]').click();
    await page.waitForFunction((w) => Math.abs(document.querySelector("iframe").getBoundingClientRect().width - w) < 2, wideFrame);
    assert(true, 'the canvas shows the page as on a phone, a tablet, and a wide screen');

    // Change the style (ADR 0082 d4): a ready-made one over one not changed needs no question.
    await page.locator('[data-design-mode]').click();
    await page.locator('[data-style="Studio"]').click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.body).backgroundColor === 'rgb(18, 17, 15)');
    assert(true, 'changing the style repaints the canvas');
    const padding = await canvas.locator('section.b-text').evaluate((el) => getComputedStyle(el).paddingTop);
    assert(padding === '112px', `the free value stayed through the style change (${padding})`);
    const background = await canvas.locator('section.b-text').evaluate((el) => getComputedStyle(el).backgroundColor);
    assert(background === 'rgb(29, 27, 24)', `the token followed the new style (${background})`);
    if (shots) await page.screenshot({ path: join(shots, 'editor-studio.png') });

    // The style: change a colour and see it on the page at once.
    const primary = page.locator('input[data-token="color.primary"]');
    await primary.fill('#ff0066');
    const buttonColour = () => canvas.locator('a.button').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('a.button')).backgroundColor === 'rgb(255, 0, 102)');
    assert(true, 'a colour changed in the style builder repaints the page');
    // The style now has changes: another ready-made one asks first (ADR 0082 d4).
    await page.locator('[data-style="Studio"] small', { hasText: 'changed by you' }).waitFor();
    await page.locator('[data-style="Blueprint"]').click();
    await page.locator('[data-style-ask]').waitFor();
    const [kept] = await Promise.all([page.waitForEvent('download'), page.locator('[data-style-keep]').click()]);
    assert(JSON.parse(readFileSync(await kept.path(), 'utf8')).tokens.color.primary === '#ff0066', 'before another style replaces it, the changed one can be kept as a file');
    await page.locator('[data-style-cancel]').click();
    await page.locator('[data-style-ask]').waitFor({ state: 'detached' });
    assert((await buttonColour()) === 'rgb(255, 0, 102)', 'cancelling keeps the changed style');
    if (shots) await page.screenshot({ path: join(shots, 'style-colours.png') });
    await primary.fill('red;}body{display:none');
    await page.waitForTimeout(600);
    assert((await buttonColour()) === 'rgb(255, 0, 102)', 'a style value that is not a colour is not applied; the style keeps what it had');
    await primary.fill('#ff0066');

    // A token of the author's own, used as a block type's default.
    await page.locator('[data-new-token-name="color"]').fill('brand');
    await page.locator('[data-new-token-value="color"]').fill('#00aa88');
    await page.locator('[data-add-token="color"]').click();
    await page.locator('[data-site-style-more] > summary').click();
    await page.locator('summary', { hasText: /^Blocks$/ }).click();
    await page.locator('select[data-site-style-block]').selectOption('services');
    await page.locator('[data-site-style-style="default"] select[data-style="background"]').selectOption('token:brand');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.b-services')).backgroundColor === 'rgb(0, 170, 136)');
    assert(true, 'a new token can style every block of a type');
    await page.getByRole('button', { name: 'Remove brand' }).click();
    await page.getByRole('alert').waitFor();
    assert(await page.locator('input[data-token="color.brand"]').isVisible(), 'a token still in use cannot be removed, and the builder says why');
    await page.locator('[data-new-variant]').fill('quiet');
    await page.getByRole('button', { name: 'Add variant' }).click();
    await page.locator('[data-site-style-style="quiet"]').waitFor();

    // The header and footer are laid out by the style: the same markup, another stylesheet.
    const headerHtml = () => canvas.locator('.site-header').evaluate((el) => el.innerHTML);
    const before = await headerHtml();
    await page.locator('[data-design-part="header"]').click();
    await page.locator('[data-layout="header"] label', { hasText: 'Centred' }).click();
    await page.locator('[data-header-more] > summary').click();
    await page.getByText('Colours and spacing of the header', { exact: true }).click();
    await page.locator('[data-layout-style="header"] select[data-style="background"]').selectOption('token:brand');
    await page.waitForFunction(() => {
      const header = document.querySelector('iframe').contentDocument.querySelector('.site-header');
      return getComputedStyle(header.querySelector('.site-in')).flexDirection === 'column' && getComputedStyle(header).backgroundColor === 'rgb(0, 170, 136)';
    });
    assert((await headerHtml()) === before, 'the style rearranges and recolours the header without changing its markup');
    if (shots) await page.screenshot({ path: join(shots, 'style-header.png') });

    // Text and buttons (ADR 0085 d5): names from closed lists, drawn by the style's stylesheet.
    await page.locator('[data-design-part="text"]').click();
    await page.locator('[data-text="heading.weight"]').selectOption('black');
    await page.locator('[data-text="heading.case"]').check();
    await page.locator('[data-button="outline"]').check({ force: true });
    await page.locator('[data-text-more] > summary').click();
    await page.locator('[data-button-hover]').selectOption('text');
    await page.locator('[data-field-look]').selectOption('underline');
    await page.locator('[data-text-phone]').selectOption('smaller');
    await page.locator('[data-text="menu.spacing"]').selectOption('wide');
    await page.waitForFunction(() => {
      const doc = document.querySelector('iframe').contentDocument;
      const h1 = getComputedStyle(doc.querySelector('h1'));
      const button = doc.querySelector('.button:not(.quiet)');
      return h1.fontWeight === '800' && h1.textTransform === 'uppercase' && (!button || getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)');
    });
    assert(true, 'headings in black capitals and outlined buttons, from the Text and buttons panel');
    if (shots) await page.screenshot({ path: join(shots, 'style-text.png') });
    await page.locator('[data-text="heading.weight"]').selectOption('normal');
    await page.locator('[data-text="heading.case"]').uncheck();
    await page.locator('[data-button="filled"]').check({ force: true });
    await page.locator('[data-button-hover]').selectOption('');
    await page.locator('[data-field-look]').selectOption('boxed');
    await page.locator('[data-text-phone]').selectOption('same');
    await page.locator('[data-text="menu.spacing"]').selectOption('normal');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('h1')).textTransform === 'none');
    assert(true, 'and back as it was, each name of before kept as an absence');

    // The style reaches the canvas as its stylesheet, asked again whenever the style changes.
    const canvasCss = () => page.evaluate(async () => { const link = document.querySelector('iframe').contentDocument.querySelector('link[href^="/admin/site.css"]'); return link ? (await fetch(link.href)).text() : ''; });
    const cssHas = async (test) => { for (let i = 0; i < 60; i++) { if (test(await canvasCss())) return true; await page.waitForTimeout(250); } return false; };

    // Templates (ADR 0088): the list and the entry of each content type, in Design, kept with the type and drawn by the
    // base stylesheet from the list's and the entry's own attributes, so the site shows them at once.
    const siteHas = async (path, test) => { for (let i = 0; i < 60; i++) { if (test(await page.evaluate(async (p) => (await fetch(p)).text(), path))) return true; await page.waitForTimeout(250); } return false; };
    await page.locator('[data-design-part="templates"]').click();
    assert((await page.locator('[data-template-type] option').allInnerTexts()).join() === 'Blog', 'one template for each content type the site has');
    await page.locator('[data-list="cards"]').check({ force: true });
    await page.locator('[data-card-part="meta"]').uncheck();
    await page.locator('[data-list-short]').check();
    await page.locator('[data-list-more]').check();
    await page.locator('[data-site-section="notFound"]').selectOption('');
    assert(await siteHas('/blog/', (html) => html.includes('class="b blog" data-look="cards" data-hide="meta" data-excerpt="short" data-more=""')), 'cards, no date, a shorter excerpt and "Read more", from the template of the blog');
    await page.locator('[data-template-tab="entry"]').click();
    await page.locator('[data-entry-cover]').selectOption('behind');
    assert(await siteHas('/blog/a-table-for-twelve/', (html) => html.includes('<article class="post" data-cover="behind">')), 'and the picture behind the title of each post');
    // What each entry shows besides its words (ADR 0085 d7): the type's choice, the author's box on as before.
    await page.locator('[data-type-extra="readingTime"]').check();
    await page.locator('[data-type-extra="author"]').uncheck();
    assert(await siteHas('/blog/a-table-for-twelve/', (html) => html.includes('class="post-reading"') && !html.includes('post-bio')), 'a template chooses what its entries show: the reading time on, the author off');
    await page.locator('[data-type-extra="readingTime"]').uncheck();
    await page.locator('[data-type-extra="author"]').check();
    await page.locator('[data-entry-cover]').selectOption('below');
    await page.locator('[data-template-tab="list"]').click();
    await page.locator('[data-list="stack"]').check({ force: true });
    await page.locator('[data-card-part="meta"]').check();
    await page.locator('[data-list-short]').uncheck();
    await page.locator('[data-list-more]').uncheck();
    assert(await siteHas('/blog/', (html) => html.includes('<section class="b blog">')), 'and back as it was');

    // The page around the blocks (ADR 0085 d8): in a box, a colour around it, motion and a sidebar that stays, all the style's.
    await page.locator('[data-design-part="style"]').click();
    await page.locator('[data-page-boxed]').check();
    await page.locator('[data-page-around]').selectOption('primary');
    await page.locator('[data-page-more] > summary').click();
    await page.locator('[data-motion-appear]').selectOption('rise');
    await page.locator('[data-motion-hover]').selectOption('lift');
    await page.locator('[data-page-sticky-side]').check();
    await cssHas((css) => css.includes('html{background-color:var(--t-color-primary)}') && css.includes('animation-name:uh-rise') && css.includes('.layout-aside{position:sticky'));
    const pageCss = await canvasCss();
    assert(pageCss.includes('html{background-color:var(--t-color-primary)}') && pageCss.includes(':not([data-appear]){animation-name:uh-rise') && pageCss.includes('.layout-aside{position:sticky'), 'the page in a box, with a colour around it, motion and a sidebar that stays, from the style');
    // Nothing moves in the editor, so every block can be chosen.
    assert((await page.frameLocator('iframe').locator('main>.b').nth(1).evaluate((e) => getComputedStyle(e).animationName)) === 'none', 'and in the editor no block appears as it scrolls');
    // The picture around the box is the site's; without a picture chosen, a description alone keeps none.
    await page.locator('[data-page-look] [data-image-alt]').fill('A wall');
    assert((await page.frameLocator('iframe').locator('.site-backdrop').count()) === 0, 'no picture around the box until one is chosen');
    await page.locator('[data-motion-appear]').selectOption('none');
    await page.locator('[data-motion-hover]').selectOption('none');
    await page.locator('[data-page-sticky-side]').uncheck();
    await page.locator('[data-page-around]').selectOption('');
    await page.locator('[data-page-boxed]').uncheck();
    assert(await cssHas((css) => !css.includes('html{background-color') && !css.includes(':not([data-appear]){animation-name') && !css.includes('.layout-aside{position:sticky')), 'and back as it was');
    await page.locator('[data-design-part="text"]').click();

    // Typefaces (ADR 0085 d6): Uhlaka's own, a Google family the site keeps, one the owner bought; each served by the site.
    const headingFace = await page.locator('[data-font="heading"]').inputValue();
    const bodyFace = await page.locator('[data-font="body"]').inputValue();
    await page.locator('[data-font="heading"]').selectOption('garamond');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('h1')).fontFamily.startsWith('"EB Garamond"'));
    assert((await page.locator('[data-font-sample="heading"]').evaluate((e) => getComputedStyle(e).fontFamily)).startsWith('"EB Garamond"'), 'headings in EB Garamond, on the canvas and in the sample');
    await page.locator('[data-fonts-add] > summary').click();
    await page.locator('[data-google-search]').fill('lora');
    await page.locator('[data-google-add="Lora"]').waitFor();
    // Google is not asked from here: what the server does with it, the unit tests check.
    await page.route('**/api/fonts/google', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ json: { font: { name: 'google:lora', label: 'Lora', faces: [] }, fonts: [{ name: 'google:lora', label: 'Lora', faces: [] }] } })
        : route.continue(),
    );
    await page.locator('[data-google-add="Lora"]').click();
    await page.locator('[data-google-add="Lora"]:disabled').waitFor();
    assert((await page.locator('[data-fonts-add] [role="status"]').innerText()).includes('Lora'), 'a family of Google Fonts, found in the catalogue and added');
    await page.unroute('**/api/fonts/google');
    await page.locator('[data-font-label]').fill('Brand Sans');
    await page.locator('[data-font-weight]').selectOption('100 900');
    await page.locator('[data-font-style]').selectOption('italic');
    await page.locator('[data-font-style]').selectOption('normal');
    await page.locator('[data-font-file]').setInputFiles(join(root, 'fonts', 'inter-latin.woff2'));
    await page.locator('[data-font-upload]').click();
    await page.locator('[data-site-font="own:brand-sans"]').waitFor();
    await page.locator('[data-font="body"]').selectOption('own:brand-sans');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.body).fontFamily.startsWith('own-brand-sans'));
    assert(true, 'a typeface the owner bought, uploaded, served by the site and used for the text');
    await page.locator('[data-font="heading"]').selectOption(headingFace);
    await page.locator('[data-font="body"]').selectOption(bodyFace);
    const errorsBefore = errors.length;
    await page.route('**/api/fonts?name=*', (route) => route.fulfill({ status: 400, json: { error: 'refused here' } }));
    await page.locator('[data-font-remove="own:brand-sans"]').click();
    await page.locator('[data-fonts-add] [role="alert"]').waitFor();
    await page.unroute('**/api/fonts?name=*');
    // The refusal is the one error the browser logs here.
    await page.waitForFunction(() => true);
    if (errors.length === errorsBefore + 1 && errors[errorsBefore].includes('400')) errors.pop();
    // The server never had Lora (its answer was the test's): taking the bought one away leaves the site with none.
    await page.locator('[data-font-remove="own:brand-sans"]').click();
    await page.locator('[data-site-font]').first().waitFor({ state: 'detached' });
    assert(true, 'each taken away again, and a refusal said');
    if (shots) await page.screenshot({ path: join(shots, 'style-typefaces.png') });

    // A style is a file: download it, and refuse a file that is not a style.
    await page.locator('[data-design-part="style"]').click();
    await page.locator('[data-site-style-more] > summary').click();
    await page.getByText('Save or load a style file').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download this style' }).click()]);
    const siteStyleFile = join(dir, 'downloaded.style.json');
    await download.saveAs(siteStyleFile);
    const downloaded = JSON.parse(readFileSync(siteStyleFile, 'utf8'));
    assert(downloaded.tokens.color.brand === '#00aa88' && downloaded.blocks.services.variants.quiet && downloaded.layout.header.arrangement === 'centered', 'the downloaded style file holds what was built');
    const bad = join(dir, 'bad.style.json');
    writeFileSync(bad, JSON.stringify({ ...downloaded, tokens: { ...downloaded.tokens, color: { ...downloaded.tokens.color, primary: 'url(https://evil.example)' } } }));
    await page.locator('[data-site-style-file]').setInputFiles(bad);
    await page.getByText('This file is not a valid style.').waitFor();
    assert((await buttonColour()) === 'rgb(255, 0, 102)', 'a style file with a bad value is refused whole');
    if (shots) await page.screenshot({ path: join(shots, 'style-builder.png') });

    // Nothing of this has reached visitors yet: the style has a draft too.
    await page.waitForTimeout(500);
    const early = join(dir, 'early');
    cli('export', db, early);
    assert(readFileSync(join(early, 'assets/site.css'), 'utf8').includes('--t-color-primary:#2563eb'), 'until the style is published, the export keeps the published style');
    await page.locator('[data-publish-style]').click();
    await page.locator('[data-publish-style]').waitFor({ state: 'detached' });
    await page.locator('[data-design-mode]').click();

    // Undo brings the padding back off, redo puts it on again.
    await page.locator('aside.left h2').first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await saved();

    // A new page.
    await page.locator('[data-back]').click();
    await page.getByRole('button', { name: '+ New page' }).click();
    await page.getByPlaceholder('Page title').fill('Prețuri și comenzi');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('.cms-empty').waitFor();
    await page.locator('[data-add="hero"]').click();
    await canvas.locator('h1').waitFor();
    await saved();

    // What the server holds for this page: the document, not the screen.
    const token = url.split('#token=')[1];
    const stored = async () => {
      await saved();
      return page.evaluate(async (t) => (await (await fetch('/api/page?slug=preturi-si-comenzi', { headers: { 'x-uhlaka-token': t } })).json()).page.blocks, token);
    };
    const format = (name) => canvas.locator(`.cms-format button[data-format="${name}"]`).click();

    // Format text with the bar: a heading, a list, bold, a link, and a link that is refused.
    await page.locator('[data-add="text"]').click();
    const text = canvas.locator('.b-text .prose');
    await text.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Our prices');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Oak table');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Walnut shelf');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Ask us for an offer');
    await text.locator('p').first().click();
    await format('h2');
    await text.locator('h2').waitFor();
    await text.locator('p').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+End');
    await format('ul');
    await text.locator('ul li').nth(1).waitFor();
    await text.locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+ControlOrMeta+ArrowLeft');
    await format('link');
    await canvas.locator('.cms-format input[type="text"]').fill('/contact/');
    await page.keyboard.press('Enter');
    await text.locator('a[href="/contact/"]').waitFor();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ControlOrMeta+ArrowRight');
    await format('bold');
    await format('link');
    await canvas.locator('.cms-format input[type="text"]').fill('javascript:alert(1)');
    await page.keyboard.press('Enter');
    const body = (await stored()).find((b) => b.type === 'text').content.body;
    assert(body[0].type === 'heading' && body[0].level === 2 && body[0].children[0].text === 'Our prices', 'the bar turns a line into a heading');
    assert(body[1].type === 'list' && body[1].items.length === 2 && body[1].items[1][0].text === 'Walnut shelf', 'two selected lines become a list of two');
    const last = body[2].children;
    assert(last.some((s) => s.href === '/contact/' && s.text.trim() === 'offer'), 'the selected word carries the link');
    assert(last[0].marks?.includes('bold') && last[0].text.trim() === 'Ask' && !last[0].href, 'bold is kept, and a javascript: link is not');
    assert((await text.locator('a').count()) === 1, 'the page shows the document: the refused link is not drawn either');
    if (shots) await page.screenshot({ path: join(shots, 'editor-format.png') });

    // Upload an image. A photo is made lighter on the way; a file that is not an image is refused.
    await page.locator('[data-add="image"]').click();
    await canvas.locator('.cms-empty[data-empty="image"]').waitFor();
    const photo = join(dir, 'photo.jpg');
    const jpeg = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 300;
      const g = c.getContext('2d');
      g.fillStyle = '#c96';
      g.fillRect(0, 0, 3000, 300);
      return c.toDataURL('image/jpeg').split(',')[1];
    });
    writeFileSync(photo, Buffer.from(jpeg, 'base64'));
    // The server makes the smaller copies and answers with them (ADR 0100 d3); the browser sends only the photo.
    const copies = [];
    const variantCalls = [];
    page.on('request', (r) => r.url().includes('/api/media/variant') && variantCalls.push(r.url()));
    page.on('response', async (r) => {
      if (r.request().method() === 'POST' && /\/api\/(v1\/)?media\?/.test(r.url())) copies.push(...(((await r.json().catch(() => ({}))).item ?? {}).variants ?? []));
    });
    await page.locator('[data-media-file]').setInputFiles(photo);
    const img = canvas.locator('.b-image img');
    await img.waitFor({ state: 'attached' });
    await img.evaluate((el) => el.scrollIntoView());
    await page.locator('[data-image-alt]').fill('A plank of oak');
    const image = (await stored()).find((b) => b.type === 'image').content.image;
    assert(/^\/media\/[a-f0-9]{32}\.webp$/.test(image.src) && image.alt === 'A plank of oak', `the photo is stored with the site, as WebP (${image.src})`);
    await page.waitForFunction(() => document.querySelector('iframe').contentDocument.querySelector('.b-image img')?.naturalWidth === 2400);
    assert(true, 'a photo wider than a page needs is made 2400 pixels wide before it is uploaded');
    for (let i = 0; i < 100 && copies.length < 3; i++) await page.waitForTimeout(50);
    assert(copies.join(',') === '480,960,1600' && variantCalls.length === 0, `the photo gets three smaller copies, made by the server (${copies.join(', ')})`);
    const fake = join(dir, 'fake.png');
    writeFileSync(fake, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    await page.locator('[data-media-file]').setInputFiles(fake);
    await page.locator('[data-image-field] [role="alert"]').waitFor();
    assert((await stored()).find((b) => b.type === 'image').content.image.src === image.src, 'a file that only claims to be an image is refused, and the picture stays');
    await page.locator('[data-media-library]').click();
    await page.locator(`[data-media="${image.src.slice(7)}"]`).waitFor();
    await page.getByRole('button', { name: /^Delete this image/ }).click();
    await page.getByText('this image is used on: Prețuri și comenzi').waitFor();
    assert(true, 'an image a page shows cannot be deleted, and the editor names the page');
    // Those two refusals are the only failed requests so far; the browser logs each one.
    assert(errors.length === 2 && errors.every((e) => e.includes('400')), `nothing else has failed up to here ${errors.join(' | ')}`);
    errors.length = 0;
    if (shots) await page.screenshot({ path: join(shots, 'editor-image.png') });

    // Drag: a new block from the list onto the page, a block into a group, and out again.
    const order = async () => (await stored()).map((b) => (b.children ? `${b.type}(${b.children.map((c) => c.type).join(',')})` : b.type)).join(' ');
    await page.locator('[data-add="group"]').click();
    await canvas.locator('.b-group .cms-empty').waitFor();
    assert((await order()) === 'hero text image group()', `before dragging: ${await order()}`);
    await page.locator('[data-add="contact"]').dragTo(canvas.locator('.b-hero'), { targetPosition: { x: 200, y: 8 } });
    await canvas.locator('.b-contact').waitFor();
    assert((await order()) === 'contact hero text image group()', `a block dragged from the list lands where it is dropped: ${await order()}`);
    await canvas.locator('.b-image img').click();
    await canvas.locator('.b-image .cms-grip').dragTo(canvas.locator('.b-group .cms-empty'));
    await canvas.locator('.b-group .b-image').waitFor();
    assert((await order()) === 'contact hero text group(image)', `a block dragged onto a group goes inside it: ${await order()}`);
    if (shots) await page.screenshot({ path: join(shots, 'editor-drag.png') });
    await canvas.locator('.b-text .prose').click();
    await canvas.locator('.b-text .cms-grip').dragTo(canvas.locator('.b-group .b-image'), { targetPosition: { x: 200, y: 6 } });
    await canvas.locator('.b-group .b-text').waitFor();
    assert((await order()) === 'contact hero group(text,image)', `and to a place among the blocks already there: ${await order()}`);
    await canvas.locator('.b-group .b-image img').click();
    await canvas.locator('.b-image .cms-grip').dragTo(canvas.locator('.b-group'), { targetPosition: { x: 200, y: 5 } });
    await page.waitForFunction(() => !document.querySelector('iframe').contentDocument.querySelector('.b-group .b-image'));
    assert((await order()) === 'contact hero image group(text)', `a block dragged to the edge of a group lands beside it, outside: ${await order()}`);
    await page.locator('aside.left h2').first().click();
    await page.keyboard.press('ControlOrMeta+z');
    assert((await order()) === 'contact hero group(text,image)', 'one undo takes one drag back');

    // Columns, height and where a block is hidden (ADR 0085 d4): the group's own panel.
    const groupOf = async () => (await stored()).find((b) => b.type === 'group');
    await canvas.locator('.b-group').click({ position: { x: 6, y: 6 } });
    await page.locator('[data-group-columns]').waitFor();
    await page.locator('[data-columns="1-1"]').check({ force: true });
    await canvas.locator('.group.cols-1-1').waitFor();
    assert((await order()) === 'contact hero group(text,image)', 'two halves: the two blocks of the group become its two columns, nothing added');
    await page.locator('[data-columns="1-1-1"]').check({ force: true });
    await canvas.locator('.group.cols-1-1-1 > .b-group .cms-empty').waitFor();
    assert((await order()) === 'contact hero group(text,image,group)', `three columns: an empty box is added for the third, to drop blocks into: ${await order()}`);
    await page.locator('[data-group-more] > summary').click();
    await page.locator('[data-group-reverse]').check();
    await page.locator('[data-group-style="height"]').selectOption('value:screen');
    await page.locator('[data-group-style="gradient"]').selectOption('token:primary');
    await page.locator('[data-group-style="gradientDirection"]').selectOption('value:across');
    await page.locator('[data-group-style="hideOn"]').selectOption('value:wide');
    await canvas.locator('.b-group.cms-hide-wide .group.reverse').waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'editor-columns.png') });
    const columned = await groupOf();
    assert(
      columned.content.reverse === true && columned.style.height.value === 'screen' && columned.style.gradient.token === 'primary' && columned.style.hideOn.value === 'wide',
      'the phone\'s order is the content; the height, the gradient and where it is hidden are the style',
    );
    const faded = await canvas.locator('.b-group.cms-hide-wide').evaluate((el) => getComputedStyle(el).opacity);
    assert(faded === '0.35', `a block hidden on a wide screen is only faded in the editor (${faded})`);
    await page.locator('[data-group-style="hideOn"]').selectOption('');
    await page.locator('[data-columns="none"]').check({ force: true });
    await canvas.locator('.b-group > .b-in > .group:not(.cols)').waitFor();
    assert((await order()) === 'contact hero group(text,image,group)', 'one under another again: nothing is taken away');
    await page.locator('aside.left h2').first().click();
    for (let i = 0; i < 9; i += 1) await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => !document.querySelector('iframe').contentDocument.querySelector('.b-group .b-group'));
    assert((await order()) === 'contact hero group(text,image)' && !(await groupOf()).style, 'and undo takes all of it back');

    // Edit where you click (ADR 0082 d3): the footer opens the footer; change it, then give the header a logo.
    await canvas.locator('.site-footer').click();
    await page.locator('[data-design="footer"]').waitFor();
    await page.locator('[data-site-footer]').fill('© Atelier Nord, since 2014');
    await page.locator('[data-site-footer-links]').getByRole('button', { name: 'Add' }).click();
    const added = page.locator('[data-site-footer-links] .item').last();
    await added.locator('input').first().fill('Prices');
    await added.locator('input').last().fill('/preturi-si-comenzi/');
    await canvas.locator('.site-footer nav a', { hasText: 'Prices' }).waitFor();
    assert((await canvas.locator('.site-footer p').innerText()) === '© Atelier Nord, since 2014', 'the footer shows what was typed in the site settings');
    const links = page.locator('[data-site-footer-links] .item');
    const linkCount = await links.count();
    await page.locator('[data-site-footer-links]').getByRole('button', { name: 'Add' }).click();
    await links.last().getByRole('button', { name: 'Remove' }).click();
    assert((await links.count()) === linkCount, 'a footer link can be taken off again');
    // "Back to top" (ADR 0085 d7): the site's choice, at the end of the footer's line.
    await page.locator('[data-site-back-to-top]').check();
    await canvas.locator('.site-footer .to-top').waitFor();
    // Floating in the corner is the style's choice (ADR 0085 d8), and goes back to the line.
    const toTopIs = (position) => page.waitForFunction((p) => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-footer .to-top')).position === p, position);
    await page.locator('[data-layout-to-top]').selectOption('floating');
    await toTopIs('fixed');
    await page.locator('[data-layout-to-top]').selectOption('line');
    await toTopIs('static');
    assert(true, '"Back to top" floats in the corner, and comes back to the footer line');
    await page.locator('[data-site-footer-section]').selectOption('');
    await page.locator('[data-site-back-to-top]').uncheck();
    await canvas.locator('.site-footer .to-top').waitFor({ state: 'detached' });
    assert(true, 'the footer gains a "Back to top" link, and loses it again');
    // How the footer looks is the style's: centre it, colour it, then put both back.
    const footerAlign = () => canvas.locator('.site-footer').evaluate((el) => getComputedStyle(el).textAlign);
    await page.locator('[data-layout="footer"] label', { hasText: 'Centred' }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-footer')).textAlign === 'center');
    await page.getByText('Colours and spacing of the footer', { exact: true }).click();
    const footerBackground = page.locator('[data-layout-style="footer"] select[data-style="background"]');
    await footerBackground.selectOption('token:primary');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-footer')).backgroundColor === 'rgb(255, 0, 102)');
    await footerBackground.selectOption('');
    await page.locator('[data-layout="footer"] label', { hasText: 'In one row' }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-footer')).textAlign !== 'center');
    assert((await footerAlign()) !== 'center', 'the footer is arranged and coloured by the style, and goes back as it was');
    await page.locator('[data-publish-style]').click();
    await page.locator('[data-publish-style]').waitFor({ state: 'detached' });
    const mark = join(dir, 'logo.png');
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 50;
      const g = c.getContext('2d');
      g.fillStyle = '#f2b84b';
      g.fillRect(0, 0, 200, 50);
      return c.toDataURL('image/png').split(',')[1];
    });
    writeFileSync(mark, Buffer.from(png, 'base64'));
    await canvas.locator('.site-header').click({ position: { x: 5, y: 5 } });
    await page.locator('[data-design="header"]').waitFor();
    await page.getByRole('group', { name: 'Logo' }).locator('[data-media-file]').setInputFiles(mark);
    await canvas.locator('.site-header img.site-logo').waitFor();
    assert((await canvas.locator('.site-logo').getAttribute('alt')) === 'Atelier Nord', 'the logo takes the place of the name, and is read out as the name');
    if (shots) await page.screenshot({ path: join(shots, 'site-settings.png') });

    // Everything a style's header offers (ADR 0085 d3): a search and the bar, the logo in the middle, over the first block, the menu's looks.
    const arrangementWas = await page.locator('[data-layout="header"] input:checked').getAttribute('value');
    await page.locator('[data-site-search]').check();
    await canvas.locator('.site-header details.site-search').waitFor();
    assert((await page.locator('[data-site-cart]').isDisabled()), 'the cart waits for the shop');
    const bars = await page.locator('[data-site-bar] option').count();
    if (bars > 1) {
      await page.locator('[data-site-bar]').selectOption({ index: 1 });
      await canvas.locator('.site-bar').waitFor();
      assert(true, 'a section shows in the bar above the header');
    }
    await page.locator('[data-layout="header"] label:has([data-layout-header="logo-centre"])').click();
    await page.locator('[data-layout-over]').check();
    const stickyWas = await page.locator('[data-layout-sticky]').isChecked();
    if (!stickyWas) await page.locator('[data-layout-sticky]').check();
    await page.locator('[data-layout-shrink]').check();
    if (!(await page.locator('[data-header-more]').evaluate((d) => d.open))) await page.locator('[data-header-more] > summary').click();
    await page.locator('[data-layout-current]').selectOption('pill');
    await page.locator('[data-layout-phone]').selectOption('side');
    await page.getByText('Colours and spacing of the bar', { exact: true }).click();
    await page.locator('[data-layout-style="bar"] select[data-style="background"]').selectOption({ index: 2 });
    await page.waitForFunction(() => {
      const doc = document.querySelector('iframe').contentDocument;
      const name = doc.querySelector('.site-header .site-name');
      const nav = doc.querySelector('.site-header .site-nav');
      return name && nav && getComputedStyle(name).position === 'absolute' && getComputedStyle(nav).display === 'contents';
    });
    assert(true, 'the logo moves to the middle of the header, the menu to its left');
    if (shots) {
      await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('aside.right').scrollTop = 0; });
      await page.screenshot({ path: join(shots, 'header-more.png') });
      await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('[data-header-over]').scrollIntoView({ block: 'start' }); window.scrollTo(0, 0); });
      await page.screenshot({ path: join(shots, 'header-more-2.png') });
    }
    // On a phone (ADR 0118): search into the open menu, a smaller logo, the header's button beside the menu button; a Call button waits for a phone number.
    await page.locator('[data-device="phone"]').click();
    await page.waitForFunction(() => document.querySelector('iframe').getBoundingClientRect().width <= 390);
    assert(await page.locator('[data-site-call]').isDisabled(), 'a Call button waits for a phone number in the business details');
    await page.locator('[data-layout-phone-search]').selectOption('menu');
    await page.locator('[data-layout-phone-logo]').check();
    await page.locator('[data-layout-phone-button]').selectOption('beside');
    await page.waitForFunction(() => {
      const doc = document.querySelector('iframe').contentDocument;
      const search = doc.querySelector('.site-header .site-search');
      const beside = doc.querySelector('.site-header .site-action-phone');
      const logo = doc.querySelector('.site-header .site-logo');
      return search && beside && logo && getComputedStyle(search).display === 'none' && getComputedStyle(beside).display !== 'none' && Math.round(logo.getBoundingClientRect().height) === 28;
    });
    assert(true, 'on a phone the search goes into the menu, the logo is smaller and the button sits beside the menu button');
    await canvas.locator('label.menu-button').click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-header .site-search')).display !== 'none');
    assert(true, 'the search shows once the menu is open');
    if (shots) await page.screenshot({ path: join(shots, 'header-phone.png') });
    await canvas.locator('.site-header .menu-check').evaluate((c) => { c.checked = false; });
    await page.locator('[data-layout-phone-button]').selectOption('hidden');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-header .site-action-phone')).display === 'none');
    await page.locator('[data-layout-phone-button]').selectOption('menu');
    await page.locator('[data-layout-phone-logo]').uncheck();
    await page.locator('[data-layout-phone-search]').selectOption('beside');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.site-header .site-search')).display !== 'none');
    assert(true, 'and each goes back as it was');
    await page.locator('[data-device="wide"]').click();
    await page.waitForFunction(() => document.querySelector('iframe').getBoundingClientRect().width > 700);
    await page.locator('[data-layout-style="bar"] select[data-style="background"]').selectOption({ index: 0 });
    await page.locator('[data-layout-current]').selectOption('colour');
    await page.locator('[data-layout-phone]').selectOption('below');
    await page.locator('[data-layout-shrink]').uncheck();
    if (!stickyWas) await page.locator('[data-layout-sticky]').uncheck();
    await page.locator('[data-layout-over]').uncheck();
    await page.locator('[data-site-search]').uncheck();
    if (bars > 1) await page.locator('[data-site-bar]').selectOption('');
    await page.locator(`[data-layout="header"] label:has([data-layout-header="${arrangementWas}"])`).click();
    await canvas.locator('.site-header details.site-search').waitFor({ state: 'detached' });
    assert(true, 'and each is taken back');
    // Some of these were kept as a draft of the style: publish it, as it was before.
    if (await page.locator('[data-publish-style]').count()) await page.locator('[data-publish-style]').click();
    await page.locator('[data-publish-style]').waitFor({ state: 'detached' });

    // The menu builder: take the menu over, add an item that opens a wide panel of two columns, move it up.
    await page.locator('[data-menu-customise]').click();
    const top = page.locator('[data-menu-level="1"] > li');
    const made = await top.count();
    assert(made >= 4, `taking the menu over starts from the one the site had (${made} items)`);
    await page.locator('[data-menu-add="1"]').click();
    const workshop = top.nth(made);
    await workshop.locator('[data-menu-label]').first().fill('Workshop');
    await workshop.locator('[data-menu-sub]').click();
    const first = workshop.locator('[data-menu-level="2"] > li').first();
    await first.locator('[data-menu-label]').first().fill('Tables');
    await first.locator('[data-menu-target]').first().selectOption('page:about');
    await first.locator('[data-menu-sub]').click();
    const oak = first.locator('[data-menu-level="3"] > li').first();
    await oak.locator('[data-menu-label]').fill('Oak');
    await oak.locator('[data-menu-target]').selectOption('url');
    await oak.locator('[data-menu-href]').fill('/contact/#oak');
    await workshop.locator('[data-menu-add="2"]').click();
    const second = workshop.locator('[data-menu-level="2"] > li').nth(1);
    await second.locator('[data-menu-target]').first().selectOption('page:contact');
    await workshop.getByRole('button', { name: 'Move up' }).first().click();
    const wide = canvas.locator('.menu > li.mega');
    await wide.locator('summary', { hasText: 'Workshop' }).waitFor();
    assert((await canvas.locator('.menu > li').nth(made - 1).getAttribute('class')) === 'mega', 'the new item sits where it was moved to');
    await wide.locator('summary').click();
    await wide.locator('.col a', { hasText: 'Oak' }).waitFor();
    const columns = await wide.locator('.col-title').allInnerTexts();
    assert(columns.join('|') === 'Tables|Contact', `sub-items with links of their own become columns; one without a label takes its page's title (${columns.join('|')})`);
    if (shots) await page.screenshot({ path: join(shots, 'menu-builder.png') });
    await page.locator('[data-design-mode]').click();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();

    // The site's address is in Settings, a screen of its own (ADR 0082 d6).
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="settings"]').click();
    const addressSaved = page.waitForResponse((r) => r.url().endsWith('/api/site') && r.request().method() !== 'GET');
    await page.getByLabel('Address (https://example.com)').fill('https://example.com/');
    await page.keyboard.press('Tab');
    await addressSaved;

    // A blog post: the same editor, with a date, categories and a summary.
    await page.locator('[data-nav="posts"]').click();
    assert((await page.locator('[data-list="post"] tbody tr').count()) === 2, 'the posts have a section of their own');
    await page.locator('[data-new="post"]').click();
    await page.getByPlaceholder('Page title').fill('Winter opening hours');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    assert((await canvas.locator('article.post h1').innerText()) === 'Winter opening hours', 'a new post opens in the same editor, drawn as a post');
    assert((await canvas.locator('.site-header nav a', { hasText: 'Blog' }).count()) === 1, 'the blog is in the menu');
    await page.locator('[data-add="text"]').click();
    await canvas.locator('article.post .prose').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('From December we are open on Saturdays too.');
    await page.locator('aside.left h2').first().click();
    await canvas.locator('article.post h1').click();
    await page.locator('[data-post-date]').fill('2026-12-01');
    await page.locator('[data-post-categories]').fill('News, Workshop');
    await page.keyboard.press('Tab');
    await page.locator('[data-post-excerpt]').fill('Saturdays too, from December.');
    await canvas.locator('.post-meta a', { hasText: 'Workshop' }).waitFor();
    await page.locator('[data-post-tags]').fill('opening hours, winter');
    await page.keyboard.press('Tab');
    await canvas.locator('.post-meta a.post-tag', { hasText: '#winter' }).waitFor();
    assert(true, 'tags are typed beside the categories and shown on the post');
    await saved();
    if (shots) await page.screenshot({ path: join(shots, 'editor-post.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();

    // Back to the home page and publish it too.
    await page.locator('[data-back]').click();
    assert((await page.locator('[data-list="post"] tr', { hasText: 'Winter opening hours' }).innerText()).includes('Published'), 'leaving the builder goes back to the list the post came from');
    // A content type of the owner's own: made from a name, with a field, and edited like a post.
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-new-type]').click();
    await page.locator('[data-type-name]').fill('Projects');
    await page.locator('[data-type-singular]').fill('Project');
    await page.locator('[data-type-add-field]').click();
    await page.locator('[data-type-field] > input').fill('Client');
    await page.locator('[data-type-save]').click();
    await page.locator('[data-type="projects"]').waitFor();
    assert((await page.locator('[data-type="projects"]').innerText()).includes('/projects/'), 'a content type is made from a name and gets an address');
    await page.locator('[data-new-type]').click();
    await page.locator('[data-type-name]').fill('About');
    await page.locator('[data-type-save]').click();
    assert((await page.locator('[data-list="types"] [role="alert"]').innerText()).includes('a page already lives at'), 'a type may not take the address of a page');
    assert(errors.length === 1, `the refusal is the only error in the console (${errors.join(' | ')})`);
    errors.length = 0;
    await page.getByRole('button', { name: 'Cancel' }).click();
    if (shots) await page.screenshot({ path: join(shots, 'admin-types.png') });
    await page.locator('[data-nav="projects"]').click();
    await page.locator('[data-new="projects"]').click();
    await page.getByPlaceholder('Page title').fill('A kitchen in oak');
    await page.getByRole('button', { name: 'Create' }).click();
    await canvas.locator('article.post h1').waitFor();
    assert((await canvas.locator('.post-meta').count()) === 0, 'an entry of a type without dates shows none');
    await page.locator('[data-entry-field="client"] input').fill('The Popescu family');
    await page.keyboard.press('Tab');
    await canvas.locator('.entry-field[data-field="client"] dd', { hasText: 'The Popescu family' }).waitFor();
    await saved();
    if (shots) await page.screenshot({ path: join(shots, 'editor-entry.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    assert((await page.locator('[data-list="projects"] tr', { hasText: 'A kitchen in oak' }).innerText()).includes('/projects/a-kitchen-in-oak/'), 'the type has a section of its own, listing its entries');
    // A block that lists entries, on a page: it holds which type and how many, and the page shows what there is.
    await page.locator('[data-nav="pages"]').click();
    await page.locator('[data-open="preturi-si-comenzi"]').click();
    await canvas.locator('h1').waitFor();
    await page.locator('[data-add="entries"]').click();
    await canvas.locator('.b-entries h3 a', { hasText: 'Winter opening hours' }).waitFor();
    await page.locator('[data-field-source]').selectOption('projects');
    await canvas.locator('.b-entries h3 a', { hasText: 'A kitchen in oak' }).waitFor();
    assert((await canvas.locator('.b-entries h3 a').count()) === 1, 'a list block shows the entries of the type chosen for it');
    // Questions and answers: open in the editor, typed into on the page, and a new one added from the panel.
    await page.locator('[data-add="faq"]').click();
    await canvas.locator('.b-faq [data-edit="items.0.question"]').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed here');
    await canvas.locator('.b-faq h3', { hasText: 'Typed here' }).waitFor();
    await page.locator('.field fieldset').getByRole('button', { name: 'Add' }).click();
    await canvas.locator('.b-faq [data-edit="items.2.question"]').waitFor();
    assert((await canvas.locator('.b-faq details').count()) === 0, 'questions and answers are all open in the editor, each one typed into on the page');
    // A form block shows a form built on the Forms screen (ADR 0049); its title is typed on the page. The site's own server answers it (ADR 0044).
    await page.locator('[data-add="form"]').click();
    await canvas.locator('.b-form form[data-form="contact"]').waitFor();
    await canvas.locator('.b-form [data-edit="title"]').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' now');
    await canvas.locator('.b-form h2', { hasText: 'Write to us now' }).waitFor();
    assert((await page.locator('[data-field-form]').inputValue()) === 'contact', 'a form block shows the ready contact form, its title typed on the page');
    await saved();
    if (shots) await page.screenshot({ path: join(shots, 'editor-entries-block.png') });
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    await page.locator('[data-back]').click();
    await page.locator('[data-nav="media"]').click();
    await page.locator('[data-list="media"] [data-media-item]').first().waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-list="media"] img')].every((img) => img.naturalWidth > 0));
    assert((await page.locator('[data-list="media"] [data-media-item]').count()) === 2, 'the media section shows every image the site holds');
    await page.locator('[data-list="media"] [data-media-item]', { hasText: 'logo.png' }).getByRole('button', { name: /^Delete this/ }).click();
    assert((await page.locator('[data-list="media"] [role="alert"]').innerText()).includes('used on'), 'an image still in use is not deleted from there either');
    assert(errors.length === 1, `the refusal is the only error in the console (${errors.join(' | ')})`);
    errors.length = 0;
    if (shots) await page.screenshot({ path: join(shots, 'admin-media.png') });
    // The point of a picture that stays in sight, chosen on the picture in its details (ADR 0100 d4).
    assert((await page.locator('[data-media-sizes], [data-media-sizing]').count()) === 0, 'the media screen makes no copies itself');
    const photoName = image.src.slice(7);
    await page.locator(`[data-media-open="${photoName}"]`).click();
    const pick = page.locator('[data-media-focus-pick]');
    const box = await pick.boundingBox();
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.8);
    await page.locator('[data-media-focus-save]').click();
    await page.locator('[data-media-focus-reset]').waitFor();
    const focused = await page.evaluate(async ([t, name]) => (await (await fetch('/api/media', { headers: { 'x-uhlaka-token': t } })).json()).media.find((m) => m.name === name), [token, photoName]);
    assert(Math.abs(focused.focus.x - 20) <= 2 && Math.abs(focused.focus.y - 80) <= 2, `a click on the picture sets the point that stays in sight (${JSON.stringify(focused.focus)})`);
    errors.length = 0;
    await page.locator('[data-nav="pages"]').click();
    assert((await page.locator('[data-list="page"] tr', { hasText: 'Prețuri și comenzi' }).innerText()).includes('/preturi-si-comenzi/'), 'a list shows each page with its address and state');
    if (shots) await page.screenshot({ path: join(shots, 'admin-pages.png') });
    await page.locator('[data-open=""]').click();
    await canvas.locator('.b-text').waitFor();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByText('Published', { exact: true }).waitFor();
    assert(errors.length === 0, `no errors in the browser console ${errors.join(' | ')}`);
  } catch (error) {
    // What the screen showed when a step failed, for whoever reads the log.
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }

  // What matters: the files a visitor would get.
  const out = join(dir, 'out');
  cli('export', db, out);
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  // Data for search engines, and the switch of colours from the site itself (ADR 0074 d4): the scripts a page may carry.
  const withoutData = (html) => html.replace(/<script type="application\/ld\+json">[^<]*<\/script>/g, '').replace('<script src="/assets/scheme.js"></script>', '');
  assert(home.includes('<h1>Furniture that lasts &lt;b>longer&lt;/b></h1>'), 'the typed title is in the export, as text');
  assert(home.includes('<p>Every piece is drawn first.</p><p>Then it is built.</p>'), 'the typed paragraphs are in the export');
  assert(/\{background-color:var\(--t-color-surface\);padding-block:7rem\}/.test(home), 'the block carries its token and its free value, and nothing else');
  assert(!/display:none|red;/.test(home), 'the refused value never reached the page');
  // Data for search engines is the one script element, and no browser runs it (ADR 0030).
  assert(!/data-edit|contenteditable|cms-|<script/.test(withoutData(home)), 'nothing of the editor is in the export');
  const css = readFileSync(join(out, 'assets/site.css'), 'utf8');
  assert(css.includes('--t-color-background:#12110f'), 'the export uses the style chosen in the editor');
  assert(css.includes('--t-color-primary:#ff0066') && css.includes('.b-services{background-color:var(--t-color-brand)}'), 'the export carries the style as it was built');
  assert(!/evil|body\{display:none/.test(css), 'no refused style value reached the stylesheet');
  const project = readFileSync(join(out, 'projects/a-kitchen-in-oak/index.html'), 'utf8');
  assert(project.includes('<dt>Client</dt>') && project.includes('The Popescu family'), 'an entry of the new type is exported at its own address, with its field');
  assert(readFileSync(join(out, 'projects/index.html'), 'utf8').includes('href="/projects/a-kitchen-in-oak/"'), 'the type has a list on the site');
  const prices = readFileSync(join(out, 'preturi-si-comenzi/index.html'), 'utf8');
  assert(/b-entries.*href="\/projects\/a-kitchen-in-oak\/"/s.test(prices), 'the list block is exported with the published entries of its type');
  assert(prices.includes('<h1>A headline that says what you do</h1>'), 'the new page is exported at its own address');
  assert(prices.includes('<h2>Our prices</h2><ul><li>Oak table</li><li>Walnut shelf</li></ul>'), 'the heading and the list are in the export');
  assert(/<strong>Ask ?<\/strong>/.test(prices) && /<a href="\/contact\/">offer<\/a>/.test(prices) && !prices.includes('javascript:'), 'so are the bold word and the link, and not the refused one');
  const picture = prices.match(/<img src="\/(media\/([a-f0-9]{32})\.webp)" srcset="([^"]+)" sizes="([^"]+)" width="2400" height="240" style="object-position:(\d+)% (\d+)%" alt="A plank of oak"/);
  assert(picture && readFileSync(join(out, picture[1])).subarray(8, 12).toString() === 'WEBP', 'the uploaded image is exported beside the page that shows it');
  assert(picture[3] === `/media/${picture[2]}-480.webp 480w, /media/${picture[2]}-960.webp 960w, /media/${picture[2]}-1600.webp 1600w, /media/${picture[2]}.webp 2400w`, `with its smaller copies offered (${picture[3]})`);
  assert(picture[4].startsWith('min(100vw, ') && [480, 960, 1600].every((w) => readFileSync(join(out, `media/${picture[2]}-${w}.webp`)).subarray(8, 12).toString() === 'WEBP'), 'and exported beside it, for the width the page runs at');
  const logo = home.match(/<img class="site-logo" src="\/(media\/[a-f0-9]{32}\.png)" alt="Atelier Nord"/);
  assert(logo && readdirSync(join(out, 'media')).filter((name) => !name.includes('-')).length === 2, 'the logo is exported too, and no image that nothing shows');
  assert(home.includes('<p>© Atelier Nord, since 2014</p>') && home.includes('<a href="/preturi-si-comenzi/">Prices</a>'), 'the footer text and link are on every exported page');
  assert(/\.site-header\{--l-direction:column;[^}]*background-color:var\(--t-color-brand\)\}/.test(css), 'the header arrangement and colour are in the stylesheet, not in the pages');

  // The blog: the post, the list, its categories, the feed.
  const post = readFileSync(join(out, 'blog/winter-opening-hours/index.html'), 'utf8');
  assert(post.includes('<time datetime="2026-12-01">December 1, 2026</time>') && post.includes('<p>From December we are open on Saturdays too.</p>'), 'the post is exported at its own address, with its date and its text');
  assert(post.includes('<meta property="og:type" content="article">') && post.includes('<meta name="description" content="Saturdays too, from December.">'), 'a post tells search engines it is an article, with its summary');
  const blog = readFileSync(join(out, 'blog/index.html'), 'utf8');
  const titles = [...blog.matchAll(/<h2><a href="\/blog\/([a-z-]+)\/">/g)].map((m) => m[1]);
  assert(titles.join(' ') === 'winter-opening-hours a-table-for-twelve how-we-choose-wood', `the blog lists the posts newest first (${titles.join(' ')})`);
  assert(blog.includes('<p class="post-excerpt">Saturdays too, from December.</p>') && home.includes('<a href="/blog/">Blog</a>'), 'the list shows the summary, and the menu leads to the blog');
  const category = readFileSync(join(out, 'blog/category/workshop/index.html'), 'utf8');
  assert(category.includes('winter-opening-hours') && category.includes('how-we-choose-wood') && !category.includes('a-table-for-twelve'), 'a category page lists the posts of that category only');
  const feed = readFileSync(join(out, 'blog/feed.xml'), 'utf8');
  assert(feed.includes('<link href="https://example.com/blog/winter-opening-hours/"/>') && feed.includes('<updated>2026-12-01T00:00:00Z</updated>'), 'the feed carries the post with its full address');
  assert(readFileSync(join(out, 'sitemap.xml'), 'utf8').includes('<loc>https://example.com/blog/category/news/</loc>'), 'the sitemap lists the blog too');

  // The exported menu, in a browser with scripts switched off: wide, then as narrow as a phone.
  assert(home.includes('<summary>Workshop</summary>') && home.includes('<a href="/contact/#oak">Oak</a>') && !withoutData(home).includes('<script'), 'the menu is in every page as plain markup');
  const types = { html: 'text/html; charset=utf-8', css: 'text/css', xml: 'application/xml', png: 'image/png', webp: 'image/webp', txt: 'text/plain' };
  const files = require('node:http').createServer((request, response) => {
    const path = join(out, decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    try {
      response.writeHead(200, { 'content-type': types[path.split('.').pop()] ?? 'application/octet-stream' }).end(readFileSync(path));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => files.listen(4399, '127.0.0.1', resolve));
  const visitor = await chromium.launch();
  try {
    const context = await visitor.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
    const site = await context.newPage();
    await site.goto('http://127.0.0.1:4399/');
    const panel = site.locator('.menu > li.mega .sub');
    assert(!(await panel.isVisible()) && !(await site.locator('.menu-button').isVisible()), 'on a wide screen the menu is laid out, its panel closed, and there is no menu button');
    await site.locator('summary', { hasText: 'Workshop' }).click();
    assert(await panel.locator('a', { hasText: 'Oak' }).isVisible(), 'a click opens the panel, without script');
    const widths = await site.evaluate(() => [document.querySelector('.mega .sub').getBoundingClientRect().width, document.querySelector('.site-in').getBoundingClientRect().width]);
    assert(Math.abs(widths[0] - widths[1]) < 2, `the wide panel spans the header (${widths.join(' / ')})`);
    if (shots) await site.screenshot({ path: join(shots, 'menu-wide.png') });
    await site.mouse.click(640, 700);
    assert(!(await panel.isVisible()), 'a click anywhere else closes it');
    await site.setViewportSize({ width: 390, height: 800 });
    assert(!(await site.locator('.menu').isVisible()) && (await site.locator('.menu-button').isVisible()), 'on a phone the menu is folded behind a button');
    await site.locator('.menu-button').click();
    await site.locator('summary', { hasText: 'Workshop' }).click();
    assert(await panel.locator('a', { hasText: 'Oak' }).isVisible(), 'the button unfolds it, and an item opens in place');
    const wider = await site.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => `${el.tagName.toLowerCase()}.${el.className}`).slice(0, 5));
    assert(wider.length === 0 && (await site.evaluate(() => document.documentElement.scrollWidth)) <= 390, `nothing is wider than the phone ${wider.join(' ')}`);
    if (shots) await site.screenshot({ path: join(shots, 'menu-phone.png') });
    await site.locator('.sub a', { hasText: 'Oak' }).click();
    assert(site.url().endsWith('/contact/#oak'), 'and its links lead where they say');
  } finally {
    await visitor.close();
    files.close();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nThe editor works end to end.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

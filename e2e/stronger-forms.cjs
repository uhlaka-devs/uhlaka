/**
 * Stronger forms (ADR 0107 d5), in a real browser: on the Forms screen the
 * owner adds a step, a field shown on a condition, a file field, more
 * addresses and a page to go to; on the site the visitor sees one step at a
 * time, a field appears only when it applies, a file is sent with the
 * message, and the visitor lands on the page chosen. The owner then finds
 * the file with the message in Messages and downloads it.
 *
 *   node e2e/stronger-forms.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4484;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-stronger-forms-'));
  const db = join(dir, 'site.db');
  const plan = join(dir, 'plan.pdf');
  writeFileSync(plan, '%PDF-1.4\n% a plan of the room\n');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  // A form with two fields, shown on a page; and a page to thank the visitor on.
  execFileSync(
    'bun',
    [
      '-e',
      `import { Store } from './src/site/store.ts';
       const store = await Store.open(${JSON.stringify(db)});
       await store.setSite({ ...(await store.site()), url: 'http://127.0.0.1:${PORT}' });
       await store.setForms([...(await store.forms()), { name: 'booking', title: 'Booking', fields: [
         { id: 'name', kind: 'text', label: 'Name', required: true },
         { id: 'email', kind: 'email', label: 'Email', required: true },
       ] }]);
       await store.publish((await store.savePage({ slug: 'book', title: 'Book', blocks: [{ type: 'form', content: { form: 'booking', title: 'Book a table' } }] })).slug);
       await store.publish((await store.savePage({ slug: 'thanks', title: 'Thanks', blocks: [] })).slug);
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

  const browser = await coverage.launch(chromium, 'stronger-forms');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    // The Forms screen: a step, a choice, a field shown on a condition, a file, more addresses, a page after.
    await page.locator('[data-nav="forms"]').click();
    await page.locator('[data-form="booking"] [data-form-edit]').click();
    await page.locator('[data-form-editor="booking"]').waitFor();
    const add = async (kind, label) => {
      await page.locator('[data-add-kind]').selectOption(kind);
      await page.locator('[data-add-field]').click();
      const row = page.locator('[data-form-field]').last();
      await row.locator('[data-field-label]').fill(label);
      return row;
    };
    await add('step', 'Your event');
    const kind = await add('radio', 'For');
    await kind.locator('[data-field-options]').fill('Dinner\nEvent');
    await kind.locator('[data-field-required]').check();
    const room = await add('select', 'Room');
    await room.locator('[data-field-options]').fill('Garden\nHall');
    await room.locator('[data-field-required]').check();
    await room.locator('[data-field-when]').selectOption({ label: 'When "For" is "Event"' });
    const file = await add('file', 'Plan of the room');
    await file.locator('[data-accept="pictures"]').uncheck();
    await file.locator('[data-accept="documents"]').uncheck();
    await file.locator('[data-field-most]').selectOption('2');
    await file.locator('[data-field-when]').selectOption({ label: 'When "Room" is "Hall"' });
    await page.locator('[data-form-to]').fill('chef@example.com');
    await page.locator('[data-form-then]').selectOption({ label: 'Go to the page "Thanks"' });
    if (shots) await page.screenshot({ path: join(shots, 'form-steps-admin.png'), fullPage: true });
    await page.locator('[data-form-save]').click();
    await page.locator('[data-form-saved]').waitFor();
    assert(true, 'the owner adds a step, a field on a condition, a file field, an address and a page to go to');

    // On the site: one step at a time.
    const site = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    site.on('pageerror', (e) => errors.push(String(e)));
    await site.goto(new URL('/book/', url).href);
    const form = site.locator('form[data-form="booking"]');
    const steps = form.locator('.form-step');
    await form.locator('.form-step-nav').waitFor();
    assert((await steps.nth(0).isVisible()) && !(await steps.nth(1).isVisible()), 'the visitor sees the first step only');
    assert((await form.locator('.form-step-count').innerText()) === 'Step 1 of 2', 'and where they are');
    assert(!(await form.locator('.form-submit').isVisible()), 'the send button waits for the last step');
    await form.getByRole('button', { name: 'Next' }).click();
    assert(await steps.nth(0).isVisible(), 'Next does not go on while a required field of the step is empty');
    await form.getByLabel('Name').fill('Ana');
    await form.getByLabel('Email').fill('ana@example.org');
    await form.getByRole('button', { name: 'Next' }).click();
    assert((await steps.nth(1).isVisible()) && (await form.locator('.form-step-count').innerText()) === 'Step 2 of 2', 'with them filled, Next shows the second step');

    // A field shown on a condition.
    const roomField = form.locator('[data-when]').filter({ has: site.locator('select') });
    assert(!(await roomField.isVisible()), 'the room is hidden until it applies');
    await form.getByLabel('Event').check();
    assert(await roomField.isVisible(), 'choosing an event shows it');
    await form.locator('select').selectOption('Hall');
    assert(await form.locator('input[type=file]').isVisible(), 'choosing the hall shows the file field');
    await form.locator('input[type=file]').setInputFiles(plan);
    if (shots) await site.screenshot({ path: join(shots, 'form-steps-site.png') });
    await form.getByLabel(/^I agree/).check();
    await Promise.all([site.waitForURL(/\/thanks\/$/), form.getByRole('button', { name: 'Send' }).click()]);
    assert(new URL(site.url()).pathname === '/thanks/' && (await site.title()).startsWith('Thanks'), 'once sent, the visitor lands on the page chosen');

    // The owner reads it, with its file.
    await page.locator('[data-nav="messages"]').click();
    const message = page.locator('[data-message]').first();
    await message.locator('[data-message-files]').waitFor();
    assert((await message.innerText()).includes('Hall'), 'the message has the room');
    const [download] = await Promise.all([page.waitForEvent('download'), message.locator('[data-message-file]').click()]);
    assert(download.suggestedFilename() === 'plan.pdf', 'the owner downloads the file sent with it');
    assert(readFileSync(await download.path(), 'utf8').startsWith('%PDF-1.4'), 'and it is the file the visitor sent');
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

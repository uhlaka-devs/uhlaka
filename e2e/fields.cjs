/**
 * Fields with rules, a repeating group, and lists kept and ordered by a field
 * (ADR 0109), in a real browser: a type whose fields must be filled in, be a
 * code, be unique and show only when another holds a value; an entry refused
 * until it keeps them, each problem under its field; a group filled item by
 * item; a block's list and a type's list kept and ordered by a field.
 *
 *   node e2e/fields.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4419;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-fields-'));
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

  const browser = await coverage.launch(chromium, 'fields');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const canvas = page.frameLocator('iframe');
    const saved = () => page.locator('.status[data-state="saved"]').waitFor();
    await page.goto(url);

    // A type with rules.
    await page.locator('[data-nav="new-type"]').click();
    await page.locator('[data-type-name]').fill('Events');
    await page.locator('[data-type-singular]').fill('Event');
    const addField = async (label, kind) => {
      const before = await page.locator('[data-type-field]').count();
      await page.locator('[data-type-add-field]').click();
      await page.locator('[data-type-field]').nth(before).waitFor();
      const row = page.locator('[data-type-field]').last();
      await row.locator('input').first().fill(label);
      await row.locator('[data-type-field-kind]').selectOption(kind);
      await row.locator('[data-field-rules] > summary').last().click();
      return row;
    };
    const kind = await addField('Kind', 'choice');
    await kind.locator('[data-type-field-choices]').fill('Talk\nConcert');
    await kind.locator('[data-type-field-choices]').press('Tab');
    const code = await addField('Code', 'text');
    await code.locator('[data-rule-required]').check();
    await code.locator('[data-rule-unique]').check();
    await code.locator('[data-rule-format]').selectOption('code');
    const band = await addField('Band', 'text');
    await band.locator('[data-rule-required]').check();
    await band.locator('[data-rule-when]').selectOption('kind');
    await band.locator('[data-rule-when-is]').selectOption('Concert');
    const price = await addField('Price', 'number');
    await price.locator('[data-rule-max]').fill('500');
    await price.locator('[data-rule-max]').press('Tab');
    const sessions = await addField('Sessions', 'group');
    await sessions.locator('[data-rule-min]').last().fill('1');
    await sessions.locator('[data-rule-min]').last().press('Tab');
    const room = sessions.locator('[data-type-group-field]').first();
    await room.locator('input').first().fill('Room');
    await room.locator('[data-field-rules] > summary').click();
    await room.locator('[data-rule-required]').check();
    await sessions.locator('[data-type-group-add]').click();
    const seats = sessions.locator('[data-type-group-field]').nth(1);
    await seats.locator('input').first().fill('Seats');
    await seats.locator('[data-type-group-kind]').selectOption('number');
    if (shots) await page.screenshot({ path: join(shots, 'fields-rules.png'), fullPage: true });
    await page.locator('[data-type-save]').click();
    await page.locator('[data-list="events"]').waitFor();
    assert(true, 'a type is made with rules, a field shown only when another holds a value, and a repeating group');

    // An entry: the band is asked only of a concert.
    const newEvent = async (title) => {
      await page.locator('[data-nav="events"]').click();
      await page.locator('[data-new="events"]').click();
      await page.getByPlaceholder('Page title').fill(title);
      await page.getByRole('button', { name: 'Create' }).click();
      await canvas.locator('article.post h1').waitFor();
    };
    const fill = async (key, value) => {
      const input = page.locator(`[data-entry-field="${key}"] input`).first();
      await input.fill(value);
      await input.press('Tab');
    };
    const publish = () => page.getByRole('button', { name: 'Publish' }).click();
    const published = async () => {
      await page.getByText('Published', { exact: true }).waitFor();
      await page.locator('[data-back]').click();
    };
    await newEvent('Gig');
    assert((await page.locator('[data-entry-field="band"]').count()) === 0, 'a field shown only when another holds a value is out of the way until then');
    await page.locator('[data-entry-field="kind"] select').selectOption('Concert');
    await page.locator('[data-entry-field="band"]').waitFor();
    assert(true, 'and comes as soon as it does');
    await fill('code', 'not a code');
    await saved();
    await publish();
    await page.getByText('Not published yet').waitFor();
    for (const [key, rule] of [['code', 'format'], ['band', 'required'], ['sessions', 'required']]) await page.locator(`[data-entry-field="${key}"] [data-field-issue="${rule}"]`).first().waitFor();
    assert(true, 'publishing is refused, and each field says what it needs');
    if (shots) await page.screenshot({ path: join(shots, 'fields-refused.png') });
    await fill('code', 'G-1');
    await fill('band', 'Elbow');
    await fill('price', '40');
    assert((await page.locator('[data-field-issue]').count()) === 1, 'each problem goes as soon as it is fixed');
    await page.locator('[data-entry-group-add]').click();
    const item = page.locator('[data-entry-group-item]').first();
    await item.locator('[data-entry-field="room"] input').fill('Main hall');
    await item.locator('[data-entry-field="room"] input').press('Tab');
    await item.locator('[data-entry-field="seats"] input').fill('120');
    await item.locator('[data-entry-field="seats"] input').press('Tab');
    await canvas.locator('.entry-group', { hasText: 'Main hall' }).waitFor();
    assert(true, 'a group is filled in item by item and drawn at once');
    await saved();
    await publish();
    await published();

    // The same code on another entry is refused by the site.
    await newEvent('Talk');
    await page.locator('[data-entry-field="kind"] select').selectOption('Talk');
    await fill('code', 'g-1');
    await fill('price', '10');
    await page.locator('[data-entry-group-add]').click();
    await page.locator('[data-entry-group-item] [data-entry-field="room"] input').fill('Room B');
    await page.locator('[data-entry-group-item] [data-entry-field="room"] input').press('Tab');
    await saved();
    await publish();
    await page.locator('[data-entry-field="code"] [data-field-issue="unique"]').waitFor();
    assert(true, 'a code another published entry holds is refused, without minding case');
    await fill('code', 'T-1');
    await saved();
    await publish();
    await published();

    // A third, without a price; then a list in its blocks: talks only, dearest first.
    await newEvent('Open day');
    await page.locator('[data-entry-field="kind"] select').selectOption('Talk');
    await fill('code', 'O-1');
    await page.locator('[data-entry-group-add]').click();
    await page.locator('[data-entry-group-item] [data-entry-field="room"] input').fill('Garden');
    await page.locator('[data-entry-group-item] [data-entry-field="room"] input').press('Tab');
    await page.locator('[data-add="entries"]').click();
    await page.locator('[data-field-source]').selectOption('events');
    await page.locator('[data-list-where-add]').click();
    await page.locator('[data-list-where-field]').selectOption('kind');
    await page.locator('[data-list-where-value]').selectOption('Talk');
    await page.locator('[data-list-order]').selectOption('price');
    await page.locator('[data-list-desc]').check();
    await canvas.locator('.b-entries h3 a[href="/events/talk/"]').waitFor();
    assert((await canvas.locator('.b-entries h3 a[href="/events/gig/"]').count()) === 0, 'a block lists only the entries its condition keeps');
    if (shots) await page.screenshot({ path: join(shots, 'fields-list-block.png') });
    await saved();
    await publish();
    await published();

    // The type's own list keeps only the concerts; every entry keeps its page.
    await page.locator('[data-nav="types"]').click();
    await page.locator('[data-template="events"]').click();
    await page.locator('[data-type-list-filter] [data-list-where-add]').click();
    await page.locator('[data-type-list-filter] [data-list-where-field]').selectOption('kind');
    await page.locator('[data-type-list-filter] [data-list-where-value]').selectOption('Concert');
    await page.waitForTimeout(800);
    if (shots) await page.screenshot({ path: join(shots, 'fields-list-template.png') });
    const out = join(dir, 'out');
    cli('export', db, out);
    const own = readFileSync(join(out, 'events/open-day/index.html'), 'utf8');
    const block = own.slice(own.indexOf('b-entries'));
    const order = [...block.matchAll(/<h3><a href="([^"]+)"/g)].map((m) => m[1]);
    assert(JSON.stringify(order) === JSON.stringify(['/events/talk/', '/events/open-day/']), `published, it lists the talks dearest first, one without a price last (${order.join(', ')})`);
    const list = readFileSync(join(out, 'events/index.html'), 'utf8');
    assert(list.includes('/events/gig/') && !list.includes('/events/talk/'), "the type's list keeps only what its template asks");
    assert(readFileSync(join(out, 'events/talk/index.html'), 'utf8').includes('Room B'), 'and an entry left off it keeps its own page, with its group drawn');
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nFields with rules, groups and lists by a field work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

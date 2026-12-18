/**
 * Conversations, step 1 (ADR 0120 d1), in a real browser: the owner makes a
 * type whose entries take comments only from members of a level, chosen
 * under "Who may write"; the Comments screen says which comment answers
 * which, and which was written by a visitor signed in; on the site, each
 * comment has a "Reply" that opens its own form, and the reply is drawn
 * under it.
 *
 *   node e2e/conversations.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const bun = (code) => execFileSync('bun', ['-e', code], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4486;

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-conversations-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  bun(
    `import { Store } from './src/site/store.ts';
     import { postsType } from './src/core/index.ts';
     const store = await Store.open(${JSON.stringify(db)});
     await store.setVisitorSettings({ on: true, signup: 'open', levels: [{ id: 'gold', name: 'Gold' }, { id: 'silver', name: 'Silver' }] });
     const site = await store.site();
     const posts = { ...(site.types.find((t) => t.id === 'posts') ?? postsType()), comments: true };
     await store.setSite({ ...site, url: '', types: [...site.types.filter((t) => t.id !== 'posts'), posts] });
     await store.savePost({ slug: 'oak', title: 'On oak', date: '2026-11-01', blocks: [] });
     await store.publishPost('oak');
     const first = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ana', email: 'ana@example.org', body: 'Which finish?', consent: 'yes' });
     await store.approveComment(first.id);
     const reply = await store.addComment({ type: 'posts', entry: 'oak', name: 'Ion', email: 'ion@example.org', body: 'Linseed oil.', consent: 'yes', parent: first.id, visitor: 'v-ion' }, new Date(Date.now() + 1000));
     // Two long conversations' summaries written by the AI extension (ADR 0120 d7), waiting for a moderator.
     await store.savePost({ slug: 'ash', title: 'On ash', date: '2026-11-02', blocks: [] });
     await store.publishPost('ash');
     await store.addSummary('posts', 'oak', '', 'Most use linsed oil.', 'AI writing', 20);
     await store.addSummary('posts', 'ash', '', 'Nothing useful.', 'AI writing', 20);
     await store.close();`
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

  const browser = await coverage.launch(chromium, 'conversations');
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);

    // A type whose entries take comments from members of Gold only.
    await page.locator('[data-nav="new-type"]').click();
    await page.locator('[data-type-name]').fill('Questions');
    await page.locator('[data-type-singular]').fill('Question');
    await page.locator('[data-type-comments]').check();
    const writers = page.locator('[data-comment-writers]');
    await writers.waitFor();
    await writers.locator('[data-writers-signed]').check();
    await writers.locator('[data-writers-members]').check();
    const gold = writers.getByLabel('Gold');
    const silver = writers.getByLabel('Silver');
    assert(await gold.isChecked(), 'choosing members takes the first level at once');
    await silver.check();
    await gold.uncheck();
    await silver.click();
    assert(await writers.locator('[data-writers-signed]').isChecked(), 'with no level left, those who may write are visitors signed in');
    await writers.locator('[data-writers-members]').check();
    if (shots) await page.screenshot({ path: join(shots, 'conversations-writers.png') });
    await page.locator('[data-type-save]').click();
    await page.locator('[data-type-name]').waitFor({ state: 'detached' }).catch(() => {});
    let kept = null;
    for (let i = 0; i < 40 && !kept; i++) {
      await page.waitForTimeout(150);
      kept = JSON.parse(bun(`import { Store } from './src/site/store.ts'; const s = await Store.open(${JSON.stringify(db)}); console.log(JSON.stringify((await s.site()).types.find((t) => t.id === 'questions') ?? null));`));
    }
    assert(kept && kept.commentsBy === 'members' && kept.commentLevels.join() === 'gold', `the type keeps who may write (${JSON.stringify(kept && { by: kept.commentsBy, levels: kept.commentLevels })})`);

    // The Conversations screen: the reply says whom it answers, and that a visitor signed in wrote it.
    await page.locator('[data-nav="comments"]').click();
    const reply = page.locator('[data-comment]', { hasText: 'Linseed oil.' });
    await reply.waitFor();
    assert((await reply.locator('[data-comment-reply]').textContent()) === 'A reply to Ana', 'a reply says whose comment it answers');
    assert(await reply.getByText('Signed in').isVisible(), 'and that a visitor signed in wrote it');
    await reply.locator('[data-comment-approve]').click();
    // Approved, it leaves what waits (ADR 0120 d9) and is under "All".
    await reply.waitFor({ state: 'detached' });
    // A summary waits (d7): the moderator corrects it and shows it, and drops the other.
    const summary = page.locator('[data-summary="posts/oak/"]');
    assert(await summary.getByText('Written by AI writing from 20 comments', { exact: false }).isVisible(), 'a summary waits, saying who wrote it from how many comments');
    await summary.locator('[data-summary-words]').fill('Most use linseed oil.');
    await summary.locator('[data-summary-show]').click();
    await summary.waitFor({ state: 'detached' });
    await page.locator('[data-summary="posts/ash/"] [data-summary-drop]').click();
    await page.locator('[data-summary="posts/ash/"]').waitFor({ state: 'detached' });
    await page.locator('[data-tab="all"]').click();
    await page.locator('[data-comment][data-approved="yes"]', { hasText: 'Linseed oil.' }).waitFor();
    assert(await page.locator('[data-summary="posts/oak/"] [data-summary-hide]').isVisible(), 'the summary shown is under All, with a way to take it off');
    if (shots) await page.screenshot({ path: join(shots, 'conversations-comments.png') });

    // On the site: the reply under its comment, and a form to answer it that opens in place.
    const site = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    site.on('pageerror', (e) => errors.push(String(e)));
    let shown = false;
    for (let i = 0; i < 40 && !shown; i++) {
      await site.goto(new URL('/blog/oak/', url).href);
      shown = (await site.locator('.comment-replies').count()) > 0;
      if (!shown) await site.waitForTimeout(250);
    }
    assert(shown && (await site.locator('.comment-replies .comment-reply').textContent()).includes('Linseed oil.'), 'the reply is drawn under the comment it answers');
    assert((await site.locator('.comment-summary').textContent()).includes('Most use linseed oil.'), 'the summary the moderator showed is at the top of the conversation, as they wrote it');
    assert((await site.locator('[data-live]').getAttribute('data-live')).startsWith('/_/live?e=posts/oak'), 'the list listens for new replies (d8)');
    const answer = site.locator('.comment-answer').first();
    await answer.locator('summary').click();
    assert(await answer.locator('textarea[name="comment"]').isVisible(), 'Reply opens a form under the comment, without a script');
    if (shots) await site.screenshot({ path: join(shots, 'conversations-site.png'), fullPage: true });
    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nConversations, step 1, work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

/**
 * Keys for the public API, in a real browser (ADR 0101): the owner makes a
 * key under Me, sees its secret once, and a program uses it to write and
 * publish a page; the owner lets a front end on another site in, then removes
 * the key, and the program is shut out.
 *
 *   node e2e/api-keys.cjs [folder for screenshots]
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
const PORT = 4431;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'a long enough password';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-api-'));
  const db = join(dir, 'site.db');
  const shots = process.argv[2];
  cli('init', db, '--start=demo');
  execFileSync(
    'bun',
    [
      '-e',
      `const { Store } = await import('./src/site/store.ts');
       const store = await Store.open(process.argv[1]);
       await store.addUser({ email: 'olga@example.com', name: 'Olga', role: 'owner', password: '${PASSWORD}' });
       const ion = await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: '${PASSWORD}' });
       await store.makeApiKey(ion.id, { name: 'Translation script', scopes: ['read', 'write'] });
       const { postsType } = await import('./src/core/index.ts');
       await store.setSite({ ...(await store.site()), types: [postsType()] });
       await store.close();`,
      db,
    ],
    { cwd: root },
  );

  const server = spawn('bun', ['src/site/cli.ts', 'serve', db, `--public=${PUBLIC}`, `--port=${PORT}`], { cwd: root });
  await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('Sign in there')) resolve();
    });
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error('the editor stopped')));
  });

  const browser = await coverage.launch(chromium, 'api-keys');
  try {
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (dialog) => dialog.accept());
    await page.goto(`${PUBLIC}/admin/`);
    const form = page.locator('[data-sign-in]');
    await form.locator('[data-email]').fill('olga@example.com');
    await form.locator('[data-password]').fill(PASSWORD);
    await form.locator('button[type="submit"]').click();
    await page.locator('[data-nav="me"]').click();
    const keys = page.locator('[data-api-keys]');
    await keys.waitFor();
    // The list is fetched after the screen is drawn: wait for it, not only for the screen.
    await keys.locator('[data-api-key-list] li').first().waitFor();
    assert((await keys.locator('[data-api-key-list] li').count()) === 1, 'Me shows the API keys: the owner sees another person\'s');

    // A key that writes and publishes.
    await keys.locator('[data-api-key-name]').fill('Front end');
    await keys.locator('[data-api-key-scope="write"]').check();
    await keys.locator('[data-api-key-scope="publish"]').check();
    await keys.locator('[data-api-key-form] button[type="submit"]').click();
    const secret = await keys.locator('[data-api-key-secret]').inputValue();
    assert(/^uhk_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/.test(secret), 'the new key is shown once');
    await keys.locator('[data-api-key-made] button', { hasText: 'Copy' }).click();
    await keys.locator('[data-api-key-made] button', { hasText: 'Copied' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'api-key-made.png'), fullPage: true });
    await keys.locator('[data-api-key-made] button', { hasText: 'Done' }).click();
    await keys.locator('[data-api-key-secret]').waitFor({ state: 'detached' });
    assert((await keys.locator('[data-api-key-list] li').count()) === 2, 'the key is listed, without its secret');

    // A program uses it.
    const call = (method, path, body) =>
      fetch(`${PUBLIC}/api/v1${path}`, { method, headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const made = await call('PUT', '/page', { page: { slug: 'from-api', title: 'Written by a program', blocks: [{ type: 'hero', content: { title: 'Hello from the API' } }] } });
    assert(made.status === 201, `a page written through the API (${made.status})`);
    assert((await call('POST', '/page/publish', { slug: 'from-api' })).status === 200, 'and published by a call of its own');
    const shown = await (await fetch(`${PUBLIC}/from-api/`)).text();
    assert(shown.includes('Hello from the API'), 'the site shows it');
    const read = await (await fetch(`${PUBLIC}/api/v1/page?slug=from-api`)).json();
    assert(read.page.title === 'Written by a program', 'anyone reads it back without a key');

    // The owner lets in a front end on another site.
    await page.locator('[data-api-origins] textarea').fill('https://front.example\nnot an address');
    await page.locator('[data-api-origins] button[type="submit"]').click();
    await page.locator('[data-api-origins] [role="status"]').waitFor();
    assert((await page.locator('[data-api-origins] textarea').inputValue()) === 'https://front.example', 'only real addresses are kept');
    const preflight = await fetch(`${PUBLIC}/api/v1/pages`, { method: 'OPTIONS', headers: { origin: 'https://front.example', 'access-control-request-method': 'GET' } });
    assert(preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === 'https://front.example', 'its pages may call the API');

    // Its preview address (ADR 0104 d3): the admin's preview link opens a draft there, and the front end reads it with the token.
    await page.locator('[data-api-preview]').fill('https://front.example/preview');
    await page.locator('[data-api-origins] button[type="submit"]').click();
    await page.locator('[data-api-origins] + [role="alert"], section [role="alert"]').first().waitFor();
    await page.locator('[data-api-preview]').fill('https://front.example/preview?slug={slug}&token={token}');
    await page.locator('[data-api-origins] button[type="submit"]').click();
    await page.locator('[data-api-origins] [role="status"]').waitFor();
    const previewMade = await page.evaluate(async () => (await fetch('/api/preview', { method: 'POST', headers: { 'x-uhlaka-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ slug: 'from-api', kind: 'page' }) })).json());
    const outside = new URL(previewMade.outside);
    assert(outside.origin === 'https://front.example' && outside.searchParams.get('slug') === 'from-api', `the preview link names the front end (${previewMade.outside})`);
    const previewed = await (await fetch(`${PUBLIC}/api/v1/page?slug=from-api&preview=${encodeURIComponent(outside.searchParams.get('token'))}`)).json();
    assert(previewed.preview === true && previewed.page.title === 'Written by a program', 'the front end reads the draft with its token, without a key');

    // Removed, the program is shut out.
    await page.reload();
    await page.locator('[data-nav="me"]').click();
    const frontEnd = keys.locator('[data-api-key-list] li', { hasText: 'Front end' });
    await frontEnd.locator('small', { hasText: 'last used' }).waitFor();
    await frontEnd.locator('[data-api-key-remove]').click();
    await frontEnd.waitFor({ state: 'detached' });
    assert((await call('GET', '/me')).status === 401, 'a removed key is nothing');

    // AI agents (ADR 0103): a key made for an agent, sending for review; what to paste carries it; the agent meets the site over MCP.
    const agents = page.locator('[data-ai-agents]');
    assert((await agents.locator('[data-ai-agent-review]').isChecked()) && (await agents.locator('[data-ai-agent-scope="publish"]').isDisabled()), 'an agent sends for review unless told otherwise, and then cannot publish');
    await agents.locator('[data-ai-agent-form] button[type="submit"]').click();
    const pasted = await agents.locator('[data-ai-agent-snippet="claude-code"] pre').textContent();
    const agentKey = /Bearer (uhk_[A-Za-z0-9_-]+)/.exec(pasted)?.[1] ?? '';
    assert(pasted.includes(`${PUBLIC}/api/mcp`) && agentKey, 'what to paste names the address and carries the key');
    assert((await agents.locator('[data-ai-agent-snippet]').count()) === 3, 'for Claude Code, for a JSON file, and for an app that starts a program');
    await agents.locator('[data-ai-agent-snippet="json"] button').click();
    await agents.locator('[data-ai-agent-snippet="json"] button', { hasText: 'Copied' }).waitFor();
    await keys.locator('[data-api-key-list] li', { hasText: 'AI agent' }).waitFor();
    assert((await keys.locator('[data-api-key-list] li', { hasText: 'AI agent' }).textContent()).includes('for review'), 'the agent\'s key is listed with the others, for review');
    if (shots) await page.screenshot({ path: join(shots, 'ai-agents.png'), fullPage: true });
    const mcp = async (method, params, id = 1) => (await fetch(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${agentKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json();
    const met = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
    assert(met.result.serverInfo.name === 'uhlaka', 'an agent meets the site over MCP');
    const tools = (await mcp('tools/list', {}, 2)).result.tools.map((tool) => tool.name);
    assert(tools.includes('write_entry') && !tools.includes('write_page') && !tools.includes('publish_page'), 'an agent for review is not shown what it may not do');
    const home = JSON.parse((await mcp('tools/call', { name: 'read_page', arguments: { slug: 'from-api' } }, 3)).result.content[0].text);
    assert(home.page.title === 'Written by a program', 'and reads the site through the API');
    await agents.locator('[data-ai-agent-ready] > button', { hasText: 'Done' }).click();
    await agents.locator('[data-ai-agent-form]').waitFor();

    // What each key can do (ADR 0108 d3): said in sentences, paused and resumed, with what it did lately.
    const card = agents.locator('[data-agent-key="AI agent"]');
    await card.waitFor();
    const said = await card.textContent();
    assert(said.includes('Writes drafts') && said.includes('Acts as a contributor'), 'each key says what it may do and as whom it acts');
    assert((await agents.locator('[data-agent-key="Translation script"]').textContent()).includes('Acts as Ion (Editor)'), 'the owner sees someone else\'s key, and as whom it acts');
    await card.locator('[data-agent-key-pause]').click();
    await card.locator('[data-agent-key-paused]').waitFor();
    const pausedAnswer = await fetch(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${agentKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping' }) });
    assert(pausedAnswer.status === 403 && (await pausedAnswer.json()).error.includes('paused'), 'a paused key is refused at once, MCP included');
    await card.locator('[data-agent-key-resume]').click();
    await card.locator('[data-agent-key-pause]').waitFor();
    assert((await mcp('ping', {}, 6)).result !== undefined, 'resumed, it works as it did');
    // It writes an entry through MCP: what it did lately says so, and is hidden again.
    const types = JSON.parse((await mcp('tools/call', { name: 'site', arguments: {} }, 8)).result.content[0].text).types;
    const wrote = await mcp('tools/call', { name: 'write_entry', arguments: { type: types[0]?.id ?? 'post', entry: { slug: 'from-an-agent', title: 'From an agent' } } }, 7);
    assert(!wrote.result.isError, `the agent writes an entry (${JSON.stringify(wrote.result)})`);
    await card.locator('[data-agent-key-show]').click();
    await card.locator('[data-agent-key-lately] li', { hasText: 'from-an-agent' }).first().waitFor();
    assert((await card.locator('[data-agent-key-lately]').textContent()).includes('Entry: saved'), 'what it did lately is said in words');
    await card.locator('[data-agent-key-show]').click();
    await card.locator('[data-agent-key-lately]').waitFor({ state: 'detached' });
    await card.locator('[data-agent-key-show]').click();
    await card.locator('[data-agent-key-lately]').waitFor();
    // A second agent is offered a name of its own, and the owner may let it read the activity log (d2).
    assert((await agents.locator('[data-ai-agent-name]').getAttribute('placeholder')) === 'AI agent 2', 'a second agent is offered a name of its own');
    await agents.locator('[data-ai-agent-name]').fill('Log reader');
    await agents.locator('[data-ai-agent-scope="activity"]').check();
    await agents.locator('[data-ai-agent-form] button[type="submit"]').click();
    const readerKey = /Bearer (uhk_[A-Za-z0-9_-]+)/.exec(await agents.locator('[data-ai-agent-snippet="claude-code"] pre').textContent())?.[1] ?? '';
    const log = await (await fetch(`${PUBLIC}/api/v1/activity?key=${encodeURIComponent('AI agent')}`, { headers: { authorization: `Bearer ${readerKey}` } })).json();
    assert(Array.isArray(log.activity) && log.activity.every((line) => line.via === 'AI agent' && !('address' in line)), 'an agent with the scope reads the log, without addresses');
    await agents.locator('[data-agent-key="Log reader"]').waitFor();
    assert((await agents.locator('[data-agent-key="Log reader"]').textContent()).includes('Reads the activity log'), 'and the list says it may');
    if (shots) await agents.locator('[data-agent-keys]').screenshot({ path: join(shots, 'agent-keys.png') });
    await agents.locator('[data-agent-key="Log reader"] [data-agent-key-remove]').click();
    await agents.locator('[data-agent-key="Log reader"]').waitFor({ state: 'detached' });
    await agents.locator('[data-ai-agent-ready] > button', { hasText: 'Done' }).click();
    await agents.locator('[data-ai-agent-form]').waitFor();

    // Webhooks, the owner's: one that cannot be reached waits, says why, and can be sent again.
    const hooks = page.locator('[data-webhooks]');
    await hooks.locator('[data-webhook-url]').fill('https://hooks.invalid/in');
    await hooks.locator('[data-webhook-event="page.published"]').check();
    await hooks.locator('[data-webhook-form] button[type="submit"]').click();
    const hookSecret = await hooks.locator('[data-webhook-secret]').inputValue();
    assert(hookSecret.startsWith('whsec_'), 'a webhook is made, its secret shown once');
    await hooks.locator('[data-webhook-made] button').click();
    await hooks.locator('[data-webhook-test]').click();
    await hooks.locator('[data-delivery="waiting"]').waitFor();
    assert((await hooks.locator('[data-delivery="waiting"]').textContent()).includes('ping'), 'a test that is not taken waits to be sent again');
    await hooks.locator('[data-delivery-again]').first().click();
    await hooks.locator('[data-delivery="waiting"] small', { hasText: 'tries: 2' }).waitFor();
    await hooks.locator('[data-webhook-toggle]').click();
    await hooks.locator('[data-webhook] small', { hasText: 'off' }).waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'webhooks.png'), fullPage: true });
    await hooks.locator('[data-webhook-remove]').click();
    await hooks.locator('[data-webhook]').waitFor({ state: 'detached' });
    assert(true, 'turned off, then removed');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nAPI keys and webhooks work.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

/**
 * A site just installed on a platform with one click (ADR 0087 d3), in a real
 * browser: its address asks for the setup code, a wrong one is refused, the
 * right one opens the first page, and once the site has an owner nobody is
 * asked again.
 *
 *   node e2e/setup-code.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4419;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const CODE = 'B0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4OkA1KFUk=';

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-setup-code-'));
  const shots = process.argv[2];
  // As the image starts it: no command, the address from the platform.
  const env = { ...process.env, UHLAKA_SITE: join(dir, 'site.db'), UHLAKA_PUBLIC: 'http://localhost:4321', RENDER_EXTERNAL_URL: PUBLIC, UHLAKA_SETUP_CODE: CODE };
  const server = spawn('bun', ['src/site/cli.ts', `--port=${PORT}`], { cwd: root, env });
  await new Promise((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk) => (out += chunk).includes('UHLAKA_SETUP_CODE') && resolve());
    server.stderr.on('data', (chunk) => process.stderr.write(chunk));
    server.on('exit', () => reject(new Error(`the site stopped: ${out}`)));
  });
  const browser = await coverage.launch(chromium, 'setup-code');
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${PUBLIC}/`);
    await page.locator('[data-setup-code]').waitFor();
    assert(page.url() === `${PUBLIC}/admin/`, "the site's address leads to its first page");
    if (shots) await page.screenshot({ path: join(shots, 'setup-code.png') });
    await page.fill('[data-code]', 'not the code at all');
    await page.click('[data-setup-code] button');
    await page.locator('[data-setup-code] [role=alert]').waitFor();
    assert(true, 'a wrong code is refused');
    await page.fill('[data-code]', CODE);
    await page.click('[data-setup-code] button');
    await page.locator('[data-link=setup]').waitFor();
    assert(true, 'the right one opens the first page');
    await page.fill('[data-name]', 'Ana');
    await page.fill('[data-site-name]', 'Atelier');
    await page.fill('[data-email]', 'ana@example.com');
    await page.fill('[data-password]', 'a long enough password');
    await page.click('[data-link=setup] button.primary');
    await page.locator('[data-link=setup]').waitFor({ state: 'detached' });
    const other = await browser.newPage();
    await other.goto(`${PUBLIC}/admin/`);
    await other.locator('[data-sign-in]').waitFor();
    assert(!(await other.locator('[data-setup-code]').count()), 'with an owner, the site asks to sign in');
    assert(!errors.length, `no errors in the page ${errors.join(' ')}`);
  } finally {
    await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Two-factor sign-in, in a real browser (ADR 0105): the owner turns it on in
 * Me by the QR code's key and a code, keeps the backup codes, signs out; the
 * sign-in then asks for a code after the password, a wrong one is refused, a
 * right one and a backup code each let her in; she turns it off with a code.
 *
 *   node e2e/two-factor.cjs [folder for screenshots]
 */
const { chromium } = require('playwright');
const coverage = require('./coverage.cjs');
const { spawn, execFileSync } = require('node:child_process');
const { createHmac } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const cli = (...args) => execFileSync('bun', ['src/site/cli.ts', ...args], { cwd: root, encoding: 'utf8' });
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`ok  ${message}`);
};
const PORT = 4471;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'a long enough password';

/** The code an app shows (RFC 6238), written again here so the test does not trust the program's own. */
function code(secret, ahead = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/\s/g, '')) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-2fa-'));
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

  const browser = await coverage.launch(chromium, 'two-factor');
  try {
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    page.on('pageerror', (e) => errors.push(String(e)));
    const signIn = async () => {
      const form = page.locator('[data-sign-in]');
      await form.locator('[data-email]').fill('olga@example.com');
      await form.locator('[data-password]').fill(PASSWORD);
      await form.locator('button[type="submit"]').click();
    };
    // Signing out reloads the admin: wait for the sign-in form it brings, rather than navigating over the reload.
    const signOut = async () => {
      await page.locator('[data-sign-out]').click();
      await page.locator('[data-sign-in]').waitFor();
    };
    await page.goto(`${PUBLIC}/admin/`);
    await signIn();
    await page.locator('[data-nav="me"]').click();
    const box = page.locator('[data-two-factor]');
    await box.locator('[data-two-factor-off]').waitFor();
    assert(true, 'Me says two-factor is off');

    // Started and given up: nothing changes.
    await box.locator('[data-turn-on]').click();
    await box.locator('[data-two-factor-confirm] button', { hasText: 'Cancel' }).click();
    await box.locator('[data-turn-on]').waitFor();
    assert(true, 'starting and cancelling leaves it off');

    // Turning it on: the QR code, the key to type, then a code from the "app".
    await box.locator('[data-turn-on]').click();
    await box.locator('[data-qr] path').waitFor();
    const key = (await box.locator('[data-secret]').textContent()).replace(/\s/g, '');
    assert(/^[A-Z2-7]{32}$/.test(key), 'a QR code and the key written out are shown');
    assert((await box.locator('[data-otpauth]').getAttribute('href')).startsWith('otpauth://totp/'), 'and a link that opens the app on a phone');
    if (shots) await page.screenshot({ path: join(shots, 'two-factor-setup.png'), fullPage: true });
    await box.locator('[data-confirm-code]').fill('000000' === code(key) ? '111111' : '000000');
    await box.locator('[data-confirm]').click();
    await box.locator('[role="alert"]').waitFor();
    assert((await box.locator('[role="alert"]').textContent()).includes('not right'), 'a wrong code does not turn it on');
    await box.locator('[data-confirm-code]').fill(code(key));
    await box.locator('[data-confirm]').click();
    await box.locator('[data-backup-codes]').waitFor();
    const backups = await box.locator('[data-backup-codes] code').allTextContents();
    assert(backups.length === 10, 'ten backup codes are shown once');
    if (shots) await page.screenshot({ path: join(shots, 'two-factor-codes.png'), fullPage: true });
    await box.locator('[data-copy-codes]').click();
    await box.locator('[data-copy-codes]', { hasText: 'Copied' }).waitFor();
    assert((await page.evaluate(() => navigator.clipboard.readText())).split('\n').length === 10, 'the codes are copied, one a line');
    await box.locator('[data-codes-kept]').click();
    assert((await box.locator('[data-two-factor-on]').textContent()).includes('10'), 'Me says it is on, with ten codes left');

    // Signing in again asks for the code.
    await signOut();
    await signIn();
    const codeForm = page.locator('[data-sign-in-code]');
    await codeForm.waitFor();
    assert(true, 'after the password, the sign-in asks for a code');
    if (shots) await page.screenshot({ path: join(shots, 'two-factor-sign-in.png') });
    await codeForm.locator('[data-code]').fill('12345');
    await codeForm.getByRole('button').click();
    await codeForm.locator('[role="alert"]').waitFor();
    assert((await codeForm.locator('[role="alert"]').textContent()).includes('not right'), 'a wrong code is refused');
    // The code of the step just used is not taken again: the next one, as a phone a little ahead shows.
    await codeForm.locator('[data-code]').fill(code(key, 1));
    await codeForm.getByRole('button').click();
    await page.locator('[data-nav="me"]').waitFor();
    assert(true, 'the right code lets her in');

    await signOut();
    await signIn();
    await codeForm.locator('[data-code]').fill(backups[0].toUpperCase());
    await codeForm.getByRole('button').click();
    await page.locator('[data-nav="me"]').click();
    await box.locator('[data-two-factor-on]').waitFor();
    assert((await box.locator('[data-two-factor-on]').textContent()).includes('9'), 'a backup code lets her in once, nine left');

    // New backup codes ask for a code; the old ones stop working.
    await box.locator('[data-manage-code]').fill('nonsense');
    await box.locator('[data-new-codes]').click();
    await box.locator('[role="alert"]').waitFor();
    await box.locator('[data-manage-code]').fill(backups[1]);
    await box.locator('[data-new-codes]').click();
    await box.locator('[data-backup-codes]').waitFor();
    const fresh = await box.locator('[data-backup-codes] code').allTextContents();
    assert(fresh.length === 10 && !fresh.includes(backups[2]), 'ten new backup codes replace the old');
    await box.locator('[data-codes-kept]').click();

    // Turning it off asks for a code.
    await box.locator('[data-manage-code]').fill(backups[2]);
    await box.locator('[data-turn-off]').click();
    await box.locator('[role="alert"]').waitFor();
    assert((await box.locator('[role="alert"]').textContent()).includes('not right'), 'an old backup code no longer works');
    await box.locator('[data-manage-code]').fill(fresh[0]);
    await box.locator('[data-turn-off]').click();
    await box.locator('[data-two-factor-off]').waitFor();
    assert(true, 'turned off with a backup code');
    await signOut();
    await signIn();
    await page.locator('[data-nav="me"]').waitFor();
    assert(true, 'the password alone lets her in again');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nTwo-factor sign-in works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

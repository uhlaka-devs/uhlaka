/**
 * Account security, in a real browser (ADR 0106), with Chromium's virtual
 * authenticator standing in for a phone or a laptop's fingerprint reader:
 * one's sessions listed and the others ended; a passkey added in Me, then
 * signing in with it alone and as the second step after the password; the
 * owner requires a second factor, and someone without one is asked to set
 * it up before anything else; the activity log says who did what; the
 * owner signs someone out everywhere.
 *
 *   node e2e/account-security.cjs [folder for screenshots]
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
const PORT = 4473;
// A passkey belongs to a domain: localhost is one, 127.0.0.1 is not.
const PUBLIC = `http://localhost:${PORT}`;
const PASSWORD = 'a long enough password';

/** A fingerprint reader of Chromium's own, for one page: it says yes at once. */
async function authenticator(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uhlaka-e2e-security-'));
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
       await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: '${PASSWORD}' });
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

  const browser = await coverage.launch(chromium, 'account-security');
  try {
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => errors.push(String(e)));
    await authenticator(page);
    const signIn = async (on, email) => {
      const form = on.locator('[data-sign-in]');
      await form.locator('[data-email]').fill(email);
      await form.locator('[data-password]').fill(PASSWORD);
      await form.locator('button[type="submit"]').click();
    };
    const signOut = async () => {
      await page.locator('[data-sign-out]').click();
      await page.locator('[data-sign-in]').waitFor();
    };
    const me = async () => {
      await page.locator('[data-nav="me"]').click();
      await page.locator('[data-sessions] li').first().waitFor();
    };

    // Two browsers signed in as Olga: Me lists both, and ends the other.
    await page.goto(`${PUBLIC}/admin/`);
    await signIn(page, 'olga@example.com');
    // Without a second factor, a reminder over the screens (ADR 0106 d6), put off for a week on this device.
    const nudge = page.locator('[data-second-factor-nudge]');
    await nudge.waitFor();
    if (shots) await page.screenshot({ path: join(shots, 'second-factor-reminder.png') });
    await nudge.locator('[data-second-factor-nudge-later]').click();
    await nudge.waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('[data-nav="me"]').waitFor();
    assert((await nudge.count()) === 0, 'the reminder to set up a second factor is shown, and put off');
    // "Ready to publish" says so to her, and leads to Me.
    await page.locator('[data-nav="check"]').click();
    await page.locator('[data-finding="secondFactor"][data-state="do"]').waitFor();
    assert(true, 'the site check says that the owner signs in with a password alone');
    const other = await browser.newPage();
    await other.goto(`${PUBLIC}/admin/`);
    await signIn(other, 'olga@example.com');
    await other.locator('[data-nav="me"]').waitFor();
    await me();
    const sessions = page.locator('[data-sessions]');
    assert((await sessions.locator('li').count()) === 2, 'Me lists both browsers she is signed in from');
    assert((await sessions.locator('[data-session="current"]').count()) === 1, 'this one is marked');
    if (shots) await sessions.screenshot({ path: join(shots, 'sessions.png') });
    await sessions.locator('[data-end-others]').click();
    await sessions.locator('[data-sessions-ended]').waitFor();
    assert((await sessions.locator('li').count()) === 1, 'signed out everywhere else');
    await other.reload();
    await other.locator('[data-sign-in]').waitFor();
    assert(true, 'the other browser is asked to sign in again');
    await other.close();

    // A passkey, added in Me.
    const keys = page.locator('[data-passkeys]');
    await keys.locator('[data-no-passkeys]').waitFor();
    await keys.locator('[data-passkeys-password]').fill(PASSWORD);
    await keys.locator('[data-passkey-name]').fill('Work laptop');
    await keys.locator('[data-add-passkey-go]').click();
    await keys.locator('[data-passkey="Work laptop"]').waitFor();
    assert(true, 'a passkey is added and listed by its name');
    if (shots) await keys.screenshot({ path: join(shots, 'passkeys.png') });

    // Alone: no address, no password.
    await signOut();
    if (shots) await page.locator('[data-sign-in]').screenshot({ path: join(shots, 'sign-in-passkey.png') });
    await page.locator('[data-sign-in-passkey]').click();
    await page.locator('[data-nav="me"]').waitFor();
    assert(true, 'the passkey alone signs her in');

    // After the password, the passkey is the second step.
    await signOut();
    await signIn(page, 'olga@example.com');
    const step = page.locator('[data-sign-in-code]');
    await step.waitFor();
    assert((await step.locator('[data-code]').count()) === 0, 'after the password, no code is asked: she has no app');
    await step.locator('[data-code-passkey]').click();
    await page.locator('[data-nav="me"]').waitFor();
    assert(true, 'her passkey is the second step');

    // Inviting someone offers the rule for everyone; she takes it.
    await page.locator('[data-nav="people"]').click();
    await page.locator('[data-invite-email]').fill('ana@example.com');
    await page.locator('[data-invite] button[type="submit"]').click();
    const offer = page.locator('[data-suggest-second-factor]');
    await offer.waitFor();
    if (shots) await offer.screenshot({ path: join(shots, 'suggest-second-factor.png') });
    await offer.locator('[data-suggest-require]').click();
    await offer.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('[data-require-second-factor]')?.checked === true);
    assert(true, 'after an invitation, the owner is offered the rule, and requires a second factor');

    // Ion has none: he may only set one up.
    await signOut();
    await signIn(page, 'ion@example.com');
    const needed = page.locator('[data-second-factor-needed]');
    await needed.waitFor();
    assert(true, 'Ion is asked to set up a second factor first');
    if (shots) await page.screenshot({ path: join(shots, 'second-factor-needed.png'), fullPage: true });
    await needed.locator('[data-second-factor-go]').click();
    await needed.locator('[role="alert"]').waitFor();
    assert(true, 'and cannot go on without one');
    await needed.locator('[data-passkeys-password]').fill(PASSWORD);
    await needed.locator('[data-passkey-name]').fill('Ion\'s phone');
    await needed.locator('[data-add-passkey-go]').click();
    await needed.locator('[data-passkey="Ion\'s phone"]').waitFor();
    await needed.locator('[data-second-factor-go]').click();
    await page.locator('[data-nav="me"]').waitFor();
    assert(true, 'with a passkey, he goes on to the admin');

    // The activity log, for the owner.
    await signOut();
    await signIn(page, 'olga@example.com');
    await step.locator('[data-code-passkey]').click();
    await page.locator('[data-nav="people"]').click();
    const log = page.locator('[data-activity]');
    await log.locator('[data-activity-line]').first().waitFor();
    for (const action of ['signed-in', 'signed-out', 'sessions.ended', 'passkey.added', 'second-factor.required'])
      assert((await log.locator(`[data-activity-line="${action}"]`).count()) > 0, `the activity log says ${action}`);
    if (shots) await log.screenshot({ path: join(shots, 'activity.png') });
    const ionId = await log.locator('[data-activity-who] option', { hasText: 'Ion' }).getAttribute('value');
    await log.locator('[data-activity-who]').selectOption(ionId);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-activity] tbody tr td:nth-child(2)')].every((cell) => cell.textContent.startsWith('Ion')));
    assert((await log.locator('[data-activity-line="passkey.added"]').count()) === 1, 'one person\'s lines alone');

    // The security screen (ADR 0133): every check on one page, each leading to where it is fixed; looking takes the dot away.
    await page.locator('[data-nav="security"]').click();
    const screen = page.locator('[data-screen="security"]');
    await screen.locator('[data-security-summary]').waitFor();
    assert((await screen.locator('[data-security-check]').count()) === 9, 'the security screen shows its nine checks');
    for (const id of ['https', 'secondFactor', 'people', 'sessions', 'keys', 'extensions', 'backups', 'proxy', 'version'])
      assert((await screen.locator(`[data-security-check="${id}"] p`).first().textContent()).trim().length > 0, `the check ${id} says what it found`);
    assert((await page.locator('[data-security-dot]').count()) === 0, 'no dot beside Security once she looked');
    if (shots) await screen.screenshot({ path: join(shots, 'security-screen.png') });
    await screen.locator('[data-security-again]').click();
    await page.waitForFunction(() => !document.querySelector('[data-security-again]')?.disabled);
    assert(true, 'the checks run again on asking');
    const go = screen.locator('[data-security-go]');
    if ((await go.count()) > 0) {
      await go.first().click();
      await screen.waitFor({ state: 'detached' });
      assert(true, 'a check leads to the screen where it is fixed');
    }
    await page.locator('[data-nav="people"]').click();

    // The update button (ADR 0167), its server answers given here: this server has no newer release, and no systemd.
    let answer = null;
    let posted = 0;
    await page.route('**/api/security/update', (route) => {
      if (route.request().method() === 'POST') {
        posted++;
        return route.fulfill({ json: { asked: '2026-12-27T10:00:00.000Z' } });
      }
      const json = answer();
      // null: the site is restarting, and nothing answers.
      return json ? route.fulfill({ json }) : route.abort();
    });
    const base = { version: '1.0.0-beta.1', latest: '1.0.0-beta.2', newer: true, notes: { name: 'Uhlaka 1.0.0-beta.2', url: 'https://github.com/uhlaka-devs/uhlaka/releases/tag/v1.0.0-beta.2', body: '## Fixed\n- The update button.' }, way: 'button', status: null, asked: '' };
    const update = page.locator('[data-program-update]');
    const openSecurity = async () => {
      await page.locator('[data-nav="people"]').click();
      await page.locator('[data-nav="security"]').click();
      await update.waitFor();
    };
    // Where the admin cannot update: the command for that installation.
    answer = () => ({ ...base, way: 'docker' });
    await openSecurity();
    assert((await update.locator('[data-update-command]').textContent()).includes('docker compose up -d --build'), 'in a container, the command to update it');
    await update.locator('summary').click();
    assert((await update.textContent()).includes('The update button.'), 'what the new version brings');
    // The button, a change of mind, then yes; the server says it failed.
    answer = () => base;
    await openSecurity();
    await update.locator('[data-update-button]').click();
    await update.getByRole('button', { name: 'Cancel' }).click();
    await update.locator('[data-update-button]').click();
    if (shots) await update.screenshot({ path: join(shots, 'update-confirm.png') });
    await update.locator('[data-update-yes]').click();
    await update.locator('[data-update-running]').waitFor();
    answer = () => ({ ...base, status: { state: 'failed', at: '2026-12-27T10:00:05.000Z', from: '1.0.0-beta.1', message: 'the signature of release v1.0.0-beta.2 does not hold.' } });
    await update.locator('[data-update-failed]').waitFor();
    assert(posted === 1 && (await update.locator('[data-update-failed]').textContent()).includes('does not hold'), 'asked once; a failure says why');
    // Asked again: nothing newer was found.
    answer = () => base;
    await openSecurity();
    await update.locator('[data-update-button]').click();
    await update.locator('[data-update-yes]').click();
    answer = () => ({ ...base, status: { state: 'newest', at: '2026-12-27T10:00:05.000Z', from: '1.0.0-beta.1' } });
    await page.waitForFunction(() => document.querySelector('[data-program-update] [role="status"]')?.textContent.includes('nothing was changed'));
    // Opened while an update goes on: it waits, through the restart, for the new version.
    let restarting = true;
    answer = () => ({ ...base, asked: '2026-12-27T10:00:00.000Z', status: { state: 'running', at: '2026-12-27T10:00:01.000Z', from: '1.0.0-beta.1' } });
    await openSecurity();
    await update.locator('[data-update-running]').waitFor();
    answer = () => {
      if (restarting) {
        restarting = false;
        return null;
      }
      return { ...base, version: '1.0.0-beta.2', newer: false, status: { state: 'updated', at: '2026-12-27T10:00:09.000Z', from: '1.0.0-beta.1', to: '1.0.0-beta.2' } };
    };
    await update.locator('[data-update-done]').waitFor({ timeout: 20000 });
    assert((await update.locator('[data-update-done]').textContent()).includes('1.0.0-beta.2'), 'the page waits for the site to come back, then says the new version');
    await page.unroute('**/api/security/update');
    await page.locator('[data-nav="people"]').click();

    // Signed out everywhere, by the owner; Ion's passkey removed with "turn off two-factor".
    const ion = page.locator('[data-user="ion@example.com"]');
    await ion.locator('[data-sign-out-everywhere]').click();
    await ion.locator('[data-two-factor-off]').click();
    await ion.locator('[data-has-passkeys]').waitFor({ state: 'detached' });
    assert(true, 'the owner signs Ion out everywhere and turns his second factor off');
    await page.locator('[data-require-second-factor]').uncheck();
    await page.waitForFunction(() => !document.querySelector('[data-require-second-factor]').checked);

    // Olga removes her passkey.
    await me();
    await keys.locator('[data-passkeys-password]').fill(PASSWORD);
    await keys.locator('[data-remove-passkey]').click();
    await keys.locator('[data-no-passkeys]').waitFor();
    assert(true, 'her passkey is removed');

    assert(errors.length === 0, `no errors in the browser ${errors.join(' | ')}`);
  } catch (error) {
    if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
    server.kill();
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('\nAccount security works.');
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

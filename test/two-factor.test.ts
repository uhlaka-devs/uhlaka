/**
 * Two-factor sign-in (ADR 0105): codes as every app makes them, turned on and
 * off by the person in Me, asked after the password, counted with the wrong
 * passwords, and the ways back when the phone is lost.
 */
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { main } from '../src/site/cli.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { backupHash, base32, fromBase32, newBackupCodes, newTotpSecret, otpauthUri, stepAt, totpCode, totpStep } from '../src/site/totp.ts';
import plain from '../styles/plain.json';
import { qrMatrix, qrPath } from '../src/admin/qr.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-2fa-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';

describe('the codes', () => {
  test('RFC 6238: the test vectors for SHA-1, in six digits', () => {
    // The RFC's secret is the ASCII "12345678901234567890"; its eight-digit codes end in these six.
    const secret = base32(new TextEncoder().encode('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totpCode(secret, stepAt(59_000))).toBe('287082');
    expect(totpCode(secret, stepAt(1_111_111_109_000))).toBe('081804');
    expect(totpCode(secret, stepAt(1_234_567_890_000))).toBe('005924');
    expect(totpCode(secret, stepAt(2_000_000_000_000))).toBe('279037');
    expect(totpCode(secret, stepAt(20_000_000_000_000))).toBe('353130');
  });

  test('Base32 both ways, and a step either side is taken', () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32(fromBase32(secret))).toBe(secret);
    expect(() => fromBase32('not base32!')).toThrow('not Base32');
    const now = Date.now();
    const here = stepAt(now);
    expect(totpStep(secret, totpCode(secret, here), now)).toBe(here);
    expect(totpStep(secret, ` ${totpCode(secret, here - 1).slice(0, 3)} ${totpCode(secret, here - 1).slice(3)} `, now)).toBe(here - 1);
    expect(totpStep(secret, totpCode(secret, here + 1), now)).toBe(here + 1);
    expect(totpStep(secret, totpCode(secret, here - 2), now)).toBeNull();
    expect(totpStep(secret, 'abcdef', now)).toBeNull();
    expect(otpauthUri('Ana: shop', 'ana@example.com', secret)).toBe(`otpauth://totp/Ana%20%20shop:ana%40example.com?secret=${secret}&issuer=Ana%20%20shop&algorithm=SHA1&digits=6&period=30`);
  });

  test('ten backup codes, easy to read, kept as a hash however they are typed', () => {
    const codes = newBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    const code = codes[0] as string;
    expect(backupHash(code.toUpperCase().replace('-', ' '))).toBe(backupHash(code));
  });
});

describe('how long a code is taken', () => {
  test('its own 30 seconds, the step before and the step after; never two steps away, or a code of another length', () => {
    const secret = newTotpSecret();
    const now = Date.parse('2026-12-22T10:00:10Z');
    const here = stepAt(now);
    for (const step of [here - 1, here, here + 1]) expect(totpStep(secret, totpCode(secret, step), now)).toBe(step);
    for (const step of [here - 3, here - 2, here + 2, here + 3]) expect(totpStep(secret, totpCode(secret, step), now)).toBeNull();
    const code = totpCode(secret, here);
    expect(totpStep(secret, code.slice(0, 5), now)).toBeNull();
    expect(totpStep(secret, `${code}0`, now)).toBeNull();
    expect(totpStep(secret, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(here);
  });
});

describe('the QR code the admin draws', () => {
  test('the smallest version that holds the text, up to 10; the finder patterns in three corners', () => {
    expect(qrMatrix('a')?.length).toBe(21);
    const uri = otpauthUri('Atelier', 'ana@example.com', newTotpSecret());
    const matrix = qrMatrix(uri) as boolean[][];
    expect(matrix.length).toBeGreaterThanOrEqual(41);
    for (const [x, y] of [
      [0, 0],
      [matrix.length - 7, 0],
      [0, matrix.length - 7],
    ] as const)
      expect([0, 1, 2, 3, 4, 5, 6].map((i) => (matrix[y + i] as boolean[])[x + 3])).toEqual([true, false, true, true, true, false, true]);
    expect(qrMatrix('z'.repeat(213))?.length).toBe(57);
    expect(qrMatrix('z'.repeat(214))).toBeNull();
    // The same mask chosen each time, and drawn with the quiet zone around it.
    expect(qrMatrix(uri)).toEqual(matrix);
    expect(qrPath(qrMatrix('a') as boolean[][]).size).toBe(29);
  });
});

describe('the served admin', () => {
  const PUBLIC = 'https://cms.example.com';
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;

  const call = async (method: string, path: string, body?: unknown, cookie = '') => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: response.status, data: (await response.json()) as Record<string, unknown>, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
  };
  const signIn = (email = 'ana@example.com') => call('POST', '/api/session', { email, password: PASSWORD });
  /** A code the app shows for a step not used yet: the next one, as a phone a little ahead shows. */
  const codeFor = (secret: string, ahead = 0) => totpCode(secret, stepAt() + ahead);

  /** Ana, the owner, signed in, with two-factor turned on; her secret, her backup codes and her cookie. */
  async function turnedOn() {
    const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
    const cookie = (await signIn()).cookie;
    const other = `uhlaka_session=${await store.startSession(ana.id)}`;
    const started = await call('POST', '/api/me/two-factor', {}, cookie);
    const secret = String(started.data.secret);
    expect(started.data.uri).toBe(`otpauth://totp/Atelier:ana%40example.com?secret=${secret}&issuer=Atelier&algorithm=SHA1&digits=6&period=30`);
    expect((await call('PUT', '/api/me/two-factor', { code: '000000' === codeFor(secret) ? '111111' : '000000' }, cookie)).data.error).toContain('not right');
    const on = await call('PUT', '/api/me/two-factor', { code: codeFor(secret) }, cookie);
    expect(on.data).toMatchObject({ on: true, codesLeft: 10, me: { twoFactor: true } });
    const codes = on.data.backupCodes as string[];
    expect(codes).toHaveLength(10);
    // Signed out everywhere else; this session stays.
    expect((await call('GET', '/api/state', undefined, other)).status).toBe(401);
    expect((await call('GET', '/api/state', undefined, cookie)).status).toBe(200);
    return { ana, secret, codes, cookie };
  }

  beforeEach(async () => {
    siteDir = await mkdtemp(join(tmpdir(), 'uhlaka-2fa-served-'));
    store = await Store.open(join(siteDir, 'site.db'));
    await store.setSite({ name: 'Atelier', types: [postsType()] });
    await store.setSiteStyle(plain);
    editor = await startEditor(store, { listen: false, public: `${PUBLIC}/` });
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(siteDir, { recursive: true, force: true });
  });

  test('turned on with a right code; then signing in asks for one after the password', async () => {
    const { secret, codes } = await turnedOn();
    // Nothing is kept of the codes but their hashes.
    for (const file of ['site.db', 'site.db-wal']) if (await Bun.file(join(siteDir, file)).exists()) expect(await Bun.file(join(siteDir, file)).text()).not.toContain(codes[0] as string);

    const first = await signIn();
    expect(first).toMatchObject({ status: 200, cookie: '', data: { twoFactor: true } });
    const ticket = String(first.data.ticket);
    expect((await call('POST', '/api/session', { ticket, code: 'nonsense' })).data).toEqual({ error: 'that code is not right', twoFactor: true });
    // The code taken, kept: computed again it may fall in the next step and be a new one.
    const taken = codeFor(secret, 1);
    const inside = await call('POST', '/api/session', { ticket, code: taken });
    expect(inside.status).toBe(200);
    expect(inside.cookie).toStartWith('uhlaka_session=');
    expect((await call('GET', '/api/state', undefined, inside.cookie)).status).toBe(200);
    // A ticket works once; a code is not taken twice.
    expect((await call('POST', '/api/session', { ticket, code: taken })).status).toBe(401);
    const again = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket: again, code: taken })).data.error).toBe('that code is not right');
    expect((await call('POST', '/api/session', { ticket: 'made up', code: codeFor(secret) })).data).toMatchObject({ signIn: true });

    // A backup code instead of the app, once.
    const backup = await call('POST', '/api/session', { ticket: again, code: (codes[0] as string).toUpperCase() });
    expect(backup.status).toBe(200);
    const third = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket: third, code: codes[0] })).status).toBe(401);
    expect((await call('GET', '/api/me/two-factor', undefined, backup.cookie)).data).toMatchObject({ on: true, codesLeft: 9 });
  });

  test('wrong codes are counted with wrong passwords', async () => {
    await turnedOn();
    const ticket = String((await signIn()).data.ticket);
    // One wrong code was typed while turning it on; eight more here.
    for (let i = 0; i < 8; i++) await call('POST', '/api/session', { ticket, code: '12345' });
    // The tenth wrong one, then the address is held back, password and code alike.
    expect((await call('POST', '/api/session', { ticket, code: '12345' })).status).toBe(401);
    expect((await call('POST', '/api/session', { ticket, code: '12345' })).status).toBe(429);
    expect((await signIn()).status).toBe(429);
  });

  test('a right password does not forget the wrong codes before it', async () => {
    await turnedOn();
    for (let round = 0; round < 2; round++) {
      const ticket = String((await signIn()).data.ticket);
      for (let i = 0; i < 5; i++) await call('POST', '/api/session', { ticket, code: '12345' });
    }
    expect((await signIn()).status).toBe(429);
  });

  test('new backup codes and turning it off each ask for a code', async () => {
    const { secret, cookie } = await turnedOn();
    expect((await call('POST', '/api/me/two-factor', {}, cookie)).data.error).toBe('two-factor is already on');
    expect((await call('POST', '/api/me/two-factor/codes', { code: 'wrong' }, cookie)).data.error).toBe('that code is not right');
    const taken = codeFor(secret, 1);
    const fresh = await call('POST', '/api/me/two-factor/codes', { code: taken }, cookie);
    expect(fresh.data).toMatchObject({ on: true, codesLeft: 10 });
    expect((await call('POST', '/api/me/two-factor/off', { code: taken }, cookie)).data.error).toBe('that code is not right');
    const off = await call('POST', '/api/me/two-factor/off', { code: (fresh.data.backupCodes as string[])[3] }, cookie);
    expect(off.data).toMatchObject({ on: false, codesLeft: 0, me: { twoFactor: false } });
    expect(await store.backupCodesLeft((await store.users())[0]?.id ?? '')).toBe(0);
    expect((await call('POST', '/api/me/two-factor/off', { code: '123456' }, cookie)).data.error).toBe('two-factor is not on');
    expect((await signIn()).cookie).toStartWith('uhlaka_session=');
    expect((await call('PUT', '/api/me/two-factor', { code: '123456' }, cookie)).data.error).toBe('that took too long; start again');
    expect((await call('GET', '/api/me/two-factor/nothing', undefined, cookie)).status).toBe(404);
  });

  test('a new-password link asks for the code too; the owner turns off someone else\'s', async () => {
    const { ana, secret } = await turnedOn();
    const reset = await store.makeLink('reset', ana.id, 72);
    const used = await call('POST', '/api/link/use', { secret: reset, password: `${PASSWORD}!` });
    expect(used).toMatchObject({ cookie: '', data: { twoFactor: true } });
    const owner = await call('POST', '/api/session', { ticket: used.data.ticket, code: codeFor(secret, 1) });
    expect(owner.status).toBe(200);

    const ion = await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    const ionSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    await store.setTwoFactor(ion.id, ionSecret, 0, []);
    expect((await call('POST', '/api/session', { email: 'ion@example.com', password: PASSWORD })).data.twoFactor).toBe(true);
    // An editor cannot; the owner can, for others only.
    const ionIn = await call('POST', '/api/session', { ticket: (await call('POST', '/api/session', { email: 'ion@example.com', password: PASSWORD })).data.ticket, code: codeFor(ionSecret) });
    expect((await call('POST', '/api/users/two-factor/off', { id: ana.id }, ionIn.cookie)).status).toBe(403);
    expect((await call('POST', '/api/users/two-factor/off', { id: ana.id }, owner.cookie)).data.error).toBe('turn your own off in Me, with a code');
    expect((await call('POST', '/api/users/two-factor/off', { id: 'nobody' }, owner.cookie)).status).toBe(404);
    const listed = await call('POST', '/api/users/two-factor/off', { id: ion.id }, owner.cookie);
    expect((listed.data.users as { email: string; twoFactor: boolean }[]).map((u) => [u.email, u.twoFactor])).toEqual([
      ['ana@example.com', true],
      ['ion@example.com', false],
    ]);
    expect((await call('POST', '/api/session', { email: 'ion@example.com', password: PASSWORD })).cookie).toStartWith('uhlaka_session=');
    // Removing someone removes theirs.
    await store.setTwoFactor(ion.id, ionSecret, 0, ['aaaaa-aaaa-aaaaa']);
    await store.removeUser(ion.id);
    expect(await store.twoFactor(ion.id)).toBeNull();
    expect(await store.backupCodesLeft(ion.id)).toBe(0);
  });

  test('a ticket whose person turned it off meanwhile signs in without a code', async () => {
    const { ana } = await turnedOn();
    const ticket = String((await signIn()).data.ticket);
    await store.deleteTwoFactor(ana.id);
    expect((await call('POST', '/api/session', { ticket, code: '' })).cookie).toStartWith('uhlaka_session=');
  });
});

describe('the command line', () => {
  test('reset-link also turns two-factor off, and says so', async () => {
    const said: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((...words: unknown[]) => void said.push(words.join(' ')));
    try {
      const db = join(dir, 'cli.db');
      await main(['init', db]);
      const store = await Store.open(db);
      const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
      await store.setTwoFactor(ana.id, newTotpSecret(), 0, []);
      await store.close();
      await main(['reset-link', db, 'ana@example.com', '--public=https://cms.example.com']);
      expect(said.join('\n')).toContain('Two-factor sign-in is now off for ana@example.com');
      const check = await Store.open(db);
      expect(await check.twoFactor(ana.id)).toBeNull();
      await check.close();
    } finally {
      log.mockRestore();
    }
  });
});

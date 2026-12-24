/**
 * The sign-in hardened (audit of 2026-12-18; ADR 0106 and ADR 0138, amended):
 * one regression test for each of the seven findings, each written to fail
 * on the code before its fix.
 */
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import crypto from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { describeIssuer, describeProvider, type Description, finishWith, forgetKeys, startWith, verifyWith } from '../src/parts/visitors/oidc.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { backupHash, newBackupCodes, newTotpSecret, stepAt, totpCode, totpStep } from '../src/site/totp.ts';
import plain from '../styles/plain.json';
import { Authenticator, PUBLIC, RP } from './authenticator.ts';
import { fakeProvider } from './fake-provider.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-hardening-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';

describe('the served admin', () => {
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;

  const call = async (method: string, path: string, body?: unknown, cookie = '', ip = '203.0.113.7', headers: Record<string, string> = { origin: PUBLIC }) => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: RP, 'x-uhlaka-request': '1', ...headers, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      ip,
    );
    const text = await response.text();
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // A redirect or a page.
    }
    return { status: response.status, data, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
  };
  const signIn = (ip = '203.0.113.7', email = 'ana@example.com', password = PASSWORD) => call('POST', '/api/session', { email, password }, '', ip);

  async function withTwoFactor() {
    const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
    const cookie = (await signIn()).cookie;
    const secret = String((await call('POST', '/api/me/two-factor', {}, cookie)).data.secret);
    const on = await call('PUT', '/api/me/two-factor', { code: totpCode(secret, stepAt()) }, cookie);
    expect(on.status).toBe(200);
    return { ana, secret, cookie, codes: on.data.backupCodes as string[] };
  }

  beforeEach(async () => {
    siteDir = await mkdtemp(join(dir, 'served-'));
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

  test('1. the TOTP secret is sealed at rest (AES-256-GCM), for its person only; schema step 19 seals an older site\'s', async () => {
    const { ana, secret } = await withTwoFactor();
    const [row] = await store.database().rows<{ secret: string }>('SELECT secret FROM two_factor');
    expect(row?.secret).toStartWith('v1.');
    expect(row?.secret).not.toContain(secret);
    for (const file of ['site.db', 'site.db-wal']) if (await Bun.file(join(siteDir, file)).exists()) expect(await Bun.file(join(siteDir, file)).text()).not.toContain(secret);
    // Opened only to check a code.
    expect((await store.twoFactor(ana.id))?.secret).toBe(secret);
    // Moved to another person's row, it does not open.
    const ion = await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    await store.setTwoFactor(ion.id, newTotpSecret(), 0, []);
    await store.database().run('UPDATE two_factor SET secret = ? WHERE id = ?', [row?.secret, ion.id]);
    expect(store.twoFactor(ion.id)).rejects.toThrow();

    // A site as a program before 2026-12-18 left it: the secret as it is, schema version 17.
    await store.database().run('UPDATE two_factor SET secret = ? WHERE id = ?', [secret, ana.id]);
    await store.database().run('DELETE FROM two_factor WHERE id = ?', [ion.id]);
    await store.database().run("UPDATE meta SET value = '18' WHERE key = 'schema'");
    editor.stop();
    await store.close();
    const said: string[] = [];
    store = await Store.open(join(siteDir, 'site.db'), { log: (line) => said.push(line) });
    editor = await startEditor(store, { listen: false, public: `${PUBLIC}/` });
    expect(said.join('\n')).toContain('schema version 19');
    const [after] = await store.database().rows<{ secret: string }>('SELECT secret FROM two_factor');
    expect(after?.secret).toStartWith('v1.');
    expect((await store.twoFactor(ana.id))?.secret).toBe(secret);
    // And its person signs in with the app as before.
    const ticket = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket, code: totpCode(secret, stepAt() + 1) })).status).toBe(200);
  });

  test('2. backup codes: 64 bits drawn without bias, kept as an HMAC under the site\'s key; the old ones stay valid until used', async () => {
    // Bytes of 248 and more are passed over: 255 % 31 would make "h" likelier than the rest.
    const draws = newBackupCodes((size) => new Uint8Array(size).map((_, i) => (i % 2 === 0 ? 255 : 30)));
    for (const code of draws) expect(code).toBe('99999-9999-9999');
    const codes = newBackupCodes();
    for (const code of codes) expect(code.replace(/-/g, '')).toHaveLength(13);
    expect(13 * Math.log2(31)).toBeGreaterThanOrEqual(64);

    const { ana, secret, cookie } = await withTwoFactor();
    const fresh = await call('POST', '/api/me/two-factor/codes', { code: totpCode(secret, stepAt() + 1) }, cookie);
    const given = fresh.data.backupCodes as string[];
    const kept = await store.database().rows<{ hash: string; version: number }>('SELECT hash, version FROM two_factor_codes');
    expect(kept).toHaveLength(10);
    for (const row of kept) expect(Number(row.version)).toBe(2);
    // Not the plain SHA-256 a leaked table could be searched for.
    expect(kept.map((r) => r.hash)).not.toContain(backupHash(given[0] as string));

    // A code made before 2026-12-18 (version 1, ten letters) still signs in, once.
    await store.database().run('INSERT INTO two_factor_codes (hash, user_id, version) VALUES (?, ?, 1)', [backupHash('abcde-fghjk'), ana.id]);
    const ticket = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket, code: 'ABCDE FGHJK' })).status).toBe(200);
    const again = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket: again, code: 'abcde-fghjk' })).status).toBe(401);
    // A new one, too.
    const third = String((await signIn()).data.ticket);
    expect((await call('POST', '/api/session', { ticket: third, code: given[0] })).status).toBe(200);
  });

  test('3. a passkey\'s question is taken in one step: two answers at once with a synced passkey (count 0), only one signs in', async () => {
    await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
    const cookie = (await signIn()).cookie;
    const device = new Authenticator();
    const asked = (await call('POST', '/api/me/passkeys', { password: PASSWORD }, cookie)).data.options as { challenge: string };
    expect((await call('PUT', '/api/me/passkeys', { name: 'Phone', response: device.create(asked.challenge) }, cookie)).status).toBe(200);
    const question = (await call('POST', '/api/session/passkey/options', {})).data.options as { challenge: string };
    // A synced passkey says 0 each time: the count cannot tell the two apart.
    const one = device.get(question.challenge, { count: 0 });
    const two = device.get(question.challenge, { count: 0 });
    const answers = await Promise.all([call('POST', '/api/session/passkey', { response: one }), call('POST', '/api/session/passkey', { response: two })]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
    expect(answers.filter((a) => a.cookie.startsWith('uhlaka_session=')).length).toBe(1);
  });

  test('4. wrong tries count for one account from one place, and from one place for all: nobody locks another out', { timeout: 60_000 }, async () => {
    const { secret } = await withTwoFactor();
    await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    // Ten wrong passwords for Ion from one place.
    for (let i = 0; i < 10; i++) expect((await signIn('198.51.100.9', 'ion@example.com', 'wrong password!')).status).toBe(401);
    expect((await signIn('198.51.100.9', 'ion@example.com')).status).toBe(429);
    // Ion, from home, is not stopped by them.
    expect((await signIn('192.0.2.44', 'ion@example.com')).cookie).toStartWith('uhlaka_session=');
    // One place, every account: fifty wrong tries, then even a right password from there waits.
    for (let i = 0; i < 50; i++) await signIn('198.51.100.20', `nobody${i}@example.com`, 'wrong password!');
    expect((await signIn('198.51.100.20', 'ion@example.com')).status).toBe(429);
    // IPv6 is counted by its /64: a new address in the same network is the same place.
    for (let i = 1; i <= 10; i++) await signIn(`2001:db8:1:2::${i}`, 'ion@example.com', 'wrong password!');
    expect((await signIn('2001:db8:1:2::99', 'ion@example.com')).status).toBe(429);
    expect((await signIn('2001:db8:1:3::1', 'ion@example.com')).cookie).toStartWith('uhlaka_session=');
    // The code after the password, the same way.
    const ticket = String((await signIn('198.51.100.30')).data.ticket);
    for (let i = 0; i < 10; i++) await call('POST', '/api/session', { ticket, code: '000000' === totpCode(secret, stepAt()) ? '111111' : '000000' }, '', '198.51.100.30');
    expect((await call('POST', '/api/session', { ticket, code: totpCode(secret, stepAt() + 1) }, '', '198.51.100.30')).status).toBe(429);
    const elsewhere = String((await signIn('192.0.2.45')).data.ticket);
    expect((await call('POST', '/api/session', { ticket: elsewhere, code: totpCode(secret, stepAt() + 1) }, '', '192.0.2.45')).status).toBe(200);
  });

  test('5. a change is refused unless its Origin, or else its Referer, is the admin\'s address, exactly', async () => {
    await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
    const body = { email: 'ana@example.com', password: PASSWORD };
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { origin: 'https://sub.cms.example.com' })).status).toBe(403);
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { origin: 'http://cms.example.com' })).status).toBe(403);
    // Neither header: refused.
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', {})).status).toBe(403);
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { referer: 'https://evil.example/admin/' })).status).toBe(403);
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { referer: 'not an address' })).status).toBe(403);
    // The Referer, when the browser sent no Origin; a browser's own same-origin, when it sent neither.
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { referer: `${PUBLIC}/admin/` })).status).toBe(200);
    // The admin's own calls always carry its Origin: an opaque one ("null") is refused there.
    expect((await call('POST', '/api/session', body, '', '1.1.1.1', { origin: 'null', 'sec-fetch-site': 'same-origin' })).status).toBe(403);
    const cookie = (await call('POST', '/api/session', body)).cookie;
    // Signed in, a change without an Origin is refused; a read is not.
    expect((await call('PUT', '/api/site', { name: 'Taken' }, cookie, '1.1.1.1', {})).status).toBe(403);
    expect((await call('GET', '/api/state', undefined, cookie, '1.1.1.1', {})).status).toBe(200);
    // The public API with the admin's session, and the admin bar's form to sign out.
    expect((await call('PUT', '/api/v1/page', { slug: 'x', title: 'X', blocks: [] }, cookie, '1.1.1.1', {})).status).toBe(403);
    const out = await editor.fetch(new Request(`${PUBLIC}/admin/sign-out`, { method: 'POST', headers: { host: RP, cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: '' }));
    expect(out.status).toBe(403);
  });

  test('6. a code is compared with crypto.timingSafeEqual, a TOTP code and a backup code alike', async () => {
    const spy = spyOn(crypto, 'timingSafeEqual');
    try {
      const secret = newTotpSecret();
      const now = Date.now();
      expect(totpStep(secret, totpCode(secret, stepAt(now)), now)).toBe(stepAt(now));
      // All three steps compared, whichever matched, each on buffers of the same length.
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
      for (const [a, b] of spy.mock.calls) expect((a as Buffer).length).toBe((b as Buffer).length);
      spy.mockClear();
      const { ana, codes } = await withTwoFactor();
      spy.mockClear();
      expect(await store.useBackupCode(ana.id, codes[0] as string)).toBe(true);
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(10);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('visitors', () => {
  const SITE = 'https://example.com';
  async function site(name: string) {
    const store = await Store.open(join(dir, `${name}.db`));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: SITE });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, google: true }, providers: { google: { id: 'google-app', secret: 'google-secret' } } });
    return store;
  }
  async function visitor(store: Store, email: string) {
    const at = new Date().toISOString();
    await store.database().run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', [crypto.randomUUID(), email, 'Ana', await Bun.password.hash(PASSWORD, { algorithm: 'argon2id' }), 'en', at, at]);
  }
  const form = (fields: Record<string, string>, headers: Record<string, string> = { origin: SITE }) =>
    ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() }) as RequestInit;

  test('3. the OIDC state is taken in one step: the same answer twice at once signs in once', async () => {
    forgetKeys();
    const store = await site('state');
    const fake = await fakeProvider();
    let nonce = '';
    // The provider answers every exchange of the code, as a replayed answer would get.
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url !== 'https://oauth2.googleapis.com/token') return fake.fetch(input, init);
      const now = Math.floor(Date.now() / 1000);
      return Response.json({ id_token: await fake.sign({ iss: 'https://accounts.google.com', aud: 'google-app', iat: now, exp: now + 600, sub: 'g-1', email: 'new@example.com', email_verified: true, nonce }) });
    }) as typeof fetch;
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fetcher });
    try {
      const started = await runtime.fetch(new Request(`${SITE}/_/account/with/google/start`, form({})));
      const at = new URL(started.headers.get('location') as string);
      nonce = at.searchParams.get('nonce') as string;
      const cookie = (started.headers.get('set-cookie') ?? '').split(';')[0] as string;
      const back = () => runtime.fetch(new Request(`${SITE}/_/account/with/google?${new URLSearchParams({ state: at.searchParams.get('state') as string, code: 'the-code' })}`, { headers: { cookie } }));
      const answers = await Promise.all([back(), back()]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('4. a visitor\'s right password from another place is not stopped by someone else\'s wrong ones; one place has a budget for all', async () => {
    const store = await site('tries');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await runtime.fetch(new Request(`${SITE}/_/account`));
      await visitor(store, 'ana@example.com');
      const signIn = (ip: string, email = 'ana@example.com', current = PASSWORD) => runtime.fetch(new Request(`${SITE}/_/account/signin`, form({ email, current })), ip);
      for (let i = 0; i < 10; i++) expect((await signIn('198.51.100.9', 'ana@example.com', 'wrong password!')).status).toBe(401);
      expect((await signIn('198.51.100.9')).status).toBe(429);
      expect((await signIn('192.0.2.44')).status).toBe(303);
      for (let i = 0; i < 50; i++) await signIn('198.51.100.20', `nobody${i}@example.com`, 'wrong password!');
      expect((await signIn('198.51.100.20')).status).toBe(429);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('5. a visitor\'s form is refused unless its Origin, or else its Referer, is the site\'s address, exactly', async () => {
    const store = await site('origin');
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      await runtime.fetch(new Request(`${SITE}/_/account`));
      await visitor(store, 'ana@example.com');
      const fields = { email: 'ana@example.com', current: PASSWORD };
      const signIn = (headers: Record<string, string>) => runtime.fetch(new Request(`${SITE}/_/account/signin`, form(fields, headers)), '1.1.1.1');
      expect((await signIn({})).status).toBe(403);
      expect((await signIn({ origin: 'https://evil.example' })).status).toBe(403);
      expect((await signIn({ origin: 'https://shop.example.com' })).status).toBe(403);
      expect((await signIn({ referer: 'https://evil.example/' })).status).toBe(403);
      expect((await signIn({ referer: `${SITE}/_/account` })).status).toBe(303);
      expect((await signIn({ origin: SITE })).status).toBe(303);
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});

describe('7. OpenID Connect', () => {
  const app = { id: 'the-app', secret: 's', team: '', key: '', tenant: '', issuer: '', label: '' };
  const b64 = (value: unknown): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
  const now = Date.now();
  const claims = (more: Record<string, unknown> = {}) => ({ iss: 'https://accounts.google.com', aud: 'the-app', sub: 'p-1', nonce: 'n', iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 600, ...more });
  async function keys() {
    const rsa = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    return { rsa, ec, rsaJwk: await crypto.subtle.exportKey('jwk', rsa.publicKey), ecJwk: await crypto.subtle.exportKey('jwk', ec.publicKey) };
  }
  const signed = async (key: CryptoKey, header: Record<string, unknown>, body: Record<string, unknown>) => {
    const input = `${b64(header)}.${b64(body)}`;
    const how = header.alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5';
    return `${input}.${Buffer.from(await crypto.subtle.sign(how, key, new TextEncoder().encode(input))).toString('base64url')}`;
  };

  test('azp is checked when present, and required with several audiences; only the provider\'s algorithms, never none or HS*', async () => {
    forgetKeys();
    const k = await keys();
    const published = { keys: [{ ...k.rsaJwk, kid: 'r1' }, { ...k.ecJwk, kid: 'e1' }] };
    const fetcher = (async () => Response.json(published)) as unknown as typeof fetch;
    const google = describeProvider('google');
    const check = (token: string) => verifyWith(google, app, token, 'n', fetcher, now);
    expect(await check(await signed(k.rsa.privateKey, { alg: 'RS256', kid: 'r1' }, claims()))).toMatchObject({ sub: 'p-1' });
    expect(await check(await signed(k.rsa.privateKey, { alg: 'RS256', kid: 'r1' }, claims({ azp: 'the-app', aud: ['the-app', 'other'] })))).toMatchObject({ sub: 'p-1' });
    expect(check(await signed(k.rsa.privateKey, { alg: 'RS256', kid: 'r1' }, claims({ aud: ['the-app', 'other'] })))).rejects.toThrow('several apps');
    expect(check(await signed(k.rsa.privateKey, { alg: 'RS256', kid: 'r1' }, claims({ azp: 'other' })))).rejects.toThrow('another app');
    // none, HS256 (a key's public numbers used as a shared secret) and ES256 where Google signs with RS256 only.
    expect(check(`${b64({ alg: 'none', kid: 'r1' })}.${b64(claims())}.x`)).rejects.toThrow('not allowed');
    const hs = `${b64({ alg: 'HS256', kid: 'r1' })}.${b64(claims())}`;
    expect(check(`${hs}.${crypto.createHmac('sha256', String(k.rsaJwk.n)).update(hs).digest('base64url')}`)).rejects.toThrow('not allowed');
    expect(check(await signed(k.ec.privateKey, { alg: 'ES256', kid: 'e1' }, claims()))).rejects.toThrow('not allowed');
    expect(google.algorithms).toEqual(['RS256']);
  });

  test('a provider described by its discovery document: its keys kept, and asked again for a key not yet seen', async () => {
    forgetKeys();
    const k = await keys();
    const next = await keys();
    const ISSUER = 'https://id.example.org';
    let published = { keys: [{ ...k.ecJwk, kid: 'e1', use: 'sig' }] };
    let keysAsked = 0;
    let token = '';
    const doc = { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`, id_token_signing_alg_values_supported: ['ES256', 'HS256', 'none'] };
    const fetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === `${ISSUER}/.well-known/openid-configuration`) return Response.json(doc);
      if (url === `${ISSUER}/jwks`) {
        keysAsked++;
        return Response.json(published);
      }
      if (url === `${ISSUER}/token`) return Response.json({ id_token: token });
      return new Response('no', { status: 404 });
    }) as typeof fetch;
    // A document that names another issuer is refused; none or HS* are never taken from a document's list.
    const lying = (async () => Response.json({ ...doc, issuer: 'https://evil.example' })) as unknown as typeof fetch;
    expect(describeIssuer('https://other.example.org', {}, lying, now)).rejects.toThrow('not https://other.example.org');
    expect(describeIssuer(ISSUER, { algorithms: ['RS256'] }, fetcher, now)).rejects.toThrow('none of which is allowed');
    const d: Description = await describeIssuer(ISSUER, { algorithms: ['ES256'] }, fetcher, now);
    expect(d.algorithms).toEqual(['ES256']);
    const started = await startWith(d, app, 'https://example.com/back');
    expect(started.url).toStartWith(`${ISSUER}/authorize?`);
    const body = (more: Record<string, unknown> = {}) => claims({ iss: ISSUER, nonce: started.nonce, email: 'Ana@Example.com', email_verified: true, ...more });
    token = await signed(k.ec.privateKey, { alg: 'ES256', kid: 'e1' }, body());
    expect(await finishWith(d, app, 'https://example.com/back', 'code', started, fetcher, now)).toEqual({ subject: 'p-1', email: 'ana@example.com', verified: true, name: '' });
    expect(keysAsked).toBe(1);
    // Kept: not asked again for a key it has.
    await finishWith(d, app, 'https://example.com/back', 'code', started, fetcher, now + 1000);
    expect(keysAsked).toBe(1);
    // The provider turns its keys: a token signed by a new one asks once more, after the minute.
    published = { keys: [{ ...next.ecJwk, kid: 'e2', use: 'sig' }] };
    token = await signed(next.ec.privateKey, { alg: 'ES256', kid: 'e2' }, body());
    expect(await finishWith(d, app, 'https://example.com/back', 'code', started, fetcher, now + 61_000)).toMatchObject({ subject: 'p-1' });
    expect(keysAsked).toBe(2);
    // Another issuer's token is refused.
    token = await signed(next.ec.privateKey, { alg: 'ES256', kid: 'e2' }, body({ iss: 'https://evil.example' }));
    expect(finishWith(d, app, 'https://example.com/back', 'code', started, fetcher, now + 62_000)).rejects.toThrow('comes from');
  });

  test('an identity is never linked to an account by its address alone, even one the provider vouches for', async () => {
    forgetKeys();
    const store = await Store.open(join(dir, 'linking.db'));
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.setSite({ name: 'Atelier', url: 'https://example.com' });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, google: true }, providers: { google: { id: 'google-app', secret: 'google-secret' } } });
    const fake = await fakeProvider();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    try {
      await runtime.fetch(new Request('https://example.com/_/account'));
      const at = new Date().toISOString();
      await store.database().run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', ['v-ana', 'ana@example.com', 'Ana', '', 'en', at, at]);
      const started = await runtime.fetch(new Request('https://example.com/_/account/with/google/start', { method: 'POST', headers: { origin: 'https://example.com', 'content-type': 'application/x-www-form-urlencoded' }, body: '' }));
      const to = new URL(started.headers.get('location') as string);
      fake.next({ sub: 'g-9', email: 'ana@example.com', email_verified: true, nonce: to.searchParams.get('nonce'), challenge: to.searchParams.get('code_challenge') });
      const cookie = (started.headers.get('set-cookie') ?? '').split(';')[0] as string;
      const back = await runtime.fetch(new Request(`https://example.com/_/account/with/google?${new URLSearchParams({ state: to.searchParams.get('state') as string, code: 'the-code' })}`, { headers: { cookie } }));
      // Not signed in, nothing linked: a code is asked of the address first.
      expect(back.headers.get('set-cookie') ?? '').not.toContain('uhlaka_visitor=');
      expect(await store.database().rows('SELECT * FROM visitor_identities')).toHaveLength(0);
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});

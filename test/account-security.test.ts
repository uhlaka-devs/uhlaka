/**
 * Account security, the rest of workstream E (ADR 0106): passkeys checked as
 * WebAuthn says, one's sessions listed and ended, the activity log, and the
 * owner's choice to require a second factor of everyone.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { agentName, describe as describeCall } from '../src/site/activity.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { stepAt, totpCode } from '../src/site/totp.ts';
import { coseToSpki, readCbor, verifyAssertion, verifyRegistration } from '../src/site/webauthn.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-security-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';
const PUBLIC = 'https://cms.example.com';
const RP = 'cms.example.com';

// A small CBOR writer, for the authenticator these tests play.
function cbor(value: unknown): Uint8Array {
  const head = (major: number, n: number): number[] => {
    if (n < 24) return [(major << 5) | n];
    if (n < 256) return [(major << 5) | 24, n];
    if (n < 65536) return [(major << 5) | 25, n >> 8, n & 255];
    return [(major << 5) | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  };
  const parts: number[] = [];
  const put = (v: unknown): void => {
    if (typeof v === 'number') parts.push(...(v >= 0 ? head(0, v) : head(1, -1 - v)));
    else if (typeof v === 'string') {
      const bytes = new TextEncoder().encode(v);
      parts.push(...head(3, bytes.length), ...bytes);
    } else if (v instanceof Uint8Array) parts.push(...head(2, v.length), ...v);
    else if (Array.isArray(v)) (parts.push(...head(4, v.length)), v.forEach(put));
    else if (v instanceof Map) {
      parts.push(...head(5, v.size));
      for (const [k, x] of v) (put(k), put(x));
    } else if (v === true) parts.push(0xf5);
    else if (v === false) parts.push(0xf4);
    else parts.push(0xf6);
  };
  put(value);
  return new Uint8Array(parts);
}
const b64 = (bytes: Uint8Array | Buffer | string): string => Buffer.from(bytes).toString('base64url');
const sha = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

/** An authenticator of the test's own: one key, a count, the flags it sets. */
class Authenticator {
  readonly id = new Uint8Array(Buffer.from(crypto.randomUUID()));
  count = 0;
  private readonly key: KeyObject;
  private readonly cose: Map<number, unknown>;
  constructor(readonly alg: -7 | -8 | -257 = -7) {
    if (alg === -7) {
      const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y, 'base64url'))]]);
    } else if (alg === -8) {
      const pair = generateKeyPairSync('ed25519');
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { x: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 1], [3, -8], [-1, 6], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))]]);
    } else {
      const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { n: string; e: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 3], [3, -257], [-1, new Uint8Array(Buffer.from(jwk.n, 'base64url'))], [-2, new Uint8Array(Buffer.from(jwk.e, 'base64url'))]]);
    }
  }
  private data(rpId: string, flags: number, withCredential: boolean): Uint8Array {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.count);
    const parts = [sha(rpId), Buffer.from([flags]), count];
    if (withCredential) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(this.id.length);
      parts.push(Buffer.alloc(16), length, Buffer.from(this.id), Buffer.from(cbor(this.cose)));
    }
    return new Uint8Array(Buffer.concat(parts));
  }
  create(challenge: string, options: { origin?: string; rpId?: string; flags?: number } = {}) {
    const clientData = JSON.stringify({ type: 'webauthn.create', challenge, origin: options.origin ?? PUBLIC, crossOrigin: false });
    const authData = this.data(options.rpId ?? RP, options.flags ?? 0x45, true);
    return { id: b64(this.id), clientDataJSON: b64(clientData), attestationObject: b64(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))), transports: ['internal', 'hybrid'] };
  }
  get(challenge: string, options: { origin?: string; rpId?: string; flags?: number; count?: number } = {}) {
    this.count = options.count ?? this.count + 1;
    const clientData = JSON.stringify({ type: 'webauthn.get', challenge, origin: options.origin ?? PUBLIC });
    const authData = this.data(options.rpId ?? RP, options.flags ?? 0x05, false);
    const signed = Buffer.concat([authData, sha(clientData)]);
    const signature = this.alg === -8 ? sign(null, signed, this.key) : sign('sha256', signed, this.key);
    return { id: b64(this.id), clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: '' };
  }
}

describe('passkeys, as WebAuthn checks them', () => {
  const expected = { challenge: 'Y2hhbGxlbmdl', origin: PUBLIC, rpId: RP };

  test('CBOR is read as a passkey needs it, and nothing more', () => {
    const value = readCbor(cbor(new Map<unknown, unknown>([['a', [1, -2, 300, 70000]], [3, new Uint8Array([1, 2])], ['t', true]]))).value as Map<unknown, unknown>;
    expect(value.get('a')).toEqual([1, -2, 300, 70000]);
    expect(value.get(3)).toEqual(new Uint8Array([1, 2]));
    expect(value.get('t')).toBe(true);
    expect(() => readCbor(new Uint8Array([0x5a, 0, 0, 0, 9]))).toThrow('cut short');
    expect(() => readCbor(new Uint8Array([0xfb, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow('not read here');
  });

  for (const alg of [-7, -8, -257] as const)
    test(`made and then signed with, algorithm ${alg}`, () => {
      const device = new Authenticator(alg);
      const made = verifyRegistration(device.create(expected.challenge), expected);
      expect(made).toMatchObject({ id: b64(device.id), alg, signCount: 0, transports: ['internal', 'hybrid'] });
      const count = verifyAssertion(device.get(expected.challenge), { ...expected, userVerified: true }, made);
      expect(count).toBe(1);
      // Signed by another key: refused.
      expect(() => verifyAssertion(new Authenticator(alg).get(expected.challenge), { ...expected, userVerified: true }, made)).toThrow('signature is not right');
    });

  test('the challenge, the origin, the site, the flags and the count are each checked', () => {
    const device = new Authenticator();
    expect(() => verifyRegistration(device.create('other'), expected)).toThrow('not for this question');
    expect(() => verifyRegistration(device.create(expected.challenge, { origin: 'https://evil.example' }), expected)).toThrow('another site');
    expect(() => verifyRegistration(device.create(expected.challenge, { rpId: 'evil.example' }), expected)).toThrow('for another site');
    expect(() => verifyRegistration(device.create(expected.challenge, { flags: 0x41 }), expected)).toThrow('fingerprint, face or PIN');
    const made = verifyRegistration(device.create(expected.challenge), expected);
    // After a password, a touch is enough; alone, the person must be verified.
    expect(verifyAssertion(device.get(expected.challenge, { flags: 0x01 }), { ...expected, userVerified: false }, made)).toBe(1);
    expect(() => verifyAssertion(device.get(expected.challenge, { flags: 0x01 }), { ...expected, userVerified: true }, made)).toThrow('fingerprint, face or PIN');
    expect(() => verifyAssertion(device.get(expected.challenge, { flags: 0x04 }), { ...expected, userVerified: true }, made)).toThrow('touch');
    expect(() => verifyAssertion({ ...device.get(expected.challenge), clientDataJSON: b64(JSON.stringify({ type: 'webauthn.create', challenge: expected.challenge, origin: PUBLIC })) }, { ...expected, userVerified: true }, made)).toThrow('something else');
    // A count that goes backwards is a copy.
    expect(() => verifyAssertion(device.get(expected.challenge, { count: 3 }), { ...expected, userVerified: true }, { ...made, signCount: 5 })).toThrow('copy');
  });

  test('a COSE key of another kind is refused', () => {
    expect(() => coseToSpki(new Map<unknown, unknown>([[1, 2], [3, -35], [-1, 2]]))).toThrow('kind of key');
  });
});

describe('the activity log, said in a line', () => {
  const at = (path: string) => new URL(`http://x${path}`);
  test('what a call is written as', () => {
    expect(describeCall('GET', at('/api/page'), null)).toBeNull();
    expect(describeCall('POST', at('/api/editing'), null)).toBeNull();
    expect(describeCall('POST', at('/api/me/passkeys'), null)).toBeNull();
    expect(describeCall('PUT', at('/api/v1/page'), { slug: 'about' })).toEqual({ action: 'page.saved', target: 'about' });
    expect(describeCall('POST', at('/api/v1/types/posts/entry/publish'), { slug: 'hello' })).toEqual({ action: 'entry.published', target: 'posts/hello' });
    expect(describeCall('DELETE', at('/api/page?kind=posts&slug=old'), null)).toEqual({ action: 'entry.removed', target: 'posts/old' });
    expect(describeCall('POST', at('/api/publish'), { kind: 'page', slug: 'home' })).toEqual({ action: 'page.published', target: 'home' });
    expect(describeCall('POST', at('/api/style/publish'), null)).toEqual({ action: 'style.published', target: '' });
    expect(describeCall('POST', at('/api/theme/publish'), null)).toEqual({ action: 'style.published', target: '' });
    expect(describeCall('POST', at('/api/users'), { email: 'ion@example.com', role: 'editor' })).toEqual({ action: 'people.done', target: 'ion@example.com' });
    expect(describeCall('DELETE', at('/api/extensions/forum'), null)).toEqual({ action: 'extensions.removed', target: 'forum' });
  });
  test('a browser in a few words', () => {
    expect(agentName('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox · Windows');
    expect(agentName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari · iOS');
    expect(agentName('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toBe('Chrome · Linux');
  });
});

describe('the served admin', () => {
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;
  const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

  const call = async (method: string, path: string, body?: unknown, cookie = '', agent = FIREFOX) => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: RP, origin: PUBLIC, 'x-uhlaka-request': '1', 'user-agent': agent, 'x-forwarded-for': '203.0.113.7', ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: response.status, data: (await response.json()) as Record<string, unknown>, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
  };
  const signIn = (email = 'ana@example.com') => call('POST', '/api/session', { email, password: PASSWORD });

  async function ana() {
    const user = await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
    return { user, cookie: (await signIn()).cookie };
  }
  async function addPasskey(cookie: string, device = new Authenticator()) {
    const asked = await call('POST', '/api/me/passkeys', {}, cookie);
    const options = asked.data.options as { challenge: string; rp: { id: string }; authenticatorSelection: { userVerification: string } };
    expect(options.rp.id).toBe(RP);
    expect(options.authenticatorSelection.userVerification).toBe('required');
    const kept = await call('PUT', '/api/me/passkeys', { name: 'My laptop', response: device.create(options.challenge) }, cookie);
    expect(kept.status).toBe(200);
    return { device, kept };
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

  test('a passkey is added in Me, then signs in alone; it is asked after the password too', async () => {
    const { cookie } = await ana();
    const { device, kept } = await addPasskey(cookie);
    expect(kept.data).toMatchObject({ passkeys: [{ name: 'My laptop', usedAt: '' }], me: { passkeys: 1 } });
    // The same question is not answered twice.
    expect((await call('PUT', '/api/me/passkeys', { response: device.create('x') }, cookie)).data.error).toBe('that took too long; start again');

    // Alone: any passkey of the site's, with the person verified.
    const asked = await call('POST', '/api/session/passkey/options', {});
    const options = asked.data.options as { challenge: string; allowCredentials: unknown[]; userVerification: string };
    expect(options).toMatchObject({ rpId: RP, allowCredentials: [], userVerification: 'required' });
    const inside = await call('POST', '/api/session/passkey', { response: device.get(options.challenge) });
    expect(inside.status).toBe(200);
    expect(inside.cookie).toStartWith('uhlaka_session=');
    expect((await call('GET', '/api/state', undefined, inside.cookie)).status).toBe(200);
    // A question is answered once.
    expect((await call('POST', '/api/session/passkey', { response: device.get(options.challenge) })).data.error).toBe('that took too long; try again');
    // Another site's answer, or another authenticator's, is refused.
    const again = (await call('POST', '/api/session/passkey/options', {})).data.options as { challenge: string };
    expect((await call('POST', '/api/session/passkey', { response: new Authenticator().get(again.challenge) })).status).toBe(401);

    // After the password, the passkey stands as the second factor: a ticket, and the person's own passkeys.
    const first = await signIn();
    expect(first.data).toMatchObject({ twoFactor: true, code: false, passkey: true });
    const ticket = String(first.data.ticket);
    const second = (await call('POST', '/api/session/passkey/options', { ticket })).data.options as { challenge: string; allowCredentials: { id: string }[]; userVerification: string };
    expect(second.allowCredentials.map((c) => c.id)).toEqual([b64(device.id)]);
    expect(second.userVerification).toBe('preferred');
    const done = await call('POST', '/api/session/passkey', { ticket, response: device.get(second.challenge, { flags: 0x01 }) });
    expect(done.status).toBe(200);
    expect((await call('GET', '/api/me/passkeys', undefined, done.cookie)).data.passkeys).toMatchObject([{ name: 'My laptop' }]);
    expect(((await call('GET', '/api/me/passkeys', undefined, done.cookie)).data.passkeys as { usedAt: string }[])[0]?.usedAt).not.toBe('');

    // Removed: it signs nobody in.
    await call('DELETE', `/api/me/passkeys?id=${b64(device.id)}`, undefined, cookie);
    const last = (await call('POST', '/api/session/passkey/options', {})).data.options as { challenge: string };
    expect((await call('POST', '/api/session/passkey', { response: device.get(last.challenge) })).data.error).toContain('not one of this site');
    expect((await signIn()).cookie).toStartWith('uhlaka_session=');
  });

  test('one\'s sessions: where, from what, ended one by one or everywhere else', async () => {
    const { user, cookie } = await ana();
    const phone = (await call('POST', '/api/session', { email: 'ana@example.com', password: PASSWORD }, '', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).cookie;
    const third = (await signIn()).cookie;
    const listed = await call('GET', '/api/me/sessions', undefined, cookie);
    const sessions = listed.data.sessions as { id: string; current: boolean; agent: string; address: string; how: string }[];
    expect(sessions).toHaveLength(3);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.map((s) => s.agent).sort()).toEqual(['Firefox · Windows', 'Firefox · Windows', 'Safari · iOS']);
    expect(sessions[0]).toMatchObject({ how: 'password' });
    // Nothing a session is signed in with is shown: only its hash.
    expect(JSON.stringify(listed.data)).not.toContain(cookie.split('=')[1] as string);

    const phoneId = (sessions.find((s) => s.agent === 'Safari · iOS') as { id: string }).id;
    expect((await call('DELETE', `/api/me/sessions?id=${(sessions.find((s) => s.current) as { id: string }).id}`, undefined, cookie)).data.error).toBe('to end this one, sign out');
    expect((await call('DELETE', `/api/me/sessions?id=${phoneId}`, undefined, cookie)).data).toMatchObject({ ended: 1 });
    expect((await call('GET', '/api/state', undefined, phone)).status).toBe(401);
    expect((await call('GET', '/api/state', undefined, third)).status).toBe(200);
    expect((await call('POST', '/api/me/sessions/others', {}, cookie)).data).toMatchObject({ ended: 1, sessions: [{ current: true }] });
    expect((await call('GET', '/api/state', undefined, third)).status).toBe(401);
    expect((await call('GET', '/api/state', undefined, cookie)).status).toBe(200);

    // The owner signs someone else out everywhere.
    const ion = await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    const hers = (await signIn('ion@example.com')).cookie;
    expect((await call('POST', '/api/users/sign-out', { id: user.id }, cookie)).data.error).toBe('sign yourself out elsewhere in Me');
    expect((await call('POST', '/api/users/sign-out', { id: ion.id }, cookie)).data).toMatchObject({ ended: 1 });
    expect((await call('GET', '/api/state', undefined, hers)).status).toBe(401);
    expect((await call('POST', '/api/users/sign-out', { id: user.id }, (await signIn('ion@example.com')).cookie)).status).toBe(403);
  });

  test('the activity log: who did what, for the owner', async () => {
    const { user, cookie } = await ana();
    await call('POST', '/api/session', { email: 'ana@example.com', password: 'wrong wrong wrong' });
    await call('POST', '/api/session', { email: 'nobody@example.com', password: 'wrong wrong wrong' });
    expect((await call('PUT', '/api/v1/page', { page: { slug: 'about', title: 'About' }, create: true }, cookie)).status).toBe(201);
    await call('POST', '/api/v1/page/publish', { slug: 'about' }, cookie);
    await call('POST', '/api/editing', { kind: 'page', slug: 'about' }, cookie);
    // A program with a key: the key's name says so.
    const key = await call('POST', '/api/keys', { name: 'Translation script', scopes: ['read', 'write'] }, cookie);
    const secret = String(key.data.secret);
    await editor.fetch(new Request(`${PUBLIC}/api/v1/page`, { method: 'PUT', headers: { host: RP, authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ page: { slug: 'about', title: 'About us' } }) }));
    await call('DELETE', '/api/session', undefined, cookie);

    const owner = (await signIn()).cookie;
    const read = await call('GET', '/api/users/activity', undefined, owner);
    const lines = (read.data.activity as { action: string; target: string; who: string; via: string; address: string; userId: string }[]).map((l) => [l.action, l.target, l.via]);
    expect(lines).toEqual([
      ['signed-in', 'password', ''],
      ['signed-out', '', ''],
      ['page.saved', 'about', 'Translation script'],
      ['keys.done', 'Translation script', ''],
      ['page.published', 'about', ''],
      ['page.saved', 'about', ''],
      ['sign-in-failed', 'password', ''],
      ['signed-in', 'password', ''],
    ]);
    expect((read.data.activity as { who: string }[])[0]).toMatchObject({ who: 'Ana' });
    // A page at a time, and one person's.
    const firstTwo = (await call('GET', '/api/users/activity?limit=2', undefined, owner)).data.activity as { id: string }[];
    const next = (await call('GET', `/api/users/activity?limit=2&before=${encodeURIComponent((firstTwo[1] as { id: string }).id)}`, undefined, owner)).data.activity as { action: string }[];
    expect(next.map((l) => l.action)).toEqual(['page.saved', 'keys.done']);
    expect(((await call('GET', `/api/users/activity?user=${user.id}`, undefined, owner)).data.activity as unknown[]).length).toBe(8);
    // Only the owner reads it.
    await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    expect((await call('GET', '/api/users/activity', undefined, (await signIn('ion@example.com')).cookie)).status).toBe(403);
  });

  test('the owner requires a second factor: until someone has one, they may only set it up', async () => {
    const { cookie } = await ana();
    expect((await call('PUT', '/api/users/second-factor', { on: true }, cookie)).data.error).toContain('for yourself first');
    await addPasskey(cookie);
    expect((await call('PUT', '/api/users/second-factor', { on: true }, cookie)).data).toMatchObject({ secondFactorRequired: true });
    expect((await call('GET', '/api/users', undefined, cookie)).data.secondFactorRequired).toBe(true);

    await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    const ion = (await signIn('ion@example.com')).cookie;
    const refused = await call('GET', '/api/state', undefined, ion);
    expect(refused).toMatchObject({ status: 403, data: { secondFactor: true } });
    expect((await call('PUT', '/api/v1/page', { page: { slug: 'x', title: 'X' }, create: true }, ion)).status).toBe(403);
    expect((await call('GET', '/api/me/sessions', undefined, ion)).status).toBe(200);
    // Setting up two-factor is allowed, and lets them in.
    const started = await call('POST', '/api/me/two-factor', {}, ion);
    const on = await call('PUT', '/api/me/two-factor', { code: totpCode(String(started.data.secret), stepAt()) }, ion);
    expect(on.data).toMatchObject({ on: true });
    expect((await call('GET', '/api/state', undefined, ion)).status).toBe(200);
    // Their last second factor stays while it is required.
    expect((await call('POST', '/api/me/two-factor/off', { code: '123456' }, ion)).data.error).toContain('requires a second factor');
    const keys = (await call('GET', '/api/me/passkeys', undefined, cookie)).data.passkeys as { id: string }[];
    expect((await call('DELETE', `/api/me/passkeys?id=${keys[0]?.id}`, undefined, cookie)).data.error).toContain('requires a second factor');
    // Keys are not asked (ADR 0105 d3).
    expect((await call('PUT', '/api/users/second-factor', { on: false }, cookie)).data.secondFactorRequired).toBe(false);
    expect((await call('GET', '/api/state', undefined, ion)).status).toBe(200);
  });

  test('the site check names an owner who signs in with a password alone', async () => {
    const { cookie } = await ana();
    await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    await store.publishSiteStyle();
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await call('POST', '/api/publish', { slug: '' }, cookie);
    expect(((await call('GET', '/api/check', undefined, cookie)).data.check as { secondFactor?: string[] }).secondFactor).toEqual(['Ana']);
    await addPasskey(cookie);
    expect(((await call('GET', '/api/check', undefined, cookie)).data.check as { secondFactor?: string[] }).secondFactor).toBeUndefined();
  });

  test('the owner\'s "turn off two-factor" takes someone\'s passkeys too', async () => {
    const { cookie } = await ana();
    const ion = await store.addUser({ email: 'ion@example.com', role: 'editor', password: PASSWORD });
    await addPasskey((await signIn('ion@example.com')).cookie);
    expect((await signIn('ion@example.com')).data).toMatchObject({ twoFactor: true, passkey: true });
    expect((await call('POST', '/api/users/two-factor/off', { id: ion.id }, cookie)).status).toBe(200);
    expect(await store.passkeys(ion.id)).toEqual([]);
    expect((await signIn('ion@example.com')).cookie).toStartWith('uhlaka_session=');
  });
});

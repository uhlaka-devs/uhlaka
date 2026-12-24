/**
 * Signing in with Google, Apple, Microsoft and Facebook (ADR 0138 d5, d6),
 * against a fake provider: the owner's app, the code flow with its state,
 * nonce and PKCE, the token's checks, and accounts made or linked only as d6
 * says (an address that has an account is linked only after a code).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mail } from '../src/site/mail.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { startEditor } from '../src/site/server.ts';
import { localShared } from '../src/site/shared.ts';
import { Store } from '../src/site/store.ts';
import { forgetKeys } from '../src/parts/visitors/oidc.ts';
import { fakeProvider, OTHER_ISSUER } from './fake-provider.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-visitor-providers-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (body: string) => ({ id: `b_${Math.random().toString(36).slice(2, 10)}`, type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: body }] }] } });

async function site(name: string): Promise<Store> {
  const store = await Store.open(join(dir, `${name}.db`));
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.setSite({ name: 'Atelier', url: 'https://example.com' });
  await store.savePage({ slug: '', title: 'Home', blocks: [text('Welcome.')] });
  await store.publish('');
  return store;
}

/** A browser of one visitor: its cookies by name; it follows nothing by itself. */
function browser(fetch: (request: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const go = async (method: string, path: string, fields?: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: { ...(method === 'GET' || method === 'HEAD' ? {} : { origin: new URL('https://example.com').origin }), ...(cookie ? { cookie } : {}), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
        body: fields ? new URLSearchParams(fields).toString() : undefined,
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [name, ...value] = (pair as string).split('=');
      if (/Max-Age=0/.test(set)) jar.delete(name as string);
      else jar.set(name as string, value.join('='));
    }
    return response;
  };
  return { go, signedIn: () => Boolean(jar.get('uhlaka_visitor')), jar };
}

const codeIn = (mail: Mail | undefined): string => {
  const found = /\n(\d{4}) (\d{4})\n/.exec(mail?.text ?? '');
  if (!found) throw new Error(`no code in ${mail?.text}`);
  return `${found[1]}${found[2]}`;
};

const APPS = {
  google: { id: 'google-app', secret: 'google-secret' },
  microsoft: { id: 'ms-app', secret: 'ms-secret' },
  facebook: { id: 'fb-app', secret: 'fb-secret' },
};

/** Goes to the provider and back: the address it was sent to, and what the provider is made to answer. */
async function signInWith(tab: ReturnType<typeof browser>, fake: Awaited<ReturnType<typeof fakeProvider>>, provider: string, claims: Record<string, unknown>, how: { link?: boolean; back?: string } = {}) {
  const started = await tab.go('POST', `/_/account/with/${provider}/start`, { ...(how.link ? { link: 'yes' } : {}), ...(how.back ? { back: how.back } : {}) });
  expect(started.status).toBe(303);
  const at = new URL(started.headers.get('location') as string);
  const state = at.searchParams.get('state') as string;
  fake.next({ ...claims, nonce: claims.nonce ?? at.searchParams.get('nonce'), ...(at.searchParams.get('code_challenge') ? { challenge: at.searchParams.get('code_challenge') } : {}) });
  const back = await tab.go('GET', `/_/account/with/${provider}?${new URLSearchParams({ state, code: 'the-code' })}`);
  return { at, back };
}

describe('signing in with a provider', () => {
  test('the owner turns one on only with its app; the secret is never shown', async () => {
    const store = await site('admin');
    const editor = await startEditor(store, { listen: false, log: () => {} });
    const call = async (method: string, path: string, body?: unknown) =>
      editor.fetch(new Request(`http://127.0.0.1:4321${path}`, { method, headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    try {
      expect((await call('PUT', '/api/visitors', { on: true, signup: 'invite' })).status).toBe(200);
      expect((await call('PUT', '/api/visitors', { ways: { google: true } })).status).toBe(409);
      const saved = await call('PUT', '/api/visitors', { providers: { google: APPS.google }, ways: { google: true } });
      expect(saved.status).toBe(200);
      const shown = (await saved.json()) as { settings: { ways: Record<string, boolean>; providers: Record<string, Record<string, unknown>> }; returnTo: string };
      expect(shown.settings.ways.google).toBe(true);
      expect(shown.settings.providers.google).toEqual({ id: 'google-app', team: '', key: '', tenant: '', issuer: '', label: '', secretSet: true, ready: true });
      expect(JSON.stringify(shown)).not.toContain('google-secret');
      expect(shown.returnTo).toBe('https://example.com/_/account/with/');
      expect(shown).toMatchObject({ siteAddress: true });
      // The id changed without a secret keeps the secret; an empty id drops both, and the way.
      await call('PUT', '/api/visitors', { providers: { google: { id: 'google-app-2' } } });
      expect((store.visitorSettings() as Promise<{ providers: { google: { secret: string } } }>).then((s) => s.providers.google.secret)).resolves.toBe('google-secret');
      const dropped = (await (await call('PUT', '/api/visitors', { providers: { google: { id: '' } } })).json()) as { settings: { ways: Record<string, boolean> } };
      expect(dropped.settings.ways.google).toBe(false);
      // Apple needs its team, key id and .p8.
      expect((await call('PUT', '/api/visitors', { providers: { apple: { id: 'com.example.web', secret: 'x' } }, ways: { apple: true } })).status).toBe(409);
    } finally {
      editor.stop();
      await store.close();
    }
  });

  test('someone new with an address Google vouches for gives a name, and signs in with one click after', async () => {
    forgetKeys();
    const store = await site('google');
    const fake = await fakeProvider();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, google: true }, providers: { google: APPS.google } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      const page = await (await tab.go('GET', '/_/account')).text();
      expect(page).toContain('Continue with Google');
      // Above the password.
      expect(page.indexOf('data-provider="google"')).toBeLessThan(page.indexOf('action="/_/account/signin"'));

      const { at, back } = await signInWith(tab, fake, 'google', { sub: 'g-1', email: 'Ana@Example.com', email_verified: true, name: 'Ana Pop' });
      expect(at.origin + at.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(at.searchParams.get('scope')).toBe('openid email profile');
      expect(at.searchParams.get('code_challenge_method')).toBe('S256');
      expect(at.searchParams.get('redirect_uri')).toBe('https://example.com/_/account/with/google');
      expect(fake.asked.at(-1)?.fields.get('code_verifier')).toBeTruthy();
      expect(back.status).toBe(200);
      const finish = await back.text();
      expect(finish).toContain('action="/_/account/code/finish"');
      expect(finish).toContain('value="Ana Pop"');
      const t = /name="t" value="([^"]+)"/.exec(finish)?.[1] as string;
      expect((await tab.go('POST', '/_/account/code/finish', { t, name: 'Ana Pop', consent: 'yes' })).status).toBe(303);
      expect(tab.signedIn()).toBe(true);
      const mine = await (await tab.go('GET', '/_/account')).text();
      expect(mine).toContain('Ways you sign in');
      expect(mine).toContain('data-account-ways');
      // Only a provider: its link cannot be removed while it is the only way (passwords are offered, but none is set).
      const subject = /name="subject" value="([^"]+)"/.exec(mine)?.[1] as string;
      expect((await tab.go('POST', '/_/account/with/remove', { provider: 'google', subject })).status).toBe(409);
      const data = (await (await tab.go('GET', '/_/account/data')).json()) as { email: string; signsInWith: { provider: string }[] };
      expect(data.email).toBe('ana@example.com');
      expect(data.signsInWith.map((s) => s.provider)).toEqual(['Google']);
      expect(JSON.stringify(data)).not.toContain('g-1');

      // Signed out, the same Google account signs straight in.
      await tab.go('POST', '/_/account/signout', {});
      expect(tab.signedIn()).toBe(false);
      const again = await signInWith(tab, fake, 'google', { sub: 'g-1', email: 'ana@example.com', email_verified: true });
      expect(again.back.status).toBe(303);
      expect(tab.signedIn()).toBe(true);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('an address that has an account is linked only after a code sent to it', async () => {
    forgetKeys();
    const store = await site('link');
    const fake = await fakeProvider();
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, google: true, microsoft: true }, providers: { google: APPS.google, microsoft: APPS.microsoft } });
    const db = store.database();
    const tab = browser((r) => runtime.fetch(r));
    try {
      await tab.go('GET', '/_/account');
      await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', ['v1', 'bob@example.com', 'Bob', await Bun.password.hash('a long password', { algorithm: 'argon2id' }), 'en', new Date().toISOString(), new Date().toISOString()]);
      // Even when Google vouches for the address: a code first.
      const { back } = await signInWith(tab, fake, 'google', { sub: 'g-bob', email: 'bob@example.com', email_verified: true });
      expect(back.status).toBe(200);
      const page = await back.text();
      expect(page).toContain('To use Google with bob@example.com');
      expect(tab.signedIn()).toBe(false);
      await runtime.chores(new Date());
      const code = codeIn(sent.at(-1));
      expect((await tab.go('POST', '/_/account/code/check', { email: 'bob@example.com', code })).status).toBe(303);
      expect(tab.signedIn()).toBe(true);
      expect(await db.rows('SELECT provider, subject, visitor_id FROM visitor_identities')).toEqual([{ provider: 'google', subject: 'g-bob', visitor_id: 'v1' }]);

      // Linking Microsoft from My account; a Microsoft address is not vouched for without xms_edov, but linking needs none.
      const linked = await signInWith(tab, fake, 'microsoft', { sub: 'm-bob', tid: '9188040d-6c67-4c5b-b112-36a304b66dad', email: 'someone@else.com' }, { link: true });
      expect(linked.at.origin + linked.at.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
      expect(linked.back.status).toBe(303);
      expect(linked.back.headers.get('location')).toBe('/_/account?said=linked');
      // A password remains: either link may go.
      const mine = await (await tab.go('GET', '/_/account')).text();
      expect(mine).toContain('Microsoft');
      expect((await tab.go('POST', '/_/account/with/remove', { provider: 'microsoft', subject: 'm-bob' })).status).toBe(303);
      expect((await db.rows('SELECT provider FROM visitor_identities')).length).toBe(1);

      // Someone else's Google account cannot be linked to Bob's, nor take it over.
      const other = browser((r) => runtime.fetch(r));
      await other.go('GET', '/_/account');
      const taken = await signInWith(other, fake, 'microsoft', { sub: 'm-eve', tid: '72f988bf-86f1-41af-91ab-2d7cd011db47', email: 'bob@example.com', email_verified: true });
      expect(taken.back.status).toBe(200);
      expect(await taken.back.text()).toContain('To use Microsoft with bob@example.com');
      expect(other.signedIn()).toBe(false);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('Facebook gives no address: one is typed and proved by a code', async () => {
    forgetKeys();
    const store = await site('facebook');
    const fake = await fakeProvider();
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, facebook: true }, providers: { facebook: APPS.facebook } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      const { at, back } = await signInWith(tab, fake, 'facebook', { sub: 'f-1', name: 'Cora' });
      expect(at.searchParams.get('scope')).toBe('openid email public_profile');
      expect(fake.asked.at(-1)?.method).toBe('GET');
      const page = await back.text();
      expect(page).toContain('Facebook did not give us your e-mail address');
      const t = /name="t" value="([^"]+)"/.exec(page)?.[1] as string;
      const coded = await tab.go('POST', '/_/account/with/address', { t, email: 'cora@example.com' });
      expect(await coded.text()).toContain('To use Facebook with cora@example.com');
      await runtime.chores(new Date());
      const checked = await tab.go('POST', '/_/account/code/check', { email: 'cora@example.com', code: codeIn(sent.at(-1)) });
      const finish = await checked.text();
      expect(finish).toContain('value="Cora"');
      const token = /name="t" value="([^"]+)"/.exec(finish)?.[1] as string;
      expect((await tab.go('POST', '/_/account/code/finish', { t: token, name: 'Cora', consent: 'yes' })).status).toBe(303);
      expect(tab.signedIn()).toBe(true);
      expect(await store.database().rows('SELECT provider, subject FROM visitor_identities')).toEqual([{ provider: 'facebook', subject: 'f-1' }]);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('the link mailed with that code links Facebook only in the browser that asked; elsewhere it signs in alone', async () => {
    forgetKeys();
    const store = await site('facebook-link');
    const fake = await fakeProvider();
    const sent: Mail[] = [];
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch, mailer: async (mail) => void sent.push(mail), from: 'site@example.com' });
    // Signing in by code is off: the link of a provider's code still opens.
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, facebook: true }, providers: { facebook: APPS.facebook } });
    const db = store.database();
    const asker = browser((r) => runtime.fetch(r));
    const owner = browser((r) => runtime.fetch(r));
    try {
      await asker.go('GET', '/_/account');
      await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', ['v1', 'dan@example.com', 'Dan', await Bun.password.hash('a long password', { algorithm: 'argon2id' }), 'en', new Date().toISOString(), new Date().toISOString()]);
      const linkOf = async (tab: ReturnType<typeof browser>, sub: string): Promise<string> => {
        const { back } = await signInWith(tab, fake, 'facebook', { sub, name: 'Someone' });
        const t = /name="t" value="([^"]+)"/.exec(await back.text())?.[1] as string;
        await tab.go('POST', '/_/account/with/address', { t, email: 'dan@example.com' });
        await runtime.chores(new Date());
        return /\/_\/account\/code\?k=([\w-]+)/.exec(sent.at(-1)?.text ?? '')?.[1] as string;
      };
      // Asked in one browser, opened in another: signed in, and nothing linked.
      const k = await linkOf(asker, 'f-other');
      expect((await owner.go('GET', `/_/account/code?k=${k}`)).status).toBe(200);
      expect((await owner.go('POST', '/_/account/code/check', { k })).status).toBe(303);
      expect(owner.signedIn()).toBe(true);
      expect(await db.rows('SELECT provider, subject FROM visitor_identities')).toEqual([]);
      // Opened where it was asked: linked.
      const again = browser((r) => runtime.fetch(r));
      const mine = await linkOf(again, 'f-dan');
      expect((await again.go('POST', '/_/account/code/check', { k: mine })).status).toBe(303);
      expect(await db.rows('SELECT provider, subject, visitor_id FROM visitor_identities')).toEqual([{ provider: 'facebook', subject: 'f-dan', visitor_id: 'v1' }]);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('a wrong answer signs nobody in: another browser, a nonce, a key, an app', async () => {
    forgetKeys();
    const store = await site('wrong');
    const fake = await fakeProvider();
    const lines: string[] = [];
    const runtime = startRuntime(store, { listen: false, log: (line) => void lines.push(line), signInFetch: fake.fetch });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, google: true }, providers: { google: APPS.google } });
    try {
      const claims = { sub: 'g-x', email: 'x@example.com', email_verified: true };
      // The answer reaching a browser that did not start it.
      const tab = browser((r) => runtime.fetch(r));
      const started = await tab.go('POST', '/_/account/with/google/start', {});
      const at = new URL(started.headers.get('location') as string);
      const state = at.searchParams.get('state') as string;
      const stranger = browser((r) => runtime.fetch(r));
      expect((await stranger.go('GET', `/_/account/with/google?state=${state}&code=the-code`)).status).toBe(400);
      fake.next({ ...claims, nonce: at.searchParams.get('nonce'), challenge: at.searchParams.get('code_challenge') });
      expect((await tab.go('GET', `/_/account/with/google?state=${state}&code=the-code`)).status).toBe(200);
      // Used once: the state is spent.
      fake.next({ ...claims, nonce: at.searchParams.get('nonce'), challenge: at.searchParams.get('code_challenge') });
      expect((await tab.go('GET', `/_/account/with/google?state=${state}&code=the-code`)).status).toBe(400);

      for (const wrong of [{ nonce: 'another' }, { otherKey: true }, { aud: 'another-app' }, { exp: Math.floor(Date.now() / 1000) - 3600 }]) {
        const one = browser((r) => runtime.fetch(r));
        const { back } = await signInWith(one, fake, 'google', { ...claims, ...wrong });
        expect(back.status).toBe(400);
        expect(await back.text()).toContain('Google could not sign you in');
        expect(one.signedIn()).toBe(false);
      }
      // The provider said no.
      const refused = browser((r) => runtime.fetch(r));
      const s2 = new URL((await refused.go('POST', '/_/account/with/google/start', {})).headers.get('location') as string).searchParams.get('state') as string;
      expect((await refused.go('GET', `/_/account/with/google?state=${s2}&error=access_denied`)).status).toBe(400);
      expect(lines.some((l) => l.includes('access_denied'))).toBe(true);
      expect(await store.database().rows('SELECT * FROM visitor_identities')).toEqual([]);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('Apple answers with a posted form, its secret signed by the site, and the name only once', async () => {
    forgetKeys();
    const store = await site('apple');
    const key = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', key.privateKey)).toString('base64');
    const p8 = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g)?.join('\n')}\n-----END PRIVATE KEY-----\n`;
    const fake = await fakeProvider({ appleKey: key.publicKey });
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, apple: true }, providers: { apple: { id: 'com.example.web', secret: p8, team: 'TEAM123456', key: 'KEY1234567' } } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      const started = await tab.go('POST', '/_/account/with/apple/start', {});
      const at = new URL(started.headers.get('location') as string);
      expect(at.searchParams.get('response_mode')).toBe('form_post');
      expect(at.searchParams.get('scope')).toBe('name email');
      expect(at.searchParams.get('code_challenge')).toBeNull();
      expect(started.headers.get('set-cookie')).toContain('SameSite=None; Secure');
      fake.next({ sub: 'a-1', email: 'relay@privaterelay.appleid.com', email_verified: 'true', nonce: at.searchParams.get('nonce') });
      // Posted from Apple's site: allowed here, and only here.
      const back = await tab.go('POST', '/_/account/with/apple', { state: at.searchParams.get('state') as string, code: 'the-code', user: JSON.stringify({ name: { firstName: 'Dana', lastName: 'Ionescu' } }) }, { origin: 'https://appleid.apple.com', 'sec-fetch-site': 'cross-site' });
      expect(back.status).toBe(200);
      expect(await back.text()).toContain('value="Dana Ionescu"');
      expect((await tab.go('POST', '/_/account/signout', {}, { origin: 'https://appleid.apple.com', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
      // Apple's secret: the site's JWT, which the fake checked against the key's public half.
      const secret = fake.asked.at(-1)?.fields.get('client_secret') as string;
      expect(JSON.parse(Buffer.from(secret.split('.')[0] as string, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('"Try it" works before the way is offered, and signs nobody in', async () => {
    forgetKeys();
    const store = await site('try');
    const fake = await fakeProvider();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true }, providers: { google: APPS.google } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      expect(await (await tab.go('GET', '/_/account')).text()).not.toContain('Continue with Google');
      expect((await tab.go('POST', '/_/account/with/google/start', {})).status).toBe(404);
      const started = await tab.go('GET', '/_/account/with/google/try');
      const at = new URL(started.headers.get('location') as string);
      fake.next({ sub: 'g-t', email: 'owner@example.com', email_verified: true, nonce: at.searchParams.get('nonce'), challenge: at.searchParams.get('code_challenge') });
      const back = await tab.go('GET', `/_/account/with/google?state=${at.searchParams.get('state')}&code=the-code`);
      expect(back.status).toBe(200);
      expect(await back.text()).toContain('It works: Google answered for owner@example.com');
      expect(tab.signedIn()).toBe(false);
      expect(await store.database().rows('SELECT * FROM visitors')).toEqual([]);
    } finally {
      runtime.stop();
      await store.close();
    }
  });
  test('any other provider through OpenID Connect: its issuer, its name on the button, the rest read from its configuration', async () => {
    forgetKeys();
    const store = await site('other');
    const fake = await fakeProvider();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    const other = { id: 'other-app', secret: 'other-secret', issuer: `${OTHER_ISSUER}/`, label: 'Our <b>staff</b> login' };
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, openid: true }, providers: { openid: other } });
    const tab = browser((r) => runtime.fetch(r));
    try {
      // The trailing slash dropped, the markup taken out of the name.
      const page = await (await tab.go('GET', '/_/account')).text();
      expect(page).toContain('Continue with Our bstaff/b login');
      expect(page).toContain('data-provider="openid"');
      const { at, back } = await signInWith(tab, fake, 'openid', { sub: 'o-1', email: 'Ion@Example.org', email_verified: true, name: 'Ion' });
      expect(at.origin + at.pathname).toBe(`${OTHER_ISSUER}/authorize`);
      expect(at.searchParams.get('code_challenge_method')).toBe('S256');
      expect(at.searchParams.get('redirect_uri')).toBe('https://example.com/_/account/with/openid');
      expect(fake.asked.at(-1)?.url).toBe(`${OTHER_ISSUER}/token`);
      expect(back.status).toBe(200);
      const t = /name="t" value="([^"]+)"/.exec(await back.text())?.[1] as string;
      expect((await tab.go('POST', '/_/account/code/finish', { t, name: 'Ion', consent: 'yes' })).status).toBe(303);
      expect(tab.signedIn()).toBe(true);
      // Who they are is kept with the issuer, hashed: never the bare sub another issuer could give too.
      const [row] = (await store.database().rows('SELECT provider, subject FROM visitor_identities')) as { provider: string; subject: string }[];
      expect(row?.provider).toBe('openid');
      expect(row?.subject).toMatch(/^iss:[A-Za-z0-9_-]{43}$/);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('another provider is offered only with an https issuer; one whose configuration cannot be read refuses the sign-in', async () => {
    forgetKeys();
    const store = await site('other-bad');
    const fake = await fakeProvider();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch });
    try {
      await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, openid: true }, providers: { openid: { id: 'a', secret: 'b', issuer: 'http://id.example.org' } } });
      const tab = browser((r) => runtime.fetch(r));
      expect(await (await tab.go('GET', '/_/account')).text()).not.toContain('data-provider="openid"');
      // An issuer whose configuration names another issuer.
      await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, openid: true }, providers: { openid: { id: 'a', secret: 'b', issuer: 'https://elsewhere.example.org' } } });
      const started = await tab.go('POST', '/_/account/with/openid/start', {});
      expect(started.status).toBe(400);
      expect(tab.signedIn()).toBe(false);
    } finally {
      runtime.stop();
      await store.close();
    }
  });

  test('connecting another way to sign in asks first whether it is them, ten minutes after signing in', async () => {
    forgetKeys();
    const store = await site('link-prove');
    const fake = await fakeProvider();
    let now = Date.now();
    const runtime = startRuntime(store, { listen: false, log: () => {}, signInFetch: fake.fetch, mailer: async () => {}, from: 'site@example.com', shared: localShared({ now: () => now }) });
    await store.setVisitorSettings({ on: true, signup: 'open', ways: { password: true, microsoft: true }, providers: { microsoft: APPS.microsoft } });
    const db = store.database();
    const tab = browser((r) => runtime.fetch(r));
    try {
      await tab.go('GET', '/_/account');
      await db.run('INSERT INTO visitors (id, email, name, password, language, created_at, confirmed_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', ['v1', 'bob@example.com', 'Bob', await Bun.password.hash('a long password', { algorithm: 'argon2id' }), 'en', new Date().toISOString(), new Date().toISOString()]);
      await tab.go('POST', '/_/account/signin', { email: 'bob@example.com', current: 'a long password' });
      expect(tab.signedIn()).toBe(true);
      now += 11 * 60_000;
      const refused = await tab.go('POST', '/_/account/with/microsoft/start', { link: 'yes' });
      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain('data-account-prove');
      expect((await tab.go('POST', '/_/account/prove', { current: 'a long password' })).headers.get('location')).toContain('said=proved');
      const linked = await signInWith(tab, fake, 'microsoft', { sub: 'm-bob', tid: '9188040d-6c67-4c5b-b112-36a304b66dad', email: 'bob@example.com' }, { link: true });
      expect(linked.back.headers.get('location')).toBe('/_/account?said=linked');
    } finally {
      runtime.stop();
      await store.close();
    }
  });
});

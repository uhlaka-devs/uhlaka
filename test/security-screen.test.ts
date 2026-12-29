/**
 * The owner's security screen (ADR 0133): the nine checks read from what the
 * site keeps, only for the owner; the dot until the owner has looked; the
 * site's health degraded while a check needs doing; and API keys that end.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { ENDED, keyEnded } from '../src/site/api-keys.ts';
import { clientAddress, forgetUntrustedProxy, trustedProxies, untrustedProxy } from '../src/site/client-address.ts';
import { CHECK_IDS, reportSignature, type SecurityReport, securityReport } from '../src/site/security.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { SHIPPED_STATS } from '../src/site/shipped.ts';
import { Store, type User } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-security-screen-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';
let n = 0;

async function site(): Promise<Store> {
  const store = await Store.open(join(dir, `site-${++n}.db`));
  await store.setSite({ name: 'Atelier', url: 'https://example.com', types: [postsType()] });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  return store;
}

const check = (report: SecurityReport, id: (typeof CHECK_IDS)[number]) => report.checks.find((c) => c.id === id) as SecurityReport['checks'][number];

describe('the checks', () => {
  let store: Store;
  let owner: User;
  const base = { publicAddress: 'https://cms.example.com', plainSeen: () => false, backups: true, proxy: () => null, version: '0.1.0-alpha.17', latest: async () => 'v0.1.0-alpha.17' };

  beforeEach(async () => {
    store = await site();
    owner = await store.addUser({ email: 'olga@example.com', name: 'Olga', role: 'owner', password: PASSWORD });
    forgetUntrustedProxy();
  });

  test('all nine, in order, each with what it found', async () => {
    const report = await securityReport({ store, me: owner, ...base });
    expect(report.checks.map((c) => c.id)).toEqual([...CHECK_IDS]);
    // A new site: no second factor yet needs doing; no backup made yet is worth a look.
    expect(check(report, 'secondFactor').state).toBe('do');
    expect(check(report, 'backups').state).toBe('look');
    expect(check(report, 'https').state).toBe('good');
    expect(check(report, 'version').state).toBe('good');
    expect(report.needs).toBe(1);
    expect(reportSignature(report)).toContain('secondFactor:do');
  });

  test('the address: http needs doing, on this computer it is worth a look, a proxy that does not say https too', async () => {
    expect(check(await securityReport({ store, me: owner, ...base, publicAddress: 'http://example.com' }), 'https').state).toBe('do');
    expect(check(await securityReport({ store, me: owner, ...base, publicAddress: 'http://localhost:4321' }), 'https').state).toBe('look');
    expect(check(await securityReport({ store, me: owner, ...base, plainSeen: () => true }), 'https').facts.plain).toBe(true);
  });

  test('people not seen for long, and many browsers signed in', async () => {
    const old = new Date(Date.now() - 200 * 86_400_000);
    const ana = await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'editor', password: PASSWORD });
    await store.startSession(ana.id, old);
    for (let i = 0; i < 4; i++) await store.startSession(owner.id);
    const report = await securityReport({ store, me: owner, ...base });
    const people = check(report, 'people');
    expect(people.state).toBe('look');
    expect(people.facts).toMatchObject({ owners: 1, editors: 1, idle: 1 });
    expect(people.items.find((i) => i.name === 'Ana')?.tags).toEqual(['editor', 'idle']);
    const sessions = check(report, 'sessions');
    expect(sessions.state).toBe('look');
    expect(sessions.items.find((i) => i.name === 'Olga')).toMatchObject({ count: 4, tags: ['many'] });
  });

  test('keys unused for long, keys that publish, and keys with an end date', async () => {
    const long = new Date(Date.now() - 120 * 86_400_000);
    await store.makeApiKey(owner.id, { name: 'Old script', scopes: ['read'] }, long);
    await store.makeApiKey(owner.id, { name: 'Agent', scopes: ['read', 'write', 'publish'], days: 30 });
    await expect(store.makeApiKey(owner.id, { name: 'Odd', scopes: ['read'], days: 7 })).rejects.toThrow('30, 90, 365');
    const keys = check(await securityReport({ store, me: owner, ...base }), 'keys');
    expect(keys.state).toBe('look');
    expect(keys.facts).toMatchObject({ keys: 2, idle: 1, publish: 1 });
    expect(keys.items.find((k) => k.name === 'Old script')?.tags).toEqual(['idle', 'noEnd']);
    expect(keys.items.find((k) => k.name === 'Agent')?.tags).toEqual(['publishes']);
  });

  test('backups: kept, sent elsewhere and sealed', async () => {
    await store.setBackupSettings({ on: true, every: 'day', hour: 3, offset: 0, keep: 7, s3: null, folder: '', passphrase: '' });
    await store.setLastBackup({ at: new Date().toISOString(), ok: true, name: 'b.uhlaka-backup', size: 1, error: '', sent: 'none', sendError: '' });
    let backups = check(await securityReport({ store, me: owner, ...base }), 'backups');
    expect([backups.state, backups.facts.elsewhere]).toEqual(['look', false]);
    await store.setBackupSettings({ on: true, every: 'day', hour: 3, offset: 0, keep: 7, s3: null, folder: '/tmp/elsewhere', passphrase: 'a long passphrase here' });
    backups = check(await securityReport({ store, me: owner, ...base }), 'backups');
    expect(backups.state).toBe('good');
    expect(check(await securityReport({ store, me: owner, ...base, backups: false }), 'backups').state).toBe('do');
    await store.setLastBackup({ at: new Date().toISOString(), ok: false, name: '', size: 0, error: 'disk full', sent: 'none', sendError: '' });
    expect(check(await securityReport({ store, me: owner, ...base }), 'backups').state).toBe('do');
  });

  test('the statistics the program carries are its own, not an extension without a signature', async () => {
    await store.installExtension(JSON.parse(SHIPPED_STATS), 'shipped');
    const extensions = check(await securityReport({ store, me: owner, ...base }), 'extensions');
    expect(extensions.items.map((i) => i.tags)).toEqual([['program']]);
    expect(extensions).toMatchObject({ state: 'good', facts: { on: 1, others: 0 } });
    // The same name, other code, is any extension without a signature.
    const changed = JSON.parse(SHIPPED_STATS);
    changed.code = `${changed.code}\n`;
    await store.installExtension(changed, 'changed');
    expect(check(await securityReport({ store, me: owner, ...base }), 'extensions')).toMatchObject({ state: 'look', items: [{ tags: ['unsigned'] }] });
  });

  test('a proxy the site does not trust is told of; a newer version too', async () => {
    clientAddress(new Request('https://x/', { headers: { 'x-forwarded-for': '198.51.100.4' } }), '203.0.113.9', trustedProxies({}));
    expect(untrustedProxy()?.peer).toBe('203.0.113.9');
    const report = await securityReport({ store, me: owner, ...base, proxy: untrustedProxy, latest: async () => 'v0.1.0-alpha.18' });
    expect(check(report, 'proxy')).toMatchObject({ state: 'look', facts: { peer: '203.0.113.9' } });
    expect(check(report, 'version')).toMatchObject({ state: 'look', facts: { latest: '0.1.0-alpha.18' } });
    // Not asked: said as unknown, not as bad.
    expect(check(await securityReport({ store, me: owner, ...base, latest: async () => null }), 'version').state).toBe('good');
  });
});

describe('on the served admin', () => {
  let store: Store;
  let editor: EditorServer;
  const cookies: Record<string, string> = {};
  const PUBLIC = 'https://cms.example.com';
  const call = async (who: string, path: string) => {
    const answered = await editor.fetch(new Request(`${PUBLIC}${path}`, { headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', 'x-forwarded-proto': 'https', cookie: cookies[who] ?? '' } }));
    return { status: answered.status, data: (await answered.json()) as Record<string, unknown> };
  };

  beforeEach(async () => {
    store = await site();
    editor = await startEditor(store, { listen: false, public: PUBLIC, latestRelease: async () => null });
    for (const [who, role] of [['olga', 'owner'], ['ana', 'editor']] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: PASSWORD });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
  });

  test('only the owner reads it; reading it puts the dot away; health is degraded while something needs doing', async () => {
    expect((await call('ana', '/api/security')).status).toBe(403);
    expect((await call('ana', '/api/security/dot')).status).toBe(403);
    // Before the checks first ran, nothing to show and health says nothing of them.
    expect((await call('olga', '/api/security/dot')).data.dot).toBe(false);
    let health = (await (await editor.fetch(new Request('http://127.0.0.1/_/health'))).json()) as { status: string; checks: { security: unknown } };
    expect(health.checks.security).toBeNull();

    const read = await call('olga', '/api/security');
    expect(read.status).toBe(200);
    expect((read.data.checks as unknown[]).length).toBe(9);
    expect(read.data.needs).toBeGreaterThan(0);
    // The owner looked: no dot, until something changes.
    expect((await call('olga', '/api/security/dot')).data.dot).toBe(false);
    const state = await store.securityState();
    await store.setSecurityState({ at: new Date().toISOString(), needs: 3, looks: 0, signature: `${state?.signature},https:do` });
    expect((await call('olga', '/api/security/dot')).data).toEqual({ dot: true, needs: 3 });

    health = (await (await editor.fetch(new Request('http://127.0.0.1/_/health'))).json()) as { status: string; checks: { security: unknown } };
    expect(health.status).toBe('degraded');
    expect(health.checks.security).toEqual({ ok: false, needs: 3 });
    editor.stop();
  });

  test('opening Security asks GitHub again, at most every five minutes', async () => {
    editor.stop();
    const real = globalThis.fetch;
    let asked = 0;
    let tag = 'v1.0.0-beta.2';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith('https://api.github.com/')) return real(input, init);
      asked++;
      return Response.json([{ tag_name: tag, name: tag, html_url: '', body: '' }]);
    }) as typeof fetch;
    const start = Date.now();
    try {
      editor = await startEditor(store, { listen: false, public: PUBLIC });
      const latest = async () => (await call('olga', '/api/security/update')).data.latest;
      expect(await latest()).toBe('1.0.0-beta.2');
      // A release comes out: within five minutes the answer kept stands, and one ask serves the screen and the button.
      tag = 'v1.0.0-beta.3';
      await call('olga', '/api/security');
      expect(await latest()).toBe('1.0.0-beta.2');
      expect(asked).toBe(1);
      // Past five minutes, opening Security asks again and sees it.
      setSystemTime(new Date(start + 6 * 60_000));
      await call('olga', '/api/security');
      expect(await latest()).toBe('1.0.0-beta.3');
      expect(asked).toBe(2);
    } finally {
      setSystemTime();
      globalThis.fetch = real;
      editor.stop();
    }
  });

  test('a key past its end is refused, by the API and by MCP', async () => {
    const owner = (await store.users()).find((u) => u.role === 'owner') as User;
    const made = await store.makeApiKey(owner.id, { name: 'Short', scopes: ['read'], days: 30 }, new Date(Date.now() - 31 * 86_400_000));
    expect(keyEnded(made.key)).toBe(true);
    const asked = await editor.fetch(new Request(`${PUBLIC}/api/v1/me`, { headers: { host: 'cms.example.com', authorization: `Bearer ${made.secret}` } }));
    expect(asked.status).toBe(401);
    expect(((await asked.json()) as { error: string }).error).toBe(ENDED);
    const mcp = await editor.fetch(new Request(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { host: 'cms.example.com', authorization: `Bearer ${made.secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }));
    expect(mcp.status).toBe(401);
    // A key that has not ended works, and the list says when it ends.
    const fresh = await store.makeApiKey(owner.id, { name: 'Month', scopes: ['read'], days: 30 });
    expect((await editor.fetch(new Request(`${PUBLIC}/api/v1/me`, { headers: { host: 'cms.example.com', authorization: `Bearer ${fresh.secret}` } }))).status).toBe(200);
    expect((await store.apiKey(fresh.key.id))?.endsAt).toBe(fresh.key.endsAt);
    editor.stop();
  });
});

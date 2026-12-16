/**
 * How often the public API may be called (ADR 0140): by address without a
 * key, by key with one and a smaller count for its writes, the admin and
 * one's own computer not counted, a refusal that says how long to wait, and
 * numbers the owner may change within bounds.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { apiLimits, cleanLimits, DEFAULT_LIMITS, tooMany } from '../src/site/api-limits.ts';
import { METRICS } from '../src/site/metrics.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { localShared } from '../src/site/shared.ts';
import { Store } from '../src/site/store.ts';

describe('the counts', () => {
  test('by address without a key; refused over the count, with how long to wait', async () => {
    let at = 1_000_000;
    const limits = apiLimits(localShared({ now: () => at }), { now: () => at, numbers: async () => ({ address: 3, key: 5, writes: 2 }) });
    for (let i = 1; i <= 3; i++) {
      const counted = await limits.count({ address: '203.0.113.9', write: false });
      expect(counted?.refused).toBeNull();
      expect(counted?.headers).toEqual({ 'ratelimit-policy': '"address";q=3;w=60', ratelimit: `"address";r=${3 - i};t=60` });
    }
    at += 20_000;
    const over = await limits.count({ address: '203.0.113.9', write: false });
    expect(over?.refused).toEqual({ by: 'address', retryAfter: 40, limit: 3 });
    expect(tooMany(over?.refused as never)).toEqual({ error: 'too many calls: at most 3 calls a minute without a key; wait 40 seconds', retryAfter: 40 });
    // Another address has its own count; the window ends and the count starts again.
    expect((await limits.count({ address: '198.51.100.1', write: false }))?.refused).toBeNull();
    at += 41_000;
    expect((await limits.count({ address: '203.0.113.9', write: false }))?.refused).toBeNull();
  });

  test('by key, whatever the address, with a smaller count for writes', async () => {
    const limits = apiLimits(localShared(), { numbers: async () => ({ address: 1, key: 5, writes: 2 }) });
    expect((await limits.count({ keyId: 'k1', address: 'a', write: true }))?.headers['ratelimit-policy']).toBe('"writes";q=2;w=60');
    expect((await limits.count({ keyId: 'k1', address: 'b', write: true }))?.refused).toBeNull();
    expect((await limits.count({ keyId: 'k1', address: 'c', write: true }))?.refused?.by).toBe('writes');
    // A refused write still counts among the key's calls: five so far, the most it may make.
    expect((await limits.count({ keyId: 'k1', address: 'd', write: false }))?.refused).toBeNull();
    expect((await limits.count({ keyId: 'k1', address: 'd', write: false }))?.refused).toBeNull();
    expect((await limits.count({ keyId: 'k1', address: 'e', write: false }))?.refused?.by).toBe('key');
    expect((await limits.count({ keyId: 'k2', address: 'e', write: false }))?.refused).toBeNull();
  });

  test('the admin\'s own page and uhlaka mcp are not counted', async () => {
    const limits = apiLimits(localShared(), { numbers: async () => ({ address: 1, key: 1, writes: 1 }) });
    for (let i = 0; i < 5; i++) {
      expect(await limits.count({ keyId: 'session', address: 'a', write: true })).toBeNull();
      expect(await limits.count({ keyId: 'local', address: 'a', write: true })).toBeNull();
    }
  });

  test('the owner\'s numbers are whole and within bounds; what is missing is the default', () => {
    expect(cleanLimits(undefined)).toEqual(DEFAULT_LIMITS);
    expect(cleanLimits({ address: '300', key: 2.7, writes: 0 })).toEqual({ address: 300, key: 10, writes: 1 });
    expect(cleanLimits({ address: 'many', key: 10_000_000 })).toEqual({ address: DEFAULT_LIMITS.address, key: 100_000, writes: DEFAULT_LIMITS.writes });
  });
});

describe('on a served site', () => {
  const PUBLIC = 'https://cms.example.com';
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  let cookie = '';

  const v1 = (path: string, init: { method?: string; key?: string; ip?: string; admin?: boolean; body?: unknown } = {}) =>
    editor.fetch(
      new Request(`${PUBLIC}/api/v1${path}`, {
        method: init.method ?? 'GET',
        headers: {
          host: 'cms.example.com',
          ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
          ...(init.admin ? { origin: PUBLIC, 'x-uhlaka-request': '1', cookie } : {}),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      init.ip ?? '203.0.113.9',
    );
  const admin = async (method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(new Request(`${PUBLIC}${path}`, { method, headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: response.status, data: (await response.json()) as Record<string, unknown> };
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-limits-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    editor = await startEditor(store, { listen: false, public: PUBLIC });
    const owner = await store.addUser({ email: 'olga@example.com', name: 'olga', role: 'owner', password: 'a long enough password' });
    cookie = `uhlaka_session=${await store.startSession(owner.id)}`;
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('the owner sets the numbers; a call over them is answered 429 with Retry-After, and counted for the operator', async () => {
    const shown = await admin('GET', '/api/keys/origins');
    expect(shown.data).toMatchObject({ limits: DEFAULT_LIMITS, defaults: DEFAULT_LIMITS });
    const saved = await admin('PUT', '/api/keys/origins', { origins: '', limits: { address: 10, key: 10, writes: 1 } });
    expect(saved.status).toBe(200);
    expect(saved.data.limits).toEqual({ address: 10, key: 10, writes: 1 });

    const before = METRICS.prometheus({ later: 0, mail: 0, webhooks: 0 }).match(/uhlaka_api_limited_total\{by="address"\} (\d+)/)?.[1];
    for (let i = 0; i < 10; i++) expect((await v1('/site')).status).toBe(200);
    const first = await v1('/site');
    expect(first.headers.get('ratelimit-policy')).toBe('"address";q=10;w=60');
    expect(first.status).toBe(429);
    expect(Number(first.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await first.json()) as { error: string }).error).toContain('without a key');
    // Another address is not held back; the admin's own page is never counted.
    expect((await v1('/site', { ip: '198.51.100.1' })).status).toBe(200);
    for (let i = 0; i < 15; i++) expect((await v1('/me', { admin: true })).status).toBe(200);
    const after = METRICS.prometheus({ later: 0, mail: 0, webhooks: 0 }).match(/uhlaka_api_limited_total\{by="address"\} (\d+)/)?.[1];
    expect(Number(after)).toBe(Number(before) + 1);
  });

  test('a key has its own count, and its writes a smaller one', async () => {
    await admin('PUT', '/api/keys/origins', { origins: '', limits: { address: 10, key: 20, writes: 1 } });
    const made = await admin('POST', '/api/keys', { name: 'Script', scopes: ['read', 'write'] });
    const key = String(made.data.secret);
    for (let i = 0; i < 11; i++) expect((await v1('/me', { key })).status).toBe(200);
    const write = { method: 'PUT', key, body: { page: { slug: 'one', title: 'One', blocks: [] } } };
    expect((await v1('/page', write)).status).toBeLessThan(300);
    const second = await v1('/page', { ...write, body: { page: { slug: 'two', title: 'Two', blocks: [] } } });
    expect(second.status).toBe(429);
    expect(second.headers.get('ratelimit-policy')).toBe('"writes";q=1;w=60');
    expect(await store.draft('two')).toBeNull();
  });
});

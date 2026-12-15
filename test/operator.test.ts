/**
 * What an operator sees (ADR 0110 d4, d5): /_/health open to any monitor, at
 * any address; /_/metrics in Prometheus's format, behind an owner's key that
 * may read the server's numbers; Settings → Performance with the same.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { counted, Metrics, requestKind } from '../src/site/metrics.ts';
import { operator } from '../src/site/operator.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-operator-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PUBLIC = 'https://cms.example.com';
const PASSWORD = 'a long enough password';

describe('the numbers', () => {
  test('a request is counted by its kind, never by its address', () => {
    expect(['/', '/about/', '/_/send', '/_/x/shop/pay', '/api/v1/pages', '/api/mcp', '/api/site', '/admin/', '/_/health'].map(requestKind)).toEqual([
      'page',
      'page',
      'visitor',
      'extension',
      'api',
      'mcp',
      'admin',
      'admin',
      'operator',
    ]);
  });

  test('Prometheus reads them: counters, a histogram, what waits', async () => {
    const metrics = new Metrics();
    await counted(new Request('http://x/about/'), async () => new Response('ok'), metrics);
    await counted(new Request('http://x/missing/'), async () => new Response('no', { status: 404 }), metrics);
    await counted(new Request('http://x/api/v1/pages'), async () => new Response('[]'), metrics);
    metrics.build({ ms: 1500, drawn: 12 });
    metrics.build(null);
    metrics.cached(true);
    metrics.cached(false);
    metrics.extension('shop').crashes = 2;
    const text = metrics.prometheus({ later: 3, mail: 1, webhooks: 0 });
    expect(text).toContain('# TYPE uhlaka_requests_total counter');
    expect(text).toContain('uhlaka_requests_total{kind="page",status="2xx"} 1');
    expect(text).toContain('uhlaka_requests_total{kind="page",status="4xx"} 1');
    expect(text).toContain('uhlaka_requests_total{kind="api",status="2xx"} 1');
    expect(text).toContain('uhlaka_request_seconds_bucket{kind="page",le="+Inf"} 2');
    expect(text).toContain('uhlaka_request_seconds_count{kind="page"} 2');
    expect(text).toContain('uhlaka_builds_total 1');
    expect(text).toContain('uhlaka_build_failures_total 1');
    expect(text).toContain('uhlaka_build_last_seconds 1.500');
    expect(text).toContain('uhlaka_cache_total{result="hit"} 1');
    expect(text).toContain('uhlaka_queue_waiting{queue="later"} 3');
    expect(text).toContain('uhlaka_extension_crashes_total{extension="shop"} 2');
    // Every line is a comment or `name{labels} value`.
    for (const line of text.trim().split('\n')) expect(line).toMatch(/^(# (HELP|TYPE) \w+ .+|\w+(\{[^}]*\})? -?[\d.e+]+)$/);
    const snapshot = metrics.snapshot();
    expect(snapshot.times.find((t) => t.kind === 'page')?.count).toBe(2);
    expect(snapshot.builds).toMatchObject({ count: 1, failed: 1, lastMs: 1500, drawn: 12 });
  });
});

describe('health', () => {
  test('the database, what is shared, the clock, the extensions and the last backup', async () => {
    const store = await Store.open(join(dir, 'health.db'));
    let up = true;
    let backups = true;
    let lastAt: number | null = Date.now() - 10_000;
    const metrics = new Metrics();
    const checked = operator(store, {
      metrics,
      now: () => Date.now() + 2 * 3_600_000,
      shared: () => ({ kind: 'valkey', address: 'redis://127.0.0.1', up, error: up ? '' : 'refused' }),
      clock: () => ({ running: true, every: 30_000, lastAt: lastAt === null ? null : lastAt + 2 * 3_600_000, ok: true, startedAt: Date.now() }),
      backups: () => backups,
    });
    // No backup yet, on a site that keeps them: something needs a look.
    let health = await checked.health();
    expect(health.status).toBe('degraded');
    expect(health.checks).toMatchObject({ database: { ok: true }, shared: { ok: true, kind: 'valkey' }, clock: { ok: true, secondsAgo: 10 }, extensions: { ok: true, on: 0, stopped: 0 }, backup: { ok: false, on: true, hoursAgo: null } });
    // In the first hour of a process, none yet is fine: the clock makes the first.
    expect((await operator(store, { shared: () => ({ kind: 'local', address: '', up: true, error: '' }), clock: () => null, backups: () => true }).health()).status).toBe('ok');
    await store.setLastBackup({ at: new Date(Date.now() - 1 * 3_600_000).toISOString(), ok: true, name: 'site.uhlaka-backup', size: 1, error: '', sent: 'none', sendError: '' });
    health = await checked.health();
    expect(health.status).toBe('ok');
    expect(health.checks.backup).toEqual({ ok: true, on: true, hoursAgo: 3 });
    // Valkey down, the clock stopped: the site is still served.
    up = false;
    lastAt = Date.now() - 10 * 60_000;
    health = await checked.health();
    expect(health.status).toBe('degraded');
    expect(health.checks.shared.ok).toBe(false);
    expect(health.checks.clock?.ok).toBe(false);
    // An extension the program turned off is named nowhere here: only counted.
    await store.setExtensionStopped('shop', { reason: 'x', at: new Date().toISOString(), crashes: 5 });
    backups = false;
    up = true;
    lastAt = Date.now();
    health = await checked.health();
    expect(health.checks.backup).toBeNull();
    expect(health.status).toBe('ok');
    expect(JSON.stringify(health)).not.toContain('shop');
    // The database gone: down, and 503.
    await store.close();
    health = await checked.health();
    expect(health.status).toBe('down');
    const answered = await checked.handle(new Request('http://127.0.0.1/_/health'), new URL('http://127.0.0.1/_/health'));
    expect(answered?.status).toBe(503);
  });

  test('the runtime alone answers /_/health and /_/metrics', async () => {
    const store = await Store.open(join(dir, 'runtime.db'));
    const runtime = startRuntime(store, { listen: false });
    const health = await runtime.fetch(new Request('http://127.0.0.1:4323/_/health'));
    expect(health.status).toBe(200);
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(((await health.json()) as { status: string }).status).toBe('ok');
    expect((await runtime.fetch(new Request('http://127.0.0.1:4323/_/metrics'))).status).toBe(401);
    expect((await runtime.fetch(new Request('http://127.0.0.1:4323/_/health', { method: 'POST' }))).status).toBe(405);
    runtime.stop();
    await store.close();
  });
});

describe('the served site', () => {
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;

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

  const get = (path: string, headers: Record<string, string> = {}, host = 'cms.example.com') => editor.fetch(new Request(`http://${host}${path}`, { headers: { host, ...headers } }));

  test('health answers at any host, so a monitor on the machine reaches it by 127.0.0.1', async () => {
    const response = await get('/_/health', {}, '127.0.0.1:4321');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; checks: Record<string, unknown> };
    expect(Object.keys(body.checks)).toEqual(['database', 'shared', 'clock', 'extensions', 'backup', 'security']);
    // Any other address at a host not the site's is still refused.
    expect((await get('/admin/', {}, '127.0.0.1:4321')).status).toBe(403);
  });

  test('metrics need an owner\'s key that may read them', async () => {
    const ana = await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
    const ion = await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: PASSWORD });
    const reader = await store.makeApiKey(ana.id, { name: 'Prometheus', scopes: ['metrics'] });
    const other = await store.makeApiKey(ana.id, { name: 'Script', scopes: ['read'] });
    await expect(store.makeApiKey(ion.id, { name: 'Mine', scopes: ['metrics'] })).rejects.toThrow('only the owner\'s keys may read the server\'s numbers');

    const none = await get('/_/metrics');
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toBe('Bearer realm="uhlaka"');
    expect((await get('/_/metrics', { authorization: 'Bearer uhk_nope' })).status).toBe(401);
    expect((await get('/_/metrics', { authorization: `Bearer ${other.secret}` })).status).toBe(403);
    const ok = await get('/_/metrics', { authorization: `Bearer ${reader.secret}` }, '127.0.0.1:4321');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8');
    const text = await ok.text();
    expect(text).toContain('# TYPE uhlaka_request_seconds histogram');
    expect(text).toContain('uhlaka_queue_waiting{queue="webhooks"} 0');
    // A paused key is refused, as everywhere else (ADR 0108 d3).
    await store.pauseApiKey(reader.key.id, true);
    expect((await get('/_/metrics', { authorization: `Bearer ${reader.secret}` })).status).toBe(403);
  });
});

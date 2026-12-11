/**
 * Webhooks (ADR 0102): what happens in the site, sent signed to the owner's
 * addresses, sent again until taken, kept for the owner to read; only the
 * owner sets them; only public addresses are reached.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { cleanEvents, cleanHookUrl, KEPT_DAYS, RETRY_AFTER_MS, signature, TRIES, webhooks } from '../src/site/webhooks.ts';
import plain from '../styles/plain.json';

const PUBLIC = 'https://cms.example.com';
const PASSWORD = 'a long enough password';

interface Got {
  url: string;
  headers: Headers;
  body: string;
}

describe('webhooks, on their own', () => {
  let store: Store;
  let got: Got[];
  let answer: number | Error;
  let clock: Date;
  const send = async (url: string, init: RequestInit): Promise<Response> => {
    got.push({ url, headers: new Headers(init.headers), body: String(init.body) });
    if (answer instanceof Error) throw answer;
    return new Response('ok', { status: answer });
  };
  beforeEach(async () => {
    store = await Store.open(':memory:');
    got = [];
    answer = 200;
    clock = new Date('2026-12-02T10:00:00.000Z');
  });
  afterEach(() => store.close());
  const make = () => webhooks(store, { fetch: send, now: () => clock, site: async () => 'https://example.com', log: () => {} });

  test('an event is sent at once to each webhook that listens, signed with its secret', async () => {
    const hooks = make();
    const { hook, secret } = await hooks.make({ url: 'https://hooks.example/in', events: ['page.published', 'nothing'] });
    expect(hook.events).toEqual(['page.published']);
    expect(secret).toStartWith('whsec_');
    await hooks.make({ url: 'https://other.example/in', events: ['order.paid'] });
    const [sent] = await hooks.queue({ name: 'page.published', data: { slug: 'about', title: 'About' } });
    expect(sent?.state).toBe('sent');
    expect(got).toHaveLength(1);
    const one = got[0] as Got;
    expect(one.url).toBe('https://hooks.example/in');
    expect(one.headers.get('x-uhlaka-event')).toBe('page.published');
    expect(one.headers.get('x-uhlaka-signature')).toBe(`sha256=${createHmac('sha256', secret).update(one.body).digest('hex')}`);
    expect(JSON.parse(one.body)).toEqual({ id: one.headers.get('x-uhlaka-delivery'), event: 'page.published', at: clock.toISOString(), site: 'https://example.com', data: { slug: 'about', title: 'About' } });
    // What every visitor does is never sent, nor asked about.
    expect(await hooks.queue({ name: 'page.served', data: {} })).toEqual([]);
  });

  test('sent again until taken, then given up after the last try; kept for 30 days', async () => {
    const hooks = make();
    const { hook } = await hooks.make({ url: 'https://hooks.example/in', events: ['order.paid'] });
    answer = 500;
    const [first] = await hooks.queue({ name: 'order.paid', data: { number: 7 } });
    expect(first).toMatchObject({ state: 'waiting', tries: 1, code: 500, error: 'answered 500' });
    // Not before its time.
    expect(await hooks.tick()).toBe(0);
    answer = new Error('connection refused');
    for (const wait of RETRY_AFTER_MS) {
      clock = new Date(clock.getTime() + wait);
      expect(await hooks.tick()).toBe(1);
    }
    const [last] = await hooks.deliveries(hook.id);
    expect(last).toMatchObject({ state: 'failed', tries: TRIES, error: 'connection refused' });
    expect(got).toHaveLength(TRIES);
    // Sent again by hand, and taken.
    answer = 204;
    expect((await hooks.again(last?.id as string)).state).toBe('sent');
    await expect(hooks.again('nope')).rejects.toThrow('no such delivery');
    // Forgotten once older than it is kept.
    clock = new Date(clock.getTime() + (KEPT_DAYS + 1) * 86_400_000);
    await hooks.tick();
    expect(await hooks.deliveries(hook.id)).toEqual([]);
  });

  test('a webhook turned off is sent nothing; changed or removed, it is what the owner said', async () => {
    const hooks = make();
    const { hook } = await hooks.make({ url: 'https://hooks.example/in', events: ['comment.created'] });
    await hooks.change(hook.id, { active: false });
    expect(await hooks.queue({ name: 'comment.created', data: {} })).toEqual([]);
    const changed = await hooks.change(hook.id, { active: true, url: 'https://new.example/in', events: ['comment.approved'] });
    expect(changed).toMatchObject({ url: 'https://new.example/in', events: ['comment.approved'], active: true });
    await expect(hooks.change(hook.id, { url: 'http://new.example/in' })).rejects.toThrow('https://');
    await expect(hooks.change(hook.id, { events: [] })).rejects.toThrow('at least one event');
    await expect(hooks.change('nope', {})).rejects.toThrow('no such webhook');
    await expect(hooks.make({ url: 'https://x.example', events: [] })).rejects.toThrow('at least one event');
    await expect(hooks.make({ url: 'ftp://x.example', events: ['order.paid'] })).rejects.toThrow('https://');
    expect(await hooks.remove(hook.id)).toBe(true);
    expect(await hooks.remove(hook.id)).toBe(false);
    expect(await hooks.list()).toEqual([]);
  });

  test('a receiver on this machine or its network is never reached', async () => {
    const hooks = webhooks(store, { now: () => clock, log: () => {} });
    await hooks.make({ url: 'https://127.0.0.1/in', events: ['order.paid'] });
    const [sent] = await hooks.queue({ name: 'order.paid', data: {} });
    expect(sent?.state).toBe('waiting');
    expect(sent?.error).toContain('public addresses');
  });

  test('addresses, events and signatures are what they say', () => {
    expect(cleanHookUrl(' https://a.example/x?y=1 ')).toBe('https://a.example/x?y=1');
    expect(cleanHookUrl('https://user:pw@a.example/')).toBe('');
    expect(cleanHookUrl('not a url')).toBe('');
    expect(cleanEvents(['order.paid', 'page.served', 'order.paid'])).toEqual(['order.paid']);
    expect(cleanEvents(null)).toEqual([]);
    expect(signature('s', 'b')).toBe(`sha256=${createHmac('sha256', 's').update('b').digest('hex')}`);
  });
});

describe('webhooks, from the admin', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  let got: Got[];
  const cookies: Record<string, string> = {};
  const admin = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', cookie: cookies[who] ?? '', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: response.status, data: (await response.json()) as Record<string, unknown> };
  };
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-hooks-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    got = [];
    editor = await startEditor(store, {
      listen: false,
      public: PUBLIC,
      log: () => {},
      webhookFetch: async (url, init) => {
        got.push({ url, headers: new Headers(init.headers), body: String(init.body) });
        return new Response(null, { status: 200 });
      },
    });
    for (const [who, role] of [
      ['olga', 'owner'],
      ['ana', 'editor'],
    ] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: PASSWORD });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('the owner makes one, tries it, and sees what was sent when the site publishes', async () => {
    expect((await admin('ana', 'GET', '/api/webhooks')).status).toBe(403);
    const made = await admin('olga', 'POST', '/api/webhooks', { url: 'https://hooks.example/in', events: ['page.published'] });
    expect(made.status).toBe(200);
    expect(String(made.data.secret)).toStartWith('whsec_');
    const id = (made.data.hook as { id: string }).id;
    expect(made.data.events).toContain('order.paid');
    const tried = await admin('olga', 'POST', '/api/webhooks/test', { id });
    expect((tried.data.delivery as { state: string; event: string })).toMatchObject({ state: 'sent', event: 'ping' });
    expect((await admin('olga', 'POST', '/api/webhooks/test', { id: 'nope' })).status).toBe(404);
    await admin('olga', 'PUT', '/api/page', { kind: 'page', page: { slug: 'about', title: 'About', blocks: [] }, create: true });
    await admin('olga', 'POST', '/api/publish', { kind: 'page', slug: 'about' });
    await Bun.sleep(50);
    expect(got.map((g) => g.headers.get('x-uhlaka-event'))).toEqual(['ping', 'page.published']);
    const listed = await admin('olga', 'GET', '/api/webhooks');
    const [hook] = listed.data.hooks as { deliveries: { id: string; event: string }[] }[];
    expect(hook?.deliveries.map((d) => d.event)).toEqual(['page.published', 'ping']);
    expect((await admin('olga', 'POST', '/api/webhooks/again', { id: hook?.deliveries[0]?.id })).status).toBe(200);
    expect((await admin('olga', 'PUT', `/api/webhooks?id=${id}`, { active: false })).status).toBe(200);
    expect((await admin('olga', 'DELETE', `/api/webhooks?id=${id}`)).status).toBe(200);
    expect((await admin('olga', 'DELETE', `/api/webhooks?id=${id}`)).status).toBe(404);
    expect((await admin('olga', 'PATCH', '/api/webhooks')).status).toBe(404);
  });
});

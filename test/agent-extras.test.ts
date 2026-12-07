/**
 * ADR 0108: a sign-in from a new browser told by email, the activity log
 * read by an AI agent with a scope of its own, and what each key may do,
 * paused and resumed.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import type { Mail } from '../src/site/mail.ts';
import { openMailQueue } from '../src/site/mail-queue.ts';
import { TOOLS } from '../src/site/mcp.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { newBrowserMail } from '../src/site/site-mail.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-agent-extras-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';
const PUBLIC = 'https://cms.example.com';
const HOST = 'cms.example.com';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

describe('the served admin', () => {
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;
  let withMail = true;

  type Answer = { status: number; data: Record<string, unknown>; cookie: string; browser: string };
  const call = async (method: string, path: string, body?: unknown, cookie = '', agent = FIREFOX): Promise<Answer> => {
    // The server's own `fetch` is given the address the request came from, as the listening server reads it.
    const response = await (editor.fetch as (request: Request, ip: string) => Promise<Response>)(
      new Request(`${PUBLIC}${path}`, {
        method,
        headers: { host: HOST, origin: PUBLIC, 'x-uhlaka-request': '1', 'user-agent': agent, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      '203.0.113.7',
    );
    const cookies = response.headers.getSetCookie();
    const first = (name: string) => cookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
    return { status: response.status, data: (await response.json().catch(() => null)) as Record<string, unknown>, cookie: first('uhlaka_session'), browser: first('uhlaka_browser') };
  };
  const signIn = (email: string, browser = '', agent = FIREFOX) => call('POST', '/api/session', { email, password: PASSWORD }, browser, agent);
  const withKey = (key: string, path: string, init: { method?: string; body?: unknown } = {}) =>
    editor.fetch(
      new Request(`${PUBLIC}${path}`, {
        method: init.method ?? 'GET',
        headers: { host: HOST, authorization: `Bearer ${key}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
    );
  const queued = async () => (await store.database().rows<{ to_address: string; subject: string; body: string; what: string }>('SELECT to_address, subject, body, what FROM mail_queue ORDER BY id').catch(() => []));

  beforeEach(async () => {
    siteDir = await mkdtemp(join(dir, 'served-'));
    store = await Store.open(join(siteDir, 'site.db'));
    await store.setSite({ name: 'Atelier', types: [postsType()] });
    await store.setSiteStyle(plain);
    editor = await startEditor(store, { listen: false, public: `${PUBLIC}/`, ...(withMail ? { mailer: async () => {}, from: 'site@example.com' } : {}) });
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(siteDir, { recursive: true, force: true });
  });

  test('a sign-in from a new browser is told by email; the first browser and a known one are not', async () => {
    await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
    // The first browser is learned without an email.
    const first = await signIn('ana@example.com');
    expect(first.status).toBe(200);
    expect(first.browser).toMatch(/^uhlaka_browser=[\w-]{43}$/);
    expect(await queued()).toEqual([]);
    // The same browser again: nothing.
    const again = await signIn('ana@example.com', first.browser);
    expect(again.browser).toBe(first.browser);
    expect(await queued()).toEqual([]);
    // Another browser: an email, in the admin's language, with what to do.
    const phone = await signIn('ana@example.com', '', SAFARI);
    expect(phone.browser).not.toBe(first.browser);
    const [mail] = await queued();
    expect(mail).toMatchObject({ to_address: 'ana@example.com', subject: 'A new sign-in to Atelier', what: 'new-browser' });
    expect(mail?.body).toContain('Safari · iOS, from the address 203.0.113.7');
    expect(mail?.body).toContain(`${PUBLIC}/admin/#at=me`);
    // Now it is one of hers.
    await signIn('ana@example.com', phone.browser, SAFARI);
    expect(await queued()).toHaveLength(1);
    // Someone else's known browser is not hers.
    await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: PASSWORD });
    await signIn('ion@example.com', first.browser);
    expect(await queued()).toHaveLength(1);
    // A secret that is not one is replaced.
    const forged = await signIn('ana@example.com', 'uhlaka_browser=short');
    expect(forged.browser).not.toBe('uhlaka_browser=short');
    expect(await queued()).toHaveLength(2);
    // Removing someone forgets their browsers.
    const ion = (await store.users()).find((u) => u.email === 'ion@example.com')?.id as string;
    expect(await store.database().rows('SELECT user_id FROM known_browsers WHERE user_id = ?', [ion])).toHaveLength(1);
    await store.removeUser(ion);
    expect(await store.database().rows('SELECT user_id FROM known_browsers WHERE user_id = ?', [ion])).toEqual([]);
  });

  test('without a mail server nothing is queued', async () => {
    editor.stop();
    withMail = false;
    editor = await startEditor(store, { listen: false, public: `${PUBLIC}/` });
    try {
      await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
      await signIn('ana@example.com');
      expect((await signIn('ana@example.com', '', SAFARI)).status).toBe(200);
      expect(await queued()).toEqual([]);
    } finally {
      withMail = true;
    }
  });

  test('the activity log, read by an owner\'s key that may: without addresses, a page at a time, one key\'s lines', async () => {
    const ana = await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
    const owner = (await signIn('ana@example.com')).cookie;
    await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: PASSWORD });
    const ion = (await signIn('ion@example.com')).cookie;
    // Only the owner's keys may read it.
    expect((await call('POST', '/api/keys', { name: 'Ion\'s agent', scopes: ['read', 'activity'] }, ion)).data.error).toBe('only the owner\'s keys may read the activity log');
    const writer = String((await call('POST', '/api/keys', { name: 'Claude Code', scopes: ['read', 'write'] }, owner)).data.secret);
    // A key that sends for review reads it too, when its person is the owner.
    const made = await call('POST', '/api/keys', { name: 'Auditor', scopes: ['read', 'activity'], review: true }, owner);
    expect(made.status).toBe(200);
    const auditor = String(made.data.secret);
    // Each of a person's keys has its own name.
    expect((await call('POST', '/api/keys', { name: 'Auditor', scopes: ['read'] }, owner)).data.error).toContain('by that name already');

    expect((await withKey(writer, '/api/v1/page', { method: 'PUT', body: { page: { slug: 'about', title: 'About' }, create: true } })).status).toBe(201);
    expect((await withKey(writer, '/api/v1/activity')).status).toBe(403);
    expect(((await (await withKey(writer, '/api/v1/activity')).json()) as { error: string }).error).toBe('this key may not read the activity log');

    const read = await withKey(auditor, '/api/v1/activity');
    expect(read.status).toBe(200);
    const body = (await read.json()) as { activity: Record<string, unknown>[]; next?: string };
    expect(body.activity[0]).toMatchObject({ who: 'Ana', action: 'page.saved', target: 'about', via: 'Claude Code', userId: ana.id });
    expect(body.activity.every((line) => !('address' in line))).toBe(true);
    expect(JSON.stringify(body)).not.toContain('203.0.113.7');
    expect(body.next).toBeUndefined();
    const one = (await (await withKey(auditor, '/api/v1/activity?limit=1')).json()) as { activity: { id: string }[]; next: string };
    expect(one.next).toBe(one.activity[0]?.id as string);
    const after = (await (await withKey(auditor, `/api/v1/activity?limit=1&before=${encodeURIComponent(one.next)}`)).json()) as { activity: { id: string }[] };
    expect(after.activity[0]?.id).not.toBe(one.next);
    const byKey = (await (await withKey(auditor, '/api/v1/activity?key=Claude%20Code')).json()) as { activity: { via: string }[] };
    expect(byKey.activity.map((l) => l.via)).toEqual(['Claude Code']);

    // Through MCP: the tool is shown only to a key that may read the log.
    const tools = async (key: string) => {
      const response = await editor.fetch(new Request(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { host: HOST, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }));
      return ((await response.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    };
    expect(await tools(auditor)).toContain('read_activity');
    expect(await tools(writer)).not.toContain('read_activity');
    const used = await editor.fetch(
      new Request(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { host: HOST, authorization: `Bearer ${auditor}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_activity', arguments: { key: 'Claude Code', limit: 5 } } }) }),
    );
    const said = JSON.parse(((await used.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text as string) as { activity: { action: string }[] };
    expect(said.activity.map((l) => l.action)).toEqual(['page.saved']);

    // A key whose person is no longer the owner is refused.
    const second = await store.addUser({ email: 'dan@example.com', name: 'Dan', role: 'owner', password: PASSWORD });
    const dans = String((await call('POST', '/api/keys', { name: 'Dan\'s log', scopes: ['activity'] }, (await signIn('dan@example.com')).cookie)).data.secret);
    await store.setRole(second.id, 'editor');
    expect(((await (await withKey(dans, '/api/v1/activity')).json()) as { error: string }).error).toBe('only the owner\'s keys read the activity log');
  });

  test('what each key can do: paused and resumed by its person or the owner, and what it did lately', async () => {
    await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
    const owner = (await signIn('ana@example.com')).cookie;
    await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: PASSWORD });
    const ion = (await signIn('ion@example.com')).cookie;
    const made = await call('POST', '/api/keys', { name: 'Cursor', scopes: ['read', 'write'] }, ion);
    const key = String(made.data.secret);
    const id = String((made.data.key as { id: string }).id);
    await call('POST', '/api/keys', { name: 'Reviewer', scopes: ['read', 'write'], review: true }, ion);

    // Listed with as whom each acts.
    const listed = (await call('GET', '/api/keys', undefined, owner)).data.keys as { name: string; role: string; person: string; pausedAt: string }[];
    expect(listed.map((k) => [k.name, k.role, k.person, k.pausedAt]).sort()).toEqual([
      ['Cursor', 'editor', 'Ion', ''],
      ['Reviewer', 'contributor', 'Ion', ''],
    ]);
    expect((await withKey(key, '/api/v1/page', { method: 'PUT', body: { page: { slug: 'news', title: 'News' }, create: true } })).status).toBe(201);
    const usedAt = (await store.apiKey(id))?.usedAt;

    // Paused by its person: refused at once, by the API and by MCP; its last use is left as it was.
    const paused = await call('POST', '/api/keys/pause', { id, paused: true }, ion);
    expect((paused.data.keys as { name: string; pausedAt: string }[]).find((k) => k.name === 'Cursor')?.pausedAt).not.toBe('');
    const refused = await withKey(key, '/api/v1/pages?draft=true');
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: string }).error).toContain('this key is paused');
    const mcp = await editor.fetch(new Request(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { host: HOST, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }));
    expect(mcp.status).toBe(403);
    expect((await store.apiKey(id))?.usedAt).toBe(usedAt as string);
    // Someone else may not; the owner may.
    await store.addUser({ email: 'eva@example.com', role: 'editor', password: PASSWORD });
    expect((await call('POST', '/api/keys/pause', { id, paused: false }, (await signIn('eva@example.com')).cookie)).status).toBe(404);
    expect((await call('POST', '/api/keys/pause', { id, paused: false }, owner)).status).toBe(200);
    expect((await withKey(key, '/api/v1/pages?draft=true')).status).toBe(200);

    // What it did lately, for its person and the owner, without the address.
    const lately = (await call('GET', `/api/keys/activity?id=${id}`, undefined, ion)).data.activity as Record<string, unknown>[];
    expect(lately.map((l) => [l.action, l.target, l.via])).toEqual([['page.saved', 'news', 'Cursor']]);
    expect('address' in (lately[0] as object)).toBe(false);
    expect((await call('GET', `/api/keys/activity?id=${id}`, undefined, owner)).status).toBe(200);
    expect((await call('GET', `/api/keys/activity?id=${id}`, undefined, (await signIn('eva@example.com')).cookie)).status).toBe(404);
    expect((await call('GET', '/api/keys/nothing', undefined, owner)).status).toBe(404);

    // Both are in the owner's log, with the key's name.
    const log = (await call('GET', '/api/users/activity', undefined, owner)).data.activity as { action: string; target: string; who: string }[];
    expect(log.filter((l) => l.action.startsWith('key.')).map((l) => [l.action, l.target, l.who])).toEqual([
      ['key.resumed', 'Cursor', 'Ana'],
      ['key.paused', 'Cursor', 'Ion'],
    ]);
    // Removing a key forgets that it was paused.
    await call('POST', '/api/keys/pause', { id, paused: true }, ion);
    await call('DELETE', `/api/keys?id=${id}`, undefined, ion);
    expect(await store.database().rows('SELECT id FROM api_key_paused')).toEqual([]);
  });
});

describe('the words and the queue', () => {
  test('the new-browser email, in the admin\'s language', () => {
    const values = { name: 'Ana', site: 'Atelier', browser: 'Firefox · Windows', address: '203.0.113.7', when: '2026-12-04 10:00', link: 'https://cms.example.com/admin/#at=me' };
    expect(newBrowserMail('en', values).subject).toBe('A new sign-in to Atelier');
    const ro = newBrowserMail('ro', values);
    expect(ro.subject).toBe('O conectare nouă pe Atelier');
    expect(ro.text).toContain('Firefox · Windows, de la adresa 203.0.113.7');
  });

  test('a served admin\'s clock sends the queue, with visitor accounts and the shop off', async () => {
    const store = await Store.open(join(dir, 'queue.db'));
    const sent: Mail[] = [];
    const mailer = async (mail: Mail) => void sent.push(mail);
    try {
      const queue = await openMailQueue(store, { mailer, from: 'site@example.com' }, () => {});
      await queue.queue('ana@example.com', 'new-browser', { subject: 'A new sign-in', text: 'Hello' });
      const served = startRuntime(store, { listen: false, log: () => {}, mailer, from: 'site@example.com', adminMail: true });
      await served.chores(new Date());
      expect(sent.map((m) => m.to)).toEqual(['ana@example.com']);
      served.stop();
      // A queue once made is sent by any clock, so an extension's messages go with every part off (ADR 0115 d5).
      await queue.queue('ion@example.com', 'ext:newsletter:confirm', { subject: 'Confirm', text: 'Hello' });
      const quiet = startRuntime(store, { listen: false, log: () => {}, mailer, from: 'site@example.com' });
      await quiet.chores(new Date(Date.now() + 1000));
      expect(sent.map((m) => m.to)).toEqual(['ana@example.com', 'ion@example.com']);
      quiet.stop();
      // A site whose queue was never made sends nothing and makes none.
      const empty = await Store.open(join(dir, 'no-queue.db'));
      const none = startRuntime(empty, { listen: false, log: () => {}, mailer, from: 'site@example.com' });
      await none.chores(new Date());
      expect(await empty.hasTable('mail_queue')).toBe(false);
      none.stop();
      await empty.close();
    } finally {
      await store.close();
    }
  });

  test('at most twenty browsers are remembered for a person, the one seen longest ago going first', async () => {
    const store = await Store.open(join(dir, 'browsers.db'));
    try {
      const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
      expect(await store.knownBrowser(ana.id, 'b0', new Date('2026-01-01T00:00:00Z'))).toEqual({ known: false, first: true });
      for (let i = 1; i <= 20; i++) expect(await store.knownBrowser(ana.id, `b${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)))).toEqual({ known: false, first: false });
      expect(await store.database().rows('SELECT hash FROM known_browsers')).toHaveLength(20);
      expect((await store.knownBrowser(ana.id, 'b0')).known).toBe(false);
      expect((await store.knownBrowser(ana.id, 'b20')).known).toBe(true);
    } finally {
      await store.close();
    }
  });

  test('the tool that reads the log is a call of the API', () => {
    const tool = TOOLS.find((t) => t.name === 'read_activity');
    expect(tool?.needs).toBe('activity');
    expect(tool?.call?.({ key: 'Cursor', limit: 5, user: null })).toEqual({ method: 'GET', path: '/activity', query: { key: 'Cursor', limit: '5' } });
  });
});

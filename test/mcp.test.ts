/**
 * MCP (ADR 0103): an AI agent's tools are the public API's own calls, with
 * the same keys and the same rules; over HTTP with a key on a served site,
 * over standard input and output as the owner on one's own computer, and
 * passed on to a served site for an app that can only start a program.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { ROUTES } from '../src/site/api-v1.ts';
import { MCP_VERSIONS, mcpBridge, mcpServer, schemaPart, serveLines, TOOLS, toolsFor } from '../src/site/mcp.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const PUBLIC = 'https://cms.example.com';
const PASSWORD = 'a long enough password';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type Answer = { jsonrpc: string; id: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } };
/** What a tool's call said, read back from its text. */
const said = (answer: Answer): { data: Record<string, unknown>; error: boolean } => {
  const result = answer.result as { content: { text: string }[]; isError?: boolean };
  return { data: JSON.parse(result.content[0]?.text ?? '{}'), error: result.isError === true };
};

describe('MCP over HTTP, on a served site', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  const cookies: Record<string, string> = {};

  const post = async (body: unknown, options: { key?: string; origin?: string; method?: string } = {}) => {
    const headers: Record<string, string> = { host: 'cms.example.com', 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (options.key) headers.authorization = `Bearer ${options.key}`;
    if (options.origin) headers.origin = options.origin;
    const response = await editor.fetch(new Request(`${PUBLIC}/api/mcp`, { method: options.method ?? 'POST', headers, body: options.method && options.method !== 'POST' ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }));
    const text = await response.text();
    return { status: response.status, headers: response.headers, data: (text ? JSON.parse(text) : null) as Answer & Record<string, unknown> };
  };
  let next = 1;
  const rpc = (key: string, method: string, params?: unknown) => post({ jsonrpc: '2.0', id: next++, method, ...(params === undefined ? {} : { params }) }, { key });
  const tool = async (key: string, name: string, args: Record<string, unknown> = {}) => said((await rpc(key, 'tools/call', { name, arguments: args })).data);
  let made = 0;
  const keyFor = async (who: string, scopes: string[], review = false): Promise<string> => {
    made += 1;
    const response = await editor.fetch(
      new Request(`${PUBLIC}/api/keys`, { method: 'POST', headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', cookie: cookies[who] ?? '', 'content-type': 'application/json' }, body: JSON.stringify({ name: `Agent ${made}`, scopes, review }) }),
    );
    return String(((await response.json()) as { secret: string }).secret);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-mcp-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    editor = await startEditor(store, { listen: false, public: PUBLIC });
    for (const [who, role] of [
      ['olga', 'owner'],
      ['ana', 'editor'],
    ] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: PASSWORD });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.savePage({ slug: 'about', title: 'About', blocks: [{ type: 'hero', content: { title: 'About us' } }] });
    await store.savePage({ slug: 'secret', title: 'Secret', blocks: [] });
    for (const slug of ['', 'about', 'secret']) await store.publish(slug);
    await store.lockPage('secret', 'open sesame');
    await store.saveEntry('posts', { slug: 'hello', title: 'Hello', date: '2026-12-01', blocks: [] });
    await store.publishEntry('posts', 'hello');
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('without a key, or with one that is not the site\'s, nothing is answered', async () => {
    const none = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Bearer');
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { key: 'uhk_aaaaaaaaaaaa_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })).status).toBe(401);
  });

  test('a page of another site is refused, even with a key; only POST is answered', async () => {
    const key = await keyFor('olga', ['read']);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { key, origin: 'https://evil.example' })).status).toBe(403);
    const got = await post(null, { key, method: 'GET' });
    expect(got.status).toBe(405);
    expect(got.headers.get('allow')).toBe('POST');
  });

  test('an agent meets the site: the version it asks for, the tools, a notification answered by nothing', async () => {
    const key = await keyFor('ana', ['read', 'write', 'publish', 'media']);
    const met = await rpc(key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(met.status).toBe(200);
    expect(met.data.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'uhlaka' } });
    expect(String(met.data.result?.instructions)).toContain('revision');
    const unknownVersion = await rpc(key, 'initialize', { protocolVersion: '1999-01-01' });
    expect(unknownVersion.data.result?.protocolVersion).toBe(MCP_VERSIONS[0]);
    const told = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { key });
    expect(told.status).toBe(202);
    expect(told.data).toBeNull();
    const listed = (await rpc(key, 'tools/list')).data.result?.tools as { name: string; inputSchema: { type: string } }[];
    // Everything but the activity log, which only a key that may read it is shown (ADR 0108 d2).
    expect(listed.map((t) => t.name)).toEqual(TOOLS.filter((t) => t.needs !== 'activity').map((t) => t.name));
    expect(listed.every((t) => t.inputSchema.type === 'object')).toBe(true);
    expect((await rpc(key, 'nothing/here')).data.error?.code).toBe(-32601);
    expect((await post('{not json', { key })).data.error?.code).toBe(-32700);
  });

  test('a key is shown only the tools it may use', async () => {
    const reader = await keyFor('ana', ['read']);
    const names = ((await rpc(reader, 'tools/list')).data.result?.tools as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(['site', 'who_am_i', 'content_schema', 'list_pages', 'read_page', 'list_proposals', 'read_proposal', 'list_entries', 'read_entry', 'list_notes', 'list_media']);
    const forReview = await keyFor('olga', ['read', 'write', 'publish'], true);
    const reviewNames = ((await rpc(forReview, 'tools/list')).data.result?.tools as { name: string }[]).map((t) => t.name);
    expect(reviewNames).toContain('write_entry');
    expect(reviewNames).not.toContain('write_page');
    expect(reviewNames).not.toContain('publish_entry');
    // A tool not shown cannot be called either.
    expect((await rpc(reader, 'tools/call', { name: 'write_page', arguments: { page: { slug: 'x', title: 'X' } } })).data.error?.code).toBe(-32602);
  });

  test('reads are the API\'s: what is published, and drafts with a key that may read them', async () => {
    const key = await keyFor('ana', ['read']);
    const pages = await tool(key, 'list_pages');
    expect((pages.data.pages as { slug: string }[]).map((p) => p.slug)).toEqual(['', 'about']);
    const page = await tool(key, 'read_page', { slug: 'about', draft: true });
    expect(page.error).toBe(false);
    expect(typeof page.data.revision).toBe('string');
    expect((await tool(key, 'read_page', { slug: 'nowhere' })).error).toBe(true);
    expect(((await tool(key, 'list_entries', { type: 'posts' })).data.entries as { slug: string }[]).map((e) => e.slug)).toEqual(['hello']);
    expect((await tool(key, 'read_entry', { type: 'posts', slug: 'hello' })).data.entry).toMatchObject({ title: 'Hello' });
    expect((await tool(key, 'who_am_i')).data).toMatchObject({ name: 'ana', role: 'editor' });
    expect((await tool(key, 'site')).data).toMatchObject({ name: 'S' });
    expect((await tool(key, 'read_page', {})).data.error).toBe('give slug');
  });

  test('a write is a draft, checked against the revision it read; publishing is its own tool', async () => {
    const key = await keyFor('ana', ['read', 'write', 'publish']);
    const read = await tool(key, 'read_page', { slug: 'about', draft: true });
    const written = await tool(key, 'write_page', { page: { ...(read.data.page as object), title: 'About, by an agent' }, revision: read.data.revision });
    expect(written.error).toBe(false);
    expect((await store.published()).find((p) => p.slug === 'about')?.title).toBe('About');
    const stale = await tool(key, 'write_page', { page: { slug: 'about', title: 'Late', blocks: [] }, revision: read.data.revision });
    expect(stale.error).toBe(true);
    expect(stale.data).toMatchObject({ status: 409 });
    expect(String(stale.data.hint)).toContain('Read it again');
    expect((await tool(key, 'publish_page', { slug: 'about' })).data).toEqual({ published: true });
    expect((await store.published()).find((p) => p.slug === 'about')?.title).toBe('About, by an agent');
  });

  test('a key that sends for review: the entry waits for a person', async () => {
    const key = await keyFor('olga', ['write'], true);
    const written = await tool(key, 'write_entry', { type: 'posts', entry: { slug: 'agent', title: 'By an agent', blocks: [] } });
    expect(written.data.review).toBe(true);
    expect((await store.reviews()).map((r) => r.slug)).toContain('agent');
    expect(await store.entryPublished('posts', 'agent')).toBe(false);
  });

  test('a file is added from base64, and listed', async () => {
    const key = await keyFor('ana', ['read', 'media']);
    const added = await tool(key, 'add_media', { data: PNG, label: 'Dot' });
    expect(added.error).toBe(false);
    const name = (added.data.item as { name: string }).name;
    expect(((await tool(key, 'list_media')).data.media as { name: string }[]).map((m) => m.name)).toContain(name);
  });
});

describe('MCP on one\'s own computer', () => {
  test('the owner, allowed only what was given', async () => {
    const store = await Store.open(':memory:');
    await store.setSite({ name: 'Local', types: [] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    const editor = await startEditor(store, { listen: false });
    try {
      const all = mcpServer({ version: 'x', caller: { scopes: ['read', 'write', 'publish', 'media'], review: false }, call: (call) => editor.asOwner(new Request(`http://127.0.0.1/api/v1${call.path}${call.query ? `?${new URLSearchParams(call.query)}` : ''}`, { method: call.method, headers: call.json ? { 'content-type': 'application/json' } : {}, body: call.json ? JSON.stringify(call.json) : undefined }), ['read', 'write', 'publish', 'media']) });
      const write = (await all.answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write_page', arguments: { page: { slug: 'new', title: 'New', blocks: [] } } } })) as Answer;
      expect(said(write).error).toBe(false);
      const publish = (await all.answer({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'publish_page', arguments: { slug: 'new' } } })) as Answer;
      expect(said(publish).data).toEqual({ published: true });
      // Allowed to read only: the API itself refuses what was not given, whatever the tools list says.
      const refused = await editor.asOwner(new Request('http://127.0.0.1/api/v1/page', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page: { slug: 'x', title: 'X', blocks: [] } }) }), ['read']);
      expect(refused.status).toBe(403);
      // Over the network, MCP is for a served site.
      const network = await editor.fetch(new Request(`http://127.0.0.1:${editor.port}/api/mcp`, { method: 'POST', headers: { host: `127.0.0.1:${editor.port}` }, body: '{}' }));
      expect(network.status).toBe(404);
    } finally {
      editor.stop();
      await store.close();
    }
  });

  test('`uhlaka mcp <site.db>` answers line by line on standard output, and prints nothing else there', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uhlaka-mcp-cli-'));
    try {
      const site = join(dir, 'site.db');
      const store = await Store.open(site);
      await store.setSite({ name: 'Cli', types: [] });
      await store.setSiteStyle(plain);
      await store.publishSiteStyle();
      await store.close();
      const lines = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'write_page', arguments: { page: { slug: 'cli', title: 'Cli', blocks: [] } } } },
      ];
      const run = Bun.spawn(['bun', join(import.meta.dir, '../src/site/cli.ts'), 'mcp', site, '--allow=read,write'], { stdin: new Blob([lines.map((l) => JSON.stringify(l)).join('\n')]), stdout: 'pipe', stderr: 'pipe' });
      const out = (await new Response(run.stdout).text()).trim().split('\n').map((l) => JSON.parse(l) as Answer);
      expect(await run.exited).toBe(0);
      expect(out.map((a) => a.id)).toEqual([1, 2]);
      expect(out[0]?.result?.protocolVersion).toBe('2025-03-26');
      expect(said(out[1] as Answer).error).toBe(false);
      expect(await new Response(run.stderr).text()).toContain('allowed: read, write');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the parts of MCP', () => {
  test('every call of the API is one tool, and every tool one call or the schema', () => {
    const routes = ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(TOOLS.filter((t) => t.route).map((t) => t.route).sort()).toEqual([...routes].sort());
    expect(TOOLS.filter((t) => !t.route).map((t) => t.name)).toEqual(['content_schema']);
    for (const t of TOOLS) {
      const route = ROUTES.find((r) => `${r.method} ${r.path}` === t.route);
      if (route) expect(t.needs).toBe(route.needs);
    }
    expect(toolsFor({ scopes: [], review: false }).every((t) => t.needs === 'open' || t.needs === 'key')).toBe(true);
  });

  test('a part of the content schema comes with the parts it refers to', () => {
    const list = schemaPart('') as { parts: string[] };
    expect(list.parts).toContain('page');
    const page = schemaPart('page') as { $defs: Record<string, unknown> };
    expect(Object.keys(page.$defs)).toContain('block');
    expect(Object.keys(page.$defs)).toContain('block-hero');
    const text = schemaPart('block-text') as { $defs: Record<string, unknown> };
    expect(Object.keys(text.$defs)).not.toContain('block-hero');
    expect(schemaPart('nothing')).toMatchObject({ error: 'no part "nothing"' });
  });

  test('a batch is answered as a list; what is not a request is told so', async () => {
    const server = mcpServer({ version: '1', caller: { scopes: [], review: false }, call: async () => new Response('{}') });
    const both = (await server.answer([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/cancelled' }, { jsonrpc: '2.0', id: 2, method: 'ping' }])) as Answer[];
    expect(both.map((a) => a.id)).toEqual([1, 2]);
    expect(await server.answer([{ jsonrpc: '2.0', method: 'notifications/initialized' }])).toBeNull();
    expect(((await server.answer([])) as Answer).error?.code).toBe(-32600);
    expect(((await server.answer('ping')) as Answer).error?.code).toBe(-32600);
    expect(((await server.answer({ id: 3, method: 'ping' })) as Answer).error?.code).toBe(-32600);
    expect(await server.answer({ jsonrpc: '2.0', id: 4, result: {} })).toBeNull();
  });

  test('lines: split however they arrive, a bad one told so, the last one without its newline', async () => {
    const server = mcpServer({ version: '1', caller: { scopes: [], review: false }, call: async () => new Response('{}') });
    const written: string[] = [];
    const chunks = ['{"jsonrpc":"2.0","id":1,"me', 'thod":"ping"}\n\nnope\n', '{"jsonrpc":"2.0","id":2,"method":"ping"}'];
    const input = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    await serveLines(server.answer, input, (line) => written.push(line));
    expect(written.map((l) => JSON.parse(l) as Answer).map((a) => a.id ?? a.error?.code)).toEqual([1, -32700, 2]);
  });

  test('the bridge passes each message on with the key, and says when the site cannot be reached', async () => {
    const seen: { url: string; auth: string }[] = [];
    const bridge = mcpBridge('https://cms.example.com/', 'uhk_k', async (url, init) => {
      seen.push({ url, auth: String((init.headers as Record<string, string>).authorization) });
      const body = JSON.parse(String(init.body)) as { id?: number };
      if (body.id === undefined) return new Response(null, { status: 202 });
      if (body.id === 9) return new Response(JSON.stringify({ error: 'no key' }), { status: 401, headers: { 'content-type': 'application/json' } });
      if (body.id === 8) return new Response('down', { status: 502 });
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }), { headers: { 'content-type': 'application/json' } });
    });
    expect(await bridge.answer({ jsonrpc: '2.0', id: 1, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    expect(await bridge.answer({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(((await bridge.answer({ jsonrpc: '2.0', id: 9, method: 'ping' })) as Answer).error?.message).toContain('no key');
    expect(((await bridge.answer({ jsonrpc: '2.0', id: 8, method: 'ping' })) as Answer).error?.message).toContain('502');
    expect(seen[0]).toEqual({ url: 'https://cms.example.com/api/mcp', auth: 'Bearer uhk_k' });
    const offline = mcpBridge('https://cms.example.com', 'k', async () => {
      throw new Error('refused');
    });
    expect(((await offline.answer({ jsonrpc: '2.0', id: 1, method: 'ping' })) as Answer).error?.message).toContain('could not be reached');
  });
});

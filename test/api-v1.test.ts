/**
 * The public API (ADR 0101): what is published read by anyone, keys that act
 * as their person with no more than they were allowed, writes cleaned and
 * checked as the builder's are, other sites' pages let in by the owner, and a
 * description made from the code.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { cleanOrigins, cleanPreviewUrl, cleanScopes, fillPreviewUrl } from '../src/site/api-keys.ts';
import { openApi, openApiText, ROUTES } from '../src/site/api-v1.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const PUBLIC = 'https://cms.example.com';
const PASSWORD = 'a long enough password';
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('the public API, on a served site', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};

  /** A call of the public API, with a key or none, from a page of another site or from a program. */
  const v1 = async (method: string, path: string, options: { key?: string; body?: unknown; origin?: string; headers?: Record<string, string>; raw?: Uint8Array } = {}) => {
    const headers: Record<string, string> = { host: 'cms.example.com', ...(options.headers ?? {}) };
    if (options.key) headers.authorization = `Bearer ${options.key}`;
    if (options.origin) headers.origin = options.origin;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const response = await editor.fetch(new Request(`${PUBLIC}/api/v1${path}`, { method, headers, body: (options.raw as Uint8Array<ArrayBuffer> | undefined) ?? (options.body === undefined ? undefined : JSON.stringify(options.body)) }));
    const text = await response.text();
    return { status: response.status, headers: response.headers, data: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };
  /** A call of the admin, as someone signed in. */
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
  let keys = 0;
  const keyFor = async (who: string, scopes: string[], review = false): Promise<string> => {
    // Each of a person's keys has a name of its own (ADR 0108 d3).
    const made = await admin(who, 'POST', '/api/keys', { name: `${who}'s key ${++keys}`, scopes, review });
    expect(made.status).toBe(200);
    return String(made.data.secret);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-api-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    editor = await startEditor(store, { listen: false, public: PUBLIC });
    for (const [who, role] of [
      ['olga', 'owner'],
      ['ana', 'editor'],
      ['dan', 'author'],
      ['cat', 'contributor'],
    ] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: PASSWORD });
      ids[who] = user.id;
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.savePage({ slug: 'about', title: 'About', description: 'Who we are.', blocks: [{ type: 'hero', content: { title: 'About us' } }] });
    await store.savePage({ slug: 'secret', title: 'Secret', blocks: [] });
    await store.savePage({ slug: 'club', title: 'Club', blocks: [] });
    await store.savePage({ slug: 'draft-only', title: 'Not yet', blocks: [] });
    for (const slug of ['', 'about', 'secret', 'club']) await store.publish(slug);
    await store.lockPage('secret', 'open sesame');
    await store.setAudience('page', 'club', { who: 'signed' });
    await store.saveEntry('posts', { slug: 'hello', title: 'Hello', date: '2026-12-01', blocks: [] });
    await store.saveEntry('posts', { slug: 'members', title: 'Members', date: '2026-12-02', blocks: [] });
    await store.publishEntry('posts', 'hello');
    await store.publishEntry('posts', 'members');
    await store.setAudience('entry', 'posts/members', { who: 'signed' });
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('what is published is read without a key; nothing behind a password or kept for some visitors', async () => {
    const site = await v1('GET', '/site');
    expect(site.status).toBe(200);
    expect(site.data).toMatchObject({ name: 'S', url: 'https://example.com', language: 'en' });
    expect((site.data.types as { id: string }[]).map((t) => t.id)).toEqual(['posts']);

    const pages = await v1('GET', '/pages');
    expect((pages.data.pages as { slug: string }[]).map((p) => p.slug)).toEqual(['', 'about']);
    const about = await v1('GET', '/page?slug=about');
    expect(about.data.page).toMatchObject({ slug: 'about', title: 'About', blocks: [{ type: 'hero' }] });
    expect((await v1('GET', '/page?slug=/about/')).status).toBe(200);
    expect((await v1('GET', '/page?slug=')).data.page).toMatchObject({ title: 'Home' });
    for (const slug of ['secret', 'club', 'draft-only', 'nowhere']) expect((await v1('GET', `/page?slug=${slug}`)).status).toBe(404);

    const entries = await v1('GET', '/types/posts/entries');
    expect(entries.data.total).toBe(1);
    expect((entries.data.entries as { slug: string }[]).map((e) => e.slug)).toEqual(['hello']);
    expect((await v1('GET', '/types/posts/entry?slug=hello')).data.entry).toMatchObject({ title: 'Hello' });
    expect((await v1('GET', '/types/posts/entry?slug=members')).status).toBe(404);
    expect((await v1('GET', '/types/nothing/entries')).status).toBe(404);
    // A whole type kept for some visitors is left out with its entries.
    await store.setAudience('type', 'posts', { who: 'signed' });
    expect((await v1('GET', '/types/posts/entries')).data.total).toBe(0);
  });

  test('a list in pages, and a read asked again is answered 304', async () => {
    for (let i = 0; i < 5; i++) {
      await store.saveEntry('posts', { slug: `p${i}`, title: `P${i}`, date: `2026-11-0${i + 1}`, blocks: [] });
      await store.publishEntry('posts', `p${i}`);
    }
    const first = await v1('GET', '/types/posts/entries?limit=2');
    expect(first.data.total).toBe(6);
    expect((first.data.entries as unknown[]).length).toBe(2);
    expect(((await v1('GET', '/types/posts/entries?limit=2&offset=5')).data.entries as unknown[]).length).toBe(1);
    const tag = first.headers.get('etag') ?? '';
    expect(tag).toStartWith('"');
    const again = await v1('GET', '/types/posts/entries?limit=2', { headers: { 'if-none-match': tag } });
    expect(again.status).toBe(304);
  });

  test('a key acts as its person, with no more than it was allowed', async () => {
    expect((await v1('GET', '/me')).status).toBe(401);
    expect((await v1('GET', '/me', { key: 'uhk_nope' })).status).toBe(401);
    expect((await v1('GET', '/me', { key: 'uhk_AAAAAAAAAAAA_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).status).toBe(401);
    const reader = await keyFor('ana', ['read']);
    expect(reader).toMatch(/^uhk_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{43}$/);
    expect((await v1('GET', '/me', { key: reader })).data).toMatchObject({ name: 'ana', role: 'editor', key: { scopes: ['read'], review: false } });
    // A session cookie is never read here: a page of another site cannot act as someone signed in.
    const withCookie = await editor.fetch(new Request(`${PUBLIC}/api/v1/me`, { headers: { host: 'cms.example.com', cookie: cookies.ana ?? '' } }));
    expect(withCookie.status).toBe(401);
    // Drafts need `read`; writing needs `write`.
    expect((await v1('GET', '/pages?draft=true')).status).toBe(401);
    const drafts = await v1('GET', '/pages?draft=true', { key: reader });
    expect((drafts.data.pages as { slug: string }[]).map((p) => p.slug)).toContain('draft-only');
    const draft = await v1('GET', '/page?slug=draft-only&draft=true', { key: reader });
    expect(draft.data.page).toMatchObject({ title: 'Not yet' });
    expect(typeof draft.data.revision).toBe('string');
    expect((await v1('GET', '/types/posts/entries?draft=1', { key: reader })).data.total).toBe(2);
    expect((await v1('GET', '/types/posts/entry?slug=members&draft=true', { key: reader })).data.entry).toMatchObject({ title: 'Members' });
    const refused = await v1('PUT', '/page', { key: reader, body: { page: { slug: 'x', title: 'X', blocks: [] } } });
    expect(refused.status).toBe(403);
    expect(refused.data.error).toBe('this key may not write');
    expect((await v1('POST', '/page/publish', { key: reader, body: { slug: 'about' } })).status).toBe(403);
    expect((await v1('POST', '/media', { key: reader, raw: PNG })).status).toBe(403);
    // Removed, it is nothing.
    const listed = await admin('ana', 'GET', '/api/keys');
    const [made] = listed.data.keys as { id: string; usedAt: string; mine: boolean }[];
    expect(made?.mine).toBe(true);
    expect(made?.usedAt).not.toBe('');
    expect((await admin('ana', 'DELETE', `/api/keys?id=${made?.id}`)).status).toBe(200);
    expect((await v1('GET', '/me', { key: reader })).status).toBe(401);
  });

  test('a write is cleaned and checked as the builder\'s is; publishing is a call of its own', async () => {
    const key = await keyFor('ana', ['read', 'write', 'publish']);
    const made = await v1('PUT', '/page', { key, body: { page: { slug: 'services', title: 'Services', blocks: [{ type: 'hero', content: { title: 'What we do', nonsense: '<script>' } }, { type: 'nope' }] } } });
    expect(made.status).toBe(201);
    expect(made.data.page).toMatchObject({ slug: 'services', blocks: [{ type: 'hero' }] });
    expect((made.data.page as { blocks: unknown[] }).blocks).toHaveLength(1);
    expect((made.data.issues as unknown[]).length).toBeGreaterThan(0);
    // Not published until asked.
    expect((await v1('GET', '/page?slug=services')).status).toBe(404);
    const revision = String(made.data.revision);
    // Someone saves it in the builder; a write from the older revision is refused, and nothing is lost.
    await Bun.sleep(5);
    await admin('olga', 'PUT', '/api/page', { kind: 'page', page: { slug: 'services', title: 'Our services', blocks: [] } });
    const late = await v1('PUT', '/page', { key, body: { page: { slug: 'services', title: 'Mine', blocks: [] }, revision } });
    expect(late.status).toBe(409);
    expect((late.data.conflict as { name: string }).name).toBe('olga');
    expect((await store.draft('services'))?.title).toBe('Our services');
    // Example words of a ready-made part, left as they were, are not published (ADR 0107 d1).
    await v1('PUT', '/page', { key, body: { page: { slug: 'services', title: 'Services', blocks: [{ type: 'hero', content: { title: 'Say in one sentence what you do' } }] } } });
    const refused = await v1('POST', '/page/publish', { key, body: { slug: 'services' } });
    expect(refused.status).toBe(409);
    expect(refused.data.examples).toEqual(['Say in one sentence what you do']);
    const updated = await v1('PUT', '/page', { key, body: { page: { slug: 'services', title: 'Services', blocks: [] } } });
    expect(updated.status).toBe(200);
    expect((await v1('POST', '/page/publish', { key, body: { slug: 'services' } })).data).toEqual({ published: true });
    expect((await v1('GET', '/page?slug=services')).data.page).toMatchObject({ title: 'Services' });
    // A reserved address is refused, as in the builder; and a body without a page.
    expect((await v1('PUT', '/page', { key, body: { page: { slug: 'admin', title: 'A', blocks: [] } } })).status).toBe(409);
    expect((await v1('PUT', '/page', { key, body: { nothing: true } })).status).toBe(400);
    // An entry, the same way.
    const entry = await v1('PUT', '/types/posts/entry', { key, body: { entry: { slug: 'news', title: 'News', date: '2026-12-02', blocks: [] } } });
    expect(entry.status).toBe(201);
    expect(entry.data.review).toBe(false);
    expect((await v1('PUT', '/types/posts/entry', { key, body: { entry: { slug: 'news', title: 'News!', date: '2026-12-02', blocks: [] } } })).status).toBe(200);
    expect((await v1('PUT', '/types/posts/entry', { key, body: {} })).status).toBe(400);
    expect((await v1('POST', '/types/posts/entry/publish', { key, body: { slug: 'news' } })).data).toEqual({ published: true });
    expect((await v1('GET', '/types/posts/entry?slug=news')).data.entry).toMatchObject({ title: 'News!' });
    expect(await store.entryAuthor('posts', 'news')).toBe(ids.ana as string);
  });

  test('a key is no more than its person: an author writes their own entries, a contributor does not publish', async () => {
    const author = await keyFor('dan', ['write', 'publish']);
    expect((await v1('PUT', '/page', { key: author, body: { page: { slug: 'x', title: 'X', blocks: [] } } })).status).toBe(403);
    expect((await v1('PUT', '/types/posts/entry', { key: author, body: { entry: { slug: 'hello', title: 'Taken', blocks: [] } } })).status).toBe(403);
    expect((await v1('PUT', '/types/posts/entry', { key: author, body: { entry: { slug: 'dans', title: 'Dan\'s', blocks: [] } } })).status).toBe(201);
    expect((await v1('POST', '/types/posts/entry/publish', { key: author, body: { slug: 'dans' } })).status).toBe(200);
    const contributor = await keyFor('cat', ['write', 'publish']);
    expect((await v1('PUT', '/types/posts/entry', { key: contributor, body: { entry: { slug: 'cats', title: 'Cat\'s', blocks: [] } } })).status).toBe(201);
    expect((await v1('POST', '/types/posts/entry/publish', { key: contributor, body: { slug: 'cats' } })).status).toBe(403);
    // The owner's settings are the owner's, even through a key.
    expect((await admin('ana', 'PUT', '/api/keys/origins', { origins: ['https://front.example'] })).status).toBe(403);
  });

  test('a key that sends for review writes as a contributor, and each write waits to be read', async () => {
    const key = await keyFor('olga', ['write', 'publish'], true);
    expect((await v1('GET', '/me', { key })).data).toMatchObject({ role: 'contributor', key: { review: true } });
    const written = await v1('PUT', '/types/posts/entry', { key, body: { entry: { slug: 'agent', title: 'Written by an agent', blocks: [] } } });
    expect(written.status).toBe(201);
    expect(written.data.review).toBe(true);
    expect((await store.reviews()).map((r) => r.slug)).toContain('agent');
    expect((await v1('POST', '/types/posts/entry/publish', { key, body: { slug: 'agent' } })).status).toBe(403);
    expect((await v1('PUT', '/page', { key, body: { page: { slug: 'x', title: 'X', blocks: [] } } })).status).toBe(403);
    expect(await store.entryPublished('posts', 'agent')).toBe(false);
  });

  test('files go to the media library with a key that may add them', async () => {
    const key = await keyFor('ana', ['read', 'media']);
    const added = await v1('POST', '/media?label=Dot', { key, raw: PNG, headers: { 'content-type': 'image/png' } });
    expect(added.status).toBe(201);
    const item = added.data.item as { name: string; label: string; src: string };
    expect(item.label).toBe('Dot');
    const listed = await v1('GET', '/media', { key });
    expect((listed.data.media as { name: string }[]).map((m) => m.name)).toContain(item.name);
  });

  test('a picture edited and replaced through the API (ADR 0149 d6)', async () => {
    const key = await keyFor('ana', ['read', 'media']);
    const item = (await v1('POST', '/media?label=Dot', { key, raw: PNG, headers: { 'content-type': 'image/png' } })).data.item as { name: string };
    const edited = await v1('POST', '/media/edit', { key, body: { name: item.name, edit: { flipX: true, tone: { brightness: 40 } } } });
    expect(edited.status).toBe(201);
    const copy = edited.data.item as { name: string; label: string };
    expect(copy.name).not.toBe(item.name);
    expect(copy.label).toBe('Dot (edited)');
    expect((await v1('POST', '/media/edit', { key, body: { name: item.name, edit: {} } })).status).toBe(400);
    const replaced = await v1('POST', '/media/replace', { key, body: { name: item.name, to: copy.name } });
    expect(replaced.status).toBe(200);
    expect(replaced.data.places).toEqual([]);
    const reader = await keyFor('ana', ['read']);
    expect((await v1('POST', '/media/edit', { key: reader, body: { name: item.name, edit: { flipX: true } } })).status).toBe(403);
  });

  test('the owner lets pages of other sites call the API from a browser', async () => {
    const front = 'https://front.example';
    expect((await v1('GET', '/pages', { origin: front })).status).toBe(403);
    expect((await v1('OPTIONS', '/pages', { origin: front })).status).toBe(403);
    // Its own pages always may.
    expect((await v1('GET', '/pages', { origin: PUBLIC })).status).toBe(200);
    const set = await admin('olga', 'PUT', '/api/keys/origins', { origins: `${front}\nnot an address\nhttp://example.org\n${front}` });
    expect(set.data.origins).toEqual([front]);
    expect((await admin('ana', 'GET', '/api/keys/origins')).data.origins).toEqual([front]);
    const read = await v1('GET', '/pages', { origin: front });
    expect(read.status).toBe(200);
    expect(read.headers.get('access-control-allow-origin')).toBe(front);
    const asked = await v1('OPTIONS', '/page', { origin: front, headers: { 'access-control-request-method': 'PUT' } });
    expect(asked.status).toBe(204);
    expect(asked.headers.get('access-control-allow-headers')).toContain('authorization');
    expect((await v1('GET', '/pages', { origin: 'https://other.example' })).status).toBe(403);
    await admin('olga', 'PUT', '/api/keys/origins', { origins: ['*'] });
    expect((await v1('GET', '/pages', { origin: 'https://other.example' })).headers.get('access-control-allow-origin')).toBe('https://other.example');
  });

  test('keys: each person\'s own; the owner sees and removes anyone\'s; gone with their person', async () => {
    await keyFor('ana', ['read']);
    await keyFor('dan', ['write']);
    expect(((await admin('dan', 'GET', '/api/keys')).data.keys as unknown[]).length).toBe(1);
    const all = (await admin('olga', 'GET', '/api/keys')).data.keys as { id: string; person: string; mine: boolean }[];
    expect(all.map((k) => k.person).sort()).toEqual(['ana', 'dan']);
    const anas = all.find((k) => k.person === 'ana') as { id: string };
    expect((await admin('dan', 'DELETE', `/api/keys?id=${anas.id}`)).status).toBe(404);
    expect((await admin('olga', 'DELETE', `/api/keys?id=${anas.id}`)).status).toBe(200);
    expect((await admin('ana', 'POST', '/api/keys', { name: '', scopes: ['read'] })).status).toBe(400);
    expect((await admin('ana', 'POST', '/api/keys', { name: 'x', scopes: ['everything'] })).status).toBe(400);
    expect((await admin('ana', 'PATCH', '/api/keys')).status).toBe(404);
    const dans = await keyFor('dan', ['read']);
    await store.removeUser(ids.dan as string);
    expect((await v1('GET', '/me', { key: dans })).status).toBe(401);
    expect(await store.apiKeys()).toEqual([]);
  });

  test('the admin\'s own page calls it with its session, as the person, with their role as the limit (ADR 0104 d1)', async () => {
    const own = (who: string) => ({ headers: { 'x-uhlaka-request': '1', cookie: cookies[who] ?? '' }, origin: PUBLIC });
    const me = await v1('GET', '/me', own('ana'));
    expect(me.status).toBe(200);
    expect(me.data).toMatchObject({ name: 'ana', role: 'editor', key: { id: 'session', scopes: ['read', 'write', 'publish', 'media', 'activity', 'metrics'] } });
    // A draft, its revision, a save and a publish: what the builder does.
    const draft = await v1('GET', '/page?slug=draft-only&draft=1', own('ana'));
    expect(draft.status).toBe(200);
    expect(draft.data.page).toMatchObject({ title: 'Not yet' });
    const saved = await v1('PUT', '/page', { ...own('ana'), body: { page: { ...(draft.data.page as object), title: 'Now' }, revision: draft.data.revision } });
    expect(saved.status).toBe(200);
    expect((await v1('POST', '/page/publish', { ...own('ana'), body: { slug: 'draft-only' } })).status).toBe(200);
    expect((await v1('GET', '/page?slug=draft-only')).data.page).toMatchObject({ title: 'Now' });
    // Their role is the limit: a contributor does not publish.
    expect((await v1('POST', '/page/publish', { ...own('cat'), body: { slug: 'about' } })).status).toBe(403);
    // Not signed in: told to sign in, as the admin's calls are.
    const out = await v1('GET', '/page?slug=draft-only&draft=1', { headers: { 'x-uhlaka-request': '1' }, origin: PUBLIC });
    expect(out.status).toBe(401);
    expect(out.data.signIn).toBe(true);
    // The cookie alone is not the admin: no header, no session (a link or a form of another site).
    expect((await v1('GET', '/page?slug=draft-only&draft=1', { headers: { cookie: cookies.ana ?? '' } })).status).toBe(401);
    // A page of another site, even one the owner lets in, never acts as someone signed in.
    expect(await admin('olga', 'PUT', '/api/keys/origins', { origins: ['https://front.example.org'] })).toMatchObject({ status: 200 });
    expect((await v1('GET', '/me', { headers: { 'x-uhlaka-request': '1', cookie: cookies.ana ?? '' }, origin: 'https://front.example.org' })).status).toBe(403);
    // A key, when one is sent, is read instead of the session.
    const key = await keyFor('dan', ['read']);
    expect((await v1('GET', '/me', { key, ...own('ana') })).data).toMatchObject({ name: 'dan', role: 'author' });
  });

  test('what the builder needs of a page is in v1: create, keepTheirs, a translation, and the lists after (ADR 0104 d2)', async () => {
    const own = { headers: { 'x-uhlaka-request': '1', cookie: cookies.ana ?? '' }, origin: PUBLIC };
    // create: told the address is taken, nothing written over.
    const taken = await v1('PUT', '/page', { ...own, body: { page: { slug: 'about', title: 'Other' }, create: true } });
    expect(taken.status).toBe(409);
    expect((await v1('GET', '/page?slug=about&draft=1', own)).data.page).toMatchObject({ title: 'About' });
    expect((await v1('PUT', '/page', { ...own, body: { page: { slug: 'fresh', title: 'Fresh' }, create: true } })).status).toBe(201);
    // keepTheirs: someone saved after it was read; saved over theirs, theirs kept among the versions.
    const read = await v1('GET', '/page?slug=about&draft=1', own);
    await store.savePage({ slug: 'about', title: 'Theirs', blocks: [] });
    const refused = await v1('PUT', '/page', { ...own, body: { page: { ...(read.data.page as object), title: 'Mine' }, revision: read.data.revision } });
    expect(refused.status).toBe(409);
    const conflict = refused.data.conflict as { revision: string };
    const kept = await v1('PUT', '/page', { ...own, body: { page: { ...(read.data.page as object), title: 'Mine' }, revision: conflict.revision, keepTheirs: true } });
    expect(kept.status).toBe(200);
    expect((await store.versions('page', 'about')).some((v) => v.title === 'Theirs')).toBe(true);
    // A page in another language is written at its own address.
    await store.setSite({ ...(await store.site()), languages: ['ro'] });
    expect((await admin('ana', 'POST', '/api/translate', { slug: 'about', language: 'ro', kind: 'page' })).status).toBe(200);
    const ro = await v1('GET', '/page?slug=ro/about&draft=1', own);
    expect(ro.status).toBe(200);
    const written = await v1('PUT', '/page', { ...own, body: { page: { ...(ro.data.page as object), title: 'Despre' }, revision: ro.data.revision } });
    expect(written.status).toBe(200);
    expect(written.data.translation).toMatchObject({ of: 'about', language: 'ro' });
    expect((await store.draft('about'))?.title).toBe('Mine');
    expect((await v1('GET', '/page?slug=ro/about&draft=1', own)).data.page).toMatchObject({ title: 'Despre' });
    // The builder's lists, read after a save through v1.
    const lists = await admin('ana', 'GET', '/api/lists');
    expect((lists.data.pages as { slug: string }[]).map((p) => p.slug)).toContain('fresh');
  });

  test('entries and the media library, as the builder uses them through v1 (ADR 0104 d2)', async () => {
    const own = (who: string) => ({ headers: { 'x-uhlaka-request': '1', cookie: cookies[who] ?? '' }, origin: PUBLIC });
    expect((await v1('PUT', '/types/posts/entry', { ...own('ana'), body: { entry: { slug: 'hello', title: 'Again' }, create: true } })).status).toBe(409);
    const read = await v1('GET', '/types/posts/entry?slug=hello&draft=1', own('ana'));
    await store.saveEntry('posts', { slug: 'hello', title: 'Theirs', date: '2026-12-01', blocks: [] });
    const refused = await v1('PUT', '/types/posts/entry', { ...own('ana'), body: { entry: { ...(read.data.entry as object), title: 'Mine' }, revision: read.data.revision } });
    expect(refused.status).toBe(409);
    const kept = await v1('PUT', '/types/posts/entry', { ...own('ana'), body: { entry: { ...(read.data.entry as object), title: 'Mine' }, revision: (refused.data.conflict as { revision: string }).revision, keepTheirs: true } });
    expect(kept.status).toBe(200);
    expect((await store.versions('posts', 'hello')).some((v) => v.title === 'Theirs')).toBe(true);
    // An entry in another language, at its own address.
    await store.setSite({ ...(await store.site()), languages: ['ro'] });
    expect((await admin('ana', 'POST', '/api/translate', { slug: 'hello', language: 'ro', kind: 'posts' })).status).toBe(200);
    const ro = await v1('GET', '/types/posts/entry?slug=ro/hello&draft=1', own('ana'));
    expect(ro.status).toBe(200);
    expect(ro.data.translation).toMatchObject({ of: 'hello', language: 'ro' });
    const written = await v1('PUT', '/types/posts/entry', { ...own('ana'), body: { entry: { ...(ro.data.entry as object), title: 'Salut' }, revision: ro.data.revision } });
    expect(written.status).toBe(200);
    expect(written.data.translation).toMatchObject({ of: 'hello', language: 'ro' });
    expect((await store.entryDraft('posts', 'hello'))?.title).toBe('Mine');
    // An author's own entry, as the builder saves it: theirs, and not someone else's.
    const mine = await v1('PUT', '/types/posts/entry', { ...own('dan'), body: { entry: { slug: 'dans', title: 'Dan writes' } } });
    expect(mine.status).toBe(201);
    expect(await store.entryAuthor('posts', 'dans')).toBe(ids.dan as string);
    expect((await v1('PUT', '/types/posts/entry', { ...own('dan'), body: { entry: { slug: 'hello', title: 'Not his' } } })).status).toBe(403);
    // The library: added with the session, listed after.
    const added = await v1('POST', '/media?label=Dot', { ...own('dan'), raw: PNG, headers: { ...own('dan').headers, 'content-type': 'application/octet-stream' } });
    expect(added.status).toBe(201);
    expect(((await v1('GET', '/media', own('dan'))).data.media as { label: string }[]).map((m) => m.label)).toContain('Dot');
  });

  test('a draft shown on the site\'s own front end, with the preview link\'s token and no key (ADR 0104 d3)', async () => {
    // The owner names the front end's preview address; a wrong one is refused and changes nothing.
    expect((await admin('olga', 'PUT', '/api/keys/origins', { origins: [], preview: 'https://front.example.org/preview' })).status).toBe(400);
    expect((await admin('olga', 'PUT', '/api/keys/origins', { origins: [], preview: 'ftp://front.example.org/{token}' })).status).toBe(400);
    expect((await admin('olga', 'GET', '/api/keys/origins')).data.preview).toBe('');
    expect((await admin('ana', 'PUT', '/api/keys/origins', { origins: [], preview: 'https://front.example.org/p?t={token}' })).status).toBe(403);
    const set = await admin('olga', 'PUT', '/api/keys/origins', { origins: ['https://front.example.org'], preview: 'https://front.example.org/api/preview?type={type}&slug={slug}&token={token}' });
    expect(set.data).toMatchObject({ origins: ['https://front.example.org'], preview: 'https://front.example.org/api/preview?type={type}&slug={slug}&token={token}' });
    // The preview link now says where the front end shows it.
    await store.savePage({ slug: 'about', title: 'About, changed', blocks: [] });
    const made = await admin('ana', 'POST', '/api/preview', { slug: 'about', kind: 'page' });
    const outside = new URL(String(made.data.outside));
    expect(outside.origin + outside.pathname).toBe('https://front.example.org/api/preview');
    expect(outside.searchParams.get('type')).toBe('page');
    expect(outside.searchParams.get('slug')).toBe('about');
    const token = outside.searchParams.get('token') ?? '';
    expect(String(made.data.path)).toEndWith(token);
    // The front end reads that draft with the token, from its server or from the visitor's browser.
    const read = await v1('GET', `/page?slug=about&preview=${encodeURIComponent(token)}`, { origin: 'https://front.example.org' });
    expect(read.status).toBe(200);
    expect(read.data).toMatchObject({ page: { title: 'About, changed' }, preview: true });
    expect(read.headers.get('x-robots-tag')).toContain('noindex');
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect(read.headers.get('access-control-allow-origin')).toBe('https://front.example.org');
    expect((await v1('GET', '/page?slug=about')).data.page).toMatchObject({ title: 'About' });
    // Only the one draft it was made for, and not once every link is stopped.
    expect((await v1('GET', `/page?slug=draft-only&preview=${encodeURIComponent(token)}`)).status).toBe(404);
    expect((await v1('GET', `/types/posts/entry?slug=about&preview=${encodeURIComponent(token)}`)).status).toBe(404);
    expect((await v1('GET', '/page?slug=about&preview=nonsense')).status).toBe(404);
    // An entry, the same way.
    await store.saveEntry('posts', { slug: 'hello', title: 'Hello, changed', date: '2026-12-01', blocks: [] });
    const entry = await admin('ana', 'POST', '/api/preview', { slug: 'hello', kind: 'posts' });
    const entryToken = new URL(String(entry.data.outside)).searchParams.get('token') ?? '';
    expect(new URL(String(entry.data.outside)).searchParams.get('type')).toBe('posts');
    expect((await v1('GET', `/types/posts/entry?slug=hello&preview=${encodeURIComponent(entryToken)}`)).data.entry).toMatchObject({ title: 'Hello, changed' });
    expect((await admin('ana', 'DELETE', '/api/preview')).status).toBe(200);
    expect((await v1('GET', `/page?slug=about&preview=${encodeURIComponent(token)}`)).status).toBe(404);
    // Cleared, the link is the site's own again.
    await admin('olga', 'PUT', '/api/keys/origins', { origins: [], preview: '' });
    expect((await admin('ana', 'POST', '/api/preview', { slug: 'about', kind: 'page' })).data.outside).toBeUndefined();
  });

  test('a call that is not one is told where the calls are', async () => {
    expect((await v1('GET', '/nothing')).status).toBe(404);
    expect((await v1('DELETE', '/page')).status).toBe(405);
    const described = await v1('GET', '/openapi.json');
    expect(described.data.openapi).toBe('3.1.0');
    expect((described.data.servers as { url: string }[])[0]?.url).toBe(PUBLIC);
  });
});

describe('the public API, on someone\'s own computer', () => {
  test('what is published is read; keys are for a served site', async () => {
    const store = await Store.open(':memory:');
    await store.setSite({ name: 'Local', types: [] });
    await store.savePage({ slug: 'about', title: 'About', blocks: [] });
    await store.publish('about');
    const editor = await startEditor(store, { listen: false });
    try {
      const call = (path: string, headers: Record<string, string> = {}) => editor.fetch(new Request(`http://127.0.0.1:${editor.port}/api/v1${path}`, { headers: { host: `127.0.0.1:${editor.port}`, ...headers } }));
      expect((await (await call('/pages')).json()).pages.map((p: { slug: string }) => p.slug)).toEqual(['about']);
      expect((await call('/me', { authorization: 'Bearer uhk_x' })).status).toBe(404);
      expect((await call('/me')).status).toBe(401);
      // The admin on this computer: the token from the address (ADR 0104 d1).
      expect((await (await call('/me', { 'x-uhlaka-token': editor.token })).json()).role).toBe('owner');
      expect((await call('/page?slug=about&draft=1', { 'x-uhlaka-token': editor.token })).status).toBe(200);
      expect((await call('/me', { 'x-uhlaka-token': 'wrong' })).status).toBe(401);
    } finally {
      editor.stop();
      await store.close();
    }
  });
});

describe('the description of the API', () => {
  test('every call is described, and the file in docs/ is the one the code makes now (run `bun tools/content-schema.ts`)', async () => {
    const described = openApi('9.9.9', 'https://example.com') as { info: { version: string }; paths: Record<string, Record<string, unknown>> };
    expect(described.info.version).toBe('1 (Uhlaka 9.9.9)');
    for (const route of ROUTES) expect(described.paths[`/api/v1${route.path}`]?.[route.method.toLowerCase()]).toBeDefined();
    const ids = Object.values(described.paths).flatMap((p) => Object.values(p).map((o) => (o as { operationId: string }).operationId));
    expect(new Set(ids).size).toBe(ids.length);
    expect(await Bun.file(new URL('../docs/openapi.json', import.meta.url)).text()).toBe(openApiText());
  });

  test('a front end\'s preview address is checked, and filled with what it opens', () => {
    expect(cleanPreviewUrl('')).toBe('');
    expect(cleanPreviewUrl(' https://f.example/p/{slug}?t={token} ')).toBe('https://f.example/p/{slug}?t={token}');
    expect(cleanPreviewUrl('http://localhost:3000/api/draft?token={token}')).toBe('http://localhost:3000/api/draft?token={token}');
    expect(() => cleanPreviewUrl('https://f.example/p')).toThrow('{token}');
    expect(() => cleanPreviewUrl('http://f.example/p?t={token}')).toThrow('https://');
    expect(() => cleanPreviewUrl('https://me:pw@f.example/?t={token}')).toThrow('no name or password');
    expect(fillPreviewUrl('https://f.example/{type}/{slug}?t={token}', 'page', 'ro/despre', 'a.b')).toBe('https://f.example/page/ro%2Fdespre?t=a.b');
  });

  test('scopes and origins are cleaned', () => {
    expect(cleanScopes(['publish', 'read', 'read', 'all'])).toEqual(['read', 'publish']);
    expect(cleanScopes('read')).toEqual([]);
    expect(cleanOrigins(['https://a.example/', 'http://localhost:5173', 'http://a.example', 'https://a.example/path', '*', '*'])).toEqual(['https://a.example', 'http://localhost:5173', '*']);
    expect(cleanOrigins(null)).toEqual([]);
  });
});

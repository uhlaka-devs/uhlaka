/**
 * Notes between colleagues (ADR 0160): left on a page, an entry or one block,
 * for one person or anyone, answered, marked done; who may do what; what
 * waits for whom; the email that tells of one; an agent's, under its key's
 * name; and that nothing of it reaches the site.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { publishedSite } from '../src/site/export.ts';
import type { NoteThread } from '../src/site/notes.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const PUBLIC = 'https://cms.example.com';
type Who = 'olga' | 'ana' | 'dan' | 'mihai';

describe('notes between colleagues', () => {
  let dir: string;
  let store: Store;
  let editor: EditorServer;
  let id: Record<Who, string>;
  let cookie: Record<Who, string>;

  const call = async (who: Who | { key: string }, method: string, path: string, body?: unknown) => {
    const as: Record<string, string> = typeof who === 'string' ? { cookie: cookie[who], origin: PUBLIC, 'x-uhlaka-request': '1' } : { authorization: `Bearer ${who.key}` };
    const response = await editor.fetch(
      new Request(`${PUBLIC}${path}`, { method, headers: { host: 'cms.example.com', ...as, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, data: (await response.json()) as { id: string; notes: NoteThread[]; waiting: number; error?: string } & Record<string, unknown> };
  };
  const leave = async (who: Who, note: Record<string, unknown>) => {
    const made = await call(who, 'POST', '/api/notes', { kind: 'page', slug: 'about', ...note });
    expect(made.data.error).toBeUndefined();
    expect(made.status).toBe(201);
    return made.data;
  };
  const waits = async (who: Who) => (await call(who, 'GET', '/api/notes')).data.waiting;
  const mailed = async () => {
    // What the site's queue holds, taken out of it: who is told, and in what words.
    const rows = await store.database().rows<{ to_address: string; subject: string; body: string }>('SELECT to_address, subject, body FROM mail_queue ORDER BY to_address').catch(() => []);
    if (rows.length) await store.rawForTests('DELETE FROM mail_queue');
    return rows;
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-notes-'));
    store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', languages: ['ro'], types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    id = {} as typeof id;
    cookie = {} as typeof cookie;
    editor = await startEditor(store, { listen: false, public: PUBLIC, from: 'site@example.com', mailer: async () => {}, log: () => {} });
    for (const [who, role] of [['olga', 'owner'], ['ana', 'editor'], ['dan', 'author'], ['mihai', 'contributor']] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role });
      id[who] = user.id;
      // Active without a password hashed for each test: they come in by a session.
      cookie[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
    await store.rawForTests("UPDATE users SET password = 'x'");
    await store.savePage({ slug: 'about', title: 'About', blocks: [{ id: 'hero1', type: 'hero', content: { title: 'About us' } }] });
    await store.saveEntry('posts', { slug: 'oak', title: 'Oak', date: '2026-12-01', blocks: [] }, id.mihai);
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('a note on a block, for someone, answered and marked done; what waits follows who spoke last', async () => {
    const made = await leave('olga', { block: 'hero1', for: id.ana, text: '  Is this title right?  ' });
    expect(made.notes).toHaveLength(1);
    expect(made.notes[0]).toMatchObject({ kind: 'page', slug: 'about', block: 'hero1', language: '', text: 'Is this title right?', by: { id: id.olga, name: 'olga' }, for: { id: id.ana, name: 'ana' }, done: null, mine: true, waits: false });
    expect([await waits('olga'), await waits('ana'), await waits('dan')]).toEqual([0, 1, 0]);
    const [mail, ...more] = await mailed();
    expect(more).toEqual([]);
    expect(mail).toMatchObject({ to_address: 'ana@example.com', subject: 'olga left a note on "About"' });
    expect(mail?.body).toContain('Is this title right?');
    expect(mail?.body).toContain(`${PUBLIC}/admin/#at=notes/page/about`);

    const answered = await call('ana', 'POST', '/api/notes', { parent: made.id, text: 'Changed it.' });
    expect(answered.data.notes[0]?.answers.map((a) => a.text)).toEqual(['Changed it.']);
    expect([await waits('olga'), await waits('ana')]).toEqual([1, 0]);
    expect((await mailed()).map((m) => m.to_address)).toEqual(['olga@example.com']);

    const done = await call('ana', 'PUT', '/api/notes', { id: made.id, done: true });
    expect(done.data.notes[0]?.done?.by.name).toBe('ana');
    expect(await waits('olga')).toBe(0);
    // The list is of open ones; the page keeps those done.
    expect((await call('olga', 'GET', '/api/notes')).data.notes).toEqual([]);
    expect((await call('olga', 'GET', '/api/notes?kind=page&slug=about')).data.notes).toHaveLength(1);
    // An answer opens it again.
    const again = await call('olga', 'POST', '/api/notes', { parent: made.id, text: 'One more thing.' });
    expect(again.data.notes[0]?.done).toBeNull();
    expect(await waits('ana')).toBe(1);
  });

  test('every role may leave and answer notes; words are their writer\'s, deleting and settling follow the role', async () => {
    // A contributor on a page they may not change, and on their own entry a note from an author waits for them.
    const note = await leave('mihai', { text: 'A typo in the title.' });
    const onOak = await leave('dan', { kind: 'posts', slug: 'oak', text: 'Good read.' });
    expect(await waits('mihai')).toBe(1);
    expect((await call('dan', 'PUT', '/api/notes', { id: note.id, text: 'Mine now' })).status).toBe(403);
    expect((await call('olga', 'PUT', '/api/notes', { id: note.id, text: 'Mine now' })).status).toBe(403);
    expect((await call('dan', 'PUT', '/api/notes', { id: note.id, done: true })).status).toBe(403);
    expect((await call('dan', 'DELETE', `/api/notes?id=${note.id}`)).status).toBe(403);
    // The entry's author settles what is said of it.
    expect((await call('mihai', 'PUT', '/api/notes', { id: onOak.id, done: true })).status).toBe(200);
    expect((await call('mihai', 'PUT', '/api/notes', { id: note.id, text: 'Two typos.' })).data.notes[0]).toMatchObject({ text: 'Two typos.', edited: true });
    // Once someone answered, the conversation is not the first writer's to delete; an answer is its own writer's.
    const reply = await call('dan', 'POST', '/api/notes', { parent: note.id, text: 'I see them.' });
    expect((await call('mihai', 'DELETE', `/api/notes?id=${note.id}`)).status).toBe(403);
    expect((await call('dan', 'DELETE', `/api/notes?id=${reply.data.id}`)).data.notes[0]?.answers).toEqual([]);
    await call('dan', 'POST', '/api/notes', { parent: note.id, text: 'Again.' });
    expect((await call('ana', 'DELETE', `/api/notes?id=${note.id}`)).data.notes).toEqual([]);
    expect(await store.colleagueNotes({ kind: 'page', slug: 'about' })).toEqual([]);
  });

  test('what is not a note is refused', async () => {
    const note = await leave('ana', { text: 'x' });
    const reply = await call('dan', 'POST', '/api/notes', { parent: note.id, text: 'y' });
    for (const [method, body, status] of [
      ['POST', { kind: 'page', slug: 'about', text: '   ' }, 400],
      ['POST', { kind: 'page', slug: 'nowhere', text: 'x' }, 404],
      ['POST', { kind: 'template:posts', slug: 'posts', text: 'x' }, 404],
      ['POST', { kind: 'page', slug: 'about', for: 'nobody', text: 'x' }, 400],
      ['POST', { parent: reply.data.id, text: 'an answer to an answer' }, 404],
      ['PUT', { id: 'none', done: true }, 404],
      ['PUT', { id: reply.data.id, done: true }, 400],
      ['PUT', { id: note.id, text: '' }, 400],
    ] as const)
      expect([JSON.stringify(body), (await call('ana', method, '/api/notes', body)).status]).toEqual([JSON.stringify(body), status]);
    expect((await call('ana', 'DELETE', '/api/notes?id=none')).status).toBe(404);
    const anyone = await editor.fetch(new Request(`${PUBLIC}/api/notes`, { headers: { host: 'cms.example.com' } }));
    expect(anyone.status).toBeGreaterThanOrEqual(401);
  });

  test('they follow a page that moves, a translation says its language, and go with what is deleted', async () => {
    await leave('ana', { text: 'on the page' });
    await store.translate('about', 'ro');
    const ro = await leave('ana', { slug: 'ro/about', text: 'pe traducere' });
    expect(ro.notes.map((n) => [n.slug, n.language])).toEqual([['about', ''], ['about', 'ro']]);
    await store.movePage('about', 'about-us');
    expect((await call('ana', 'GET', '/api/notes?kind=page&slug=about-us')).data.notes).toHaveLength(2);
    await store.deletePage('about-us');
    await leave('ana', { kind: 'posts', slug: 'oak', text: 'on the entry' });
    await store.moveEntry('posts', 'oak', 'oak-doors');
    expect((await store.colleagueNotes()).map((n) => `${n.kind}/${n.slug}`)).toEqual(['posts/oak-doors']);
    await store.deleteEntry('posts', 'oak-doors');
    expect(await store.colleagueNotes()).toEqual([]);
  });

  test('they go to the trash with a page, a section or an entry, wait for nobody there, and come back with it', async () => {
    await store.saveSection({ slug: 'offer', title: 'Offer', blocks: [] });
    await store.saveEntry('posts', { slug: 'hello', title: 'Hello', date: '2026-01-01', blocks: [] });
    for (const [kind, slug, row] of [['page', 'about', 'page'], ['section', 'offer', '_section'], ['posts', 'hello', 'posts']] as const) {
      const note = await store.addColleagueNote({ kind: row, slug, language: '', block: '', parent: '', userId: id.ana, name: 'ana', via: '', forId: id.olga, text: 'Still true?' });
      expect(await waits('olga')).toBe(1);
      const binned = await store.putInTrash(kind, slug, id.ana);
      expect(await waits('olga')).toBe(0);
      expect(await store.colleagueNotes({ kind: row, slug })).toHaveLength(0);
      expect((await call('olga', 'POST', '/api/notes', { parent: note.id, text: 'Yes.' })).status).toBe(404);
      await store.putBack(binned.id);
      expect(await waits('olga')).toBe(1);
      expect((await store.colleagueNotes({ kind: row, slug })).map((n) => n.id)).toEqual([note.id]);
      await store.deleteForGood((await store.putInTrash(kind, slug, id.ana)).id);
      expect(await store.database().rows('SELECT id FROM notes')).toHaveLength(0);
    }
  });

  test('someone removed leaves their notes, under their name; nothing waits for them', async () => {
    await leave('dan', { text: 'from Dan' });
    await leave('ana', { for: id.dan, text: 'for Dan' });
    await store.removeUser(id.dan, id.olga);
    const { notes } = (await call('ana', 'GET', '/api/notes')).data;
    expect(notes.map((n) => [n.by, n.for])).toEqual([[{ id: '', name: 'dan' }, null], [{ id: id.ana, name: 'ana' }, null]]);
  });

  test('a builder with the page open hears of a note; the admin bar counts what waits', async () => {
    const mark = async () => String((await call('ana', 'POST', '/api/editing', { kind: 'page', slug: 'about' })).data.notes);
    const before = await mark();
    const note = await leave('olga', { for: id.dan, text: 'x' });
    const after = await mark();
    expect(after).not.toBe(before);
    await Bun.sleep(3);
    await call('olga', 'PUT', '/api/notes', { id: note.id, done: true });
    expect(await mark()).not.toBe(after);
    await call('olga', 'PUT', '/api/notes', { id: note.id, done: false });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    const home = async (who: Who) => (await editor.fetch(new Request(`${PUBLIC}/`, { headers: { host: 'cms.example.com', cookie: cookie[who] } }))).text();
    // An author, who sees no other count, sees this one.
    expect(await home('dan')).toContain('1 note from a colleague waits for you');
    expect(await home('ana')).not.toContain('data-bar="notes"');
  });

  test('an agent reads, answers and settles notes with a key; its answer is news to its own person', async () => {
    const keyFor = async (scopes: string[]) => ({ key: String((await call('ana', 'POST', '/api/keys', { name: `Agent ${scopes.length}`, scopes })).data.secret) });
    const reader = await keyFor(['read']);
    const writer = await keyFor(['read', 'write']);
    const note = await leave('ana', { text: 'Shorten this.' });
    expect((await call(reader, 'GET', '/api/v1/notes?kind=page&slug=/about/')).data.notes[0]?.text).toBe('Shorten this.');
    expect((await call(reader, 'POST', '/api/v1/notes', { parent: note.id, text: 'x' })).status).toBe(403);
    const said = await call(writer, 'POST', '/api/v1/notes', { parent: note.id, text: 'Done, 40 words less.' });
    expect(said.status).toBe(201);
    expect(said.data.notes[0]?.answers[0]).toMatchObject({ by: { name: 'ana' }, via: 'Agent 2' });
    expect(await waits('ana')).toBe(1);
    expect((await mailed()).map((m) => [m.to_address, m.subject])).toEqual([['ana@example.com', 'ana (Agent 2) left a note on "About"']]);
    expect((await call(writer, 'PUT', '/api/v1/notes', { id: note.id, done: true })).data.notes[0]?.done).not.toBeNull();
    expect((await store.activity({ via: 'Agent 2' })).map((l) => `${l.action} ${l.target}`)).toEqual(['notes.saved ', 'notes.done ']);
    const tools = await editor.fetch(
      new Request(`${PUBLIC}/api/mcp`, { method: 'POST', headers: { host: 'cms.example.com', authorization: `Bearer ${writer.key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_note', arguments: { kind: 'page', slug: 'about', block: 'hero1', text: 'From a tool' } } }) }),
    );
    expect(await tools.text()).toContain('From a tool');
    expect((await editor.fetch(new Request(`${PUBLIC}/api/v1/notes`, { headers: { host: 'cms.example.com' } }))).status).toBe(401);
  });

  test('nothing of a note reaches the site or its open data; a backup keeps it', async () => {
    await leave('olga', { block: 'hero1', text: 'zebra-secret-words' });
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    for (const slug of ['', 'about']) await store.publish(slug);
    const files = await publishedSite(store);
    expect(JSON.stringify(files)).not.toContain('zebra-secret-words');
    for (const path of ['/about/', '/api/v1/page?slug=about', '/api/v1/pages']) {
      const open = await editor.fetch(new Request(`${PUBLIC}${path}`, { headers: { host: 'cms.example.com' } }));
      expect(await open.text()).not.toContain('zebra-secret-words');
    }
    const rows: unknown[] = [];
    for await (const row of store.backupRows()) rows.push(row);
    expect(JSON.stringify(rows)).toContain('zebra-secret-words');
  });
});

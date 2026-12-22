/**
 * Nothing lost (ADR 0098): a save checked against the one the builder opened,
 * who else has a page open, links to preview a draft, the schema version and
 * its steps, the backup before a site changes shape, and going back after an
 * update.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postsType } from '../src/core/index.ts';
import { backups, keptByHand, listBackups, writeBackup } from '../src/site/backup.ts';
import { MIGRATIONS, NewerDatabase, SCHEMA_VERSION, stepsFrom } from '../src/site/migrations.ts';
import { PREVIEW_DAYS, previewToken, readPreviewToken } from '../src/site/preview.ts';
import { backUpFirst, rollback, rollbackBackupName } from '../src/site/rollback.ts';
import { startRuntime } from '../src/site/runtime.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { VERSION } from '../src/site/version.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-nothing-lost-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';
let n = 0;
const fresh = () => join(dir, `site-${++n}.db`);

describe('the schema version', () => {
  test('the steps follow one another, and a new database is stamped with the newest', async () => {
    expect(MIGRATIONS.map((m) => m.to)).toEqual(MIGRATIONS.map((_, i) => i + 2));
    expect(SCHEMA_VERSION).toBe(MIGRATIONS.at(-1)?.to ?? 1);
    expect(stepsFrom(SCHEMA_VERSION)).toEqual([]);
    const store = await Store.open(fresh());
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await store.lastProgram()).toBe(VERSION);
    await store.close();
  });

  test('a database made before there were versions is backed up, then brought forward', async () => {
    const address = fresh();
    const store = await Store.open(address);
    await store.savePage({ slug: 'about', title: 'About', blocks: [] });
    // As a program before ADR 0098 left it: no version, no program, none of the new tables.
    await store.rawForTests("DELETE FROM meta WHERE key IN ('schema', 'program')");
    await store.rawForTests('DROP TABLE saved_by');
    await store.rawForTests('DROP TABLE editing');
    await store.close();
    const folder = join(dir, 'backups-1');
    const said: string[] = [];
    const again = await Store.open(address, { beforeMigrating: backUpFirst(folder, (line) => said.push(line)), log: (line) => said.push(line) });
    expect(await again.schemaVersion()).toBe(SCHEMA_VERSION);
    expect((await again.draft('about'))?.title).toBe('About');
    const [made] = listBackups(folder);
    expect(made?.name).toStartWith('before-update-');
    expect(keptByHand(made?.name ?? '')).toBe(true);
    expect(await again.updateNote()).toMatchObject({ from: 1, to: SCHEMA_VERSION, program: '', by: VERSION, backup: made?.name });
    expect(said.join('\n')).toContain('before bringing it from schema version 1');
    // Opened again, nothing more is done.
    await again.close();
    const third = await Store.open(address, { beforeMigrating: async () => void said.push('again') });
    expect(said).not.toContain('again');
    await third.close();
  });

  test('a new database is not backed up, and a failed backup changes nothing', async () => {
    let asked = false;
    const store = await Store.open(fresh(), { beforeMigrating: async () => void (asked = true) });
    expect(asked).toBe(false);
    await store.savePage({ slug: 'x', title: 'X', blocks: [] });
    await store.rawForTests("UPDATE meta SET value = '1' WHERE key = 'schema'");
    await store.close();
    const address = join(dir, `site-${n}.db`);
    await expect(Store.open(address, { beforeMigrating: async () => { throw new Error('no space'); } })).rejects.toThrow('no space');
    const kept = await Store.open(address);
    // Opened without a backup asked for, it is brought forward all the same.
    expect(await kept.schemaVersion()).toBe(SCHEMA_VERSION);
    await kept.close();
  });

  test('a database newer than this program is refused, and nothing in it changes', async () => {
    const address = fresh();
    const store = await Store.open(address);
    await store.rawForTests(`UPDATE meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema'`);
    await store.rawForTests(`UPDATE meta SET value = '"9.9.9"' WHERE key = 'program'`);
    await store.close();
    const refused = await Store.open(address).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(NewerDatabase);
    expect(String(refused)).toContain(`at schema version ${SCHEMA_VERSION + 1}, written by Uhlaka 9.9.9`);
    expect(String(refused)).toContain('uhlaka rollback');
  });

  test('a backup says its version; a newer one is refused, an older one brought forward', async () => {
    const store = await Store.open(fresh());
    await store.savePage({ slug: 'kept', title: 'Kept', blocks: [] });
    const folder = join(dir, 'backups-2');
    const file = await writeBackup(store, folder, 'manual', new Date('2026-12-02T08:00:00Z'));
    const made = backups(store, { dir: folder, log: () => {} });
    expect((await made.restore(file.name)) > 0).toBe(true);
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    await expect(store.restoreRows((async function* () {})(), SCHEMA_VERSION + 1)).rejects.toThrow(NewerDatabase);
    await store.close();
  });
});

describe('two people on one page, in the served editor', () => {
  const PUBLIC = 'https://cms.example.com';
  let store: Store;
  let editor: EditorServer;
  let siteDir: string;
  const cookies: Record<string, string> = {};

  const call = async (who: string, method: string, path: string, body?: unknown) => {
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
    siteDir = await mkdtemp(join(tmpdir(), 'uhlaka-together-'));
    store = await Store.open(join(siteDir, 'site.db'));
    await store.setSite({ name: 'S', url: 'https://example.com', types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    editor = await startEditor(store, { listen: false, public: PUBLIC });
    for (const [who, role, name] of [
      ['ana', 'editor', 'Ana'],
      ['ion', 'editor', 'Ion'],
      ['dan', 'author', 'Dan'],
    ] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name, role, password: PASSWORD });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
    await store.savePage({ slug: 'about', title: 'About', blocks: [] });
  });
  afterEach(async () => {
    editor.stop();
    await store.close();
    await rm(siteDir, { recursive: true, force: true });
  });

  test('a save over someone else\'s newer one is refused with who and when; taking theirs or keeping mine loses nothing', async () => {
    const opened = (await call('ana', 'GET', '/api/page?kind=page&slug=about')).data;
    const ionOpened = (await call('ion', 'GET', '/api/page?kind=page&slug=about')).data;
    expect(typeof opened.revision).toBe('string');
    expect(ionOpened.revision).toBe(opened.revision);
    await Bun.sleep(5);
    // Ion saves first.
    const ion = await call('ion', 'PUT', '/api/page', { page: { slug: 'about', title: 'About us', blocks: [] }, revision: ionOpened.revision });
    expect(ion.status).toBe(200);
    expect(ion.data.revision).not.toBe(opened.revision);
    // Ana's save, from what she opened, is refused: Ion saved it, at that time.
    await Bun.sleep(5);
    const refused = await call('ana', 'PUT', '/api/page', { page: { slug: 'about', title: 'About Ana', blocks: [] }, revision: opened.revision });
    expect(refused.status).toBe(409);
    expect(refused.data.conflict).toEqual({ at: ion.data.revision, revision: ion.data.revision, name: 'Ion', you: false });
    expect((await store.draft('about'))?.title).toBe('About us');
    // Keeping hers: his draft goes among the versions first, then hers is saved.
    const kept = await call('ana', 'PUT', '/api/page', { page: { slug: 'about', title: 'About Ana', blocks: [] }, revision: ion.data.revision, keepTheirs: true });
    expect(kept.status).toBe(200);
    expect((await store.draft('about'))?.title).toBe('About Ana');
    expect((await store.versions('page', 'about')).map((v) => v.title)).toContain('About us');
    // Ion's next save, from what he had, is refused in turn, and names Ana.
    const back = await call('ion', 'PUT', '/api/page', { page: { slug: 'about', title: 'About us 2', blocks: [] }, revision: ion.data.revision });
    expect((back.data.conflict as { name: string }).name).toBe('Ana');
    // A save without a revision (an older builder, an import) is not checked.
    expect((await call('ion', 'PUT', '/api/page', { page: { slug: 'about', title: 'Plain', blocks: [] } })).status).toBe(200);
  });

  test('who else has the page open, without anything pushed', async () => {
    expect((await call('ana', 'POST', '/api/editing', { kind: 'page', slug: 'about' })).data.editors).toEqual([]);
    const ion = (await call('ion', 'POST', '/api/editing', { kind: 'page', slug: 'about' })).data;
    expect(ion.editors).toEqual([{ name: 'Ana' }]);
    expect(ion.revision).toBe(await store.revision('page', 'about'));
    expect((await call('ana', 'POST', '/api/editing', { kind: 'page', slug: 'about' })).data.editors).toEqual([{ name: 'Ion' }]);
    // Gone once Ion closes it, or stops saying so for longer than they are shown.
    await call('ion', 'DELETE', '/api/editing');
    expect((await call('ana', 'POST', '/api/editing', { kind: 'page', slug: 'about' })).data.editors).toEqual([]);
    const later = new Date(Date.now() + 60_000);
    await store.seeEditing('page', 'about', 'someone', new Date());
    expect(await store.seeEditing('page', 'about', 'me', later)).toEqual([]);
  });

  test('a link previews a draft for 7 days to someone without an account', async () => {
    await store.savePage({ slug: 'about', title: 'About', description: '', blocks: [{ type: 'hero', content: { title: 'Draft words only' } }] });
    const made = await call('ana', 'POST', '/api/preview', { kind: 'page', slug: 'about' });
    expect(made.status).toBe(200);
    const path = String(made.data.path);
    expect(path).toStartWith('/_/preview/');
    expect(new Date(String(made.data.until)).getTime() - Date.now()).toBeGreaterThan((PREVIEW_DAYS - 0.01) * 86_400_000);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      // Nothing is published yet; the frame is the site's own all the same.
      await store.publish('about');
      await store.savePage({ slug: 'about', title: 'About (draft)', description: '', blocks: [{ type: 'hero', content: { title: 'Draft words only' } }] });
      const page = await runtime.fetch(new Request(`http://site.local${path}`));
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('Draft words only');
      expect(html).toContain('<title>About (draft)');
      expect(html).toContain('noindex');
      expect(html).toContain('A preview of a draft');
      expect(page.headers.get('cache-control')).toBe('private, no-store');
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      // A link changed by a letter, or one made before every link was stopped, opens nothing.
      expect((await runtime.fetch(new Request(`http://site.local${path.slice(0, -1)}x`))).status).toBe(404);
      expect((await call('dan', 'DELETE', '/api/preview')).status).toBe(403);
      expect((await call('ana', 'DELETE', '/api/preview')).status).toBe(200);
      expect((await runtime.fetch(new Request(`http://site.local${path}`))).status).toBe(404);
    } finally {
      runtime.stop();
    }
    // An author previews only their own entries.
    expect((await call('dan', 'POST', '/api/preview', { kind: 'page', slug: 'about' })).status).toBe(403);
  });

  test('a link previews an entry, in its type\'s page, and opens nothing once it is gone', async () => {
    await store.saveEntry('posts', { slug: 'oak', title: 'Oak table', date: '2026-12-01', blocks: [{ type: 'hero', content: { title: 'Entry draft words' } }] });
    const made = await call('ana', 'POST', '/api/preview', { kind: 'posts', slug: 'oak' });
    expect(made.status).toBe(200);
    const runtime = startRuntime(store, { listen: false, log: () => {} });
    try {
      const page = await runtime.fetch(new Request(`http://site.local${made.data.path}`));
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('Entry draft words');
      expect(html).toContain('<title>Oak table');
      await store.deleteEntry('posts', 'oak');
      expect((await runtime.fetch(new Request(`http://site.local${made.data.path}`))).status).toBe(404);
      // A link to a type that is no longer there opens nothing either.
      const { token } = previewToken(await store.previewSecret(), 'gone', 'x');
      expect((await runtime.fetch(new Request(`http://site.local/_/preview/${token}`))).status).toBe(404);
      const { token: page404 } = previewToken(await store.previewSecret(), 'page', 'nowhere');
      expect((await runtime.fetch(new Request(`http://site.local/_/preview/${page404}`))).status).toBe(404);
    } finally {
      runtime.stop();
    }
    // Only what is saved, and never a section, gets a link.
    expect((await call('ana', 'POST', '/api/preview', { kind: 'posts', slug: 'never-saved' })).status).toBe(404);
    expect((await call('ana', 'POST', '/api/preview', { kind: '_section', slug: 'x' })).status).toBe(404);
  });

  test('a link\'s signature and time are checked', () => {
    const now = new Date('2026-12-02T08:00:00Z');
    const { token, until } = previewToken('a secret of thirty-two characters!', 'page', 'about', now);
    expect(until.toISOString()).toBe('2026-12-09T08:00:00.000Z');
    expect(readPreviewToken('a secret of thirty-two characters!', token, now)).toEqual({ kind: 'page', slug: 'about', until });
    expect(readPreviewToken('another secret, also long enough', token, now)).toBeNull();
    expect(readPreviewToken('a secret of thirty-two characters!', token, new Date('2026-12-09T08:00:01Z'))).toBeNull();
    expect(readPreviewToken('a secret of thirty-two characters!', `${token}.more`, now)).toBeNull();
  });
});

describe('uhlaka rollback', () => {
  const program = async (name: string, text: string): Promise<string> => {
    const file = join(dir, name);
    await writeFile(file, text);
    await chmod(file, 0o755);
    return file;
  };

  test('puts the previous program back, and forward again, when the site did not change shape', async () => {
    const executable = await program('uhlaka-a', 'new');
    await program('uhlaka-a.previous', 'old');
    const said: string[] = [];
    const options = { store: null, dir, yes: false, executable, compiled: true, versionOf: () => '0.1.0-alpha.12', say: (line: string) => void said.push(line) };
    expect(await rollback(options)).toBe('program');
    expect(await Bun.file(executable).text()).toBe('old');
    expect(await Bun.file(`${executable}.previous`).text()).toBe('new');
    expect(said.join('\n')).toContain('is now 0.1.0-alpha.12 again');
    expect(await rollback(options)).toBe('program');
    expect(await Bun.file(executable).text()).toBe('new');
    await expect(rollback({ ...options, executable: join(dir, 'nothing-kept') })).rejects.toThrow('no previous program');
    await expect(rollback({ ...options, compiled: false })).rejects.toThrow('runs from the sources');
  });

  test('when the update changed the site, asks first, then backs it up and has the previous program put its backup back', async () => {
    const address = fresh();
    const folder = join(dir, 'backups-rollback');
    const store = await Store.open(address);
    await store.savePage({ slug: 'before', title: 'Before', blocks: [] });
    await store.rawForTests("UPDATE meta SET value = '1' WHERE key = 'schema'");
    await store.close();
    const updated = await Store.open(address, { beforeMigrating: backUpFirst(folder, () => {}) });
    // Written after the update: kept in the backup made before going back.
    await updated.savePage({ slug: 'after', title: 'After', blocks: [] });
    const note = await updated.updateNote();
    const executable = await program('uhlaka-b', 'new');
    await program('uhlaka-b.previous', 'old');
    const said: string[] = [];
    const restored: string[] = [];
    const options = {
      store: updated,
      site: address,
      dir: folder,
      yes: false,
      executable,
      compiled: true,
      versionOf: () => '0.1.0-alpha.12',
      say: (line: string) => void said.push(line),
      restoreWith: (file: string, backup: string) => {
        restored.push(`${file} ${backup}`);
        return { ok: true, said: '' };
      },
    };
    expect(await rollback(options)).toBe('asked');
    expect(said.join('\n')).toContain('Run "uhlaka rollback --yes"');
    expect(await Bun.file(executable).text()).toBe('new');
    expect(await rollback({ ...options, yes: true })).toBe('site');
    expect(await Bun.file(executable).text()).toBe('old');
    expect(restored).toEqual([`${executable} ${join(folder, note?.backup ?? '')}`]);
    const names = await readdir(folder);
    expect(names.some((name) => name.startsWith('before-rollback-'))).toBe(true);
    // The site's tables are gone, for the previous program to make in its own shape; meta stays, at the version it knows.
    const after = await Store.open(address);
    expect(await after.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await after.draft('after')).toBeNull();
    await after.close();
  });

  test('when the previous program cannot put the backup back, it says so, where the site as it was is kept, and how to go forward', async () => {
    const address = fresh();
    const folder = join(dir, 'backups-rollback-failed');
    const store = await Store.open(address);
    await store.savePage({ slug: 'before', title: 'Before', blocks: [] });
    await store.rawForTests("UPDATE meta SET value = '1' WHERE key = 'schema'");
    await store.close();
    const updated = await Store.open(address, { beforeMigrating: backUpFirst(folder, () => {}) });
    const note = await updated.updateNote();
    const executable = await program('uhlaka-c', 'new');
    // The previous program, asked as the command line asks it: its version, then to restore, which fails.
    await program('uhlaka-c.previous', '#!/bin/sh\ncase "$1" in\n  version) echo "uhlaka 0.1.0-alpha.11" ;;\n  restore) echo "the backup is damaged" >&2; exit 3 ;;\nesac\n');
    const now = new Date('2026-12-22T10:00:00Z');
    const said: string[] = [];
    const going = rollback({ store: updated, site: address, dir: folder, yes: true, executable, compiled: true, now: () => now, say: (line: string) => void said.push(line) });
    const kept = join(folder, rollbackBackupName(now));
    await expect(going).rejects.toThrow(`0.1.0-alpha.11 could not put ${note?.backup} back: the backup is damaged`);
    await expect(going).rejects.toThrow(`The site as it was before this command is in ${kept}. To go forward again: "uhlaka rollback" (the program), then "uhlaka restore <site> ${kept}".`);
    expect(await readdir(folder)).toContain(rollbackBackupName(now));
    // The programs swapped already, so the same command goes forward again.
    expect(await Bun.file(`${executable}.previous`).text()).toBe('new');
  });
});

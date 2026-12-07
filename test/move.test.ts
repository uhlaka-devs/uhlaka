/**
 * Import from an existing Uhlaka installation (ADR 0086 d10): on the first
 * page of a new installation, by a backup file or by the old installation's
 * address and its owner's sign-in; in Backups, by the address; and from the
 * command line, `uhlaka init --from`. The way visitors reach the site stays
 * the new installation's, and a static host's key never comes over.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listBackups, writeBackup } from '../src/site/backup.ts';
import { main } from '../src/site/cli.ts';
import { cleanMoveFrom, fetchBackup, oldAddress } from '../src/site/move.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { DEFAULT_UPLOAD_SETTINGS } from '../src/site/upload.ts';
import plain from '../styles/plain.json';

const OLD = 'https://old.example.com';
const NEW = 'https://new.example.com';
const PASSWORD = 'a long enough password';

let dir: string;
let oldStore: Store;
let newStore: Store;
let oldEditor: EditorServer;
let newEditor: EditorServer;
/** The old installation, reached as the network would reach it; `down` makes it not answer. */
let down = false;
/** What the new installation asked of the old one, in order. */
let asked: string[] = [];
const toOld = async (url: string, init?: RequestInit): Promise<Response> => {
  if (down) throw new Error('connect ECONNREFUSED');
  asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
  if (!url.startsWith(OLD)) throw new Error(`getaddrinfo ENOTFOUND ${new URL(url).host}`);
  return oldEditor.fetch(new Request(url, init));
};

/** A call as the new installation's first page makes it. */
const call = async (path: string, init: { body?: unknown; raw?: Uint8Array; headers?: Record<string, string>; cookie?: string } = {}) => {
  const response = await newEditor.fetch(
    new Request(`${NEW}${path}`, {
      method: 'POST',
      headers: {
        host: 'new.example.com',
        origin: NEW,
        'x-uhlaka-request': '1',
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : init.raw ? { 'content-type': 'application/octet-stream' } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      body: init.raw ? new Blob([init.raw as Uint8Array<ArrayBuffer>]) : init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  );
  return { status: response.status, data: (await response.json()) as Record<string, unknown>, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
};
const secretOf = (link: string): string => link.split('#link=')[1] ?? '';

/** The old site: a page, an owner and an editor, and a static host's key that must not travel. */
async function oldSite(store: Store): Promise<void> {
  await store.setSite({ name: 'Atelierul Anei', language: 'ro' });
  await store.setSiteStyle(plain);
  await store.publishSiteStyle();
  await store.publish((await store.savePage({ slug: 'despre', title: 'Despre noi', blocks: [] })).slug);
  await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: PASSWORD });
  await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: PASSWORD });
  await store.setUploadSettings({ ...DEFAULT_UPLOAD_SETTINGS, reach: 'files', host: { kind: 'netlify', token: 'secret-key', site: 'x', name: '' } });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'uhlaka-move-'));
  down = false;
  asked = [];
  oldStore = await Store.open(join(dir, 'old.db'));
  await oldSite(oldStore);
  oldEditor = await startEditor(oldStore, { listen: false, public: OLD, backups: join(dir, 'old-backups'), log: () => {} });
  newStore = await Store.open(join(dir, 'new.db'));
  await newStore.setSite({ name: 'My site', language: 'en' });
  await newStore.setUploadSettings({ ...DEFAULT_UPLOAD_SETTINGS, reach: 'served' });
  newEditor = await startEditor(newStore, { listen: false, public: NEW, backups: join(dir, 'new-backups'), moveFetch: toOld, log: () => {} });
});
afterEach(async () => {
  oldEditor.stop();
  newEditor.stop();
  await oldStore.close();
  await newStore.close();
  await rm(dir, { recursive: true, force: true });
});

test('the old installation\'s address is taken as a served Uhlaka has one', () => {
  expect(oldAddress('https://cms.example.com/admin/#/pages')).toBe('https://cms.example.com');
  expect(oldAddress('  cms.example.com ')).toBe('https://cms.example.com');
  expect(oldAddress('http://localhost:4321/admin/')).toBe('http://localhost:4321');
  for (const bad of ['', 'http://cms.example.com', 'ftp://cms.example.com', 'https://ana:pw@cms.example.com', 'not an address at all']) expect(oldAddress(bad)).toBe('');
  expect(cleanMoveFrom({ address: ' x ', email: ' a@b.c ', password: ' p ', other: 1 })).toEqual({ address: 'x', email: 'a@b.c', password: ' p ' });
  expect(cleanMoveFrom(null)).toEqual({ address: '', email: '', password: '' });
});

describe('the first page of a new installation', () => {
  test('imports from the old address with its owner\'s sign-in, and signs that owner in', async () => {
    const secret = secretOf(newEditor.setupUrl);
    const done = await call('/api/link/import', { body: { address: `${OLD}/admin/`, email: 'Ana@example.com', password: PASSWORD }, headers: { 'x-uhlaka-link': secret } });
    expect(done.status).toBe(200);
    expect(done.data).toMatchObject({ imported: true, owner: true, me: { email: 'ana@example.com', role: 'owner' }, site: { name: 'Atelierul Anei', language: 'ro' } });
    expect(done.cookie).toStartWith('uhlaka_session=');
    // The site came over, with its people; the way visitors reach it, and no host key, are the new installation's.
    expect((await newStore.site()).name).toBe('Atelierul Anei');
    expect((await newStore.pages()).find((p) => p.slug === 'despre')?.title).toBe('Despre noi');
    expect((await newStore.users()).map((u) => u.email).sort()).toEqual(['ana@example.com', 'ion@example.com']);
    expect(await newStore.uploadSettings()).toMatchObject({ reach: 'served', host: null });
    // The backup brought is kept here as brought from elsewhere; the one made there stays there, made by hand.
    expect(listBackups(join(dir, 'new-backups')).some((f) => f.name.startsWith('uploaded-'))).toBe(true);
    expect(listBackups(join(dir, 'old-backups')).map((f) => f.name.split('-')[0])).toEqual(['manual']);
    // Signed in here; the session made there was ended.
    const state = await newEditor.fetch(new Request(`${NEW}/api/state`, { headers: { host: 'new.example.com', 'x-uhlaka-request': '1', cookie: done.cookie } }));
    expect(state.status).toBe(200);
    expect(asked).toEqual(['POST /api/session', 'POST /api/backups', 'GET /api/backups/file', 'DELETE /api/session']);
    // The link is spent.
    expect((await call('/api/link/import', { body: { address: OLD, email: 'ana@example.com', password: PASSWORD }, headers: { 'x-uhlaka-link': secret } })).status).toBe(410);
    expect((await call('/api/link', { body: { secret } })).status).toBe(410);
  });

  test('says what went wrong, and leaves the link to try again', async () => {
    const secret = secretOf(newEditor.setupUrl);
    const tried = async (body: unknown) => (await call('/api/link/import', { body, headers: { 'x-uhlaka-link': secret } })).data.error;
    expect(await tried({ address: 'http://old.example.com', email: 'ana@example.com', password: PASSWORD })).toBe('give the old installation\'s address, as https://example.com');
    expect(await tried({ address: OLD, email: '', password: '' })).toBe('give the email address and password of the old installation\'s owner');
    expect(await tried({ address: OLD, email: 'ana@example.com', password: 'a wrong password!' })).toBe('the old installation does not know that email address and password');
    expect(await tried({ address: OLD, email: 'ion@example.com', password: PASSWORD })).toBe('only the owner of the old installation can move its site');
    expect(await tried({ address: 'https://elsewhere.example.com', email: 'ana@example.com', password: PASSWORD })).toStartWith('nothing answers at https://elsewhere.example.com');
    down = true;
    expect(await tried({ address: OLD, email: 'ana@example.com', password: PASSWORD })).toStartWith('nothing answers at https://old.example.com');
    // Nothing was replaced, and the link still opens the first page.
    expect((await newStore.site()).name).toBe('My site');
    expect((await call('/api/link', { body: { secret } })).data.kind).toBe('setup');
    // Without the first owner's link, nothing is imported.
    expect((await call('/api/link/import', { body: { address: OLD, email: 'ana@example.com', password: PASSWORD }, headers: { 'x-uhlaka-link': 'made up' } })).status).toBe(410);
    expect((await call('/api/link/import', { body: { address: OLD, email: 'ana@example.com', password: PASSWORD } })).status).toBe(410);
  });

  test('a site without accounts comes over, and the page goes on to make its owner', async () => {
    // Made on a computer: nobody signs in there, so its backup holds no account.
    const local = await Store.open(join(dir, 'local.db'));
    await local.setSite({ name: 'Grădina', language: 'ro' });
    await local.publish((await local.savePage({ slug: 'flori', title: 'Flori', blocks: [] })).slug);
    const file = await writeBackup(local, join(dir, 'local-backups'), 'manual', new Date());
    await local.close();
    const bytes = new Uint8Array(await Bun.file(join(dir, 'local-backups', file.name)).arrayBuffer());

    const secret = secretOf(newEditor.setupUrl);
    const done = await call('/api/link/import', { raw: bytes, headers: { 'x-uhlaka-link': secret } });
    expect(done.data).toEqual({ imported: true, owner: false, site: { name: 'Grădina', language: 'ro' } });
    expect(done.cookie).toBe('');
    expect((await newStore.pages()).find((p) => p.slug === 'flori')?.title).toBe('Flori');
    // The link still makes the owner; the name and language came with the site.
    const used = await call('/api/link/use', { body: { secret, name: 'Ana', email: 'ana@example.com', password: PASSWORD, siteName: 'Grădina', language: 'ro' } });
    expect(used.data.me).toMatchObject({ role: 'owner' });
    expect((await newStore.site()).name).toBe('Grădina');
  });

  test('a backup file with its owner spends the link; that owner signs in with their old password', async () => {
    const bytes = new Uint8Array(await Bun.file(join(dir, 'old-backups', (await writeBackup(oldStore, join(dir, 'old-backups'), 'manual', new Date())).name)).arrayBuffer());
    const secret = secretOf(newEditor.setupUrl);
    // Something that is not a backup changes nothing, and is not kept.
    const refused = await call('/api/link/import', { raw: new TextEncoder().encode('hello'), headers: { 'x-uhlaka-link': secret } });
    expect(refused.data.error).toBe('this file is not a Uhlaka backup');
    expect(readdirSync(join(dir, 'new-backups')).some((n) => n.endsWith('.part'))).toBe(false);
    expect((await call('/api/link/import', { raw: new Uint8Array(1), headers: { 'x-uhlaka-link': secret, 'content-length': String(65 * 1024 * 1024) } })).status).toBe(413);

    const done = await call('/api/link/import', { raw: bytes, headers: { 'x-uhlaka-link': secret } });
    expect(done.data).toEqual({ imported: true, owner: true, site: { name: 'Atelierul Anei', language: 'ro' } });
    expect((await call('/api/link', { body: { secret } })).status).toBe(410);
    expect((await call('/api/session', { body: { email: 'ana@example.com', password: PASSWORD } })).data.me).toMatchObject({ role: 'owner' });
  });
});

describe('Backups, on a site that already runs', () => {
  test('bring the site of another installation here, after a backup of what is there', async () => {
    const local = await Store.open(join(dir, 'laptop.db'));
    await local.setSite({ name: 'On my laptop', language: 'en' });
    await local.setUploadSettings({ ...DEFAULT_UPLOAD_SETTINGS, reach: 'files' });
    const folder = join(dir, 'laptop-backups');
    const editor = await startEditor(local, { listen: false, backups: folder, moveFetch: toOld, log: () => {} });
    try {
      const response = await editor.fetch(
        new Request('http://127.0.0.1:4321/api/backups/from', {
          method: 'POST',
          headers: { host: '127.0.0.1:4321', 'x-uhlaka-token': editor.token, 'content-type': 'application/json' },
          body: JSON.stringify({ address: OLD, email: 'ana@example.com', password: PASSWORD }),
        }),
      );
      const shown = (await response.json()) as { restored: number; files: { name: string }[] };
      expect(response.status).toBe(200);
      expect(shown.restored).toBeGreaterThan(0);
      expect((await local.site()).name).toBe('Atelierul Anei');
      // Still a static site, with no host set: the key stayed behind.
      expect(await local.uploadSettings()).toMatchObject({ reach: 'files', host: null });
      expect(shown.files.map((f) => f.name.split('-')[0]).sort()).toEqual(['before', 'uploaded']);
    } finally {
      editor.stop();
      await local.close();
    }
  });

  test('fetchBackup hands the old installation\'s backup to the one that keeps it', async () => {
    let kept = 0;
    const name = await fetchBackup({ address: OLD, email: 'ana@example.com', password: PASSWORD }, async (file) => ((kept = (await file.arrayBuffer()).byteLength), 'kept'), toOld);
    expect(name).toBe('kept');
    expect(kept).toBeGreaterThan(0);
  });
});

describe('the command line', () => {
  test('init --from makes a new site from a backup, of the kind asked', async () => {
    const backup = await writeBackup(oldStore, join(dir, 'cli'), 'manual', new Date());
    const said: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((...words: unknown[]) => void said.push(words.join(' ')));
    try {
      const db = join(dir, 'moved.db');
      await main(['init', db, '--mode=files', `--from=${join(dir, 'cli', backup.name)}`]);
      expect(said.join('\n')).toBe(`Created ${db} from ${backup.name}.`);
      const moved = await Store.open(db);
      expect((await moved.site()).name).toBe('Atelierul Anei');
      expect(await moved.uploadSettings()).toMatchObject({ reach: 'files', host: null });
      await moved.close();
      await expect(main(['init', join(dir, 'other.db'), `--from=${join(dir, 'old.db')}`])).rejects.toThrow('this file is not a Uhlaka backup');
    } finally {
      log.mockRestore();
    }
  });
});

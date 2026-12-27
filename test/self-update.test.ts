/**
 * The update button in the admin (ADR 0167): how each installation is
 * updated, the units that let the site ask root for an update (the same as
 * install.sh writes), how the update goes written for the admin, and the
 * calls behind the button, only for the owner.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NAME } from '../src/core/index.ts';
import { postsType } from '../src/core/index.ts';
import { findUpdateHere, installUpdateUnits, readUpdateStatus, REQUEST_FILE, UPDATE_STATUS, type UpdateHere, updateUnits, updateWay, writeUpdateStatus } from '../src/site/self-update.ts';
import { type EditorServer, startEditor } from '../src/site/server.ts';
import { Store } from '../src/site/store.ts';
import { VERSION } from '../src/site/version.ts';
import plain from '../styles/plain.json';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-self-update-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
let n = 0;
const fresh = async (): Promise<string> => {
  const at = join(dir, `case-${++n}`);
  await mkdir(at, { recursive: true });
  return at;
};

const here = (over: Partial<UpdateHere> = {}): UpdateHere => ({ cloudflare: false, compiled: true, container: false, request: '', systemd: false, ...over });

test('each installation is updated its own way; only a server with the units gets the button', () => {
  expect(updateWay(here({ request: '/var/lib/uhlaka/update-requested', systemd: true }))).toBe('button');
  expect(updateWay(here({ systemd: true }))).toBe('setup');
  expect(updateWay(here({ container: true, request: '/x' }))).toBe('docker');
  expect(updateWay(here({ cloudflare: true, request: '/x' }))).toBe('cloudflare');
  expect(updateWay(here({ compiled: false, request: '/x' }))).toBe('sources');
  expect(updateWay(here())).toBe('computer');
});

test('install.sh writes the units this program writes for a server installed before', async () => {
  const shell = await readFile(join(import.meta.dir, '..', 'install.sh'), 'utf8');
  const filled = (text: string) => text.replaceAll('$NAME', NAME).replaceAll('$home', `/var/lib/${NAME}`).replaceAll('$bin_dir', '/usr/local/bin');
  const between = (name: string) => filled(shell.split(`cat >"/etc/systemd/system/$NAME-update.${name}" <<EOF\n`)[1]?.split('\nEOF\n')[0] ?? '');
  const units = updateUnits(`/usr/local/bin/${NAME}`, `/var/lib/${NAME}`);
  expect(`${between('path')}\n`).toBe(units.path);
  expect(`${between('service')}\n`).toBe(units.service);
  expect(units.service).toContain(`--status=${UPDATE_STATUS} --restart=${NAME}`);
  expect(shell).toContain(`systemctl enable --now "$NAME-update.path"`);
});

describe('the units on a server installed before', () => {
  test('nothing without install.sh\'s service; installed beside it, then kept', async () => {
    const units = await fresh();
    const ran: string[][] = [];
    const systemctl = (args: string[]) => (ran.push(args), true);
    expect(await installUpdateUnits({ bin: '/usr/local/bin/uhlaka', dir: units, systemctl })).toBe('none');
    await writeFile(join(units, `${NAME}.service`), '[Service]\nUser=uhlaka\nWorkingDirectory=/srv/site\nExecStart=/usr/local/bin/uhlaka --port=4321\n');
    expect(await installUpdateUnits({ bin: '/usr/local/bin/uhlaka', dir: units, systemctl })).toBe('installed');
    expect(await readFile(join(units, `${NAME}-update.path`), 'utf8')).toContain(`PathExists=/srv/site/${REQUEST_FILE}`);
    expect(await readFile(join(units, `${NAME}-update.service`), 'utf8')).toContain('ReadWritePaths=/usr/local/bin /srv/site');
    expect(ran).toEqual([['daemon-reload'], ['enable', '--now', `${NAME}-update.path`]]);
    expect(await installUpdateUnits({ bin: '/usr/local/bin/uhlaka', dir: units, systemctl })).toBe('kept');
    // The server finds where to ask from the path unit, and that it runs under systemd.
    const found = findUpdateHere({ cloudflare: false, compiled: true, dir: units, env: { INVOCATION_ID: 'abc' } });
    expect(found).toMatchObject({ request: `/srv/site/${REQUEST_FILE}`, systemd: true });
    expect(findUpdateHere({ cloudflare: false, compiled: true, dir: await fresh(), env: {} })).toMatchObject({ request: '', systemd: false });
  });
});

test('how the update went is written whole and read back; anything else is nothing', async () => {
  const file = join(await fresh(), 'state', 'status.json');
  expect(await readUpdateStatus(file)).toBeNull();
  await writeUpdateStatus(file, { state: 'updated', at: '2026-12-27T10:00:00.000Z', from: '1.0.0-beta.1', to: '1.0.0-beta.2' });
  expect(await readUpdateStatus(file)).toEqual({ state: 'updated', at: '2026-12-27T10:00:00.000Z', from: '1.0.0-beta.1', to: '1.0.0-beta.2' });
  await writeFile(file, '{"state":"done","at":"x"}');
  expect(await readUpdateStatus(file)).toBeNull();
  await writeFile(file, 'not json');
  expect(await readUpdateStatus(file)).toBeNull();
});

describe('on the served admin', () => {
  const PUBLIC = 'https://cms.example.com';
  let editor: EditorServer;
  let store: Store;
  let folder: string;
  let way: Partial<UpdateHere>;
  let latest: string | null;
  const cookies: Record<string, string> = {};
  const call = async (who: string, method: string, path = '/api/security/update') => {
    const answered = await editor.fetch(
      new Request(`${PUBLIC}${path}`, { method, headers: { host: 'cms.example.com', origin: PUBLIC, 'x-uhlaka-request': '1', 'x-forwarded-proto': 'https', cookie: cookies[who] ?? '', ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) }, ...(method === 'POST' ? { body: '{}' } : {}) }),
    );
    return { status: answered.status, data: (await answered.json()) as Record<string, unknown> };
  };

  beforeEach(async () => {
    folder = await fresh();
    store = await Store.open(join(folder, 'site.db'));
    await store.setSite({ name: 'Atelier', url: PUBLIC, types: [postsType()] });
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    way = { request: join(folder, REQUEST_FILE), systemd: true };
    latest = 'v99.0.0';
    editor = await startEditor(store, {
      listen: false,
      public: PUBLIC,
      latestRelease: async () => latest,
      releaseNotes: async () => ({ tag_name: 'v99.0.0', name: 'Uhlaka 99', body: '## Fixed\n- Everything.', html_url: 'https://github.com/uhlaka-devs/uhlaka/releases/tag/v99.0.0' }),
      updates: { here: () => here(way), status: join(folder, 'status.json') },
      log: () => {},
    });
    for (const [who, role] of [['olga', 'owner'], ['ana', 'editor']] as const) {
      const user = await store.addUser({ email: `${who}@example.com`, name: who, role, password: 'a long enough password' });
      cookies[who] = `uhlaka_session=${await store.startSession(user.id)}`;
    }
  });

  test('the owner sees what is newer and what it fixes; asking writes the file systemd watches', async () => {
    expect((await call('ana', 'GET')).status).toBe(403);
    expect((await call('ana', 'POST')).status).toBe(403);
    const seen = await call('olga', 'GET');
    expect(seen.status).toBe(200);
    expect(seen.data).toMatchObject({ version: VERSION, latest: '99.0.0', newer: true, way: 'button', status: null, asked: '' });
    expect(seen.data.notes).toEqual({ name: 'Uhlaka 99', url: 'https://github.com/uhlaka-devs/uhlaka/releases/tag/v99.0.0', body: '## Fixed\n- Everything.' });

    const asked = await call('olga', 'POST');
    expect(asked.status).toBe(200);
    expect(await Bun.file(join(folder, REQUEST_FILE)).exists()).toBe(true);
    expect((await call('olga', 'GET')).data.asked).toBe(asked.data.asked as string);
    // What root wrote is read back for the page that waits.
    await writeUpdateStatus(join(folder, 'status.json'), { state: 'failed', at: new Date().toISOString(), from: VERSION, message: 'the signature of release v99.0.0 does not hold' });
    expect((await call('olga', 'GET')).data.status).toMatchObject({ state: 'failed', message: 'the signature of release v99.0.0 does not hold' });
  });

  test('nothing is asked where the admin cannot update, or when this is the newest', async () => {
    way = { systemd: true };
    expect((await call('olga', 'GET')).data.way).toBe('setup');
    expect((await call('olga', 'POST')).status).toBe(409);
    way = { container: true };
    expect((await call('olga', 'GET')).data.way).toBe('docker');
    way = { request: join(folder, REQUEST_FILE) };
    latest = `v${VERSION}`;
    const seen = await call('olga', 'GET');
    expect(seen.data).toMatchObject({ newer: false, notes: null });
    expect((await call('olga', 'POST')).status).toBe(409);
    expect(await Bun.file(join(folder, REQUEST_FILE)).exists()).toBe(false);
  });
});

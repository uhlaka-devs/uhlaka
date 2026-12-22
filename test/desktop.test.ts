/** The desktop app's side in the program (ADR 0087 d2): the site made in the folder of sites, what the launcher is told, and the end. */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, openSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP_LINE, desktop, freePort, inputEnded, siteFolder, trayWords } from '../src/site/desktop.ts';
import { main } from '../src/site/cli.ts';
import { newerRelease } from '../src/site/update.ts';
import { startEditor } from '../src/site/server.ts';
import { fill } from '../src/site/start.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-desktop-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const read = (line: string) => JSON.parse(line.slice(DESKTOP_LINE.length)) as { ready?: { url: string; folder: string; words: Record<string, string> }; update?: { version: string; label: string }; failed?: string };

test('the site is the first one made, or the one it was renamed to', async () => {
  const sites = join(dir, 'names');
  expect(siteFolder(sites)).toBe(join(sites, 'my-site'));
  for (const name of ['notes', 'b-site', 'my-site']) await mkdir(join(sites, name), { recursive: true });
  for (const name of ['b-site', 'my-site']) await writeFile(join(sites, name, 'site.db'), '');
  expect(siteFolder(sites)).toBe(join(sites, 'my-site'));
  await rename(join(sites, 'my-site'), join(sites, 'bakery'));
  expect(siteFolder(sites)).toBe(join(sites, 'b-site'));
});

test('the usual port, or another when it is taken', async () => {
  const server = createServer();
  const taken = await new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as { port: number }).port)));
  const got = await freePort(taken);
  expect(got).toBeGreaterThan(0);
  expect(got).not.toBe(taken);
  await new Promise((done) => server.close(done));
  expect(await freePort(taken)).toBe(taken);
});

test("the tray's words are in the admin's language", () => {
  expect(trayWords('en').open).toBe('Open the admin');
  expect(trayWords('ro').open).toBe('Deschide adminul');
  expect(trayWords('xx').quit).toBe('Stop Uhlaka');
});

describe('running for the launcher', () => {
  test('a static site is made, said to be ready with its key, and closed when the launcher is gone', async () => {
    const said: string[] = [];
    let leave = (): void => {};
    let mode: string | undefined;
    const running = await desktop({
      sites: join(dir, 'Sites of Ana'),
      open: async (file) => {
        const store = await Store.open(file);
        await fill(store, 'files', 'sample');
        mode = ((await store.uploadSettings()) as { reach: string }).reach;
        return store;
      },
      start: (store, file, port) => startEditor(store, { siteFile: file, port, log: () => {} }),
      newerRelease: async () => '9.9.9',
      gone: new Promise((done) => (leave = done)),
      tell: (line) => void said.push(line),
    });
    const { ready } = read(said[0] ?? '');
    expect(mode).toBe('files');
    expect(ready?.folder).toBe(join(dir, 'Sites of Ana', 'my-site'));
    expect(existsSync(join(ready?.folder ?? '', 'site.db'))).toBe(true);
    expect(ready?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/admin\/#token=.+/);
    expect((await fetch(ready?.url ?? '')).status).toBe(200);
    await Bun.sleep(0);
    expect(read(said[1] ?? '').update).toEqual({ version: '9.9.9', label: 'Update to 9.9.9' });
    leave();
    await running.ended;
    await running.stop();
    await expect(fetch(ready?.url ?? '')).rejects.toThrow();
  });

  test('what stops it is told, not lost', async () => {
    const said: string[] = [];
    const failing = desktop({ sites: join(dir, 'broken'), open: async () => { throw new Error('the disk is full'); }, start: async () => ({ url: '', stop: () => {} }), newerRelease: async () => '', gone: new Promise(() => {}), tell: (line) => void said.push(line) });
    await expect(failing).rejects.toThrow('the disk is full');
    expect(read(said[0] ?? '')).toEqual({ failed: 'the disk is full' });
  });
});

test("the launcher's end closed is the end of the site", async () => {
  await writeFile(join(dir, 'input'), 'x'.repeat(200));
  await inputEnded(openSync(join(dir, 'input'), 'r'));
});

test('the command makes a static site in the folder and gives it back to be stopped', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => void lines.push(String(line));
  try {
    const running = await main(['desktop', join(dir, 'command')]);
    await running?.stop();
  } finally {
    console.log = log;
  }
  expect(read(lines.find((line) => line.startsWith(DESKTOP_LINE)) ?? '').ready?.folder).toBe(join(dir, 'command', 'my-site'));
});

test('a newer release is found, and nothing is said when there is none or GitHub does not answer', async () => {
  const list = async () => Response.json([{ tag_name: 'v1.0.0' }, { tag_name: 'v1.2.0' }, { tag_name: 'ai-v9.0.0' }]);
  expect(await newerRelease(list, '1.1.0')).toBe('1.2.0');
  expect(await newerRelease(list, '1.2.0')).toBe('');
  expect(await newerRelease(async () => new Response('', { status: 503 }), '1.0.0')).toBe('');
});

/**
 * The desktop app tried as a person would use it (ADR 0087 d2), on the system
 * it runs on; CI does it on Windows, macOS and Linux with the app installed:
 *
 *   bun tools/desktop-smoke.ts <how to start the app> [arguments]
 *
 * It starts, makes a static site in the folder of sites and opens its admin;
 * a second start opens the admin again and does not start another; `--stop`
 * ends both it and the program; started again, the site is still there.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [app = '', ...rest] = process.argv.slice(2);
const dir = await mkdtemp(join(tmpdir(), 'uhlaka-app-try-'));
const sites = join(dir, 'Sites of Ana');
const data = join(dir, 'data');
const browser = join(dir, 'browser.txt');
const env = { ...process.env, UHLAKA_APP_DATA: data, UHLAKA_APP_SITES: sites, UHLAKA_APP_BROWSER: browser };
const start = (...args: string[]) => Bun.spawn([app, ...rest, ...args], { env, stdout: 'inherit', stderr: 'inherit' });
const opened = (): string[] => (existsSync(browser) ? readFileSync(browser, 'utf8').split('\n').filter(Boolean) : []);

async function until(what: string, holds: () => boolean | Promise<boolean>, seconds = 60): Promise<void> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await Bun.sleep(200)) {
    if (await holds()) return void console.log(`ok  ${what}`);
  }
  throw new Error(`FAILED: ${what}`);
}
const check = (what: string, holds: boolean): void => {
  if (!holds) throw new Error(`FAILED: ${what}`);
  console.log(`ok  ${what}`);
};
/** Where an address that works once leads. */
const led = async (url: string): Promise<string> => (await fetch(url, { redirect: 'manual' })).headers.get('location') ?? '';
const answers = (url: string): Promise<boolean> => fetch(url).then((r) => r.ok, () => false);

let running: ReturnType<typeof start> | undefined;
try {
  running = start();
  await until('the app starts and opens the browser', () => opened().length === 1);
  const first = opened()[0] ?? '';
  check(`it is a page of the app's own (${first.slice(0, 40)}…)`, first.startsWith('http://127.0.0.1:'));
  check('the address given to the browser does not carry the key', !first.includes('token'));
  const admin = await led(first);
  check('it leads to the admin, once', admin.includes('/admin/#token=') && (await led(first)) === '');
  check('the admin answers', await answers(admin));
  check('the site is in the folder of sites', existsSync(join(sites, 'my-site', 'site.db')));
  const token = admin.split('#token=')[1] ?? '';
  const state = (await (await fetch(new URL('/api/upload', admin), { headers: { 'x-uhlaka-token': token } })).json()) as unknown;
  check(`it is a static site`, JSON.stringify(state).includes('"reach":"files"'));

  check('a second start ends well', (await start().exited) === 0);
  await until('and opens the admin again, of the same site', async () => opened().length === 2 && (await led(opened()[1] ?? '')) === admin);

  check('asked to stop, it answers', (await start('--stop').exited) === 0);
  await until('the site stops', async () => !(await answers(admin)));
  await until('the app ends', () => running?.exitCode !== null, 20);
  check('with nothing wrong', running.exitCode === 0);

  running = start();
  await until('started again, it opens', () => opened().length === 3);
  check('the same program is used', !readFileSync(join(data, 'uhlaka.log'), 'utf8').includes('in place of'));
  check('it stops again', (await start('--stop').exited) === 0);
  await until('and ends', () => running?.exitCode !== null, 20);
} catch (error) {
  if (existsSync(join(data, 'uhlaka.log'))) console.error(readFileSync(join(data, 'uhlaka.log'), 'utf8'));
  throw error;
} finally {
  running?.kill();
  await Bun.sleep(500);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

/**
 * The site's key for signing in, kept outside the database (ADR 0106,
 * amended 2026-12-20): made by itself in a file beside the site, taken from
 * UHLAKA_AUTH_KEY instead when given, moved out of the database of a site
 * from before with every secret sealed again, and never in a backup.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { authKeyFile, filePlace, givenPlace, placeFor, readKey } from '../src/site/auth-key.ts';
import { backups } from '../src/site/backup.ts';
import { SCHEMA_VERSION } from '../src/site/migrations.ts';
import { Store } from '../src/site/store.ts';
import { newBackupCodes, newTotpSecret } from '../src/site/totp.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-auth-key-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASSWORD = 'a long enough password';
let count = 0;

/** A new site in a folder of its own, with a person whose two-factor is on. */
async function siteWithTwoFactor(options: Parameters<typeof Store.open>[1] = {}) {
  const folder = await mkdtemp(join(dir, `site-${++count}-`));
  const path = join(folder, 'site.db');
  const store = await Store.open(path, options);
  const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
  const secret = newTotpSecret();
  const codes = newBackupCodes();
  await store.setTwoFactor(ana.id, secret, 0, codes);
  return { folder, path, store, ana, secret, codes };
}

const metaValue = async (store: Store, key: string): Promise<string | undefined> => (await store.database().rows<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]))[0]?.value;

describe('the key for signing in, outside the database', () => {
  test('a new site makes it in a file beside itself, readable only by its user; the database never holds it', async () => {
    const { folder, path, store, ana, secret } = await siteWithTwoFactor();
    const file = join(folder, 'site-auth.key');
    expect(authKeyFile(path)).toBe(file);
    expect(readKey(await Bun.file(file).text(), file).length).toBe(32);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await metaValue(store, 'auth:key')).toBeUndefined();
    expect((await store.twoFactor(ana.id))?.secret).toBe(secret);
    // No draft is left beside it.
    expect((await readdir(folder)).filter((name) => name.includes('draft'))).toEqual([]);
    await store.close();
    // Opened again, the same file opens the same secret.
    const again = await Store.open(path);
    expect((await again.twoFactor(ana.id))?.secret).toBe(secret);
    await again.close();
  });

  test('a backup holds neither the key nor what it seals (ADR 0105 d5)', async () => {
    const { folder, store } = await siteWithTwoFactor();
    const key = (await Bun.file(join(folder, 'site-auth.key')).text()).trim();
    const made = await backups(store, { dir: join(folder, 'backups'), log: () => {} }).make('site');
    expect(made.ok).toBe(true);
    const text = gunzipSync(await Bun.file(join(folder, 'backups', made.name)).bytes()).toString('utf8');
    expect(text).not.toContain(key);
    expect(text).not.toContain('auth:');
    expect(text).not.toContain('two_factor');
    await store.close();
  });

  test('a site from before: the key is moved out of the database, every secret sealed again, and backup codes made before still taken', async () => {
    // Made as a program from before 2026-12-20 made it: the key in the database (a place of null), at schema version 19.
    const { folder, path, store, ana, secret, codes } = await siteWithTwoFactor({ authKey: null });
    const inDatabase = JSON.parse((await metaValue(store, 'auth:key')) as string) as string;
    const [sealedBefore] = await store.database().rows<{ secret: string }>('SELECT secret FROM two_factor');
    await store.database().run("UPDATE meta SET value = '19' WHERE key = 'schema'");
    await store.close();

    const said: string[] = [];
    const now = await Store.open(path, { log: (line) => said.push(line) });
    expect(await now.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(said.join('\n')).toContain('schema version 21');
    expect(said.join('\n')).toContain(`moved out of the database, to ${join(folder, 'site-auth.key')}`);
    // Gone from the database; the file holds a new key, not the one that was there.
    expect(await metaValue(now, 'auth:key')).toBeUndefined();
    const file = (await Bun.file(join(folder, 'site-auth.key')).text()).trim();
    expect(file).not.toBe(inDatabase);
    // Sealed again: the old key alone no longer opens it, the new one does.
    const [sealedAfter] = await now.database().rows<{ secret: string }>('SELECT secret FROM two_factor');
    expect(sealedAfter?.secret).not.toBe(sealedBefore?.secret);
    expect((await now.twoFactor(ana.id))?.secret).toBe(secret);
    const old = await Store.open(':memory:', { authKey: givenPlace(inDatabase, 'old') });
    await expect(old.twoFactor(ana.id)).resolves.toBeNull();
    await old.close();
    // A backup code made under the key that was in the database is still taken, once; a new one is made under the new key.
    expect(await now.useBackupCode(ana.id, codes[0] as string)).toBe(true);
    expect(await now.useBackupCode(ana.id, codes[0] as string)).toBe(false);
    const fresh = newBackupCodes();
    await now.setBackupCodes(ana.id, fresh);
    expect(await now.useBackupCode(ana.id, fresh[3] as string)).toBe(true);
    await now.close();
    // Opened again, nothing more is moved or said.
    const quiet: string[] = [];
    const third = await Store.open(path, { log: (line) => quiet.push(line) });
    expect((await third.twoFactor(ana.id))?.secret).toBe(secret);
    expect(quiet).toEqual([]);
    await third.close();
  });

  test('UHLAKA_AUTH_KEY takes the file\'s place: what the file sealed is moved to it, and backup codes from before still work', async () => {
    const { folder, path, store, ana, secret, codes } = await siteWithTwoFactor();
    await store.close();
    const given = randomBytes(32).toString('base64');
    const said: string[] = [];
    const now = await Store.open(path, { authKey: placeFor(path, given), log: (line) => said.push(line) });
    expect((await now.twoFactor(ana.id))?.secret).toBe(secret);
    expect(await now.useBackupCode(ana.id, codes[1] as string)).toBe(true);
    await now.close();
    // Sealed with the variable's key now: without the file, it still opens.
    await rm(join(folder, 'site-auth.key'));
    const alone = await Store.open(path, { authKey: placeFor(path, given) });
    expect((await alone.twoFactor(ana.id))?.secret).toBe(secret);
    expect(await alone.useBackupCode(ana.id, codes[2] as string)).toBe(true);
    await alone.close();
    expect(said.filter((line) => line.includes('turned off'))).toEqual([]);
  });

  test('a key that is not one is refused when the site opens, never written over', async () => {
    const folder = await mkdtemp(join(dir, 'wrong-'));
    expect(() => placeFor(join(folder, 'site.db'), 'short')).toThrow('openssl rand -base64 32');
    // Given in the environment, it stops the site from opening at all.
    process.env.UHLAKA_AUTH_KEY = 'not a key at all, only words';
    try {
      await expect(Store.open(join(folder, 'site.db'))).rejects.toThrow('UHLAKA_AUTH_KEY is not a key');
    } finally {
      delete process.env.UHLAKA_AUTH_KEY;
    }
    // A file that holds no key stops two-factor, and stays as it is.
    writeFileSync(join(folder, 'other-auth.key'), 'nonsense\n');
    const store = await Store.open(join(folder, 'other.db'));
    const ana = await store.addUser({ email: 'ana@example.com', role: 'owner', password: PASSWORD });
    await expect(store.setTwoFactor(ana.id, newTotpSecret(), 0, [])).rejects.toThrow('not a key for signing in');
    expect(await Bun.file(join(folder, 'other-auth.key')).text()).toBe('nonsense\n');
    await store.close();
  });

  test('a key lost: those whose codes no key opens sign in with their password and turn two-factor on again, and it is said', async () => {
    const { folder, path, store, ana } = await siteWithTwoFactor();
    await store.close();
    await rm(join(folder, 'site-auth.key'));
    const said: string[] = [];
    const now = await Store.open(path, { log: (line) => said.push(line) });
    expect(await now.twoFactor(ana.id)).toBeNull();
    expect(await now.backupCodesLeft(ana.id)).toBe(0);
    expect(said.join('\n')).toContain('Two-factor sign-in was turned off for 1 person');
    // A new key was made, and two-factor turned on again works with it.
    const secret = newTotpSecret();
    await now.setTwoFactor(ana.id, secret, 0, []);
    expect((await now.twoFactor(ana.id))?.secret).toBe(secret);
    await now.close();
  });

  test('going back with uhlaka rollback: the key is written where a program from before looks for it', async () => {
    const { path, store, ana, secret, codes } = await siteWithTwoFactor();
    await store.keyForOlderProgram();
    await store.close();
    // A program from before reads the key from the database (a place of null) and opens the same secret and codes.
    const before = await Store.open(path, { authKey: null });
    expect((await before.twoFactor(ana.id))?.secret).toBe(secret);
    expect(await before.useBackupCode(ana.id, codes[4] as string)).toBe(true);
    await before.close();
    // Forward again: moved out once more, and nothing is lost.
    const forward = await Store.open(path);
    expect((await forward.twoFactor(ana.id))?.secret).toBe(secret);
    expect(await metaValue(forward, 'auth:key')).toBeUndefined();
    await forward.close();
  });

  test('where the file is: beside a site that is a file, under auth/ for a database on a server; two processes share one', async () => {
    expect(authKeyFile('/srv/sites/shop.db')).toBe('/srv/sites/shop-auth.key');
    expect(authKeyFile('sqlite:///srv/a.sqlite')).toBe('/srv/a-auth.key');
    expect(authKeyFile('postgres://u:p@db:5432/uhlaka?ssl=true')).toBe(resolve('auth', 'postgres-uhlaka.key'));
    expect(authKeyFile('mariadb://u:p@db/my-site')).toBe(resolve('auth', 'mysql-my-site.key'));
    const folder = await mkdtemp(join(dir, 'race-'));
    const file = join(folder, 'deep', 'x-auth.key');
    const keys = await Promise.all([filePlace(file).key(), filePlace(file).key(), filePlace(file).key()]);
    expect(keys[1]?.equals(keys[0] as Buffer)).toBe(true);
    expect(keys[2]?.equals(keys[0] as Buffer)).toBe(true);
  });
});

/**
 * Encrypted copies and an e-mail when a backup fails (ADR 0117 d2, d3): the
 * copies sent off the server are sealed with the owner's passphrase, opened
 * again only with it; a scheduled backup that fails is told to the owner.
 */
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { backupName, backups, HIDDEN, type LastBackup, listBackups, normalizeBackupSettings, shownSettings } from '../src/site/backup.ts';
import { FRAME, fileBytes, isSealed, seal, SealedBackup, unseal, writeAll } from '../src/site/backup-crypt.ts';
import { main } from '../src/site/cli.ts';
import type { Mail } from '../src/site/mail.ts';
import { openMailQueue } from '../src/site/mail-queue.ts';
import { startEditor } from '../src/site/server.ts';
import { backupFailedMail } from '../src/site/site-mail.ts';
import { Store } from '../src/site/store.ts';

const dir = await mkdtemp(join(tmpdir(), 'uhlaka-sealed-'));
afterAll(() => rm(dir, { recursive: true, force: true }));
const PASS = 'correct horse battery staple';

const all = async (input: AsyncIterable<Uint8Array>): Promise<Uint8Array> => {
  const parts: Uint8Array[] = [];
  for await (const part of input) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
};
async function* given(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield part;
}

describe('sealed with a passphrase (ADR 0117 d2)', () => {
  test('opened again only with it, whatever the size and however it is read', async () => {
    for (const size of [0, 10, FRAME, FRAME + 1, 2 * FRAME + 5]) {
      const bytes = new Uint8Array(size).map((_, i) => i % 251);
      const sealed = await all(seal(given(bytes.slice(0, 7), bytes.slice(7)), PASS));
      expect(isSealed(sealed)).toBe(true);
      // Read in odd pieces, as a stream gives them.
      const pieces = Array.from({ length: Math.ceil(sealed.length / 1000) }, (_, i) => sealed.slice(i * 1000, (i + 1) * 1000));
      expect(await all(unseal(given(...pieces), PASS))).toEqual(bytes);
    }
  });

  test('a wrong passphrase, none, a changed byte or a file cut short are refused', async () => {
    const bytes = new Uint8Array(FRAME + 100).fill(7);
    const sealed = await all(seal(given(bytes), PASS));
    await expect(all(unseal(given(sealed), 'not the passphrase'))).rejects.toThrow('the passphrase is wrong');
    await expect(all(unseal(given(sealed), ''))).rejects.toThrow('give its passphrase');
    const changed = sealed.slice();
    changed[changed.length - 20] = (changed[changed.length - 20] as number) ^ 1;
    await expect(all(unseal(given(changed), PASS))).rejects.toThrow(SealedBackup);
    // Its last frame taken away: what is left still opens, but is not whole.
    await expect(all(unseal(given(sealed.slice(0, 32 + 4 + FRAME + 16)), PASS))).rejects.toThrow('cut short');
    await expect(all(unseal(given(new TextEncoder().encode('{"format":"uhlaka.backup/1"}')), PASS))).rejects.toThrow('not an encrypted');
  });

  test('the passphrase is kept only when long enough, and never shown', () => {
    expect(normalizeBackupSettings({ passphrase: 'short' }).passphrase).toBe('');
    expect(normalizeBackupSettings({ passphrase: PASS }).passphrase).toBe(PASS);
    expect(shownSettings(normalizeBackupSettings({ passphrase: PASS })).passphrase).toBe(HIDDEN);
    expect(shownSettings(normalizeBackupSettings({})).passphrase).toBe('');
  });
});

describe('a site\'s copies elsewhere, sealed', () => {
  test('the folder holds a sealed copy, the server a plain one; the sealed one is put back with its passphrase', async () => {
    const store = await Store.open(join(dir, 'site.db'));
    await store.setSite({ name: 'Atelier', language: 'en' });
    const here = join(dir, 'here');
    const there = join(dir, 'there');
    mkdirSync(there, { recursive: true });
    const kept = backups(store, { dir: here, log: () => {} });
    await store.setBackupSettings({ folder: there, passphrase: PASS });
    const done = await kept.make('site', new Date('2026-12-07T03:00:00Z'));
    expect(done).toMatchObject({ ok: true, copied: 'yes' });
    // Nothing of the sealing is left beside the backups.
    expect(readdirSync(here)).toEqual([done.name]);
    const copy = readFileSync(join(there, done.name));
    expect(isSealed(copy)).toBe(true);
    expect(gunzipSync(readFileSync(join(here, done.name))).toString()).toContain('"format":"uhlaka.backup/1"');

    // Brought back from elsewhere: opened with the passphrase given, or the one saved.
    await store.setSite({ name: 'Changed', language: 'en' });
    await store.setBackupSettings({ folder: there, passphrase: '' });
    await expect(kept.keep(new Uint8Array(copy))).rejects.toThrow('give its passphrase');
    await expect(kept.keep(new Uint8Array(copy), new Date(), 'wrong but long enough')).rejects.toThrow('passphrase is wrong');
    expect(listBackups(here).map((f) => f.name)).toEqual([done.name]);
    const name = await kept.keep(new Uint8Array(copy), new Date('2026-12-07T04:00:00Z'), PASS);
    await kept.restore(name);
    expect((await store.site()).name).toBe('Atelier');
    await store.close();
  });
});

describe('a copy that cannot be sealed', () => {
  test('is never sent plain: the copy elsewhere is said to have failed, and the backup here is kept', async () => {
    const store = await Store.open(join(dir, 'unsealable.db'));
    await store.setSite({ name: 'Atelier', language: 'en' });
    const here = join(dir, 'unsealable-here');
    const there = join(dir, 'unsealable-there');
    mkdirSync(there, { recursive: true });
    const now = new Date('2026-12-07T05:00:00Z');
    // Something already stands where the sealed file is written, so sealing fails.
    mkdirSync(join(here, `${backupName('site', now)}.sealed`), { recursive: true });
    const kept = backups(store, { dir: here, log: () => {} });
    await store.setBackupSettings({ folder: there, passphrase: PASS });
    const done = await kept.make('site', now);
    expect(done).toMatchObject({ ok: true, name: backupName('site', now), copied: 'failed', sent: 'none' });
    expect(done.copyError).toStartWith('it could not be encrypted: ');
    expect(readdirSync(there)).toEqual([]);
    expect(existsSync(join(here, done.name))).toBe(true);
    await store.close();
  });
});

describe('a failed backup told to the owner (ADR 0117 d3)', () => {
  test('only one the clock made, when something failed', async () => {
    const store = await Store.open(join(dir, 'failed.db'));
    await store.setSite({ name: 'Atelier', language: 'en' });
    const told: LastBackup[] = [];
    const kept = backups(store, { dir: join(dir, 'failed'), log: () => {}, failed: async (done) => void told.push(done) });
    await kept.make('site', new Date('2026-12-07T03:00:00Z'));
    expect(told).toEqual([]);
    await store.setBackupSettings({ folder: '/proc/not-a-place-to-write' });
    await kept.make('manual', new Date('2026-12-07T03:30:00Z'));
    expect(told).toEqual([]);
    const failed = await kept.make('site', new Date('2026-12-07T04:00:00Z'));
    expect(failed.copied).toBe('failed');
    expect(told).toEqual([failed]);
    await store.close();
  });

  test('the editor queues it for each active owner, with what failed and the link to Backups', async () => {
    const store = await Store.open(join(dir, 'told.db'));
    await store.setSite({ name: 'Atelier', language: 'en' });
    await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'owner', password: 'a long enough password 1' });
    await store.addUser({ email: 'ion@example.com', name: 'Ion', role: 'editor', password: 'a long enough password 2' });
    await store.setBackupSettings({ on: true, folder: '/proc/not-a-place-to-write' });
    const sent: Mail[] = [];
    const mailer = async (mail: Mail) => void sent.push(mail);
    const server = await startEditor(store, { listen: false, public: 'https://example.com', backups: join(dir, 'told'), mailer, from: 'site@example.com', log: () => {} });
    try {
      await server.tick();
      await server.settle();
      await (await openMailQueue(store, { mailer, from: 'site@example.com' }, () => {})).send(new Date(Date.now() + 60_000));
      const told = sent.filter((mail) => mail.subject === 'A backup of Atelier failed');
      expect(told.map((mail) => mail.to)).toEqual(['ana@example.com']);
      expect(told[0]!.text).toContain('/proc/not-a-place-to-write: ');
      expect(told[0]!.text).toContain('https://example.com/admin/#at=backups');
      expect(told[0]!.text).toContain('Hello Ana,');
    } finally {
      server.stop();
      await store.close();
    }
  });

  test('the message says what failed and where to look, in the admin\'s language', () => {
    const values = { name: 'Ana', site: 'Atelier', when: '2026-12-07 03:00', what: '- S3: Access Denied', link: 'https://example.com/admin/#at=backups' };
    const english = backupFailedMail('en', values);
    expect(english.subject).toBe('A backup of Atelier failed');
    expect(english.text).toContain('- S3: Access Denied');
    expect(english.text).toContain(values.link);
    expect(backupFailedMail('ro', values).subject).toContain('Atelier');
  });
});

describe('uhlaka restore, with an encrypted copy (ADR 0117 d2)', () => {
  test('opened with UHLAKA_BACKUP_PASSPHRASE or the passphrase the site saved; a wrong one puts nothing back', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const before = process.env.UHLAKA_BACKUP_PASSPHRASE;
    try {
      const db = join(dir, 'cli', 'site.db');
      mkdirSync(join(dir, 'cli'), { recursive: true });
      await main(['init', db]);
      const elsewhere = join(dir, 'cli-elsewhere');
      await main(['backup', db, elsewhere]);
      const plain = join(elsewhere, readdirSync(elsewhere)[0] as string);
      const sealed = `${plain}.sealed`;
      await writeAll(sealed, seal(fileBytes(plain), PASS));
      const named = async (name: string) => {
        const store = await Store.open(db);
        await store.setSite({ ...(await store.site()), name });
        await store.close();
      };
      const name = async () => {
        const store = await Store.open(db);
        const site = await store.site();
        await store.close();
        return site.name;
      };
      const kept = () => (existsSync(join(dir, 'cli', 'backups')) ? readdirSync(join(dir, 'cli', 'backups')).length : 0);

      await named('Changed');
      process.env.UHLAKA_BACKUP_PASSPHRASE = 'not the passphrase';
      const count = kept();
      await expect(main(['restore', db, sealed])).rejects.toThrow();
      expect(await name()).toBe('Changed');
      // Nothing half-opened is left among the backups.
      expect(kept()).toBe(count);

      process.env.UHLAKA_BACKUP_PASSPHRASE = PASS;
      await main(['restore', db, sealed]);
      expect(await name()).not.toBe('Changed');

      // Without the variable, the passphrase this site saved.
      delete process.env.UHLAKA_BACKUP_PASSPHRASE;
      await named('Changed again');
      const store = await Store.open(db);
      await store.setBackupSettings({ ...normalizeBackupSettings(await store.backupSettings()), passphrase: PASS });
      await store.close();
      await main(['restore', db, sealed]);
      expect(await name()).not.toBe('Changed again');
    } finally {
      if (before === undefined) delete process.env.UHLAKA_BACKUP_PASSPHRASE;
      else process.env.UHLAKA_BACKUP_PASSPHRASE = before;
      log.mockRestore();
    }
  });
});

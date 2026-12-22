/**
 * The site's own files, closed to every other user of the computer when
 * extensions' code runs under users of its own (ADR 0076 d7).
 *
 * That boundary holds only if what the program keeps cannot be read by those
 * users: the database, the library's files (and the files sold), the backups,
 * the cache that holds the shared state. Docker closes `/site` (0700), and a
 * server's units make the site's folder inaccessible to the runner; a program
 * started as root anywhere else would make them with the usual umask (0644,
 * 0755), readable by everyone. So, where the program may start a process as
 * another user, it takes from every other user what they could read or write
 * here, and makes what it writes from then on the same way. Its own group
 * keeps what it had: an extension's process has no group.
 */
import { chmodSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { authKeyFile } from './auth-key.ts';
import { backupsFolder } from './backup.ts';
import { maySwitchUser } from './confine.ts';
import { mediaFolder } from './media-files.ts';
import { databaseKind } from './store.ts';

/** What no other user keeps of a file or folder of the site: read, write, enter. */
const OTHERS = 0o007;

/** The files and folders a site keeps on this computer, from its address. */
export function siteFiles(address: string): string[] {
  const out = [backupsFolder(address), mediaFolder(address), dirname(authKeyFile(address))];
  if (databaseKind(address) === 'sqlite' && address !== ':memory:') {
    const file = resolve(address.replace(/^sqlite:\/\//i, ''));
    // SQLite makes its journal files with the database's own mode.
    out.push(file, `${file}-wal`, `${file}-shm`, `${file}-journal`, join(dirname(file), '.uhlaka-cache'));
  }
  return out;
}

/**
 * Closes the site's files to every other user, when extensions run as users
 * of their own here (root, or CAP_SETUID and CAP_SETGID, on Linux, unless a
 * server's runners keep them apart). The folder that holds an SQLite site is
 * left as it is (the owner's own), but its key's folder for a site that is a
 * file is that folder too, and only the files of the site in it are closed.
 * Answers the paths it closed.
 */
export function closeSiteFiles(address: string, options: { platform?: string; may?: () => boolean; env?: Record<string, string | undefined> } = {}): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (platform !== 'linux' || env.UHLAKA_EXTENSION_RUNNER || !(options.may ?? maySwitchUser)()) return [];
  // What the program writes from now on: a backup, a file of the library, a new database.
  process.umask(process.umask() | OTHERS);
  const sqliteFolder = databaseKind(address) === 'sqlite' ? dirname(resolve(address.replace(/^sqlite:\/\//i, ''))) : '';
  const closed: string[] = [];
  for (const path of new Set(siteFiles(address))) {
    if (path === sqliteFolder || !existsSync(path)) continue;
    try {
      const mode = statSync(path).mode & 0o7777;
      if (mode & OTHERS) chmodSync(path, mode & ~OTHERS);
      closed.push(path);
    } catch {
      // Not the program's to change (another user's file): the check of what extensions may run says so elsewhere.
    }
  }
  return closed;
}

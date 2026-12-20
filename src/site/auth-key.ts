/**
 * Where the site's key for signing in is kept (ADR 0106, amended 2026-12-20):
 * outside the database it protects. The key seals the two-factor secrets and
 * keys the backup codes' HMAC; kept in the same database as they are, a copy
 * of the database would open them all.
 *
 * - On a server, a file the program makes itself the first time it is needed,
 *   beside a site that is a file (`site.db` → `site-auth.key`), or under
 *   `auth/` in the folder the program runs in for a database on a server.
 *   Nothing is asked of whoever installs it.
 * - `UHLAKA_AUTH_KEY` takes its place for those who keep their secrets apart
 *   (a password manager, a secrets store, a Cloudflare secret): at least 32
 *   random bytes in base64 (`openssl rand -base64 32`). A file already there
 *   is then a key that sealed before, and what it sealed is moved to the
 *   variable's key.
 *
 * The key is never in a backup, as the two-factor tables are not (ADR 0105 d5).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The bytes of a key: 32 random ones. */
export const AUTH_KEY_BYTES = 32;

/** Where the key outside the database is, and the keys that sealed before it. */
export interface AuthKeyPlace {
  /** The key: given, read from its file, or made now and written there. */
  key(): Promise<Buffer>;
  /** Keys kept outside the database that sealed before this one: the file's, once the variable takes its place. */
  earlier(): Promise<Buffer[]>;
  /** Where it is, in words, for the log: a path, or the variable's name. Never the key. */
  where: string;
}

const KEY_TEXT = /^[A-Za-z0-9+/_-]{43,}={0,2}$/;

/** A key written as text (base64 or base64url), or an error that says how to make one. */
export function readKey(text: string, from: string): Buffer {
  const clean = text.trim();
  const bytes = KEY_TEXT.test(clean) ? Buffer.from(clean, 'base64') : Buffer.alloc(0);
  if (bytes.length < AUTH_KEY_BYTES) throw new Error(`${from} is not a key for signing in: it must be at least ${AUTH_KEY_BYTES} random bytes in base64 (openssl rand -base64 32)`);
  return bytes;
}

/**
 * The file the key is kept in for a site (ADR 0106, amended 2026-12-20):
 * beside a site that is a file, named after it (`site.db` → `site-auth.key`);
 * for a database on a server, named after the database under `auth` in the
 * folder the program runs in (`auth/postgres-uhlaka.key`), as the library's
 * folder is (ADR 0100 d1). Two sites never share one.
 */
export function authKeyFile(site: string): string {
  const server = /^(postgres(?:ql)?|mysql|mariadb):\/\/[^/]*\/([^?#]*)/i.exec(site);
  if (server) {
    const kind = (server[1] as string).toLowerCase().startsWith('postgres') ? 'postgres' : 'mysql';
    const name = decodeURIComponent(server[2] as string).replace(/[^a-zA-Z0-9_-]/g, '') || 'site';
    return resolve('auth', `${kind}-${name}.key`);
  }
  if (/^(postgres(ql)?|mysql|mariadb):/i.test(site)) return resolve('auth', 'site.key');
  return `${resolve(site.replace(/^sqlite:\/\//i, '')).replace(/\.[^./\\]+$/, '')}-auth.key`;
}

/** The key in a file, or null when there is no file. A file that holds no key is an error, never written over. */
function fileKey(path: string): Buffer | null {
  if (!existsSync(path)) return null;
  return readKey(readFileSync(path, 'utf8'), path);
}

/**
 * A new key written to its file, readable only by the program's own user. Of
 * two processes that make it at once, the first one linked into place is
 * kept, and the other reads it: the file is never seen half written.
 */
function makeFileKey(path: string): Buffer {
  mkdirSync(dirname(path), { recursive: true });
  const made = randomBytes(AUTH_KEY_BYTES);
  const draft = join(dirname(path), `.${randomBytes(6).toString('hex')}.key-draft`);
  writeFileSync(draft, `${made.toString('base64url')}\n`, { mode: 0o600 });
  try {
    linkSync(draft, path);
    return made;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return fileKey(path) as Buffer;
  } finally {
    rmSync(draft, { force: true });
  }
}

/** The key kept in a file, made there the first time it is asked for. */
export function filePlace(path: string): AuthKeyPlace {
  let kept: Buffer | null = null;
  return {
    where: path,
    key: async () => (kept ??= fileKey(path) ?? makeFileKey(path)),
    earlier: async () => [],
  };
}

/** The key given in a variable; a file of the site's that is there is a key that sealed before. Read at once, so a wrong one stops the start. */
export function givenPlace(text: string, name: string, file = ''): AuthKeyPlace {
  const key = readKey(text, name);
  return {
    where: name,
    key: async () => key,
    earlier: async () => {
      const before = file ? fileKey(file) : null;
      return before && !before.equals(key) ? [before] : [];
    },
  };
}

/** A key held only while the program runs: for a site in memory, which is gone with it. */
export function memoryPlace(): AuthKeyPlace {
  const key = randomBytes(AUTH_KEY_BYTES);
  return { where: 'memory', key: async () => key, earlier: async () => [] };
}

/**
 * Where a site opened on this computer keeps its key: `UHLAKA_AUTH_KEY` when
 * it is set, or else its file; in memory for a site in memory.
 */
export function placeFor(site: string, given = process.env.UHLAKA_AUTH_KEY ?? ''): AuthKeyPlace {
  if (given.trim()) return givenPlace(given, 'UHLAKA_AUTH_KEY', site === ':memory:' ? '' : authKeyFile(site));
  return site === ':memory:' ? memoryPlace() : filePlace(authKeyFile(site));
}

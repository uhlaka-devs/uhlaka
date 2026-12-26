/**
 * Backups (ADR 0051): the whole site in one file, made on a schedule by the
 * editor's clock or at once, kept on the server, sent to an S3 storage when
 * one is given, and put back after a backup of what is there now.
 *
 * The file is gzip; inside, one line saying what it is, then one line per row
 * of each table, the same for the three databases (ADR 0013), so a backup
 * made on SQLite goes back into Postgres or MySQL.
 */
import { once } from 'node:events';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, createGzip } from 'node:zlib';
import { fromOldName } from '../core/index.ts';
import { IMPORT_MAX_BYTES } from '../import/run.ts';
import { cleanMoveFrom, fetchBackup, type Fetch as MoveFetch, type MoveFrom } from './move.ts';
import { databaseKind, type Store } from './store.ts';
import { VERSION } from './version.ts';
import { NewerDatabase, SCHEMA_VERSION } from './migrations.ts';
import { fileBytes, isSealed, PASSPHRASE_MIN, seal, sealedFile, unseal, writeAll } from './backup-crypt.ts';

export const BACKUP_FORMAT = 'uhlaka.backup/1';
export const BACKUP_SUFFIX = '.uhlaka-backup';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const KEEP_MIN = 1;
export const KEEP_MAX = 90;
/** What a secret is shown as: given back unchanged, it means "keep the one saved". */
export const HIDDEN = '***';

/** An S3 storage, where a copy of each backup is sent (ADR 0051 d4). */
export interface S3Settings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The folder inside the bucket, ending in `/`. */
  prefix: string;
}

export interface BackupSettings {
  on: boolean;
  every: 'day' | 'week';
  /** The hour chosen, in the owner's own time, and that time's distance from UTC in minutes (as `Date.getTimezoneOffset` says it). */
  hour: number;
  offset: number;
  keep: number;
  s3: S3Settings | null;
  /**
   * A folder a copy of each backup is written to (ADR 0086 d8), such as one a
   * sync app keeps elsewhere (Dropbox, OneDrive, iCloud Drive, Google Drive):
   * the whole path, or empty for none.
   */
  folder: string;
  /**
   * The passphrase the copies sent elsewhere are encrypted with (ADR 0117
   * d2), at least {@link PASSPHRASE_MIN} characters; empty, they go as they are.
   * The backups kept on this server are not: they sit beside the database.
   */
  passphrase: string;
}

/** How the last backup went (ADR 0051 d6). */
export interface LastBackup {
  at: string;
  ok: boolean;
  name: string;
  size: number;
  error: string;
  /** Whether the copy reached the S3 storage: `none` when there is none. */
  sent: 'yes' | 'failed' | 'none';
  sendError: string;
  /** Whether the copy was written in the folder (ADR 0086 d8): `none` when there is none. Missing on a backup made before. */
  copied?: 'yes' | 'failed' | 'none';
  copyError?: string;
}

export interface BackupFile {
  name: string;
  size: number;
  at: string;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = { on: true, every: 'day', hour: 3, offset: 0, keep: 7, s3: null, folder: '', passphrase: '' };

const text = (value: unknown, max = 500): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const whole = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && typeof value !== 'boolean' && value !== null && value !== '' ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Settings as they are kept: anything missing or wrong is the default. */
export function normalizeBackupSettings(input: unknown): BackupSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_BACKUP_SETTINGS;
  const s3raw = (raw.s3 && typeof raw.s3 === 'object' ? raw.s3 : null) as Record<string, unknown> | null;
  let s3: S3Settings | null = null;
  if (s3raw && text(s3raw.bucket)) {
    const prefix = text(s3raw.prefix, 200).replace(/\.\.+/g, '').replace(/\/+/g, '/').replace(/^\//, '');
    s3 = {
      endpoint: text(s3raw.endpoint).replace(/\/+$/, ''),
      bucket: text(s3raw.bucket, 63),
      region: text(s3raw.region, 40) || 'auto',
      accessKeyId: text(s3raw.accessKeyId, 200),
      secretAccessKey: text(s3raw.secretAccessKey, 200),
      prefix: prefix === '' ? 'uhlaka/' : prefix.endsWith('/') ? prefix : `${prefix}/`,
    };
  }
  return {
    on: raw.on === undefined ? d.on : raw.on === true,
    every: raw.every === 'week' ? 'week' : 'day',
    hour: whole(raw.hour, 0, 23, d.hour),
    offset: whole(raw.offset, -14 * 60, 14 * 60, d.offset),
    keep: whole(raw.keep, KEEP_MIN, KEEP_MAX, d.keep),
    s3,
    folder: cleanFolder(raw.folder),
    passphrase: typeof raw.passphrase === 'string' && (raw.passphrase === HIDDEN || raw.passphrase.length >= PASSPHRASE_MIN) ? raw.passphrase.slice(0, 200) : '',
  };
}

/** A folder for the copy: a whole path, or nothing; one given from where the program runs is not a place a person chose. */
export function cleanFolder(value: unknown): string {
  const given = text(value, 1000);
  return given && isAbsolute(given) ? resolve(given) : '';
}

/** Whether a copy of the backups is kept off this computer's own folder (ADR 0086 d8): an S3 storage, or a folder chosen. */
export const keptElsewhere = (settings: BackupSettings): boolean => settings.s3 !== null || settings.folder !== '';

/** A folder that takes copies: one written there, read and deleted at once. */
export function folderRemote(folder: string): Remote {
  return {
    put: async (name, path) => {
      mkdirSync(folder, { recursive: true });
      // Written whole under another name first, so a sync app never takes half a file.
      copyFileSync(path, join(folder, `${name}.part`));
      renameSync(join(folder, `${name}.part`), join(folder, name));
    },
    names: async () => listBackups(folder).map((f) => f.name),
    remove: async (name) => {
      if (isBackupName(name)) rmSync(join(folder, name), { force: true });
    },
    test: async () => {
      mkdirSync(folder, { recursive: true });
      const path = join(folder, 'uhlaka-test.txt');
      writeFileSync(path, 'uhlaka checks that it may write here; this file is deleted at once.');
      rmSync(path, { force: true });
    },
  };
}

/** The settings as the admin is shown them: the secret left out. */
export const shownSettings = (settings: BackupSettings): BackupSettings => {
  const shown = { ...settings, passphrase: settings.passphrase ? HIDDEN : '' };
  return shown.s3 ? { ...shown, s3: { ...shown.s3, secretAccessKey: shown.s3.secretAccessKey ? HIDDEN : '' } } : shown;
};

/** Where backups are kept (ADR 0051 d3): UHLAKA_BACKUPS, or `backups` beside a site that is a file, or in the folder the program runs in. */
export function backupsFolder(site: string, given = process.env.UHLAKA_BACKUPS ?? ''): string {
  if (given) return resolve(given);
  if (databaseKind(site) === 'sqlite') return join(dirname(resolve(site.replace(/^sqlite:\/\//i, ''))), 'backups');
  return resolve('backups');
}

/** The most recent time a scheduled backup was meant for, at or before now. */
function slotBefore(settings: BackupSettings, now: Date): number {
  const minute = (((settings.hour * 60 + settings.offset) % 1440) + 1440) % 1440;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + minute * 60_000;
  return today > now.getTime() ? today - DAY : today;
}

/**
 * Whether a backup is due (ADR 0051 d2): none was ever made; or the last one
 * is older than the last time one was meant for, and a day (or a week) has
 * nearly passed since it. A failed one is tried again after an hour.
 */
export function isDue(settings: BackupSettings, last: LastBackup | null, now: Date): boolean {
  if (!settings.on) return false;
  if (!last) return true;
  const at = Date.parse(last.at);
  if (!Number.isFinite(at)) return true;
  const since = now.getTime() - at;
  if (!last.ok) return since >= HOUR;
  return at < slotBefore(settings, now) && since >= (settings.every === 'week' ? 7 * DAY : DAY) - HOUR;
}

/** A backup's name: what it is, and when it was made, in UTC. */
export const backupName = (kind: string, now: Date): string => `${kind}-${now.toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '')}${BACKUP_SUFFIX}`;

/** A name the admin may ask for: a backup's, in the folder, never a path. One made before the rename (ADR 0066) ends in .thecms-backup. */
export const isBackupName = (name: string): boolean => /^[a-z][a-z0-9-]{0,80}\.(uhlaka|thecms)-backup$/.test(name);

const asLine = (table: string, row: Record<string, unknown>): string =>
  `${JSON.stringify({ t: table, r: Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? { $b64: Buffer.from(v).toString('base64') } : v])) })}\n`;

/** Writes the whole site into a new file in the folder. The file appears only once it is whole. */
export async function writeBackup(store: Store, dir: string, kind: string, now: Date): Promise<BackupFile> {
  mkdirSync(dir, { recursive: true });
  // Two made within the same second are both kept.
  let name = backupName(kind, now);
  for (let n = 2; existsSync(join(dir, name)); n++) name = backupName(kind, now).replace(BACKUP_SUFFIX, `-${n}${BACKUP_SUFFIX}`);
  const path = join(dir, name);
  const part = `${path}.part`;
  const out = createWriteStream(part);
  await once(out, 'open');
  const gzip = createGzip();
  gzip.pipe(out);
  const write = async (line: string): Promise<void> => {
    if (!gzip.write(line)) await once(gzip, 'drain');
  };
  try {
    // The schema version its rows are in (ADR 0098 d5): put back into a newer program, they are brought forward.
    await write(`${JSON.stringify({ format: BACKUP_FORMAT, version: VERSION, at: now.toISOString(), database: store.kind, schema: await store.schemaVersion() })}\n`);
    for await (const { table, row } of store.backupRows()) await write(asLine(table, row));
    gzip.end();
    await once(out, 'close');
  } catch (error) {
    gzip.unpipe(out);
    gzip.destroy();
    await new Promise((done) => out.close(done));
    rmSync(part, { force: true });
    throw error;
  }
  renameSync(part, path);
  return { name, size: statSync(path).size, at: now.toISOString() };
}

/** What a backup file says of itself in its first line. */
export interface BackupHeader {
  format: string;
  version: string;
  at: string;
  database: string;
  /** The schema version of its rows (ADR 0098 d5); 1 in a backup made before there were versions. */
  schema: number;
}

/** What a backup file says it is; an error when it is not one. */
export async function backupHeader(path: string): Promise<BackupHeader> {
  let head: BackupHeader | null = null;
  for await (const _ of readBackup(path, (h) => (head = h))) break;
  return head as unknown as BackupHeader;
}

/** The rows of a backup file, as the store takes them back. Anything that is not a backup stops it. */
export async function* readBackup(path: string, onHeader?: (header: BackupHeader) => void): AsyncGenerator<{ table: string; row: Record<string, unknown> }> {
  const input = createReadStream(path);
  const gunzip = createGunzip();
  const lines = createInterface({ input: input.pipe(gunzip), crlfDelay: Infinity });
  // A file that is not gzip fails in the stream, not in a line: it is said as what it means.
  let started = false;
  const said = (error: unknown): Error =>
    (error as { code?: unknown }).code?.toString().startsWith('Z_') ? new Error(started ? 'the backup is damaged' : 'this file is not a Uhlaka backup') : (error as Error);
  const failed = new Promise<never>((_, reject) => {
    gunzip.on('error', (error) => reject(said(error)));
    input.on('error', (error) => reject(error));
  });
  failed.catch(() => {});
  const iterator = lines[Symbol.asyncIterator]();
  const next = () =>
    Promise.race([iterator.next(), failed]).catch((error: unknown) => {
      throw said(error);
    });
  try {
    const first = await next();
    let head: Record<string, unknown> = {};
    try {
      head = first.done ? {} : (JSON.parse(first.value) as Record<string, unknown>);
    } catch {
      // Said below.
    }
    if (fromOldName(head.format) !== BACKUP_FORMAT) throw new Error('this file is not a Uhlaka backup');
    started = true;
    const schema = Number(head.schema);
    onHeader?.({ format: String(head.format), version: String(head.version ?? ''), at: String(head.at ?? ''), database: String(head.database ?? ''), schema: Number.isInteger(schema) && schema >= 1 ? schema : 1 });
    for (let line = await next(); !line.done; line = await next()) {
      if (!line.value) continue;
      let parsed: { t?: unknown; r?: unknown } = {};
      try {
        parsed = JSON.parse(line.value) as { t?: unknown; r?: unknown };
      } catch {
        // Said below.
      }
      if (typeof parsed.t !== 'string' || !parsed.r || typeof parsed.r !== 'object') throw new Error('the backup is damaged');
      const row = Object.fromEntries(
        Object.entries(parsed.r as Record<string, unknown>).map(([k, v]) => [
          k,
          v && typeof v === 'object' && typeof (v as { $b64?: unknown }).$b64 === 'string' ? new Uint8Array(Buffer.from((v as { $b64: string }).$b64, 'base64')) : v,
        ]),
      );
      yield { table: parsed.t, row };
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

/** The backups in the folder, newest first. */
export function listBackups(dir: string): BackupFile[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter(isBackupName)
    .map((name) => {
      const stat = statSync(join(dir, name));
      return { name, size: stat.size, at: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
}

/**
 * What a person made or brought on purpose (ADR 0051, amended 2026-11-24): a
 * backup made by hand, with "Back up now" or `uhlaka backup`, and one uploaded.
 * So are those made before an update changed the site's shape, and before a
 * rollback put an older one back (ADR 0098 d6, d7): they are how one goes back.
 * The number kept never deletes these; their owner does, from the admin.
 */
export const keptByHand = (name: string): boolean => name.startsWith('manual-') || name.startsWith('uploaded-') || name.startsWith('before-update-') || name.startsWith('before-rollback-') || name.startsWith('before-ready-site-');

/** Deletes what is past the number kept, oldest first, of the backups the site made itself; never the one named in `spare`, nor one made by hand. */
export function pruneBackups(dir: string, keep: number, spare = ''): string[] {
  const gone = listBackups(dir)
    .filter((f) => f.name !== spare && !keptByHand(f.name))
    .slice(Math.max(0, keep - (spare ? 1 : 0)));
  for (const f of gone) rmSync(join(dir, f.name), { force: true });
  return gone.map((f) => f.name);
}

/**
 * Where a site's backups are kept (ADR 0051 d3): a folder on the server, or,
 * on Cloudflare, the site's R2 bucket under `backups/` (ADR 0116 d8). The
 * same file, so a backup made on one opens on the other.
 */
export interface BackupShelf {
  /** Said to the owner: the folder, or `R2`. */
  readonly where: string;
  /** The backups kept, newest first. */
  list(): Promise<BackupFile[]>;
  has(name: string): Promise<boolean>;
  /** Writes the whole site as a new backup called `name`; it is there only once it is whole. */
  write(name: string, lines: AsyncIterable<string>): Promise<BackupFile>;
  /** Keeps bytes brought from elsewhere under `name`. */
  keep(name: string, bytes: Uint8Array | Response): Promise<void>;
  /** The file's bytes, gzip, or null. */
  read(name: string): Promise<ReadableStream<Uint8Array> | null>;
  remove(name: string): Promise<void>;
  /** Where the file is on this computer, for copies sent elsewhere; null where there is no file system. */
  path(name: string): string | null;
}

/** A folder on this computer: what a server keeps its backups in. */
export function diskShelf(dir: string): BackupShelf {
  return {
    where: dir,
    list: async () => listBackups(dir),
    has: async (name) => isBackupName(name) && existsSync(join(dir, name)),
    write: async (name, lines) => {
      mkdirSync(dir, { recursive: true });
      const path = join(dir, name);
      const part = `${path}.part`;
      const out = createWriteStream(part);
      await once(out, 'open');
      const gzip = createGzip();
      gzip.pipe(out);
      try {
        for await (const line of lines) if (!gzip.write(line)) await once(gzip, 'drain');
        gzip.end();
        await once(out, 'close');
      } catch (error) {
        gzip.unpipe(out);
        gzip.destroy();
        await new Promise((done) => out.close(done));
        rmSync(part, { force: true });
        throw error;
      }
      renameSync(part, path);
      return { name, size: statSync(path).size, at: new Date().toISOString() };
    },
    keep: async (name, bytes) => {
      mkdirSync(dir, { recursive: true });
      const path = join(dir, name);
      if (bytes instanceof Response) await Bun.write(`${path}.part`, bytes);
      else await Bun.write(`${path}.part`, new Uint8Array(bytes));
      renameSync(`${path}.part`, path);
    },
    read: async (name) => (isBackupName(name) && existsSync(join(dir, name)) ? Bun.file(join(dir, name)).stream() : null),
    remove: async (name) => {
      if (isBackupName(name)) rmSync(join(dir, name), { force: true });
    },
    path: (name) => join(dir, name),
  };
}

/** What the backups use of an R2 binding, said here so nothing is installed for it. */
export interface R2Backups {
  get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>;
  head(key: string): Promise<unknown | null>;
  put(key: string, value: Uint8Array | ReadableStream<Uint8Array>, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string; size: number; uploaded: Date }[]; truncated: boolean; cursor?: string }>;
  createMultipartUpload(key: string, options?: { httpMetadata?: { contentType?: string } }): Promise<{
    uploadPart(part: number, value: Uint8Array): Promise<{ partNumber: number; etag: string }>;
    complete(parts: { partNumber: number; etag: string }[]): Promise<unknown>;
    abort(): Promise<void>;
  }>;
}

/** The size of each part sent to R2: over its 5 MB least, so any site's backup goes in parts, never whole in memory. */
const PART_BYTES = 8 * 1024 * 1024;

/**
 * The site's R2 bucket on Cloudflare (ADR 0116 d8): each backup at
 * `backups/<name>`, written as gzip in parts as it is made, so a large site
 * is never held whole in the Worker's memory.
 */
export function r2Shelf(bucket: R2Backups): BackupShelf {
  const key = (name: string): string => `backups/${name}`;
  const list = async (): Promise<BackupFile[]> => {
    const found: BackupFile[] = [];
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: 'backups/', cursor, limit: 1000 });
      for (const object of page.objects) {
        const name = object.key.slice('backups/'.length);
        if (isBackupName(name)) found.push({ name, size: object.size, at: new Date(object.uploaded).toISOString() });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return found.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  };
  return {
    where: 'R2',
    list,
    has: async (name) => isBackupName(name) && (await bucket.head(key(name))) !== null,
    write: async (name, lines) => {
      const encoder = new TextEncoder();
      const source = new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            for await (const line of lines) controller.enqueue(encoder.encode(line));
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
      const reader = source.pipeThrough(new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
      const upload = await bucket.createMultipartUpload(key(name), { httpMetadata: { contentType: 'application/gzip' } });
      const parts: { partNumber: number; etag: string }[] = [];
      let held: Uint8Array[] = [];
      let heldBytes = 0;
      let size = 0;
      const send = async (): Promise<void> => {
        const bytes = new Uint8Array(heldBytes);
        let at = 0;
        for (const chunk of held) {
          bytes.set(chunk, at);
          at += chunk.length;
        }
        held = [];
        heldBytes = 0;
        parts.push(await upload.uploadPart(parts.length + 1, bytes));
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          held.push(value);
          heldBytes += value.length;
          size += value.length;
          if (heldBytes >= PART_BYTES) await send();
        }
        if (heldBytes > 0 || parts.length === 0) await send();
        await upload.complete(parts);
      } catch (error) {
        await upload.abort().catch(() => {});
        throw error;
      }
      return { name, size, at: new Date().toISOString() };
    },
    keep: async (name, bytes) => {
      await bucket.put(key(name), bytes instanceof Response ? new Uint8Array(await bytes.arrayBuffer()) : bytes, { httpMetadata: { contentType: 'application/gzip' } });
    },
    read: async (name) => (isBackupName(name) ? ((await bucket.get(key(name)))?.body ?? null) : null),
    remove: async (name) => {
      if (isBackupName(name)) await bucket.delete(key(name));
    },
    path: () => null,
  };
}

/** The lines of a backup of the whole site: what it is, then each row. */
async function* backupLines(store: Store, now: Date): AsyncGenerator<string> {
  // The schema version its rows are in (ADR 0098 d5): put back into a newer program, they are brought forward.
  yield `${JSON.stringify({ format: BACKUP_FORMAT, version: VERSION, at: now.toISOString(), database: store.kind, schema: await store.schemaVersion() })}\n`;
  for await (const { table, row } of store.backupRows()) yield asLine(table, row);
}

/** A new backup's name on a shelf: two made within the same second are both kept. */
async function freeName(shelf: BackupShelf, kind: string, now: Date): Promise<string> {
  let name = backupName(kind, now);
  for (let n = 2; await shelf.has(name); n++) name = backupName(kind, now).replace(BACKUP_SUFFIX, `-${n}${BACKUP_SUFFIX}`);
  return name;
}

/** Writes the whole site as a new backup on a shelf. */
export async function writeBackupTo(store: Store, shelf: BackupShelf, kind: string, now: Date): Promise<BackupFile> {
  const file = await shelf.write(await freeName(shelf, kind, now), backupLines(store, now));
  return { ...file, at: now.toISOString() };
}

/** Deletes what is past the number kept on a shelf, as {@link pruneBackups} does in a folder. */
async function pruneShelf(shelf: BackupShelf, keep: number, spare = ''): Promise<string[]> {
  const gone = (await shelf.list()).filter((f) => f.name !== spare && !keptByHand(f.name)).slice(Math.max(0, keep - (spare ? 1 : 0)));
  for (const f of gone) await shelf.remove(f.name);
  return gone.map((f) => f.name);
}

/** The rows of a backup read from a stream (R2), as {@link readBackup} reads a file. */
export async function* readBackupStream(stream: ReadableStream<Uint8Array>, onHeader?: (header: BackupHeader) => void): AsyncGenerator<{ table: string; row: Record<string, unknown> }> {
  const reader = stream.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let started = false;
  let rest = '';
  const said = (error: unknown): Error => (error instanceof Error && /backup/.test(error.message) ? error : new Error(started ? 'the backup is damaged' : 'this file is not a Uhlaka backup'));
  async function* lines(): AsyncGenerator<string> {
    for (;;) {
      let chunk: { done: boolean; value?: Uint8Array };
      try {
        chunk = await reader.read();
      } catch (error) {
        throw said(error);
      }
      if (chunk.done) break;
      rest += decoder.decode(chunk.value as Uint8Array, { stream: true });
      let at = rest.indexOf('\n');
      while (at >= 0) {
        yield rest.slice(0, at);
        rest = rest.slice(at + 1);
        at = rest.indexOf('\n');
      }
    }
    if (rest) yield rest;
  }
  try {
    for await (const line of lines()) {
      if (!started) {
        let head: Record<string, unknown> = {};
        try {
          head = JSON.parse(line) as Record<string, unknown>;
        } catch {
          // Said below.
        }
        if (fromOldName(head.format) !== BACKUP_FORMAT) throw new Error('this file is not a Uhlaka backup');
        started = true;
        const schema = Number(head.schema);
        onHeader?.({ format: String(head.format), version: String(head.version ?? ''), at: String(head.at ?? ''), database: String(head.database ?? ''), schema: Number.isInteger(schema) && schema >= 1 ? schema : 1 });
        continue;
      }
      if (!line) continue;
      yield parsedLine(line);
    }
    if (!started) throw new Error('this file is not a Uhlaka backup');
  } finally {
    reader.releaseLock();
  }
}

/** One row of a backup, as the store takes it back. */
function parsedLine(line: string): { table: string; row: Record<string, unknown> } {
  let parsed: { t?: unknown; r?: unknown } = {};
  try {
    parsed = JSON.parse(line) as { t?: unknown; r?: unknown };
  } catch {
    // Said below.
  }
  if (typeof parsed.t !== 'string' || !parsed.r || typeof parsed.r !== 'object') throw new Error('the backup is damaged');
  const row = Object.fromEntries(
    Object.entries(parsed.r as Record<string, unknown>).map(([k, v]) => [
      k,
      v && typeof v === 'object' && typeof (v as { $b64?: unknown }).$b64 === 'string' ? new Uint8Array(Buffer.from((v as { $b64: string }).$b64, 'base64')) : v,
    ]),
  );
  return { table: parsed.t, row };
}

/** What a backup on a shelf says of itself in its first line. */
async function shelfHeader(shelf: BackupShelf, name: string): Promise<BackupHeader> {
  const path = shelf.path(name);
  if (path) return backupHeader(path);
  const stream = await shelf.read(name);
  if (!stream) throw new Error('there is no such backup');
  let head: BackupHeader | null = null;
  for await (const _ of readBackupStream(stream, (h) => (head = h))) break;
  if (!head) throw new Error('this file is not a Uhlaka backup');
  return head;
}

/** The rows of a backup on a shelf. */
async function* shelfRows(shelf: BackupShelf, name: string): AsyncGenerator<{ table: string; row: Record<string, unknown> }> {
  const path = shelf.path(name);
  if (path) {
    yield* readBackup(path);
    return;
  }
  const stream = await shelf.read(name);
  if (!stream) throw new Error('there is no such backup');
  yield* readBackupStream(stream);
}

/** Where copies are sent: S3, or what a test gives in its place. */
export interface Remote {
  put(name: string, path: string): Promise<void>;
  /** The backups there, by name. */
  names(): Promise<string[]>;
  remove(name: string): Promise<void>;
  /** Writes and deletes a small file: whether the storage takes what is sent. */
  test(): Promise<void>;
}

export function s3Remote(s3: S3Settings): Remote {
  const client = new Bun.S3Client({
    endpoint: s3.endpoint || undefined,
    bucket: s3.bucket,
    region: s3.region,
    accessKeyId: s3.accessKeyId,
    secretAccessKey: s3.secretAccessKey,
  });
  return {
    put: async (name, path) => {
      await client.write(`${s3.prefix}${name}`, Bun.file(path));
    },
    names: async () => {
      // Page by page: a bucket answers at most 1000 names at once, and the oldest must be seen to be cleaned up.
      const names: string[] = [];
      let continuationToken: string | undefined;
      for (let pages = 0; pages < 100; pages++) {
        const listed = await client.list({ prefix: s3.prefix, maxKeys: 1000, ...(continuationToken ? { continuationToken } : {}) });
        names.push(...(listed.contents ?? []).map((item) => item.key.slice(s3.prefix.length)).filter(isBackupName));
        if (!listed.isTruncated || !listed.nextContinuationToken) break;
        continuationToken = listed.nextContinuationToken;
      }
      return names;
    },
    remove: async (name) => {
      await client.delete(`${s3.prefix}${name}`);
    },
    test: async () => {
      const key = `${s3.prefix}uhlaka-test.txt`;
      await client.write(key, 'uhlaka checks that it may write here; this file is deleted at once.');
      await client.delete(key);
    },
  };
}

const stamp = (name: string): string => name.match(/\d{4}-\d{2}-\d{2}-\d{6}/)?.[0] ?? '';
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What the backups screen is told. */
export interface BackupsShown {
  settings: BackupSettings;
  last: LastBackup | null;
  files: BackupFile[];
  folder: string;
  limit: number;
}

/**
 * The site's backups, for the editor (ADR 0051): the clock asks `tick`, the
 * admin calls `api`, the command line calls `make` and `restore`.
 */
export function backups(
  store: Store,
  options: {
    /** The folder backups are kept in, or another shelf: the site's R2 bucket on Cloudflare (ADR 0116 d8). */
    dir: string | BackupShelf;
    /** Where copies go; S3 unless a test gives its own. */
    remote?: (s3: S3Settings) => Remote;
    /** Takes a backup for this process, where several share one site (ADR 0044 d4). */
    claim?: (key: string, ms: number) => Promise<boolean>;
    log?: (line: string) => void;
    /** How another Uhlaka installation is reached, to bring its site here (ADR 0086 d10); the network unless a test gives its own. */
    moveFetch?: MoveFetch;
    /** Tells the owner of a scheduled backup that failed (ADR 0117 d3). */
    failed?: (done: LastBackup) => Promise<void>;
  },
) {
  const shelf = typeof options.dir === 'string' ? diskShelf(options.dir) : options.dir;
  const dir = shelf.where;
  const remoteFor = options.remote ?? s3Remote;
  const log = options.log ?? ((line: string) => console.log(line));
  let running: Promise<LastBackup> | null = null;

  const settings = async (): Promise<BackupSettings> => normalizeBackupSettings(await store.backupSettings());
  const last = async (): Promise<LastBackup | null> => ((await store.lastBackup()) as LastBackup | null) ?? null;

  /** Makes one now, keeps the number kept here and there, and says how it went. */
  async function make(kind = 'site', now = new Date(), spare = ''): Promise<LastBackup> {
    if (running) return running;
    running = (async (): Promise<LastBackup> => {
      const set = await settings();
      const done: LastBackup = { at: now.toISOString(), ok: false, name: '', size: 0, error: '', sent: 'none', sendError: '', copied: 'none', copyError: '' };
      try {
        const file = await writeBackupTo(store, shelf, kind, now);
        done.ok = true;
        done.name = file.name;
        done.size = file.size;
        await pruneShelf(shelf, set.keep, spare);
      } catch (error) {
        done.error = message(error);
        log(`The backup could not be made: ${done.error}`);
      }
      // A copy elsewhere is sent from a file on this computer: on Cloudflare the backups are in R2 already, with D1's own Time Travel beside them.
      const plain = done.ok ? shelf.path(done.name) : null;
      // Sealed once with the owner's passphrase, the same file for the storage and the folder (ADR 0117 d2).
      let local = plain;
      if (plain && set.passphrase && keptElsewhere(set)) {
        try {
          await writeAll(`${plain}.sealed`, seal(fileBytes(plain), set.passphrase));
          local = `${plain}.sealed`;
        } catch (error) {
          local = null;
          if (set.s3) Object.assign(done, { sent: 'failed', sendError: `it could not be encrypted: ${message(error)}` });
          if (set.folder) Object.assign(done, { copied: 'failed', copyError: `it could not be encrypted: ${message(error)}` });
        }
      }
      if (local && set.s3) {
        try {
          const remote = remoteFor(set.s3);
          await remote.put(done.name, local);
          // The newest the site made are kept, whatever kind each is (a name says when it was made); those made by hand stay.
          const there = (await remote.names()).sort((a, b) => stamp(b).localeCompare(stamp(a)));
          for (const name of there.filter((n) => !keptByHand(n)).slice(set.keep)) await remote.remove(name);
          done.sent = 'yes';
        } catch (error) {
          done.sent = 'failed';
          done.sendError = message(error);
          log(`The backup was made but not sent to S3: ${done.sendError}`);
        }
      }
      if (local && set.folder) {
        try {
          const there = folderRemote(set.folder);
          await there.put(done.name, local);
          // The folder keeps as many as the server does, those made by hand aside.
          for (const name of (await there.names()).filter((n) => !keptByHand(n)).slice(set.keep)) await there.remove(name);
          done.copied = 'yes';
        } catch (error) {
          done.copied = 'failed';
          done.copyError = message(error);
          log(`The backup was made but not written in ${set.folder}: ${done.copyError}`);
        }
      }
      if (local && local !== plain) rmSync(local, { force: true });
      await store.setLastBackup(done);
      // A backup the clock made that failed, here or elsewhere, is told to the owner by e-mail (ADR 0117 d3).
      if (kind === 'site' && (!done.ok || done.sent === 'failed' || done.copied === 'failed')) await options.failed?.(done).catch((error: unknown) => log(`The owner could not be told of the failed backup: ${message(error)}`));
      return done;
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  /** The clock's look: one is made when it is due, by one process. */
  async function tick(now = new Date()): Promise<LastBackup | null> {
    if (running || !isDue(await settings(), await last(), now)) return null;
    if (options.claim && !(await options.claim(`backup:${Math.floor(now.getTime() / HOUR)}`, HOUR))) return null;
    return make('site', now);
  }

  /** Puts a backup in the folder back (ADR 0051 d5), after a backup of what is there now. */
  async function restore(name: string, now = new Date()): Promise<number> {
    if (!isBackupName(name) || !(await shelf.has(name))) throw new Error('there is no such backup');
    const { schema } = await shelfHeader(shelf, name);
    if (schema > SCHEMA_VERSION) throw new NewerDatabase(schema, SCHEMA_VERSION, '');
    const before = await make('before-restore', now, name);
    if (!before.ok) throw new Error(`nothing was put back: the backup of what is there now failed (${before.error})`);
    const count = await store.restoreRows(shelfRows(shelf, name), schema);
    log(`Put back ${name} (${count} rows); what was there before is in ${before.name}.`);
    return count;
  }

  /** A backup file's bytes, brought from elsewhere: kept as `uploaded-…` once it reads as a backup. Gives its name. */
  async function keep(bytes: Uint8Array | Response, now = new Date(), passphrase = ''): Promise<string> {
    const uploaded = backupName('uploaded', now);
    const path = shelf.path(uploaded);
    // An encrypted copy is opened with the passphrase given, or the one saved (ADR 0117 d2).
    const key = async (): Promise<string> => passphrase || (await settings()).passphrase;
    if (path) {
      // In a folder: written under another name, kept only once it reads as a backup.
      mkdirSync(dirname(path), { recursive: true });
      if (bytes instanceof Response) await Bun.write(`${path}.part`, bytes);
      else await Bun.write(`${path}.part`, new Uint8Array(bytes));
      try {
        if (await sealedFile(`${path}.part`)) {
          await writeAll(`${path}.open`, unseal(fileBytes(`${path}.part`), await key()));
          renameSync(`${path}.open`, `${path}.part`);
        }
        await backupHeader(`${path}.part`);
      } catch (error) {
        rmSync(`${path}.part`, { force: true });
        rmSync(`${path}.open.part`, { force: true });
        throw error;
      }
      renameSync(`${path}.part`, path);
      return uploaded;
    }
    if (bytes instanceof Response) bytes = new Uint8Array(await bytes.arrayBuffer());
    if (isSealed(bytes)) {
      const opened: Uint8Array[] = [];
      for await (const chunk of unseal([bytes], await key())) opened.push(chunk);
      bytes = new Uint8Array(Buffer.concat(opened));
    }
    await shelf.keep(uploaded, bytes);
    try {
      await shelfHeader(shelf, uploaded);
    } catch (error) {
      await shelf.remove(uploaded);
      throw error;
    }
    return uploaded;
  }

  /** A backup of another Uhlaka installation, fetched with its owner's sign-in (ADR 0086 d10). Gives its name. */
  const fetchFrom = (from: MoveFrom, now = new Date()): Promise<string> => fetchBackup(from, (file) => keep(file, now), options.moveFetch);

  const shown = async (): Promise<BackupsShown> => ({ settings: shownSettings(await settings()), last: await last(), files: await shelf.list(), folder: dir, limit: IMPORT_MAX_BYTES });
  const json = (data: unknown, status = 200): Response =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

  /** Settings saved from the admin: a secret given back as `***` keeps the one saved. */
  const withSecret = async (input: unknown): Promise<BackupSettings> => {
    const next = normalizeBackupSettings(input);
    const before = await settings();
    if (next.s3 && next.s3.secretAccessKey === HIDDEN) next.s3.secretAccessKey = before.s3?.secretAccessKey ?? '';
    if (next.passphrase === HIDDEN) next.passphrase = before.passphrase;
    return next;
  };

  /** The passphrase sent with an encrypted file, written for a header (`encodeURIComponent`). */
  const givenPassphrase = (request: Request): string => {
    try {
      return decodeURIComponent(request.headers.get('x-uhlaka-passphrase') ?? '');
    } catch {
      return '';
    }
  };

  /** Every call under /api/backups; the owner's only, which the server sees to. */
  async function api(request: Request, url: URL): Promise<Response> {
    const route = `${request.method} ${url.pathname}`;
    const name = url.searchParams.get('name') ?? '';
    switch (route) {
      case 'GET /api/backups':
        return json(await shown());
      case 'PUT /api/backups': {
        const body = (await request.json()) as { settings?: unknown };
        await store.setBackupSettings(await withSecret(body.settings));
        return json(await shown());
      }
      case 'POST /api/backups':
        // "Back up now": made by hand, so kept until the owner deletes it.
        await make('manual');
        return json(await shown());
      case 'POST /api/backups/test': {
        const body = (await request.json()) as { settings?: unknown; what?: unknown };
        const { s3, folder } = await withSecret(body.settings);
        // The folder of ADR 0086 d8, or the S3 storage.
        if (body.what === 'folder' && !folder) return json({ test: { ok: false, error: 'give the whole path of the folder' } });
        if (body.what !== 'folder' && !s3) return json({ test: { ok: false, error: 'give the bucket first' } });
        try {
          await (body.what === 'folder' ? folderRemote(folder) : remoteFor(s3 as S3Settings)).test();
          return json({ test: { ok: true, error: '' } });
        } catch (error) {
          return json({ test: { ok: false, error: message(error) } });
        }
      }
      case 'GET /api/backups/file': {
        const body = isBackupName(name) ? await shelf.read(name) : null;
        if (!body) return json({ error: 'there is no such backup' }, 404);
        return new Response(body, {
          headers: { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' },
        });
      }
      case 'DELETE /api/backups/file':
        if (isBackupName(name)) await shelf.remove(name);
        return json(await shown());
      case 'POST /api/backups/restore':
        return json({ restored: await restore(name), ...(await shown()) });
      case 'POST /api/backups/upload': {
        if (Number(request.headers.get('content-length') ?? 0) > IMPORT_MAX_BYTES) return json({ error: 'the file is too large; put it back with uhlaka restore' }, 413);
        const uploaded = await keep(new Uint8Array(await request.arrayBuffer()), new Date(), givenPassphrase(request));
        return json({ restored: await restore(uploaded), ...(await shown()) });
      }
      case 'POST /api/backups/from': {
        // Another installation's site, brought here by its address and its owner's sign-in (ADR 0086 d10).
        const brought = await fetchFrom(cleanMoveFrom(await request.json().catch(() => ({}))));
        return json({ restored: await restore(brought), ...(await shown()) });
      }
      default:
        return json({ error: 'not found' }, 404);
    }
  }

  return { make, tick, restore, keep, fetchFrom, api, settings, last, dir, shelf };
}

export type Backups = ReturnType<typeof backups>;

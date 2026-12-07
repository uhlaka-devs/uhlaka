/**
 * Encrypted backups (ADR 0117 d2): the copies a site sends off its server (an
 * S3 storage, a folder a sync app keeps) are sealed with a passphrase the
 * owner chose, so whoever reads the storage reads nothing.
 *
 * The file: `UHLAKAE1`, a salt of 16 bytes and a nonce prefix of 8, then
 * frames of at most 1 MiB, each its length (4 bytes), its bytes sealed with
 * AES-256-GCM and the tag (16). A frame's nonce is the prefix and its number;
 * the last frame says it is the last, so a file cut short is refused, as is
 * one changed anywhere. The key is scrypt of the passphrase and the salt.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';

export const SEALED_MAGIC = 'UHLAKAE1';
const MAGIC = new TextEncoder().encode(SEALED_MAGIC);
const SALT = 16;
const PREFIX = 8;
const TAG = 16;
export const FRAME = 1024 * 1024;
const HEAD = MAGIC.length + SALT + PREFIX;
/** scrypt's cost: about a tenth of a second on a small server, once a file. */
const COST = { N: 1 << 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
/** The shortest passphrase taken. */
export const PASSPHRASE_MIN = 12;

/** Whether these first bytes are a sealed backup's. */
export const isSealed = (head: Uint8Array): boolean => head.length >= MAGIC.length && MAGIC.every((byte, i) => head[i] === byte);

const keyOf = (passphrase: string, salt: Uint8Array): Promise<Buffer> =>
  new Promise((done, fail) => scrypt(passphrase.normalize('NFC'), salt, 32, COST, (error, key) => (error ? fail(error) : done(key))));

const nonceOf = (prefix: Uint8Array, n: number): Buffer => {
  const nonce = Buffer.alloc(12);
  nonce.set(prefix, 0);
  nonce.writeUInt32BE(n, 8);
  return nonce;
};

/** Bytes in pieces of exactly `size` (the last one shorter), from pieces of any size. */
async function* piecesOf(input: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<{ piece: Uint8Array; last: boolean }> {
  let held = new Uint8Array(0);
  let ready: Uint8Array | null = null;
  for await (const chunk of input) {
    const joined = new Uint8Array(held.length + chunk.length);
    joined.set(held);
    joined.set(chunk, held.length);
    held = joined;
    while (held.length > size) {
      if (ready) yield { piece: ready, last: false };
      ready = held.slice(0, size);
      held = held.slice(size);
    }
  }
  if (ready && held.length === 0) {
    yield { piece: ready, last: true };
    return;
  }
  if (ready) yield { piece: ready, last: false };
  yield { piece: held, last: true };
}

/** A backup's bytes, sealed with the passphrase. */
export async function* seal(input: AsyncIterable<Uint8Array>, passphrase: string): AsyncGenerator<Uint8Array> {
  const salt = randomBytes(SALT);
  const prefix = randomBytes(PREFIX);
  const key = await keyOf(passphrase, salt);
  const head = new Uint8Array(HEAD);
  head.set(MAGIC);
  head.set(salt, MAGIC.length);
  head.set(prefix, MAGIC.length + SALT);
  yield head;
  let n = 0;
  for await (const { piece, last } of piecesOf(input, FRAME)) {
    const cipher = createCipheriv('aes-256-gcm', key, nonceOf(prefix, n++));
    cipher.setAAD(Uint8Array.of(last ? 1 : 0));
    const body = Buffer.concat([cipher.update(piece), cipher.final()]);
    const frame = new Uint8Array(4 + body.length + TAG);
    new DataView(frame.buffer).setUint32(0, body.length);
    frame.set(body, 4);
    frame.set(cipher.getAuthTag(), 4 + body.length);
    yield frame;
  }
}

/** Said when a sealed backup cannot be opened. */
export class SealedBackup extends Error {}

/** A sealed backup's bytes, opened with the passphrase; a wrong one, or a file changed or cut short, stops it. */
export async function* unseal(input: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, passphrase: string): AsyncGenerator<Uint8Array> {
  if (!passphrase) throw new SealedBackup('this backup is encrypted: give its passphrase');
  let held = new Uint8Array(0);
  let key: Buffer | null = null;
  let prefix = new Uint8Array(0);
  let n = 0;
  let ended = false;
  const take = (count: number): Uint8Array => {
    const out = held.slice(0, count);
    held = held.slice(count);
    return out;
  };
  for await (const chunk of input) {
    const joined = new Uint8Array(held.length + chunk.length);
    joined.set(held);
    joined.set(chunk, held.length);
    held = joined;
    if (!key) {
      if (held.length < HEAD) continue;
      const head = take(HEAD);
      if (!isSealed(head)) throw new SealedBackup('this file is not an encrypted Uhlaka backup');
      prefix = head.slice(MAGIC.length + SALT);
      key = await keyOf(passphrase, head.slice(MAGIC.length, MAGIC.length + SALT));
    }
    for (;;) {
      if (held.length < 4) break;
      const length = new DataView(held.buffer, held.byteOffset).getUint32(0);
      if (length > FRAME) throw new SealedBackup('the encrypted backup is damaged');
      if (held.length < 4 + length + TAG) break;
      if (ended) throw new SealedBackup('the encrypted backup is damaged');
      take(4);
      const body = take(length);
      const tag = take(TAG);
      const opened = ((): { bytes: Uint8Array; last: boolean } => {
        for (const last of [false, true]) {
          try {
            const decipher = createDecipheriv('aes-256-gcm', key as Buffer, nonceOf(prefix, n));
            decipher.setAAD(Uint8Array.of(last ? 1 : 0));
            decipher.setAuthTag(tag);
            return { bytes: Buffer.concat([decipher.update(body), decipher.final()]), last };
          } catch {}
        }
        throw new SealedBackup(n === 0 ? 'the passphrase is wrong, or the encrypted backup is damaged' : 'the encrypted backup is damaged');
      })();
      n++;
      ended = opened.last;
      if (opened.bytes.length) yield opened.bytes;
    }
  }
  if (!key) throw new SealedBackup('this file is not an encrypted Uhlaka backup');
  if (!ended || held.length) throw new SealedBackup('the encrypted backup is cut short or damaged');
}

/** A file's bytes as they are read. */
export async function* fileBytes(path: string): AsyncGenerator<Uint8Array> {
  const stream = Bun.file(path).stream();
  for await (const chunk of stream) yield chunk;
}

/** Writes what is given to a file, whole or not at all. */
export async function writeAll(path: string, input: AsyncIterable<Uint8Array>): Promise<number> {
  const { rename, rm } = await import('node:fs/promises');
  const writer = Bun.file(`${path}.part`).writer();
  let size = 0;
  try {
    for await (const chunk of input) {
      writer.write(chunk);
      size += chunk.length;
    }
    await writer.end();
  } catch (error) {
    await writer.end();
    await rm(`${path}.part`, { force: true });
    throw error;
  }
  await rename(`${path}.part`, path);
  return size;
}

/** Whether the file at this path is a sealed backup. */
export async function sealedFile(path: string): Promise<boolean> {
  return isSealed(new Uint8Array(await Bun.file(path).slice(0, MAGIC.length).arrayBuffer()));
}

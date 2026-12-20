/**
 * Time-based one-time codes (RFC 6238), as every authenticator app makes
 * them: HMAC-SHA-1, six digits, a 30-second step, a 20-byte secret written in
 * Base32 (ADR 0105 d1). And the backup codes that stand in for the app.
 *
 * Hardened on 2026-12-18 (ADR 0106, amended): the secret is sealed at rest
 * with the site's key (AES-256-GCM), backup codes carry 64 bits drawn without
 * bias and are kept as an HMAC under the site's key, and every comparison of
 * a code takes the same time whatever it holds.
 */
// The module's default object, so that the tests can see that the comparison is the constant-time one.
import crypto from 'node:crypto';

const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Letters and digits nobody mistakes for one another when reading them off paper. */
const BACKUP_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const BACKUP_CODES = 10;
/** Letters in a backup code: 13 of 31 is 64.4 bits. */
export const BACKUP_LENGTH = 13;
/** The letters of a backup code made before 2026-12-18: 10 of 31, about 49 bits. Still taken until used or replaced. */
export const OLD_BACKUP_LENGTH = 10;
/** How a backup code is kept: 1, its SHA-256 (before 2026-12-18); 2, its HMAC-SHA-256 under the site's key. */
export const BACKUP_VERSION = 2;

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('not Base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** A new secret for an app, in Base32. */
export const newTotpSecret = (): string => base32(crypto.randomBytes(20));

/** The 30-second step a moment falls in. */
export const stepAt = (now: Date | number = Date.now()): number => Math.floor((typeof now === 'number' ? now : now.getTime()) / 1000 / STEP_SECONDS);

/** The code an app shows for a secret in a step (RFC 4226's truncation). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = (mac[mac.length - 1] as number) & 15;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(number).padStart(DIGITS, '0');
}

/**
 * The step a typed code belongs to, for its step and the one before and
 * after, or null. The caller refuses a step already used (d1).
 */
export function totpStep(secret: string, typed: string, now: Date | number = Date.now()): number | null {
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const here = stepAt(now);
  // Every step is compared, in constant time, whichever matches: how long it takes says nothing of the code.
  let found: number | null = null;
  for (const step of [here, here - 1, here + 1]) if (sameText(totpCode(secret, step), code) && found === null) found = step;
  return found;
}

/** Whether two codes are the same, in a time that depends only on their length (crypto.timingSafeEqual). */
export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  // Unequal lengths are compared against themselves, so the time is the same, and refused.
  if (left.length !== right.length) return crypto.timingSafeEqual(left, left) && false;
  return crypto.timingSafeEqual(left, right);
}

/** What an app reads from a QR code or a link: the site's name, the person, the secret. */
export function otpauthUri(issuer: string, account: string, secret: string): string {
  const name = issuer.replace(/:/g, ' ').trim() || 'Uhlaka';
  return `otpauth://totp/${encodeURIComponent(name)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(name)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

/**
 * Letters drawn without bias: a random byte is taken only below the largest
 * multiple of the alphabet's length (248 for 31), so each letter is as likely
 * as the others. `random` is for the tests.
 */
export function unbiasedLetters(count: number, alphabet: string, random: (size: number) => Uint8Array = crypto.randomBytes): string {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < count) {
    for (const byte of random(count * 2)) {
      if (byte >= limit) continue;
      out += alphabet[byte % alphabet.length];
      if (out.length === count) break;
    }
  }
  return out;
}

/** Ten backup codes, as `xxxxx-xxxx-xxxx`: 64 bits each, and tries are counted. */
export function newBackupCodes(random?: (size: number) => Uint8Array): string[] {
  return Array.from({ length: BACKUP_CODES }, () => {
    const letters = unbiasedLetters(BACKUP_LENGTH, BACKUP_LETTERS, random);
    return `${letters.slice(0, 5)}-${letters.slice(5, 9)}-${letters.slice(9)}`;
  });
}

/** A backup code as it is compared: lower case, letters and digits only, however it was typed. */
export const backupLetters = (typed: string): string => typed.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What was kept of a backup code made before 2026-12-18 (version 1): the SHA-256 of what it says. */
export const backupHash = (typed: string): string => crypto.createHash('sha256').update(backupLetters(typed)).digest('hex');

/** What is kept of a backup code (version 2): its HMAC-SHA-256 under the site's key, which is not in the table. */
export const backupMac = (key: Uint8Array, typed: string): string => crypto.createHmac('sha256', key).update(backupLetters(typed)).digest('hex');

/**
 * Which of a person's kept backup codes a typed one is, or '': each is
 * compared in constant time by its own version (1, SHA-256; 2, the HMAC
 * under one of `keys`: the site's key, then those that sealed before it,
 * ADR 0106 amended 2026-12-20), and every one is compared, whichever matches.
 */
export function matchBackupCode(kept: { hash: string; version: number }[], typed: string, keys: Uint8Array | Uint8Array[]): string {
  const macs = (Array.isArray(keys) ? keys : [keys]).map((key) => Buffer.from(backupMac(key, typed), 'hex'));
  const old = Buffer.from(backupHash(typed), 'hex');
  let found = '';
  for (const row of kept) {
    const have = Buffer.from(row.hash, 'hex');
    for (const want of row.version === BACKUP_VERSION ? macs : [old]) {
      const same = have.length === want.length ? crypto.timingSafeEqual(have, want) : crypto.timingSafeEqual(want, want) && false;
      if (same && !found) found = row.hash;
    }
  }
  return found;
}

/** Whether what was typed has the length of a backup code, new or old. */
export const looksLikeBackupCode = (typed: string): boolean => [BACKUP_LENGTH, OLD_BACKUP_LENGTH].includes(backupLetters(typed).length);

/**
 * A TOTP secret sealed with the site's key (AES-256-GCM): `v1.` and the
 * nonce, the sealed secret and its tag, in base64url. The person's id is
 * bound to it, so a sealed secret moved to another person's row does not open.
 */
export function sealSecret(key: Uint8Array, userId: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`two-factor:${userId}`));
  const sealed = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, sealed, cipher.getAuthTag()]).toString('base64url')}`;
}

/** Whether a kept secret is sealed, or still as it was before 2026-12-18. */
export const isSealed = (kept: string): boolean => kept.startsWith('v1.');

/** Opens a sealed secret, only to check a code; throws when the key or the person is not the one it was sealed with. */
export function openSecret(key: Uint8Array, userId: string, kept: string): string {
  if (!isSealed(kept)) throw new Error('the secret is not sealed');
  const bytes = Buffer.from(kept.slice(3), 'base64url');
  if (bytes.length < 12 + 16 + 1) throw new Error('the sealed secret is cut short');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(`two-factor:${userId}`));
  decipher.setAuthTag(bytes.subarray(bytes.length - 16));
  return Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]).toString('utf8');
}

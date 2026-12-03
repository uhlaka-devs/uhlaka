/**
 * Time-based one-time codes (RFC 6238), as every authenticator app makes
 * them: HMAC-SHA-1, six digits, a 30-second step, a 20-byte secret written in
 * Base32 (ADR 0105 d1). And the backup codes that stand in for the app.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';

const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Letters and digits nobody mistakes for one another when reading them off paper. */
const BACKUP_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const BACKUP_CODES = 10;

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
export const newTotpSecret = (): string => base32(randomBytes(20));

/** The 30-second step a moment falls in. */
export const stepAt = (now: Date | number = Date.now()): number => Math.floor((typeof now === 'number' ? now : now.getTime()) / 1000 / STEP_SECONDS);

/** The code an app shows for a secret in a step (RFC 4226's truncation). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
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
  for (const step of [here, here - 1, here + 1]) if (totpCode(secret, step) === code) return step;
  return null;
}

/** What an app reads from a QR code or a link: the site's name, the person, the secret. */
export function otpauthUri(issuer: string, account: string, secret: string): string {
  const name = issuer.replace(/:/g, ' ').trim() || 'Uhlaka';
  return `otpauth://totp/${encodeURIComponent(name)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(name)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

/** Ten backup codes, as `xxxxx-xxxxx`: about 49 bits each, and tries are counted. */
export function newBackupCodes(): string[] {
  return Array.from({ length: BACKUP_CODES }, () => {
    const bytes = randomBytes(10);
    const letters = [...bytes].map((b) => BACKUP_LETTERS[b % BACKUP_LETTERS.length]).join('');
    return `${letters.slice(0, 5)}-${letters.slice(5)}`;
  });
}

/** What is kept of a backup code: the hash of what it says, however it was typed. */
export const backupHash = (typed: string): string => createHash('sha256').update(typed.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

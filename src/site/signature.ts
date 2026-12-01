/**
 * The signature on an extension's package (ADR 0096 d2): Ed25519, over its
 * format, manifest and code, by a key the package names and carries the public
 * half of. A site trusts Uhlaka's keys, which the program carries, and the keys
 * its owner trusted.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { isObject } from '../core/index.ts';

/** What a package carries: the key's name, its public half (base64url, 32 bytes) and the signature (base64url). */
export interface PackageSignature {
  key: string;
  publicKey: string;
  value: string;
}

/**
 * Uhlaka's own keys, by name: what signs the extensions of `uhlaka-extensions`
 * (ADR 0096 d2). Made on 2026-12-01 on its owners' computer; the private half
 * is only the secret UHLAKA_EXTENSION_KEY there. Fingerprint
 * 7158 acff 61a7 d023 5622 71b1 3a59 e4bf.
 */
export const UHLAKA_KEYS: Readonly<Record<string, string>> = { 'uhlaka-2026': 'BTlR1GubfjGDsCAu3RCa_TAgo1zDZFtXLHEpm-lqy5k' };

/** A key an owner trusted, as the site keeps it. */
export interface TrustedKey {
  key: string;
  publicKey: string;
  /** Who signed the first package it was trusted for, as that manifest says. */
  publisher: string;
  trustedAt: string;
}

const KEY_NAME = /^[a-z0-9][a-z0-9.-]{0,62}$/;
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;
const VALUE = /^[A-Za-z0-9_-]{86}$/;

/** The bytes signed: a word that names this way of signing, then the package without its signature. */
export const signedText = (raw: { format: unknown; manifest: unknown; code: unknown }): string =>
  `uhlaka.extension.signature/1\n${JSON.stringify({ format: raw.format, manifest: raw.manifest, code: raw.code })}`;

/** The signature a package carries, if it has the shape of one. */
export function signatureOf(raw: unknown): PackageSignature | null {
  const s = isObject(raw) && isObject(raw.signature) ? raw.signature : null;
  if (!s || typeof s.key !== 'string' || typeof s.publicKey !== 'string' || typeof s.value !== 'string') return null;
  if (!KEY_NAME.test(s.key) || !PUBLIC_KEY.test(s.publicKey) || !VALUE.test(s.value)) return null;
  return { key: s.key, publicKey: s.publicKey, value: s.value };
}

/** Whether a package's signature holds for what it signs. */
export function signatureHolds(raw: { format: unknown; manifest: unknown; code: unknown }, signature: PackageSignature): boolean {
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: signature.publicKey }, format: 'jwk' });
    return verify(null, Buffer.from(signedText(raw)), key, Buffer.from(signature.value, 'base64url'));
  } catch {
    return false;
  }
}

/** A key's fingerprint, as the owner compares it with what the author published: 8 groups of 4. */
export function fingerprint(publicKey: string): string {
  const hex = new Bun.CryptoHasher('sha256').update(Buffer.from(publicKey, 'base64url')).digest('hex').slice(0, 32);
  return (hex.match(/.{4}/g) ?? []).join(' ');
}

/** A key file, as `tools/extension-key.ts` writes it: its name and its private half, which never leaves the author. */
export interface KeyFile {
  key: string;
  jwk: { kty: 'OKP'; crv: 'Ed25519'; x: string; d: string };
}

/** Makes a key for an author: its file, and its public half. */
export function makeKey(name: string): KeyFile {
  if (!KEY_NAME.test(name)) throw new Error(`a key's name is lower case letters, digits, "." and "-" ("${name}")`);
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' }) as { x: string; d: string };
  return { key: name, jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d } };
}

/** Reads a key file, or says why it is not one. */
export function readKeyFile(value: unknown): KeyFile {
  const jwk = isObject(value) && isObject(value.jwk) ? value.jwk : null;
  if (!isObject(value) || typeof value.key !== 'string' || !KEY_NAME.test(value.key) || !jwk || typeof jwk.x !== 'string' || typeof jwk.d !== 'string') throw new Error('this is not a key file made by tools/extension-key.ts');
  return { key: value.key, jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d } };
}

/** Signs a package with a key file. */
export function signPackage(raw: { format: unknown; manifest: unknown; code: unknown }, file: KeyFile): PackageSignature {
  const value = sign(null, Buffer.from(signedText(raw)), createPrivateKey({ key: file.jwk, format: 'jwk' })).toString('base64url');
  return { key: file.key, publicKey: file.jwk.x, value };
}

/** Who signed a package, as the owner is shown it before installing (ADR 0096 d2). */
export type Signer =
  /** One of Uhlaka's keys. */
  | { by: 'uhlaka'; key: string; fingerprint: string }
  /** A key this site's owner trusted. */
  | { by: 'trusted'; key: string; fingerprint: string; publisher: string }
  /** A key this site does not know yet: installing it trusts it. */
  | { by: 'new'; key: string; fingerprint: string }
  /** Unsigned, accepted only by the program run from its sources. */
  | { by: 'unsigned' }
  /** The statistics shipped inside the program. */
  | { by: 'program' };

/**
 * Who signed a package, or why it is refused: no signature (unless `unsigned`
 * is allowed), one that does not hold, or a key that is not the installed
 * version's (unless the new one is Uhlaka's).
 */
export function signerOf(
  raw: unknown,
  options: { trusted: readonly TrustedKey[]; uhlaka?: Readonly<Record<string, string>>; unsigned: boolean; installed?: unknown },
): Signer {
  const uhlaka = options.uhlaka ?? UHLAKA_KEYS;
  const signature = signatureOf(raw);
  if (!signature) {
    if (isObject(raw) && raw.signature !== undefined) throw new Error('its signature is not one this program reads');
    if (options.unsigned) return { by: 'unsigned' };
    throw new Error('it is not signed. Uhlaka installs only extensions signed by their author (ADR 0096)');
  }
  if (!signatureHolds(raw as { format: unknown; manifest: unknown; code: unknown }, signature)) throw new Error('its signature does not hold: the file was changed after it was signed');
  const print = fingerprint(signature.publicKey);
  const isUhlaka = Object.entries(uhlaka).some(([key, publicKey]) => key === signature.key && publicKey === signature.publicKey);
  const before = options.installed === undefined ? null : signatureOf(options.installed);
  if (before && !isUhlaka && before.publicKey !== signature.publicKey) throw new Error(`it is signed by another key (${print}) than the version installed (${fingerprint(before.publicKey)}): remove that one first if you trust the new author`);
  if (isUhlaka) return { by: 'uhlaka', key: signature.key, fingerprint: print };
  const known = options.trusted.find((k) => k.publicKey === signature.publicKey);
  if (known) return { by: 'trusted', key: signature.key, fingerprint: print, publisher: known.publisher };
  return { by: 'new', key: signature.key, fingerprint: print };
}

/** The keys a site keeps, cleaned as read back. */
export function cleanTrustedKeys(value: unknown): TrustedKey[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((k) =>
    isObject(k) && typeof k.key === 'string' && KEY_NAME.test(k.key) && typeof k.publicKey === 'string' && PUBLIC_KEY.test(k.publicKey)
      ? [{ key: k.key, publicKey: k.publicKey, publisher: String(k.publisher ?? '').slice(0, 80), trustedAt: String(k.trustedAt ?? '') }]
      : [],
  );
}

/**
 * Passkeys (WebAuthn Level 2, ADR 0106 d1), checked with `node:crypto` and a
 * small CBOR reader of our own: no new dependency.
 *
 * Only what a passkey needs is read. Registration asks for no attestation
 * (`none`): the site does not care which maker's authenticator it is, only
 * that the same one signs later. Its public key is kept in SPKI, as
 * `node:crypto` reads it. Signing in checks the challenge, the origin, the
 * site's id, the flags and the signature over the authenticator's data and
 * the hash of what the browser sent. Three algorithms, the ones every
 * authenticator offers: ES256, EdDSA (Ed25519) and RS256.
 */
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

/** COSE algorithm numbers, in the order the browser is asked to prefer them. */
export const ALGORITHMS = [-7, -8, -257] as const;
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const fromB64url = (text: unknown): Uint8Array => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(text)) throw new Error('not Base64url');
  return new Uint8Array(Buffer.from(text, 'base64url'));
};
const sha256 = (bytes: Uint8Array | string): Uint8Array => new Uint8Array(createHash('sha256').update(bytes).digest());

/** A new challenge: 32 random bytes, Base64url. */
export const newChallenge = (): string => b64url(randomBytes(32));

/**
 * Reads one CBOR item (RFC 8949) from `bytes` at `at`: unsigned and negative
 * integers, byte and text strings, arrays, maps, and false, true, null. What a
 * passkey's data holds; anything else is refused.
 */
export function readCbor(bytes: Uint8Array, at = 0): { value: unknown; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = at;
  const need = (count: number): void => {
    if (pos + count > bytes.length) throw new Error('CBOR cut short');
  };
  const item = (depth: number): unknown => {
    if (depth > 16) throw new Error('CBOR nested too deep');
    need(1);
    const first = bytes[pos++] as number;
    const major = first >> 5;
    const minor = first & 31;
    let length: number;
    if (minor < 24) length = minor;
    else if (minor === 24) (need(1), (length = bytes[pos] as number), (pos += 1));
    else if (minor === 25) (need(2), (length = view.getUint16(pos)), (pos += 2));
    else if (minor === 26) (need(4), (length = view.getUint32(pos)), (pos += 4));
    else if (minor === 27) {
      need(8);
      const big = view.getBigUint64(pos);
      pos += 8;
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR number too large');
      length = Number(big);
    } else throw new Error('CBOR of an unknown length');
    switch (major) {
      case 0:
        return length;
      case 1:
        return -1 - length;
      case 2:
      case 3: {
        need(length);
        const slice = bytes.slice(pos, pos + length);
        pos += length;
        return major === 2 ? slice : new TextDecoder('utf-8', { fatal: true }).decode(slice);
      }
      case 4: {
        if (length > 1000) throw new Error('CBOR array too long');
        return Array.from({ length }, () => item(depth + 1));
      }
      case 5: {
        if (length > 1000) throw new Error('CBOR map too long');
        const map = new Map<unknown, unknown>();
        for (let i = 0; i < length; i++) {
          const key = item(depth + 1);
          map.set(key, item(depth + 1));
        }
        return map;
      }
      case 7:
        if (minor === 20) return false;
        if (minor === 21) return true;
        if (minor === 22) return null;
        throw new Error('CBOR value not read here');
      default:
        throw new Error('CBOR value not read here');
    }
  };
  const value = item(0);
  return { value, end: pos };
}

/** What the authenticator says, at the start of every answer. */
export interface AuthenticatorData {
  rpIdHash: Uint8Array;
  flags: number;
  signCount: number;
  /** Only when a credential is made. */
  credential?: { id: Uint8Array; publicKey: Map<unknown, unknown> };
}

export function readAuthenticatorData(data: Uint8Array): AuthenticatorData {
  if (data.length < 37) throw new Error('the authenticator\'s data is too short');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: AuthenticatorData = { rpIdHash: data.slice(0, 32), flags: data[32] as number, signCount: view.getUint32(33) };
  if (out.flags & FLAG_AT) {
    if (data.length < 55) throw new Error('the authenticator\'s data is too short');
    const length = view.getUint16(53);
    if (length < 1 || length > 1023 || data.length < 55 + length) throw new Error('the credential\'s id is not one');
    const id = data.slice(55, 55 + length);
    const { value } = readCbor(data, 55 + length);
    if (!(value instanceof Map)) throw new Error('the credential\'s key is not one');
    out.credential = { id, publicKey: value };
  }
  return out;
}

/**
 * A COSE public key (RFC 9053) as SPKI, Base64url, with its algorithm. Only
 * the three this site asks for are taken.
 */
export function coseToSpki(cose: Map<unknown, unknown>): { publicKey: string; alg: number } {
  const alg = cose.get(3);
  const kty = cose.get(1);
  const bytes = (label: number): string => {
    const value = cose.get(label);
    if (!(value instanceof Uint8Array)) throw new Error('the credential\'s key is not one');
    return b64url(value);
  };
  let jwk: Record<string, string>;
  if (alg === -7 && kty === 2 && cose.get(-1) === 1) jwk = { kty: 'EC', crv: 'P-256', x: bytes(-2), y: bytes(-3) };
  else if (alg === -8 && kty === 1 && cose.get(-1) === 6) jwk = { kty: 'OKP', crv: 'Ed25519', x: bytes(-2) };
  else if (alg === -257 && kty === 3) jwk = { kty: 'RSA', n: bytes(-1), e: bytes(-2) };
  else throw new Error('this passkey uses a kind of key this site does not take');
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  if (key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error('this passkey\'s key is too short');
  return { publicKey: b64url(key.export({ type: 'spki', format: 'der' })), alg };
}

/** What the browser says it was asked: its type, the challenge, the origin. */
function readClientData(raw: Uint8Array, type: 'webauthn.create' | 'webauthn.get', challenge: string, origin: string): void {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
  } catch {
    throw new Error('the browser\'s data is not JSON');
  }
  if (data.type !== type) throw new Error('the browser\'s data is for something else');
  if (typeof data.challenge !== 'string' || data.challenge.replace(/=+$/, '') !== challenge) throw new Error('this answer is not for this question; try again');
  if (data.origin !== origin) throw new Error('this answer comes from another site');
  if (data.crossOrigin === true) throw new Error('this answer comes from a frame of another site');
}

function checkFlags(auth: AuthenticatorData, rpId: string, userVerified: boolean): void {
  if (Buffer.compare(Buffer.from(auth.rpIdHash), Buffer.from(sha256(rpId))) !== 0) throw new Error('this passkey is for another site');
  if (!(auth.flags & FLAG_UP)) throw new Error('the authenticator did not ask for a touch');
  if (userVerified && !(auth.flags & FLAG_UV)) throw new Error('the authenticator did not ask for your fingerprint, face or PIN');
}

/** What a browser sends back from `navigator.credentials.create`, its bytes in Base64url. */
export interface RegistrationAnswer {
  id: string;
  clientDataJSON: string;
  attestationObject: string;
  transports?: string[];
}

/** A new passkey, checked: its credential id, its public key and the authenticator's count. */
export function verifyRegistration(answer: RegistrationAnswer, expected: { challenge: string; origin: string; rpId: string }): { id: string; publicKey: string; alg: number; signCount: number; transports: string[] } {
  readClientData(fromB64url(answer.clientDataJSON), 'webauthn.create', expected.challenge, expected.origin);
  const { value } = readCbor(fromB64url(answer.attestationObject));
  if (!(value instanceof Map) || !(value.get('authData') instanceof Uint8Array)) throw new Error('the authenticator\'s answer is not one');
  const auth = readAuthenticatorData(value.get('authData') as Uint8Array);
  checkFlags(auth, expected.rpId, true);
  if (!auth.credential) throw new Error('the authenticator made no passkey');
  const id = b64url(auth.credential.id);
  if (typeof answer.id === 'string' && answer.id.replace(/=+$/, '') !== id) throw new Error('the authenticator\'s answer does not agree with itself');
  const transports = (Array.isArray(answer.transports) ? answer.transports : []).filter((t): t is string => typeof t === 'string' && /^[a-z-]{1,20}$/.test(t)).slice(0, 8);
  return { id, ...coseToSpki(auth.credential.publicKey), signCount: auth.signCount, transports };
}

/** What a browser sends back from `navigator.credentials.get`. */
export interface AssertionAnswer {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

/**
 * A signature from a kept passkey, checked: the authenticator's new count.
 * A count that went backwards means a copy of the authenticator, and is refused.
 */
export function verifyAssertion(answer: AssertionAnswer, expected: { challenge: string; origin: string; rpId: string; userVerified: boolean }, kept: { publicKey: string; alg: number; signCount: number }): number {
  const clientData = fromB64url(answer.clientDataJSON);
  readClientData(clientData, 'webauthn.get', expected.challenge, expected.origin);
  const data = fromB64url(answer.authenticatorData);
  const auth = readAuthenticatorData(data);
  checkFlags(auth, expected.rpId, expected.userVerified);
  const key = createPublicKey({ key: Buffer.from(kept.publicKey, 'base64url'), format: 'der', type: 'spki' });
  const signed = Buffer.concat([data, sha256(clientData)]);
  const signature = fromB64url(answer.signature);
  const right = kept.alg === -8 ? verify(null, signed, key, signature) : kept.alg === -7 ? verify('sha256', signed, { key, dsaEncoding: 'der' }, signature) : kept.alg === -257 ? verify('sha256', signed, key, signature) : false;
  if (!right) throw new Error('the passkey\'s signature is not right');
  if ((auth.signCount !== 0 || kept.signCount !== 0) && auth.signCount <= kept.signCount) throw new Error('this passkey was used from a copy; remove it and add it again');
  return auth.signCount;
}

/** The questions the browser is given, in the shape `navigator.credentials` takes once the admin turns Base64url into bytes. */
export function creationOptions(rp: { id: string; name: string }, user: { id: string; email: string; name: string }, challenge: string, exclude: { id: string; transports: string[] }[]) {
  return {
    challenge,
    rp,
    user: { id: b64url(new TextEncoder().encode(user.id)), name: user.email, displayName: user.name || user.email },
    pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key' as const, alg })),
    timeout: 300_000,
    attestation: 'none' as const,
    authenticatorSelection: { residentKey: 'required' as const, requireResidentKey: true, userVerification: 'required' as const },
    excludeCredentials: exclude.map((k) => ({ type: 'public-key' as const, id: k.id, ...(k.transports.length ? { transports: k.transports } : {}) })),
  };
}

export function requestOptions(rpId: string, challenge: string, allow: { id: string; transports: string[] }[], userVerification: 'required' | 'preferred') {
  return {
    challenge,
    rpId,
    timeout: 300_000,
    userVerification,
    allowCredentials: allow.map((k) => ({ type: 'public-key' as const, id: k.id, ...(k.transports.length ? { transports: k.transports } : {}) })),
  };
}

/**
 * An authenticator the tests play (ADR 0106 d1, ADR 0138 d4): one key, a
 * count, the flags it sets, and a small CBOR writer for its answers.
 */
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';

export const PUBLIC = 'https://cms.example.com';
export const RP = 'cms.example.com';

// A small CBOR writer, for the authenticator these tests play.
export function cbor(value: unknown): Uint8Array {
  const head = (major: number, n: number): number[] => {
    if (n < 24) return [(major << 5) | n];
    if (n < 256) return [(major << 5) | 24, n];
    if (n < 65536) return [(major << 5) | 25, n >> 8, n & 255];
    return [(major << 5) | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  };
  const parts: number[] = [];
  const put = (v: unknown): void => {
    if (typeof v === 'number') parts.push(...(v >= 0 ? head(0, v) : head(1, -1 - v)));
    else if (typeof v === 'string') {
      const bytes = new TextEncoder().encode(v);
      parts.push(...head(3, bytes.length), ...bytes);
    } else if (v instanceof Uint8Array) parts.push(...head(2, v.length), ...v);
    else if (Array.isArray(v)) (parts.push(...head(4, v.length)), v.forEach(put));
    else if (v instanceof Map) {
      parts.push(...head(5, v.size));
      for (const [k, x] of v) (put(k), put(x));
    } else if (v === true) parts.push(0xf5);
    else if (v === false) parts.push(0xf4);
    else parts.push(0xf6);
  };
  put(value);
  return new Uint8Array(parts);
}
export const b64 = (bytes: Uint8Array | Buffer | string): string => Buffer.from(bytes).toString('base64url');
export const sha = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

/** An authenticator of the test's own: one key, a count, the flags it sets. */
export class Authenticator {
  readonly id = new Uint8Array(Buffer.from(crypto.randomUUID()));
  count = 0;
  private readonly key: KeyObject;
  private readonly cose: Map<number, unknown>;
  constructor(readonly alg: -7 | -8 | -257 = -7) {
    if (alg === -7) {
      const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y, 'base64url'))]]);
    } else if (alg === -8) {
      const pair = generateKeyPairSync('ed25519');
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { x: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 1], [3, -8], [-1, 6], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))]]);
    } else {
      const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk = pair.publicKey.export({ format: 'jwk' }) as { n: string; e: string };
      this.key = pair.privateKey;
      this.cose = new Map<number, unknown>([[1, 3], [3, -257], [-1, new Uint8Array(Buffer.from(jwk.n, 'base64url'))], [-2, new Uint8Array(Buffer.from(jwk.e, 'base64url'))]]);
    }
  }
  private data(rpId: string, flags: number, withCredential: boolean): Uint8Array {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.count);
    const parts = [sha(rpId), Buffer.from([flags]), count];
    if (withCredential) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(this.id.length);
      parts.push(Buffer.alloc(16), length, Buffer.from(this.id), Buffer.from(cbor(this.cose)));
    }
    return new Uint8Array(Buffer.concat(parts));
  }
  create(challenge: string, options: { origin?: string; rpId?: string; flags?: number } = {}) {
    const clientData = JSON.stringify({ type: 'webauthn.create', challenge, origin: options.origin ?? PUBLIC, crossOrigin: false });
    const authData = this.data(options.rpId ?? RP, options.flags ?? 0x45, true);
    return { id: b64(this.id), clientDataJSON: b64(clientData), attestationObject: b64(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))), transports: ['internal', 'hybrid'] };
  }
  get(challenge: string, options: { origin?: string; rpId?: string; flags?: number; count?: number } = {}) {
    this.count = options.count ?? this.count + 1;
    const clientData = JSON.stringify({ type: 'webauthn.get', challenge, origin: options.origin ?? PUBLIC });
    const authData = this.data(options.rpId ?? RP, options.flags ?? 0x05, false);
    const signed = Buffer.concat([authData, sha(clientData)]);
    const signature = this.alg === -8 ? sign(null, signed, this.key) : sign('sha256', signed, this.key);
    return { id: b64(this.id), clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: '' };
  }
}


/**
 * What the program uses of Bun, given in a Cloudflare Worker (ADR 0116 d1),
 * where there is no Bun. Imported first by the Worker's entry, so it is in
 * place before any of the program runs. Only what a served site reaches is
 * here: a call that only a server makes (`Bun.serve`, `Bun.file`,
 * `Bun.spawn`) throws, so a path the Worker should not take says so.
 *
 * Passwords stay argon2id with Bun's own settings and encoded form, so a site
 * moved from a server keeps every account (ADR 0116 d1).
 */
import { createHash, createHmac } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';
import argon2Wasm from './argon2.wasm';
import blake2bWasm from './blake2b.wasm';

/**
 * Each WebAssembly file by its length, written by `tools/worker.ts`. A Worker
 * may not compile WebAssembly from bytes, so when `hash-wasm` asks to, it is
 * given the module Cloudflare compiled when it loaded the Worker.
 */
declare const UHLAKA_WASM: Record<number, string>;
const compiled: Record<string, WebAssembly.Module> = { 'argon2.wasm': argon2Wasm, 'blake2b.wasm': blake2bWasm };
const compile = WebAssembly.compile.bind(WebAssembly);
WebAssembly.compile = (async (bytes: ArrayBuffer | ArrayBufferView): Promise<WebAssembly.Module> => {
  const found = compiled[UHLAKA_WASM[bytes.byteLength] ?? ''];
  return found ?? compile(bytes as ArrayBuffer);
}) as typeof WebAssembly.compile;

type Data = string | ArrayBufferView | ArrayBuffer;
const bytesOf = (data: Data): Uint8Array =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

class CryptoHasher {
  private readonly h: ReturnType<typeof createHash>;
  constructor(algorithm: string, key?: Data) {
    this.h = key === undefined ? createHash(algorithm) : (createHmac(algorithm, bytesOf(key)) as unknown as ReturnType<typeof createHash>);
  }
  update(data: Data): this {
    this.h.update(bytesOf(data));
    return this;
  }
  digest(encoding?: 'hex' | 'base64' | 'base64url'): string | Uint8Array {
    return encoding ? this.h.digest(encoding) : new Uint8Array(this.h.digest());
  }
}

/** A fast 53-bit hash (cyrb53): Bun's `hash` is wyhash, which the program uses only for keys of its own, never shared with a server. */
function hash(data: Data, seed = 0): number {
  const bytes = bytesOf(data);
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i] as number;
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
hash.crc32 = (data: Data): number => {
  let c = 0xffffffff;
  for (const b of bytesOf(data)) c = (CRC[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Bun's argon2id defaults: 64 MiB, two passes, one lane, a 32-byte hash. */
const password = {
  async hash(secret: string, _options?: unknown): Promise<string> {
    return argon2id({ password: secret, salt: crypto.getRandomValues(new Uint8Array(16)), parallelism: 1, iterations: 2, memorySize: 65536, hashLength: 32, outputType: 'encoded' });
  },
  async verify(secret: string, encoded: string): Promise<boolean> {
    if (!encoded.startsWith('$argon2')) return false;
    return argon2Verify({ password: secret, hash: encoded });
  },
};

const serverOnly = (name: string) => () => {
  throw new Error(`${name} is not available on Cloudflare Workers`);
};

/** What the Worker is given as `Bun`; exported so the tests can hold it against Bun's own. */
export const shim = {
  version: 'worker',
  /** As a compiled program's: the Worker carries its sources inside, and its version says what draws the site (ADR 0099 d3). */
  main: '/$bunfs/worker',
  argv: [] as string[],
  env: {} as Record<string, string>,
  CryptoHasher,
  hash,
  password,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  gc: () => {},
  randomUUIDv7: () => crypto.randomUUID(),
  file: serverOnly('Bun.file'),
  write: serverOnly('Bun.write'),
  serve: serverOnly('Bun.serve'),
  spawn: serverOnly('Bun.spawn'),
  spawnSync: serverOnly('Bun.spawnSync'),
  which: () => null,
  connect: serverOnly('Bun.connect'),
  build: serverOnly('Bun.build'),
};

(globalThis as { Bun?: unknown }).Bun ??= shim;

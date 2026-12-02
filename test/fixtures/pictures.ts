/**
 * Real pictures for the tests: a PNG of one colour that any image library
 * reads, made here so no file is carried in the repository.
 */
import { deflateSync } from 'node:zlib';

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = Uint8Array.from([...type].map((c) => c.charCodeAt(0)).concat(...data));
  return Uint8Array.from([...be32(data.length), ...body, ...be32(Bun.hash.crc32(body))]);
}

/** A PNG `width` × `height` of one colour; `tag` changes the colour, so two are not the same file. */
export function solidPng(width: number, height: number, tag = 0): Uint8Array {
  const row = new Uint8Array(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([200, 120 + (tag % 100), 40], 1 + x * 3);
  const raw = new Uint8Array(row.length * height);
  for (let y = 0; y < height; y++) raw.set(row, y * row.length);
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Uint8Array.from([...be32(width), ...be32(height), 8, 2, 0, 0, 0])),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array()),
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/**
 * A ZIP file (ADR 0057 d4): the static export as one download, opened by
 * any computer and taken by any static host. Each file is compressed with
 * deflate; a ZIP of a few hundred megabytes needs nothing more (no ZIP64).
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const encoder = new TextEncoder();

/** The DOS date and time a ZIP keeps, from a date. */
function dosTime(at: Date): { time: number; date: number } {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

/** The files, by their path inside the ZIP, as one ZIP file's bytes. */
export function zipFiles(files: Map<string, string | Uint8Array>, at = new Date()): Uint8Array {
  const { time, date } = dosTime(at);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const paths = [...files.keys()].sort();
  for (const path of paths) {
    const value = files.get(path) as string | Uint8Array;
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    const packed = deflateRawSync(bytes);
    // A file deflate cannot make smaller (a picture, already compressed) is kept as it is.
    const stored = packed.length >= bytes.length;
    const body = stored ? bytes : packed;
    const name = encoder.encode(path);
    const crc = Bun.hash.crc32(bytes) >>> 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    // Bit 11: the name is UTF-8.
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, stored ? 0 : 8, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, body);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, stored ? 0 : 8, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, body.length, true);
    entry.setUint32(24, bytes.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const size = central.reduce((n, part) => n + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, paths.length, true);
  end.setUint16(10, paths.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, part) => n + part.length, 0));
  let position = 0;
  for (const part of all) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

/** One file of a ZIP being read: its path, its size once unpacked, and its bytes when asked for. */
export interface ZipEntry {
  path: string;
  size: number;
  read(): Uint8Array;
}

/** What a ZIP read from someone else may hold, at most. */
export interface ZipLimits {
  entries: number;
  /** Bytes, every file unpacked, together. */
  total: number;
}

const decoder = new TextDecoder();

/**
 * The files of a ZIP brought from elsewhere (ADR 0169 d11), read only as far
 * as they are safe: each path plain and relative (no `..`, no leading `/`,
 * no `\`), compressed with deflate or not at all, within `limits`, and each
 * file's bytes checked against its CRC when read. Folders are left out.
 */
export function unzipFiles(zip: Uint8Array, limits: ZipLimits): ZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // The end record is in the last 64 KB and 22 bytes: its comment is at most 65 535 bytes.
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error('this is not a ZIP file');
  const count = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  if (count > limits.entries) throw new Error(`the ZIP holds more than ${limits.entries} files`);
  if (start >= zip.length) throw new Error('the ZIP is not whole');
  const out: ZipEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let at = start;
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('the ZIP is not whole');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const path = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (path.endsWith('/')) continue;
    if (flags & 0x0001) throw new Error(`${path}: a file with a password cannot be read`);
    if (method !== 0 && method !== 8) throw new Error(`${path}: packed in a way this program does not read; make the ZIP again with ordinary compression`);
    if (packed === 0xffffffff || size === 0xffffffff) throw new Error('the ZIP is larger than 4 GB');
    if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new Error(`${path}: not a path this program takes`);
    if (seen.has(path)) throw new Error(`${path} is twice in the ZIP`);
    seen.add(path);
    total += size;
    if (total > limits.total) throw new Error(`the files in the ZIP are larger than ${Math.round(limits.total / 1024 / 1024)} MB unpacked`);
    if (local + 30 > zip.length || view.getUint32(local, true) !== 0x04034b50) throw new Error('the ZIP is not whole');
    const body = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (body + packed > zip.length) throw new Error('the ZIP is not whole');
    out.push({
      path,
      size,
      read: () => {
        const raw = zip.subarray(body, body + packed);
        const bytes = method === 0 ? raw.slice() : new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }));
        if (bytes.length !== size || Bun.hash.crc32(bytes) >>> 0 !== crc) throw new Error(`${path} is damaged in the ZIP`);
        return bytes;
      },
    });
  }
  return out;
}

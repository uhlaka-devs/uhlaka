/**
 * Where a picture was taken, removed by the server (ADR 0148 d2), whatever
 * sent it: the admin, the public API, an agent, an import.
 *
 * A phone writes the place into a photo twice: as GPS fields of its EXIF
 * (a TIFF structure inside the file) and, sometimes, as an XMP packet. Both
 * are wiped in place: the GPS fields' bytes become zeros and their list is
 * emptied, and an XMP packet that names a place becomes spaces. Nothing moves
 * and no length changes, so the picture itself, its orientation and its
 * colours are exactly as they came. Only a PNG's chunks are counted again
 * (their CRC). The server has no image library to draw a picture again with
 * on every host (ADR 0005 d3), and needs none for this.
 */

/** The bytes each TIFF field type takes for one value. */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };
/** The field of the first IFD that points at the GPS fields. */
const GPS_POINTER = 0x8825;

/**
 * Empties the GPS fields of the TIFF structure that starts at `tiff` and
 * ends before `end`, in place. Returns whether there were any.
 */
export function clearGps(bytes: Uint8Array, tiff: number, end: number = bytes.length): boolean {
  end = Math.min(end, bytes.length);
  if (tiff + 8 > end) return false;
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
  if (!little && !big) return false;
  const u16 = (i: number): number => (little ? (bytes[i] as number) | ((bytes[i + 1] as number) << 8) : ((bytes[i] as number) << 8) | (bytes[i + 1] as number));
  const u32 = (i: number): number => (little ? u16(i) + u16(i + 2) * 65536 : u16(i) * 65536 + u16(i + 2));
  if (u16(tiff + 2) !== 42) return false;
  const first = tiff + u32(tiff + 4);
  if (first + 2 > end) return false;
  let gps = 0;
  for (let i = 0, count = u16(first); i < count; i++) {
    const entry = first + 2 + i * 12;
    if (entry + 12 > end) return false;
    if (u16(entry) === GPS_POINTER) gps = tiff + u32(entry + 8);
  }
  if (!gps || gps + 2 > end) return false;
  const count = u16(gps);
  if (count === 0) return false;
  for (let i = 0; i < count; i++) {
    const entry = gps + 2 + i * 12;
    if (entry + 12 > end) break;
    const size = (TYPE_SIZE[u16(entry + 2)] ?? 1) * u32(entry + 4);
    // A value longer than four bytes lies elsewhere (the latitude, the longitude): wiped there too.
    if (size > 4) {
      const at = tiff + u32(entry + 8);
      if (at >= tiff && at < end) bytes.fill(0, at, Math.min(end, at + size));
    }
    bytes.fill(0, entry, entry + 12);
  }
  // No fields, and no IFD after them.
  bytes.fill(0, gps, gps + 2);
  const next = gps + 2 + count * 12;
  if (next + 4 <= end) bytes.fill(0, next, next + 4);
  return true;
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/** Where `needle` first is in `bytes` from `from` and before `to`, or -1. */
function find(bytes: Uint8Array, needle: number[], from = 0, to = bytes.length): number {
  const first = needle[0] as number;
  const last = Math.min(to, bytes.length) - needle.length;
  outer: for (let i = Math.max(0, from); i <= last; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const XMP_OPEN = ascii('<x:xmpmeta');
const XMP_CLOSE = ascii('</x:xmpmeta>');
/** What an XMP packet says a place with: `exif:GPSLatitude`, `GPSLongitude` and the rest. */
const XMP_GPS = ascii('GPS');

/** Every XMP packet between `from` and `to` that names a place, made spaces. Returns whether one was. */
function blankXmp(bytes: Uint8Array, from = 0, to = bytes.length): boolean {
  let changed = false;
  let at = find(bytes, XMP_OPEN, from, to);
  while (at >= 0) {
    const close = find(bytes, XMP_CLOSE, at, to);
    if (close < 0) break;
    const end = close + XMP_CLOSE.length;
    if (find(bytes, XMP_GPS, at, end) >= 0) {
      bytes.fill(0x20, at, end);
      changed = true;
    }
    at = find(bytes, XMP_OPEN, end, to);
  }
  return changed;
}

const EXIF_HEAD = ascii('Exif\0\0');

/** A JPEG: the EXIF of its APP1 segment, and its XMP, before the picture's data begins. */
function jpeg(bytes: Uint8Array): boolean {
  let changed = false;
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] as number;
    // Start of scan: the picture itself follows, and nothing of ours.
    if (marker === 0xda) break;
    // A marker with no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = ((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number);
    const end = at + 2 + length;
    if (marker === 0xe1) {
      if (find(bytes, EXIF_HEAD, at + 4, at + 10) === at + 4) changed = clearGps(bytes, at + 10, end) || changed;
      else changed = blankXmp(bytes, at + 4, end) || changed;
    }
    at = end;
  }
  return changed;
}

/** A WebP: its `EXIF` and `XMP ` chunks. */
function webp(bytes: Uint8Array): boolean {
  let changed = false;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const kind = String.fromCharCode(...bytes.subarray(at, at + 4));
    const size = (bytes[at + 4] as number) | ((bytes[at + 5] as number) << 8) | ((bytes[at + 6] as number) << 16) | ((bytes[at + 7] as number) << 24);
    const data = at + 8;
    const end = Math.min(bytes.length, data + size);
    if (kind === 'EXIF') changed = clearGps(bytes, find(bytes, EXIF_HEAD, data, data + 6) === data ? data + 6 : data, end) || changed;
    else if (kind === 'XMP ') changed = blankXmp(bytes, data, end) || changed;
    at = data + size + (size % 2);
  }
  return changed;
}

let crcTable: Uint32Array | null = null;
/** PNG's CRC-32 of some bytes. */
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A PNG: its `eXIf` chunk, and XMP in a text chunk; a chunk changed is counted again. */
function png(bytes: Uint8Array): boolean {
  let changed = false;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const size = (((bytes[at] as number) << 24) | ((bytes[at + 1] as number) << 16) | ((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number)) >>> 0;
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = at + 8;
    const end = data + size;
    if (end + 4 > bytes.length) break;
    let touched = false;
    if (kind === 'eXIf') touched = clearGps(bytes, data, end);
    else if (kind === 'iTXt' || kind === 'tEXt') touched = blankXmp(bytes, data, end);
    if (touched) {
      const crc = crc32(bytes.subarray(at + 4, end));
      bytes[end] = crc >>> 24;
      bytes[end + 1] = (crc >>> 16) & 0xff;
      bytes[end + 2] = (crc >>> 8) & 0xff;
      bytes[end + 3] = crc & 0xff;
      changed = true;
    }
    if (kind === 'IDAT' || kind === 'IEND') break;
    at = end + 4;
  }
  return changed;
}

/** AVIF (and HEIF): the EXIF item, wherever the file keeps it, found by its head; and XMP. */
function avif(bytes: Uint8Array): boolean {
  let changed = false;
  for (const order of [ascii('II*\0'), ascii('MM\0*')]) {
    const needle = [...EXIF_HEAD, ...order];
    let at = find(bytes, needle);
    while (at >= 0) {
      changed = clearGps(bytes, at + EXIF_HEAD.length) || changed;
      at = find(bytes, needle, at + needle.length);
    }
  }
  return blankXmp(bytes) || changed;
}

/**
 * The picture without where it was taken: a copy when there was something to
 * remove, the same bytes otherwise. `ext` is what the bytes are (`imageExt`).
 * A GIF carries no place, and is given back as it came.
 */
export function withoutPlace(bytes: Uint8Array, ext: string): Uint8Array {
  const copy = bytes.slice();
  const changed = ext === 'jpg' ? jpeg(copy) : ext === 'webp' ? webp(copy) : ext === 'png' ? png(copy) : ext === 'avif' ? avif(copy) : false;
  return changed ? copy : bytes;
}

/** Whether a picture still says where it was taken: GPS fields with something in them, or XMP that names a place. For the tests and the site check. */
export function hasPlace(bytes: Uint8Array, ext: string): boolean {
  return withoutPlace(bytes, ext) !== bytes;
}

/**
 * A picture edited by the server (ADR 0147 d6), for the public API and MCP:
 * an agent has no canvas, so what the admin's picture editor draws in the
 * browser (ADR 0127, ADR 0144 d4) is done here, with the same geometry and
 * the same colour matrix from the core.
 *
 * The picture is read as a PNG by the library that already makes the sizes
 * (Bun's on a server, the Images binding on Cloudflare: `pngPicture`), its
 * pixels are turned, flipped, cropped and toned here, and the result is made
 * a WebP (a PNG stays a PNG) at the width asked for by the same library. The
 * original is never changed: the result is a new picture of the library.
 */
import { deflateSync, inflateSync } from 'node:zlib';
import { applyTone, askedWidth, clampCrop, crc32, EDIT_LONG_EDGE, imageExt, type PictureEdit, pictureChanged, toneChanged, toneMatrix, turnedSize } from '../core/index.ts';
import { pictureSize, pngPicture, webpPicture } from './media-files.ts';

/** A picture's pixels: four bytes each, red, green, blue and transparency, row after row. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const u32 = (b: Uint8Array, at: number): number => (((b[at] as number) << 24) | ((b[at + 1] as number) << 16) | ((b[at + 2] as number) << 8) | (b[at + 3] as number)) >>> 0;

/** A PNG of eight bits a channel (grey, grey with transparency, colour, colour with transparency, or a palette) as pixels; null for any other. */
export function decodePng(png: Uint8Array): Pixels | null {
  if (png[0] !== 0x89 || png[1] !== 0x50) return null;
  let at = 8;
  let width = 0;
  let height = 0;
  let type = -1;
  let palette: Uint8Array | null = null;
  let alphas: Uint8Array | null = null;
  const data: Uint8Array[] = [];
  while (at + 12 <= png.length) {
    const length = u32(png, at);
    const kind = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = u32(body, 0);
      height = u32(body, 4);
      type = body[9] as number;
      if (body[8] !== 8 || body[12] !== 0 || ![0, 2, 3, 4, 6].includes(type)) return null;
    } else if (kind === 'PLTE') palette = body;
    else if (kind === 'tRNS') alphas = body;
    else if (kind === 'IDAT') data.push(body);
    else if (kind === 'IEND') break;
    at += 12 + length;
  }
  if (!width || !height || !data.length || width * height > 40_000_000) return null;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type as 0 | 2 | 3 | 4 | 6];
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(inflateSync(Buffer.concat(data)));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const rows = new Uint8Array(height * stride);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)] as number;
    const from = row * (stride + 1) + 1;
    const to = row * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[from + i] as number;
      const a = i >= channels ? (rows[to + i - channels] as number) : 0;
      const b = row ? (rows[to - stride + i] as number) : 0;
      const c = row && i >= channels ? (rows[to - stride + i - channels] as number) : 0;
      let value = x;
      if (filter === 1) value = x + a;
      else if (filter === 2) value = x + b;
      else if (filter === 3) value = x + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      rows[to + i] = value & 255;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = p * channels;
    const d = p * 4;
    if (type === 3) {
      const index = rows[s] as number;
      out[d] = palette?.[index * 3] ?? 0;
      out[d + 1] = palette?.[index * 3 + 1] ?? 0;
      out[d + 2] = palette?.[index * 3 + 2] ?? 0;
      out[d + 3] = alphas?.[index] ?? 255;
    } else if (type === 0 || type === 4) {
      out[d] = out[d + 1] = out[d + 2] = rows[s] as number;
      out[d + 3] = type === 4 ? (rows[s + 1] as number) : 255;
    } else {
      out[d] = rows[s] as number;
      out[d + 1] = rows[s + 1] as number;
      out[d + 2] = rows[s + 2] as number;
      out[d + 3] = type === 6 ? (rows[s + 3] as number) : 255;
    }
  }
  return { width, height, data: out };
}

/** Pixels as a PNG, colour with transparency, each row unfiltered. */
export function encodePng(image: Pixels): Uint8Array {
  const stride = image.width * 4;
  const raw = new Uint8Array(image.height * (stride + 1));
  for (let row = 0; row < image.height; row++) raw.set(image.data.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1);
  const chunk = (kind: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 6 }))), chunk('IEND', new Uint8Array())]);
}

/** The pixels turned a quarter clockwise `turns` times, then flipped, then cropped (in the turned pixels), as `drawPlan` draws them. */
export function transform(image: Pixels, edit: PictureEdit): Pixels {
  const seen = turnedSize(image.width, image.height, edit.turns);
  const crop = edit.crop ? clampCrop(edit.crop, seen.width, seen.height) : { x: 0, y: 0, width: seen.width, height: seen.height };
  const out = new Uint8ClampedArray(crop.width * crop.height * 4);
  const { width: w, height: h } = image;
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      // Where this pixel of the result is in the seen picture, before the flips undo themselves.
      let sx = x + crop.x;
      let sy = y + crop.y;
      if (edit.flipX) sx = seen.width - 1 - sx;
      if (edit.flipY) sy = seen.height - 1 - sy;
      // Back through the turns, to the picture's own pixels.
      let ox = sx;
      let oy = sy;
      if (edit.turns === 1) [ox, oy] = [sy, h - 1 - sx];
      else if (edit.turns === 2) [ox, oy] = [w - 1 - sx, h - 1 - sy];
      else if (edit.turns === 3) [ox, oy] = [w - 1 - sy, sx];
      const from = (oy * w + ox) * 4;
      const to = (y * crop.width + x) * 4;
      out[to] = image.data[from] as number;
      out[to + 1] = image.data[from + 1] as number;
      out[to + 2] = image.data[from + 2] as number;
      out[to + 3] = image.data[from + 3] as number;
    }
  }
  return { width: crop.width, height: crop.height, data: out };
}

/** Why a picture could not be edited: said to the agent as it is. */
export class CannotEdit extends Error {}

/**
 * The picture edited: its bytes (WebP, or PNG for a PNG) and its size. The
 * edit is in the picture's own pixels as it is shown (the width and height
 * the library lists); one that changes nothing is refused.
 */
export async function editPicture(bytes: Uint8Array, edit: PictureEdit): Promise<Uint8Array> {
  const ext = imageExt(bytes);
  if (!ext || ext === 'gif') throw new CannotEdit('only a PNG, JPEG, WebP or AVIF picture is edited: a GIF would keep only its first frame');
  const size = await pictureSize(bytes);
  if (!size) throw new CannotEdit('this picture cannot be read here');
  if (!pictureChanged(edit, size.width, size.height)) throw new CannotEdit('the edit changes nothing');
  // Read no larger than a photograph is kept (EDIT_LONG_EDGE): the crop is said in the picture's own pixels, and scaled to these.
  const readWidth = Math.max(1, Math.round(size.width * Math.min(1, EDIT_LONG_EDGE / Math.max(size.width, size.height))));
  const png = await pngPicture(bytes, readWidth);
  const read = png ? decodePng(png) : null;
  if (!read) throw new CannotEdit('this picture cannot be read here');
  const s = read.width / size.width;
  const seen = turnedSize(size.width, size.height, edit.turns);
  const crop = edit.crop ? clampCrop(edit.crop, seen.width, seen.height) : null;
  const scaled = crop ? { x: Math.round(crop.x * s), y: Math.round(crop.y * s), width: Math.max(1, Math.round(crop.width * s)), height: Math.max(1, Math.round(crop.height * s)) } : null;
  const made = transform(read, { ...edit, crop: scaled });
  if (edit.tone && toneChanged(edit.tone)) applyTone(made.data, toneMatrix(edit.tone));
  const asked = askedWidth(edit, crop?.width ?? seen.width);
  const width = Math.min(made.width, asked ?? made.width);
  const drawn = encodePng(made);
  const out = ext === 'png' ? await pngPicture(drawn, width) : await webpPicture(drawn, width);
  if (!out) throw new CannotEdit('the edited picture could not be made');
  return out;
}

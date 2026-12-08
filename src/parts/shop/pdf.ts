/**
 * A small PDF writer of the program's own (ADR 0122 d2): pages of text,
 * lines and filled boxes, in a TrueType typeface embedded with only the
 * glyphs a document uses, so that every letter of every language it carries
 * prints, and copies, as written. No dependency, no file system: the same on a
 * server and on Cloudflare.
 *
 * It is what an invoice needs and nothing more: no pictures, no kerning, no
 * text that flows by itself (the caller places each line; `wrap` breaks one).
 */
import { deflateSync, inflateSync } from 'node:zlib';

/** A TrueType face, read once: what drawing and embedding it need. */
export interface Face {
  name: string;
  bytes: Uint8Array;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  bbox: [number, number, number, number];
  glyphs: number;
  /** A character's glyph; absent: the face has none. */
  glyphOf: Map<number, number>;
  /** Each glyph's advance, in the face's units. */
  advance: number[];
  tables: Map<string, { offset: number; length: number }>;
  longLoca: boolean;
}

const u16 = (b: Uint8Array, at: number): number => (b[at] as number) * 256 + (b[at + 1] as number);
const i16 = (b: Uint8Array, at: number): number => {
  const v = u16(b, at);
  return v >= 0x8000 ? v - 0x10000 : v;
};
const u32 = (b: Uint8Array, at: number): number => u16(b, at) * 65536 + u16(b, at + 2);

/** Reads a TrueType face (glyf outlines, not CFF). */
export function readFace(bytes: Uint8Array, name: string): Face {
  if (u32(bytes, 0) !== 0x00010000) throw new Error('not a TrueType face');
  const tables = new Map<string, { offset: number; length: number }>();
  const count = u16(bytes, 4);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    tables.set(tag, { offset: u32(bytes, at + 8), length: u32(bytes, at + 12) });
  }
  const table = (tag: string): number => {
    const t = tables.get(tag);
    if (!t) throw new Error(`the face has no ${tag} table`);
    return t.offset;
  };
  const head = table('head');
  const hhea = table('hhea');
  const glyphs = u16(bytes, table('maxp') + 4);
  const metrics = u16(bytes, hhea + 34);
  const hmtx = table('hmtx');
  const advance: number[] = [];
  for (let g = 0; g < glyphs; g++) advance.push(u16(bytes, hmtx + Math.min(g, metrics - 1) * 4));
  const glyphOf = new Map<number, number>();
  // A face cut down for a PDF (subsetFace) has no characters: its glyphs are named by number.
  const cmap = tables.get('cmap')?.offset ?? -1;
  let best = -1;
  let format = 0;
  for (let i = 0; cmap >= 0 && i < u16(bytes, cmap + 2); i++) {
    const at = cmap + 4 + i * 8;
    const platform = u16(bytes, at);
    const encoding = u16(bytes, at + 2);
    const sub = cmap + u32(bytes, at + 4);
    const f = u16(bytes, sub);
    if (platform === 3 && encoding === 10 && f === 12) {
      best = sub;
      format = 12;
      break;
    }
    if (((platform === 3 && encoding === 1) || platform === 0) && f === 4 && format !== 12) {
      best = sub;
      format = 4;
    }
  }
  if (best < 0 && cmap >= 0) throw new Error('the face has no Unicode cmap');
  if (format === 12) {
    const groups = u32(bytes, best + 12);
    for (let i = 0; i < groups; i++) {
      const at = best + 16 + i * 12;
      const start = u32(bytes, at);
      const end = u32(bytes, at + 4);
      const first = u32(bytes, at + 8);
      for (let c = start; c <= end; c++) glyphOf.set(c, first + c - start);
    }
  } else if (format === 4) {
    const segments = u16(bytes, best + 6) / 2;
    const ends = best + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const end = u16(bytes, ends + s * 2);
      const start = u16(bytes, starts + s * 2);
      const delta = u16(bytes, deltas + s * 2);
      const range = u16(bytes, ranges + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let g: number;
        if (range === 0) g = (c + delta) & 0xffff;
        else {
          const at = ranges + s * 2 + range + (c - start) * 2;
          g = u16(bytes, at);
          if (g !== 0) g = (g + delta) & 0xffff;
        }
        if (g) glyphOf.set(c, g);
      }
    }
  }
  return {
    name,
    bytes,
    unitsPerEm: u16(bytes, head + 18),
    ascent: i16(bytes, hhea + 4),
    descent: i16(bytes, hhea + 6),
    bbox: [i16(bytes, head + 36), i16(bytes, head + 38), i16(bytes, head + 40), i16(bytes, head + 42)],
    glyphs,
    glyphOf,
    advance,
    tables,
    longLoca: i16(bytes, head + 50) === 1,
  };
}

/** Where a glyph's outline is in `glyf`, from `loca`. */
function outline(face: Face, glyph: number): [number, number] {
  const loca = (face.tables.get('loca') as { offset: number }).offset;
  const at = (g: number): number => (face.longLoca ? u32(face.bytes, loca + g * 4) : u16(face.bytes, loca + g * 2) * 2);
  return [at(glyph), at(glyph + 1)];
}

/** The glyphs a composite glyph is drawn from. */
function parts(face: Face, glyph: number): number[] {
  const glyf = (face.tables.get('glyf') as { offset: number }).offset;
  const [from, to] = outline(face, glyph);
  if (to <= from || i16(face.bytes, glyf + from) >= 0) return [];
  const out: number[] = [];
  let at = glyf + from + 10;
  for (;;) {
    const flags = u16(face.bytes, at);
    out.push(u16(face.bytes, at + 2));
    at += 4 + (flags & 0x1 ? 4 : 2) + (flags & 0x8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
    if (!(flags & 0x20)) return out;
  }
}

const checksum = (b: Uint8Array): number => {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + ((b[i] ?? 0) * 0x1000000 + (b[i + 1] ?? 0) * 0x10000 + (b[i + 2] ?? 0) * 0x100 + (b[i + 3] ?? 0))) % 0x100000000;
  return sum;
};

/**
 * The face with only these glyphs' outlines (and those they are drawn
 * from): every other glyph keeps its number and its width, and is empty. What
 * a PDF that names glyphs by number needs, at a fraction of the size.
 */
export function subsetFace(face: Face, used: Iterable<number>): Uint8Array {
  const keep = new Set<number>([0]);
  const todo = [...used];
  while (todo.length) {
    const g = todo.pop() as number;
    if (keep.has(g) || g >= face.glyphs) continue;
    keep.add(g);
    todo.push(...parts(face, g));
  }
  for (const g of [...keep]) for (const p of parts(face, g)) keep.add(p);
  const glyf = (face.tables.get('glyf') as { offset: number }).offset;
  const pieces: Uint8Array[] = [];
  const loca = new Uint8Array((face.glyphs + 1) * 4);
  const view = new DataView(loca.buffer);
  let size = 0;
  for (let g = 0; g < face.glyphs; g++) {
    view.setUint32(g * 4, size);
    if (!keep.has(g)) continue;
    const [from, to] = outline(face, g);
    if (to <= from) continue;
    const piece = face.bytes.subarray(glyf + from, glyf + to);
    const padded = new Uint8Array(Math.ceil(piece.length / 4) * 4);
    padded.set(piece);
    pieces.push(padded);
    size += padded.length;
  }
  view.setUint32(face.glyphs * 4, size);
  const glyfOut = new Uint8Array(size);
  let at = 0;
  for (const p of pieces) {
    glyfOut.set(p, at);
    at += p.length;
  }
  const copy = (tag: string): Uint8Array | null => {
    const t = face.tables.get(tag);
    return t ? face.bytes.slice(t.offset, t.offset + t.length) : null;
  };
  const head = copy('head') as Uint8Array;
  new DataView(head.buffer).setUint32(8, 0);
  new DataView(head.buffer).setInt16(50, 1);
  const out = new Map<string, Uint8Array>([
    ['glyf', glyfOut],
    ['head', head],
    ['hhea', copy('hhea') as Uint8Array],
    ['hmtx', copy('hmtx') as Uint8Array],
    ['loca', loca],
    ['maxp', copy('maxp') as Uint8Array],
  ]);
  for (const tag of ['cvt ', 'fpgm', 'prep']) {
    const t = copy(tag);
    if (t) out.set(tag, t);
  }
  const tags = [...out.keys()].sort();
  const pow = 2 ** Math.floor(Math.log2(tags.length));
  let length = 12 + tags.length * 16;
  for (const tag of tags) length += Math.ceil((out.get(tag) as Uint8Array).length / 4) * 4;
  const font = new Uint8Array(length);
  const fv = new DataView(font.buffer);
  fv.setUint32(0, 0x00010000);
  fv.setUint16(4, tags.length);
  fv.setUint16(6, pow * 16);
  fv.setUint16(8, Math.log2(pow));
  fv.setUint16(10, tags.length * 16 - pow * 16);
  let offset = 12 + tags.length * 16;
  tags.forEach((tag, i) => {
    const data = out.get(tag) as Uint8Array;
    const rec = 12 + i * 16;
    for (let c = 0; c < 4; c++) font[rec + c] = tag.charCodeAt(c);
    fv.setUint32(rec + 4, checksum(data));
    fv.setUint32(rec + 8, offset);
    fv.setUint32(rec + 12, data.length);
    font.set(data, offset);
    offset += Math.ceil(data.length / 4) * 4;
  });
  const headAt = 12 + tags.length * 16 + tags.slice(0, tags.indexOf('head')).reduce((n, t) => n + Math.ceil((out.get(t) as Uint8Array).length / 4) * 4, 0);
  fv.setUint32(headAt + 8, (0xb1b0afba - checksum(font) + 0x100000000) % 0x100000000);
  return font;
}

/** A colour as three numbers from 0 to 1. */
export type Rgb = [number, number, number];

const num = (n: number): string => (Math.round(n * 100) / 100).toString();

/** A picture as a PDF draws it: its pixels as RGB, and its transparency apart, both compressed (ADR 0124 d5). */
export interface PdfImage {
  width: number;
  height: number;
  rgb: Uint8Array;
  alpha: Uint8Array | null;
}

/**
 * A PNG made ready for a PDF: 8 bits a channel, not interlaced, grey or
 * colour, with or without transparency (as Bun's library and Cloudflare's
 * Images binding write one). Null for any other PNG: the invoice is drawn
 * without the picture rather than wrong.
 */
export function pdfImageOf(png: Uint8Array): PdfImage | null {
  const sign = [137, 80, 78, 71, 13, 10, 26, 10];
  if (png.length < 33 || sign.some((b, i) => png[i] !== b)) return null;
  let at = 8;
  let width = 0;
  let height = 0;
  let type = -1;
  const data: Uint8Array[] = [];
  while (at + 8 <= png.length) {
    const length = u32(png, at);
    const kind = String.fromCharCode(png[at + 4] as number, png[at + 5] as number, png[at + 6] as number, png[at + 7] as number);
    const body = png.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = u32(body, 0);
      height = u32(body, 4);
      type = body[9] as number;
      if (body[8] !== 8 || body[12] !== 0 || ![0, 2, 4, 6].includes(type)) return null;
    } else if (kind === 'IDAT') data.push(body);
    else if (kind === 'IEND') break;
    at += 12 + length;
  }
  if (!width || !height || width > 4000 || height > 4000 || !data.length) return null;
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type as 0 | 2 | 4 | 6];
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(inflateSync(Buffer.concat(data)));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  // The rows unfiltered (PNG's five filters), each pixel then split into its colour and its transparency.
  const pixels = new Uint8Array(height * stride);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)] as number;
    const from = row * (stride + 1) + 1;
    const to = row * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[from + i] as number;
      const a = i >= channels ? (pixels[to + i - channels] as number) : 0;
      const b = row ? (pixels[to - stride + i] as number) : 0;
      const c = row && i >= channels ? (pixels[to - stride + i - channels] as number) : 0;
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
      pixels[to + i] = value & 255;
    }
  }
  const grey = type === 0 || type === 4;
  const hasAlpha = type === 4 || type === 6;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = hasAlpha ? new Uint8Array(width * height) : null;
  for (let p = 0; p < width * height; p++) {
    const at = p * channels;
    rgb[p * 3] = pixels[at] as number;
    rgb[p * 3 + 1] = pixels[grey ? at : at + 1] as number;
    rgb[p * 3 + 2] = pixels[grey ? at : at + 2] as number;
    if (alpha) alpha[p] = pixels[at + channels - 1] as number;
  }
  const opaque = alpha?.every((v) => v === 255) ?? true;
  return { width, height, rgb: new Uint8Array(deflateSync(rgb)), alpha: alpha && !opaque ? new Uint8Array(deflateSync(alpha)) : null };
}

/** One page: what is drawn on it, in PDF's own words, from the bottom left in points. */
export class PdfPage {
  readonly ops: string[] = [];
  constructor(
    private readonly doc: Pdf,
    readonly width: number,
    readonly height: number,
  ) {}

  /** Text on one line, its baseline at y (from the top); `align` against x. */
  text(x: number, y: number, words: string, options: { size?: number; bold?: boolean; color?: Rgb; align?: 'left' | 'right' | 'center' } = {}): void {
    const size = options.size ?? 10;
    const face = options.bold ? 1 : 0;
    const width = this.doc.width(words, size, options.bold);
    const left = options.align === 'right' ? x - width : options.align === 'center' ? x - width / 2 : x;
    const [r, g, b] = options.color ?? [0, 0, 0];
    this.ops.push(`BT ${num(r)} ${num(g)} ${num(b)} rg /F${face + 1} ${num(size)} Tf ${num(left)} ${num(this.height - y)} Td <${this.doc.encode(words, face)}> Tj ET`);
  }

  /** A straight line from one point to another (from the top). */
  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, color: Rgb = [0.75, 0.75, 0.75]): void {
    this.ops.push(`${num(color[0])} ${num(color[1])} ${num(color[2])} RG ${num(width)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  /** A picture, its top left at x, y, drawn w by h points. */
  image(x: number, y: number, w: number, h: number, picture: PdfImage): void {
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /Im${this.doc.imageIndex(picture)} Do Q`);
  }

  /** A filled box, its top left at x, y. */
  box(x: number, y: number, w: number, h: number, color: Rgb): void {
    this.ops.push(`${num(color[0])} ${num(color[1])} ${num(color[2])} rg ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f`);
  }
}

/** A4, in points. */
export const A4: [number, number] = [595.28, 841.89];

/** A document of pages, in a regular and a bold face. */
export class Pdf {
  private readonly pages: PdfPage[] = [];
  private readonly used: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
  private readonly images: PdfImage[] = [];

  constructor(
    private readonly faces: [Face, Face],
    private readonly info: { title: string; author?: string; created?: Date } = { title: '' },
  ) {}

  page(size: [number, number] = A4): PdfPage {
    const page = new PdfPage(this, size[0], size[1]);
    this.pages.push(page);
    return page;
  }

  private glyph(face: Face, code: number): number {
    return face.glyphOf.get(code) ?? face.glyphOf.get(0xfffd) ?? face.glyphOf.get(63) ?? 0;
  }

  /** The number a picture is drawn by, the same for each page that draws it. */
  imageIndex(picture: PdfImage): number {
    let at = this.images.indexOf(picture);
    if (at < 0) at = this.images.push(picture) - 1;
    return at + 1;
  }

  /** How wide words are, in points. */
  width(words: string, size: number, bold = false): number {
    const face = this.faces[bold ? 1 : 0];
    let units = 0;
    for (const ch of words) units += face.advance[this.glyph(face, ch.codePointAt(0) as number)] ?? 0;
    return (units * size) / face.unitsPerEm;
  }

  /** Words broken into lines no wider than `max` points; a word wider than a line is cut. */
  wrap(words: string, size: number, max: number, bold = false): string[] {
    const lines: string[] = [];
    for (const paragraph of words.split('\n')) {
      let current = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const tried = current ? `${current} ${word}` : word;
        if (this.width(tried, size, bold) <= max) {
          current = tried;
          continue;
        }
        if (current) lines.push(current);
        current = word;
        while (this.width(current, size, bold) > max && current.length > 1) {
          let cut = current.length - 1;
          while (cut > 1 && this.width(current.slice(0, cut), size, bold) > max) cut--;
          lines.push(current.slice(0, cut));
          current = current.slice(cut);
        }
      }
      lines.push(current);
    }
    return lines;
  }

  /** Words as the glyphs' numbers, four hex digits each, remembering which characters were drawn. */
  encode(words: string, which: 0 | 1): string {
    const face = this.faces[which];
    let out = '';
    for (const ch of words) {
      const code = ch.codePointAt(0) as number;
      const g = this.glyph(face, code);
      if (!this.used[which].has(g)) this.used[which].set(g, face.glyphOf.has(code) ? code : 0xfffd);
      out += g.toString(16).padStart(4, '0');
    }
    return out;
  }

  /** The document, as bytes. */
  bytes(): Uint8Array {
    const enc = new TextEncoder();
    const objects: (Uint8Array | string)[] = [];
    const add = (body: Uint8Array | string): number => objects.push(body);
    const stream = (dict: string, data: Uint8Array | string): Uint8Array => {
      const bytes = typeof data === 'string' ? enc.encode(data) : data;
      const headPart = enc.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`);
      const tail = enc.encode('\nendstream');
      const out = new Uint8Array(headPart.length + bytes.length + tail.length);
      out.set(headPart);
      out.set(bytes, headPart.length);
      out.set(tail, headPart.length + bytes.length);
      return out;
    };
    const catalog = add('');
    const pagesAt = add('');
    const fontRefs: number[] = [];
    this.faces.forEach((face, i) => {
      const used = this.used[i as 0 | 1];
      const scale = 1000 / face.unitsPerEm;
      const tag = `UHLAK${String.fromCharCode(65 + i)}+${face.name}`;
      const file = add(stream('', subsetFace(face, used.keys())));
      const descriptor = add(
        `<< /Type /FontDescriptor /FontName /${tag} /Flags 32 /FontBBox [${face.bbox.map((n) => Math.round(n * scale)).join(' ')}] /ItalicAngle 0 /Ascent ${Math.round(face.ascent * scale)} /Descent ${Math.round(face.descent * scale)} /CapHeight ${Math.round(face.ascent * scale * 0.7)} /StemV ${i ? 140 : 80} /FontFile2 ${file} 0 R >>`,
      );
      const gids = [...used.keys()].sort((a, b) => a - b);
      const widths = gids.map((g) => `${g} [${Math.round((face.advance[g] ?? 0) * scale)}]`).join(' ');
      const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${tag} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /W [${widths}] /CIDToGIDMap /Identity >>`);
      const utf16 = (code: number): string => {
        if (code < 0x10000) return code.toString(16).padStart(4, '0');
        const c = code - 0x10000;
        return ((0xd800 + (c >> 10)).toString(16) + (0xdc00 + (c & 0x3ff)).toString(16)).padStart(8, '0');
      };
      const chars: string[] = [];
      for (let at = 0; at < gids.length; at += 100) {
        const chunk = gids.slice(at, at + 100);
        chars.push(`${chunk.length} beginbfchar\n${chunk.map((g) => `<${g.toString(16).padStart(4, '0')}> <${utf16(used.get(g) as number)}>`).join('\n')}\nendbfchar`);
      }
      const cmap =
        '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
        `1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${chars.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
      const unicode = add(stream('', cmap));
      fontRefs.push(add(`<< /Type /Font /Subtype /Type0 /BaseFont /${tag} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`));
    });
    const imageRefs = this.images.map((picture) => {
      const size = `/Width ${picture.width} /Height ${picture.height} /BitsPerComponent 8`;
      const mask = picture.alpha ? add(stream(`/Type /XObject /Subtype /Image ${size} /ColorSpace /DeviceGray /Filter /FlateDecode`, picture.alpha)) : 0;
      return add(stream(`/Type /XObject /Subtype /Image ${size} /ColorSpace /DeviceRGB /Filter /FlateDecode${mask ? ` /SMask ${mask} 0 R` : ''}`, picture.rgb));
    });
    const xobjects = imageRefs.length ? ` /XObject << ${imageRefs.map((ref, i) => `/Im${i + 1} ${ref} 0 R`).join(' ')} >>` : '';
    const kids: number[] = [];
    for (const page of this.pages) {
      const content = add(stream('', page.ops.join('\n')));
      kids.push(add(`<< /Type /Page /Parent ${pagesAt} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 ${fontRefs[0]} 0 R /F2 ${fontRefs[1]} 0 R >>${xobjects} >> /Contents ${content} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesAt} 0 R >>`;
    objects[pagesAt - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    // Words in the information dictionary, as UTF-16 with its mark, so any language reads right.
    const text = (words: string): string => {
      let hex = 'feff';
      for (let i = 0; i < words.length; i++) hex += words.charCodeAt(i).toString(16).padStart(4, '0');
      return `<${hex}>`;
    };
    const when = this.info.created ?? new Date();
    const stamp = `D:${when.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
    const info = add(`<< /Title ${text(this.info.title)}${this.info.author ? ` /Author ${text(this.info.author)}` : ''} /Producer (Uhlaka) /CreationDate (${stamp}) >>`);
    const chunks: Uint8Array[] = [enc.encode('%PDF-1.7\n%âãÏÓ\n')];
    let size = (chunks[0] as Uint8Array).length;
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(size);
      const head = enc.encode(`${i + 1} 0 obj\n`);
      const bodyBytes = typeof body === 'string' ? enc.encode(body) : body;
      const tail = enc.encode('\nendobj\n');
      chunks.push(head, bodyBytes, tail);
      size += head.length + bodyBytes.length + tail.length;
    });
    const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    chunks.push(enc.encode(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${size}\n%%EOF\n`));
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

/**
 * Files an author uploads: images (ADR 0005), and documents, sound and video
 * (ADR 0046).
 *
 * A file is what its bytes say it is, never what its name or the browser
 * claims. Only raster images are taken: an SVG is a document that can carry
 * script, and it would be served from the site's own address. For the same
 * reason there is no HTML, no text file and no program among the documents.
 */

export const IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
} as const;

/** What else the library holds (ADR 0046): documents a visitor downloads or reads, sound and video a page plays. */
export const FILE_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  /** Word, Excel and PowerPoint from before 2007 (ADR 0169 d7): an OLE2 compound file, told apart by its main stream. */
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  /** Captions for a video (ADR 0152 d6): WebVTT, text the browser reads into a track, never a page. */
  vtt: 'text/vtt',
} as const;

export const MEDIA_TYPES = { ...IMAGE_TYPES, ...FILE_TYPES } as const;

export type ImageExt = keyof typeof IMAGE_TYPES;
export type FileExt = keyof typeof FILE_TYPES;
export type MediaExt = keyof typeof MEDIA_TYPES;

/** What a stored file is for: a picture, a document, sound, video, or a video's captions. */
export type MediaKind = 'image' | 'document' | 'audio' | 'video' | 'captions';

export const mediaKindOf = (name: string): MediaKind => {
  const type: string = MEDIA_TYPES[name.split('.').pop() as MediaExt] ?? '';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (type === 'text/vtt') return 'captions';
  return 'document';
};

/** The most one image may weigh. */
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The most each kind of file may weigh (ADR 0046 d3). Files live in the site's
 * database, so a long film belongs on a video service and is shown with a link.
 */
export const MAX_BYTES: Record<MediaKind, number> = {
  image: MEDIA_MAX_BYTES,
  document: 25 * 1024 * 1024,
  audio: 50 * 1024 * 1024,
  video: 100 * 1024 * 1024,
  captions: 1024 * 1024,
};

/** The most any upload may weigh: what the server reads before it knows what the file is. */
export const UPLOAD_MAX_BYTES = Math.max(...Object.values(MAX_BYTES));

const ascii = (bytes: Uint8Array, from: number, length: number): string => String.fromCharCode(...bytes.subarray(from, from + length));

/** The image format these bytes are in, or null when they are not an image we take. */
export function imageExt(bytes: Uint8Array): ImageExt | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (ascii(bytes, 4, 4) === 'ftyp' && (ascii(bytes, 8, 4) === 'avif' || ascii(bytes, 8, 4) === 'avis')) return 'avif';
  return null;
}

/** True when `needle` appears in the first `within` bytes. */
function holds(bytes: Uint8Array, needle: string, within = bytes.length): boolean {
  const end = Math.min(bytes.length, within) - needle.length;
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}

/**
 * What a ZIP file holds, by the names of its first entries: a Word, Excel or
 * PowerPoint file, an OpenDocument file (whose first entry names its type), or
 * an archive of anything else.
 */
function zipExt(bytes: Uint8Array): FileExt {
  const odf = /^mimetype(application\/vnd\.oasis\.opendocument\.(text|spreadsheet|presentation))/.exec(ascii(bytes, 30, 90));
  if (odf) return ({ text: 'odt', spreadsheet: 'ods', presentation: 'odp' } as const)[odf[2] as 'text'];
  if (holds(bytes, '[Content_Types].xml', 64 * 1024)) {
    if (holds(bytes, 'word/')) return 'docx';
    if (holds(bytes, 'xl/')) return 'xlsx';
    if (holds(bytes, 'ppt/')) return 'pptx';
  }
  return 'zip';
}

/** The streams that make an OLE2 file a Word, Excel or PowerPoint file, by name (ADR 0169 d7). */
const OLE_STREAMS: Record<string, FileExt> = { worddocument: 'doc', workbook: 'xls', book: 'xls', 'powerpoint document': 'ppt' };

/**
 * What an OLE2 compound file is, by the names in its directory: a Word, Excel
 * or PowerPoint file from before 2007, or null for anything else made the same
 * way (an installer, a mail, a drawing). The directory's sectors are followed
 * through the allocation table the header names; a file that does not read is
 * not taken.
 */
function oleExt(bytes: Uint8Array): FileExt | null {
  if (bytes.length < 512) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shift = view.getUint16(0x1e, true);
  if (shift !== 9 && shift !== 12) return null;
  const size = 1 << shift;
  const sector = (n: number): number => (n + 1) * size;
  // The allocation table's sectors: the first 109 are listed in the header, which is enough for files up to about 6.8 MB of 512-byte sectors, 3.5 GB of 4 KB ones.
  const tables: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = view.getUint32(0x4c + i * 4, true);
    if (n >= 0xfffffffa) break;
    tables.push(n);
  }
  const next = (n: number): number => {
    const per = size / 4;
    const table = tables[Math.floor(n / per)];
    if (table === undefined || sector(table) + size > bytes.length) return 0xfffffffe;
    return view.getUint32(sector(table) + (n % per) * 4, true);
  };
  let n = view.getUint32(0x30, true);
  for (let steps = 0; n < 0xfffffffa && steps < 4096; steps++, n = next(n)) {
    const at = sector(n);
    if (at + size > bytes.length) return null;
    for (let entry = at; entry < at + size; entry += 128) {
      const length = view.getUint16(entry + 0x40, true);
      if (length < 2 || length > 64 || bytes[entry + 0x42] !== 2) continue; // a stream, with a name
      let name = '';
      for (let i = 0; i < length - 2; i += 2) name += String.fromCharCode(view.getUint16(entry + i, true));
      const ext = OLE_STREAMS[name.toLowerCase()];
      if (ext) return ext;
    }
  }
  return null;
}

/** The kind of document, sound or video these bytes are, or null when they are not one we take (ADR 0046). */
export function fileExt(bytes: Uint8Array): FileExt | null {
  if (bytes.length < 12) return null;
  // WebVTT (ADR 0152 d6): "WEBVTT", after a byte order mark or not, then a space, a tab or a line's end; and text, never a NUL.
  const from = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  if (ascii(bytes, from, 6) === 'WEBVTT' && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[from + 6] ?? 0) && !bytes.subarray(0, 4096).includes(0)) return 'vtt';
  if (ascii(bytes, 0, 5) === '%PDF-') return 'pdf';
  if (ascii(bytes, 0, 4) === 'PK\x03\x04') return zipExt(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 && bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1) return oleExt(bytes);
  if (ascii(bytes, 0, 3) === 'ID3') return 'mp3';
  // An MP3 without tags starts with a frame: eleven bits set, then MPEG layer III.
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe6) === 0xe2) return 'mp3';
  if (ascii(bytes, 0, 4) === 'OggS') return 'ogg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') return 'wav';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return holds(bytes, 'webm', 64) ? 'webm' : null;
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'M4A ' || brand === 'M4B ') return 'm4a';
    if (['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V '].includes(brand)) return 'mp4';
  }
  return null;
}

/** What these bytes are, as the library stores them: an image first, then any other file it takes. */
export const mediaExt = (bytes: Uint8Array): MediaExt | null => imageExt(bytes) ?? fileExt(bytes);

const NAME = new RegExp(`^[a-f0-9]{32}\\.(${Object.keys(MEDIA_TYPES).join('|')})$`);

/** A stored file is named by its contents: `<hash>.<format>`. */
export const isMediaName = (v: unknown): v is string => typeof v === 'string' && NAME.test(v);

export const MEDIA_PREFIX = '/media/';

export const mediaPath = (name: string): string => `${MEDIA_PREFIX}${name}`;

/** The stored image an address points at, or null for an address elsewhere. */
export function mediaNameOf(src: string): string | null {
  if (!src.startsWith(MEDIA_PREFIX)) return null;
  const name = src.slice(MEDIA_PREFIX.length);
  return isMediaName(name) ? name : null;
}

/** How wide and high an image is, read from its bytes; null when they do not say. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const ext = imageExt(bytes);
  const at = (i: number): number => bytes[i] ?? 0;
  const be16 = (i: number): number => (at(i) << 8) | at(i + 1);
  const be32 = (i: number): number => ((at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3)) >>> 0;
  const le16 = (i: number): number => at(i) | (at(i + 1) << 8);
  const le24 = (i: number): number => at(i) | (at(i + 1) << 8) | (at(i + 2) << 16);
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  switch (ext) {
    case 'png':
      return bytes.length >= 24 ? size(be32(16), be32(20)) : null;
    case 'gif':
      return size(le16(6), le16(8));
    case 'webp': {
      const chunk = ascii(bytes, 12, 4);
      if (chunk === 'VP8 ' && bytes.length >= 30) return size(le16(26) & 0x3fff, le16(28) & 0x3fff);
      if (chunk === 'VP8L' && bytes.length >= 25) return size(1 + (((at(22) & 0x3f) << 8) | at(21)), 1 + (((at(24) & 0x0f) << 10) | (at(23) << 2) | ((at(22) & 0xc0) >> 6)));
      if (chunk === 'VP8X' && bytes.length >= 30) return size(1 + le24(24), 1 + le24(27));
      return null;
    }
    case 'jpg': {
      // The frame header (SOF) holds the size; every segment before it says how long it is.
      let i = 2;
      while (i + 9 < bytes.length) {
        if (at(i) !== 0xff) return null;
        const marker = at(i + 1);
        if (marker === 0xff) {
          i++;
          continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(be16(i + 7), be16(i + 5));
        i += 2 + be16(i + 2);
      }
      return null;
    }
    case 'avif': {
      // The first 'ispe' property is the picture's own size.
      for (let i = 4; i + 16 <= bytes.length; i++) if (at(i) === 0x69 && ascii(bytes, i, 4) === 'ispe') return size(be32(i + 8), be32(i + 12));
      return null;
    }
    default:
      return null;
  }
}

/**
 * Smaller copies of a picture (ADR 0005 d8): a phone is sent the one that fits
 * its screen. The server makes them, as WebP, whatever way the picture came in
 * (ADR 0100 d3); a copy a browser made before is kept as it is.
 */
export const VARIANT_WIDTHS = [480, 960, 1600] as const;

const VARIANT = /^([a-f0-9]{32})-(\d{2,4})\.(webp|jpg)$/;

/** A smaller copy is named after its picture and its width: `<hash>-<width>.<format>`. */
export const variantName = (name: string, width: number, ext: 'webp' | 'jpg'): string => `${name.split('.')[0]}-${width}.${ext}`;

/** The picture a smaller copy belongs to (by its hash) and how wide it is; null for any other name. */
export function variantOf(name: string): { hash: string; width: number } | null {
  const match = VARIANT.exec(name);
  return match ? { hash: match[1] as string, width: Number(match[2]) } : null;
}

/** A picture a browser can draw again without losing anything: not a GIF or an AVIF, which may move. */
export const canVary = (name: string): boolean => /\.(png|jpg|webp)$/.test(name);

/** The widths a picture this wide gets smaller copies at. */
export const wantedWidths = (width: number): number[] => VARIANT_WIDTHS.filter((w) => w < width);

/**
 * The point of a picture that stays in sight when a page crops it (ADR 0100
 * d4): from the left and from the top, in percent. The middle when none is set.
 */
export interface Focus {
  x: number;
  y: number;
}

export const CENTRE: Focus = { x: 50, y: 50 };

/** A point as it is kept: two whole numbers from 0 to 100; null for anything else. */
export function cleanFocus(value: unknown): Focus | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y } = value as Record<string, unknown>;
  const one = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : null);
  const cx = one(x);
  const cy = one(y);
  return cx === null || cy === null ? null : { x: cx, y: cy };
}

/** What the site knows of a stored picture: its size, its smaller copies by name, and its point (ADR 0100 d4). */
export interface MediaSize {
  width: number;
  height: number;
  variants: string[];
  focus?: Focus;
}

/**
 * What a page needs to offer each picture at the right size: the stored
 * pictures' sizes, and how wide the style's widths are. Filled in to draw a
 * page for export, never kept.
 */
export interface Pictures {
  sizes: Record<string, MediaSize>;
  /** The style's width tokens: narrow, content, wide. */
  widths: Record<string, string>;
}

/** How much of the width a picture takes where it is drawn. */
export type Share = 'full' | 'half' | 'card' | 'thumb';

/** Block types drawn wide by default (base.css), unless the layout says otherwise. */
const WIDE_BLOCKS = new Set(['hero', 'gallery', 'pricing']);

const ABSOLUTE = /^\d{1,4}(\.\d{1,4})?(rem|px|vw)$/;

/**
 * How wide the content runs, as a length a `sizes` attribute can read: from
 * the layout (ADR 0035), and from the block's own width when it sets one.
 */
export function measureFor(widths: Record<string, string>, layout: string, type = '', maxWidth?: { token: string } | { value: string }): string {
  const token = (name: string): string => (ABSOLUTE.test(widths[name] ?? '') ? (widths[name] as string) : '100vw');
  if (maxWidth) {
    const own = 'token' in maxWidth ? widths[maxWidth.token] : maxWidth.value;
    if (own && ABSOLUTE.test(own)) return own;
  }
  if (layout === 'full') return '100vw';
  if (layout === 'narrow') return token('narrow');
  if (layout === 'wide' || WIDE_BLOCKS.has(type)) return token('wide');
  return token('content');
}

/** The attributes that let a browser pick the right copy and keep the page from jumping while it loads. */
export function pictureAttrs(
  pictures: Pictures | undefined,
  src: string,
  measure: string,
  share: Share,
): { width?: number; height?: number; srcset?: string; sizes?: string; style?: string } {
  const name = mediaNameOf(src);
  const known = name ? pictures?.sizes[name] : undefined;
  if (!known) return {};
  // Where a page crops the picture, its point stays in sight; the middle is what a browser keeps anyway.
  const focus = known.focus && (known.focus.x !== CENTRE.x || known.focus.y !== CENTRE.y) ? { style: `object-position:${known.focus.x}% ${known.focus.y}%` } : {};
  const variants = known.variants
    .map((v) => ({ v, width: variantOf(v)?.width ?? 0 }))
    .filter((c) => c.width > 0 && c.width < known.width)
    .sort((a, b) => a.width - b.width);
  if (!variants.length) return { width: known.width, height: known.height, ...focus };
  const full = measure === '100vw' ? '100vw' : `min(100vw, ${measure})`;
  const sizes = { full, half: `(max-width: 40rem) 100vw, calc(${full} / 2)`, card: '(max-width: 30rem) 100vw, 20rem', thumb: '6rem' }[share];
  return {
    width: known.width,
    height: known.height,
    srcset: [...variants.map((c) => `${mediaPath(c.v)} ${c.width}w`), `${src} ${known.width}w`].join(', '),
    sizes,
    ...focus,
  };
}

/**
 * A value of a page, an entry or the settings with one file of the library put
 * in another's place everywhere in it (ADR 0144 d1): a picture's `src`, a
 * link's or a file's address. A picture whose words are the old file's own
 * (as the library gave them) takes the new file's; words written for that
 * place stay. `count` says how many places changed; nothing else is touched.
 */
export function replaceMediaIn(value: unknown, from: string, to: string, alts: { from: string; to: string } = { from: '', to: '' }): { value: unknown; count: number } {
  const old = mediaPath(from);
  const now = mediaPath(to);
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (v === old) {
      count++;
      return now;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(o)) out[key] = walk(inner);
    if (o.src === old && typeof o.alt === 'string' && alts.from && alts.to && o.alt === alts.from) out.alt = alts.to;
    return out;
  };
  const next = walk(value);
  return { value: count ? next : value, count };
}

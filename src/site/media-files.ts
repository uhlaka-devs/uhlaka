/**
 * Where the library's files are kept (ADR 0100): in a folder on the server by
 * default, or in an S3 storage when the owner chooses one. The database keeps
 * what a file is called, what it is and where it is used; the bytes are here.
 *
 * A file is named by its bytes (`<hash>.<format>`, a smaller copy
 * `<hash>-<width>.<format>`), so a name never comes to mean another file and
 * a file written twice is the same file.
 *
 * The smaller copies of a picture and their WebP are made here too, by the
 * server, with Bun's own image library, or by Cloudflare's Images binding in
 * the Worker (ADR 0116 d4): whatever way a picture came in (the admin, an
 * import, the API, an extension), it gets them.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { canVary, imageExt, MEDIA_TYPES, type MediaExt, wantedWidths } from '../core/index.ts';

/**
 * The storage the site's files go to when the host is too small for them (ADR 0086 d9; ADR 0100 d2):
 * an S3 storage, set as the backup's copy is (ADR 0051 d4), and the public
 * address it serves them from.
 */
export interface StorageSettings {
  /** Off by default: a beginner who never meets a limit never sees it. */
  on: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  /** Shown back as `***`. */
  secretAccessKey: string;
  /** The folder inside the bucket, ending in `/`. */
  prefix: string;
  /** Where visitors read the files: `https://media.example.com`, with no `/` at the end. */
  publicUrl: string;
  /**
   * A second bucket of the same storage, which nobody reads without the key,
   * for the files sold and the pictures in reviews (ADR 0162); empty: they
   * stay in the folder on the server. Never the public bucket.
   */
  privateBucket?: string;
}

/** The folder of the bucket the files go to, when none is given. */
export const STORAGE_PREFIX = 'media/';

const text = (value: unknown, max = 500): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** An address on the web, with no `/` at the end; anything else is nothing. */
const webAddress = (value: unknown): string => {
  const given = text(value).replace(/\/+$/, '');
  return /^https?:\/\/[^\s"'<>()\\]+$/.test(given) ? given : '';
};

/** The storage as it is kept: a bucket is what makes one (ADR 0086 d9). */
export function normalizeStorage(input: unknown): StorageSettings | null {
  const raw = (input && typeof input === 'object' ? input : null) as Record<string, unknown> | null;
  if (!raw || !text(raw.bucket)) return null;
  const prefix = text(raw.prefix, 200).replace(/\.\.+/g, '').replace(/[^a-zA-Z0-9_./-]/g, '').replace(/\/+/g, '/').replace(/^\//, '');
  return {
    on: raw.on === true,
    endpoint: webAddress(raw.endpoint),
    bucket: text(raw.bucket, 63).replace(/[^a-zA-Z0-9._-]/g, ''),
    region: text(raw.region, 40) || 'auto',
    accessKeyId: text(raw.accessKeyId, 200),
    secretAccessKey: text(raw.secretAccessKey, 200),
    prefix: prefix === '' ? STORAGE_PREFIX : prefix.endsWith('/') ? prefix : `${prefix}/`,
    publicUrl: webAddress(raw.publicUrl),
    privateBucket: text(raw.privateBucket, 63).replace(/[^a-zA-Z0-9._-]/g, ''),
  };
}

/**
 * The storage of the files sold and the pictures in reviews (ADR 0162), when
 * the owner named a private bucket: the same service, keys and folder, the
 * other bucket. Null when none is named.
 */
export function privateStorage(storage: StorageSettings | null): StorageSettings | null {
  return storage?.privateBucket ? { ...storage, bucket: storage.privateBucket, publicUrl: '' } : null;
}

/** Where the library's files are kept: a folder, an S3 storage, or memory for a site that lives in memory. */
export interface MediaFiles {
  /** `disk`, `s3`, `memory`, or `r2` on Cloudflare (ADR 0116 d4): what the admin names. */
  readonly kind: 'disk' | 's3' | 'memory' | 'r2';
  /** The folder, or the bucket and its folder: said to the owner, never a secret. */
  readonly where: string;
  /** The file, read only when it is sent; null when there is none. */
  read(name: string): Promise<Blob | null>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  /** Every file kept, by name. */
  names(): Promise<Set<string>>;
}

/** A name the library gives: a file, or a smaller copy of a picture. Nothing else is read or written. */
const NAME = /^[a-f0-9]{32}(-\d{2,4})?\.[a-z0-9]{2,4}$/;
const named = (name: string): boolean => NAME.test(name);

const typeOf = (name: string): string => MEDIA_TYPES[name.split('.').pop() as MediaExt] ?? 'application/octet-stream';

/**
 * Where the files of a site are kept on this computer (ADR 0100 d1):
 * UHLAKA_MEDIA; or, for a site that is a file, a folder beside it named after
 * it (`site.db` → `site-media`); or, for a database on a server, a folder
 * named after the database under `media` in the folder the program runs in
 * (`/var/lib/uhlaka/media/postgres-uhlaka`). Two sites never share one.
 */
export function mediaFolder(site: string, given = process.env.UHLAKA_MEDIA ?? ''): string {
  if (given) return resolve(given);
  const server = /^(postgres(?:ql)?|mysql|mariadb):\/\/[^/]*\/([^?#]*)/i.exec(site);
  if (server) {
    const kind = (server[1] as string).toLowerCase().startsWith('postgres') ? 'postgres' : 'mysql';
    const name = decodeURIComponent(server[2] as string).replace(/[^a-zA-Z0-9_-]/g, '') || 'site';
    return resolve('media', `${kind}-${name}`);
  }
  if (/^(postgres(ql)?|mysql|mariadb):/i.test(site)) return resolve('media', 'site');
  return `${resolve(site.replace(/^sqlite:\/\//i, '')).replace(/\.[^./\\]+$/, '')}-media`;
}

/**
 * A folder: each file under the first two letters of its name, so that no
 * folder holds a hundred thousand files. A file is written whole under
 * another name first, so a reader never meets half of one.
 */
export function diskFiles(root: string): MediaFiles {
  const path = (name: string): string => join(root, name.slice(0, 2), name);
  return {
    kind: 'disk',
    where: root,
    read: async (name) => {
      if (!named(name)) return null;
      const file = Bun.file(path(name), { type: typeOf(name) });
      return (await file.exists()) ? file : null;
    },
    write: async (name, bytes) => {
      if (!named(name)) throw new Error(`not a name of the library: ${name}`);
      const to = path(name);
      await mkdir(dirname(to), { recursive: true });
      const part = `${to}.${crypto.randomUUID().slice(0, 8)}.part`;
      await Bun.write(part, bytes);
      await rename(part, to);
    },
    remove: async (name) => {
      if (named(name)) await rm(path(name), { force: true });
    },
    names: async () => {
      const found = new Set<string>();
      if (!existsSync(root)) return found;
      for (const shard of await readdir(root)) {
        if (!/^[a-f0-9]{2}$/.test(shard)) continue;
        for (const name of await readdir(join(root, shard))) if (named(name)) found.add(name);
      }
      return found;
    },
  };
}

/** Memory: for a site that lives in memory (`:memory:`), as the tests make them. */
export function memoryFiles(): MediaFiles {
  const kept = new Map<string, Uint8Array>();
  return {
    kind: 'memory',
    where: 'memory',
    read: async (name) => {
      const bytes = kept.get(name);
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>], { type: typeOf(name) }) : null;
    },
    write: async (name, bytes) => {
      if (!named(name)) throw new Error(`not a name of the library: ${name}`);
      kept.set(name, new Uint8Array(bytes));
    },
    remove: async (name) => {
      kept.delete(name);
    },
    names: async () => new Set(kept.keys()),
  };
}

/** What the library uses of an R2 binding: Cloudflare's `R2Bucket`, said here so nothing is installed for it. */
export interface R2Bucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

/**
 * The library in a site's R2 bucket on Cloudflare (ADR 0116 d4): each file at
 * `media/<name>`, the same names as on disk.
 */
export function r2Files(bucket: R2Bucket): MediaFiles {
  const key = (name: string): string => `media/${name}`;
  return {
    kind: 'r2',
    where: 'R2',
    read: async (name) => {
      if (!named(name)) return null;
      const found = await bucket.get(key(name));
      return found ? new Blob([await found.arrayBuffer()], { type: typeOf(name) }) : null;
    },
    write: async (name, bytes) => {
      if (!named(name)) throw new Error(`not a name of the library: ${name}`);
      await bucket.put(key(name), bytes, { httpMetadata: { contentType: typeOf(name) } });
    },
    remove: async (name) => {
      if (named(name)) await bucket.delete(key(name));
    },
    names: async () => {
      const found = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix: 'media/', cursor, limit: 1000 });
        for (const object of page.objects) {
          const name = object.key.slice(6);
          if (named(name)) found.add(name);
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return found;
    },
  };
}

/**
 * An S3 storage (ADR 0100 d2): the same settings as the storage of a static
 * site (ADR 0086 d9), each file at `<folder><name>`, so a static upload to the
 * same bucket finds them there already. Only the keys the library names are
 * listed or removed; other files in the bucket stay.
 */
export function s3Files(storage: StorageSettings): MediaFiles {
  const client = new Bun.S3Client({
    endpoint: storage.endpoint || undefined,
    bucket: storage.bucket,
    region: storage.region,
    accessKeyId: storage.accessKeyId,
    secretAccessKey: storage.secretAccessKey,
  });
  const key = (name: string): string => `${storage.prefix}${name}`;
  return {
    kind: 's3',
    where: `${storage.bucket}/${storage.prefix}`,
    read: async (name) => {
      if (!named(name)) return null;
      // A file of a bucket knows its size only once asked (`stat`); cut to it, it is sent and read in parts like any other.
      const file = client.file(key(name), { type: typeOf(name) });
      const found = await file.stat().catch(() => null);
      return found ? file.slice(0, found.size, typeOf(name)) : null;
    },
    write: async (name, bytes) => {
      if (!named(name)) throw new Error(`not a name of the library: ${name}`);
      await client.write(key(name), bytes, { type: typeOf(name) });
    },
    remove: async (name) => {
      if (named(name)) await client.delete(key(name));
    },
    names: async () => {
      const found = new Set<string>();
      let continuationToken: string | undefined;
      do {
        const listed = await client.list({ prefix: storage.prefix, maxKeys: 1000, ...(continuationToken ? { continuationToken } : {}) });
        for (const item of listed.contents ?? []) {
          const name = item.key.slice(storage.prefix.length);
          if (named(name)) found.add(name);
        }
        continuationToken = listed.isTruncated ? listed.nextContinuationToken : undefined;
      } while (continuationToken);
      return found;
    },
  };
}

/** How good a smaller copy is: what most sites choose, a little under what the eye notices. */
export const WEBP_QUALITY = 80;

/**
 * What reads a picture and makes its smaller copies: Bun's own image library
 * on a server; on Cloudflare, the Images binding (ADR 0116 d4), set by the
 * Worker with {@link makePicturesWith}.
 */
export interface Pictures {
  /** Its size as it is shown (a phone's photo turned the way it was taken), or null when it cannot be read. */
  size(bytes: Uint8Array): Promise<{ width: number; height: number } | null>;
  /** A WebP of it at this width, at {@link WEBP_QUALITY}; throws when it cannot be made. */
  webp(bytes: Uint8Array, width: number): Promise<Uint8Array>;
  /** A square PNG of it, `side` pixels wide, cut to fill (for `/favicon.ico`); throws when it cannot be made. */
  square(bytes: Uint8Array, side: number): Promise<Uint8Array>;
  /** A PNG of it no wider than `width`, never made larger (the logo on an invoice, ADR 0124 d5); throws when it cannot be made. */
  png(bytes: Uint8Array, width: number): Promise<Uint8Array>;
}

const BUN_PICTURES: Pictures = {
  size: async (bytes) => {
    const { width, height } = await new Bun.Image(bytes).metadata();
    return width > 0 && height > 0 ? { width, height } : null;
  },
  webp: (bytes, width) => new Bun.Image(bytes).resize(width).webp({ quality: WEBP_QUALITY }).bytes(),
  square: (bytes, side) => new Bun.Image(bytes).resize(side, side).png().bytes(),
  png: (bytes, width) => new Bun.Image(bytes).resize(width, undefined, { fit: 'inside', withoutEnlargement: true }).png().bytes(),
};

let pictures: Pictures = BUN_PICTURES;

/** Pictures read and made another way than Bun's: by the Worker, with Cloudflare's Images binding (ADR 0116 d4). */
export function makePicturesWith(given: Pictures | null): void {
  pictures = given ?? BUN_PICTURES;
}

/** What Cloudflare's Images binding is used for, said here so nothing is installed for it. */
export interface ImagesBinding {
  info(stream: ReadableStream<Uint8Array>): Promise<{ format: string; width?: number; height?: number }>;
  input(stream: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height?: number; fit?: string }): { output(options: { format: string; quality?: number }): Promise<{ response(): Response }> };
  };
}

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream();

/**
 * Pictures by Cloudflare's Images binding (ADR 0116 d4): read for free, each
 * smaller copy one transformation, made once at upload. A size the binding
 * gives as the bytes are, not turned as a phone's photo is shown, is turned
 * when the picture says it was taken on its side.
 */
export function imagesPictures(images: ImagesBinding): Pictures {
  return {
    size: async (bytes) => {
      const info = await images.info(streamOf(bytes));
      const width = Number(info.width ?? 0);
      const height = Number(info.height ?? 0);
      if (!(width > 0 && height > 0)) return null;
      return exifTurned(bytes) ? { width: height, height: width } : { width, height };
    },
    webp: async (bytes, width) => {
      const made = await images.input(streamOf(bytes)).transform({ width, fit: 'scale-down' }).output({ format: 'image/webp', quality: WEBP_QUALITY });
      const answer = made.response();
      if (!answer.ok) throw new Error(`the picture could not be made smaller: ${answer.status}`);
      return new Uint8Array(await answer.arrayBuffer());
    },
    square: async (bytes, side) => {
      const made = await images.input(streamOf(bytes)).transform({ width: side, height: side, fit: 'cover' }).output({ format: 'image/png' });
      const answer = made.response();
      if (!answer.ok) throw new Error(`the picture could not be made square: ${answer.status}`);
      return new Uint8Array(await answer.arrayBuffer());
    },
    png: async (bytes, width) => {
      const made = await images.input(streamOf(bytes)).transform({ width, fit: 'scale-down' }).output({ format: 'image/png' });
      const answer = made.response();
      if (!answer.ok) throw new Error(`the picture could not be made a PNG: ${answer.status}`);
      return new Uint8Array(await answer.arrayBuffer());
    },
  };
}

/** A PNG of a picture no wider than `width`, by Bun's library or Cloudflare's Images binding; null when it cannot be read. */
export async function pngPicture(bytes: Uint8Array, width: number): Promise<Uint8Array | null> {
  try {
    return await pictures.png(bytes, width);
  } catch {
    return null;
  }
}

/** A WebP of a picture at this width, by Bun's library or Cloudflare's Images binding; null when it cannot be made. */
export async function webpPicture(bytes: Uint8Array, width: number): Promise<Uint8Array | null> {
  try {
    return await pictures.webp(bytes, width);
  } catch {
    return null;
  }
}

/** A square PNG of a picture, by Bun's library or Cloudflare's Images binding; null when it cannot be read. */
export async function squarePicture(bytes: Uint8Array, side: number): Promise<Uint8Array | null> {
  try {
    return await pictures.square(bytes, side);
  } catch {
    return null;
  }
}

/** How wide and high a visitor's picture is kept (ADR 0130): enough for a profile, light beside a comment. */
export const PROFILE_SIDE = 256;

/**
 * A visitor's picture (ADR 0130): any picture the library reads, cut square
 * from its middle, made {@link PROFILE_SIDE} pixels wide and drawn again as a
 * WebP, so nothing of the file that came (where it was taken, its camera)
 * is kept. Null when it is not a picture or cannot be read.
 */
export async function profilePicture(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!imageExt(bytes)) return null;
  try {
    return await pictures.webp(await pictures.square(bytes, PROFILE_SIDE), PROFILE_SIDE);
  } catch {
    return null;
  }
}

/** How long the long side of a picture in a review is kept (ADR 0135 d7). */
export const REVIEW_PICTURE_SIDE = 1600;

/**
 * A picture in a review (ADR 0135 d7): a JPEG, PNG or WebP, drawn again as a
 * WebP no longer than {@link REVIEW_PICTURE_SIDE} pixels on its long side, so
 * nothing the camera wrote in it (where it was taken, the device) is kept.
 * Null when it is not one of those, or cannot be read.
 */
export async function reviewPicture(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const ext = imageExt(bytes);
  if (ext !== 'jpg' && ext !== 'png' && ext !== 'webp') return null;
  try {
    const size = await pictures.size(bytes);
    if (!size) return null;
    const scale = Math.min(1, REVIEW_PICTURE_SIDE / Math.max(size.width, size.height));
    const width = Math.max(1, Math.round(size.width * scale));
    const made = await pictures.webp(bytes, width);
    return { bytes: made, width, height: Math.max(1, Math.round(size.height * scale)) };
  } catch {
    return null;
  }
}

/** Whether a JPEG says it was taken on its side (EXIF orientation 5 to 8): its width and height are then the other way round as shown. */
export function exifTurned(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let at = 2;
  while (at + 4 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] as number;
    const length = ((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number);
    if (marker === 0xe1 && String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'Exif') {
      const tiff = at + 10;
      const little = bytes[tiff] === 0x49;
      const u16 = (i: number): number => (little ? (bytes[i] as number) | ((bytes[i + 1] as number) << 8) : ((bytes[i] as number) << 8) | (bytes[i + 1] as number));
      const u32 = (i: number): number => (little ? u16(i) + u16(i + 2) * 65536 : u16(i) * 65536 + u16(i + 2));
      const ifd = tiff + u32(tiff + 4);
      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > bytes.length) return false;
        if (u16(entry) === 0x0112) return u16(entry + 8) >= 5 && u16(entry + 8) <= 8;
      }
      return false;
    }
    if (marker === 0xda) return false;
    at += 2 + length;
  }
  return false;
}

/** What a picture is as it is shown (a phone's photo turned the way it was taken). */
export async function pictureSize(bytes: Uint8Array): Promise<{ width: number; height: number } | null> {
  try {
    return await pictures.size(bytes);
  } catch {
    return null;
  }
}

/**
 * The smaller copies a picture wants (ADR 0100 d3), each a WebP at one of
 * the library's widths, drawn the way the picture is shown. A picture that
 * moves (GIF), one that cannot be read here (AVIF by Bun on Linux) or one
 * already small keeps one size, as before.
 */
export async function makeSizes(name: string, bytes: Uint8Array, width: number): Promise<{ width: number; bytes: Uint8Array }[]> {
  if (!canVary(name)) return [];
  const made: { width: number; bytes: Uint8Array }[] = [];
  for (const wanted of wantedWidths(width)) {
    try {
      made.push({ width: wanted, bytes: await pictures.webp(bytes, wanted) });
    } catch {
      return made;
    }
  }
  return made;
}

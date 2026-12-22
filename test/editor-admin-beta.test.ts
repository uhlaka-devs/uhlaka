/**
 * ADR 0149: the editor's and the admin's pieces built before beta 1
 * (ADR 0146 d2, items 8 to 16), as far as they can be held without a browser.
 * `e2e/editor-beta.cjs` drives the rest in one.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearGps, crc32, drawPlan, hasPlace, linkChoices, LOGO_SIZE_MAX, type MenuNode, moveMenuNode, normalizeSite, pictureChanged, UNEDITED, withoutPlace } from '../src/core/index.ts';
import { deflateSync } from 'node:zlib';
import { moderate } from '../src/site/conversations.ts';
import { decodePng } from '../src/site/picture-edit.ts';
import { Store } from '../src/site/store.ts';

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const le16 = (n: number): number[] => [n & 255, n >> 8];
const le32 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

/**
 * A little-endian TIFF with an orientation (6, on its side) and GPS fields:
 * the latitude's reference inline, the latitude itself (three rationals) out of line.
 */
function tiffWithPlace(): number[] {
  // Header 8, IFD0 at 8: 2 entries (2 + 24 + 4 = 30) → GPS IFD at 38: 2 entries (30) → values at 68.
  const out = [...ascii('II'), ...le16(42), ...le32(8)];
  out.push(...le16(2));
  out.push(...le16(0x0112), ...le16(3), ...le32(1), ...le16(6), 0, 0);
  out.push(...le16(0x8825), ...le16(4), ...le32(1), ...le32(38));
  out.push(...le32(0));
  out.push(...le16(2));
  out.push(...le16(1), ...le16(2), ...le32(2), ...ascii('N'), 0, 0, 0);
  out.push(...le16(2), ...le16(5), ...le32(3), ...le32(68));
  out.push(...le32(0));
  // 44° 25′ 50″
  out.push(...le32(44), ...le32(1), ...le32(25), ...le32(1), ...le32(50), ...le32(1));
  return out;
}

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="44,25.8N"/></rdf:RDF></x:xmpmeta>';

/** A picture drawn here, as a 32-bit BMP (which Bun's library reads): a gradient, `width` by `height`. */
function bmp(width: number, height: number): Uint8Array {
  const pixels = width * height * 4;
  const out = new Uint8Array(54 + pixels);
  const view = new DataView(out.buffer);
  out.set(ascii('BM'));
  view.setUint32(2, out.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, -height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = 54 + (y * width + x) * 4;
      out[at] = (x * 255) / width;
      out[at + 1] = (y * 255) / height;
      out[at + 2] = 128;
      out[at + 3] = 255;
    }
  return out;
}

/** A real JPEG with the EXIF above, and an XMP packet, put after its start. */
async function jpegWithPlace(): Promise<Uint8Array> {
  const plain = await new Bun.Image(bmp(64, 48)).jpeg({ quality: 70 }).bytes();
  const exif = [...ascii('Exif\0\0'), ...tiffWithPlace()];
  const app1 = [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif];
  const xmp = [...ascii('http://ns.adobe.com/xap/1.0/\0'), ...ascii(XMP)];
  const app1x = [0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 255, ...xmp];
  return Uint8Array.from([...plain.subarray(0, 2), ...app1, ...app1x, ...plain.subarray(2)]);
}

describe('where a picture was taken, removed by the server (d2)', () => {
  test('the GPS fields of a TIFF are wiped, its orientation kept', () => {
    const tiff = Uint8Array.from(tiffWithPlace());
    expect(clearGps(tiff, 0)).toBe(true);
    // The orientation entry is untouched.
    expect([...tiff.subarray(10, 22)]).toEqual([...Uint8Array.from(tiffWithPlace()).subarray(10, 22)]);
    // No GPS field left, and the latitude's numbers are gone.
    expect(tiff[38]).toBe(0);
    expect(tiff[39]).toBe(0);
    expect([...tiff.subarray(68)].every((b) => b === 0)).toBe(true);
    expect(clearGps(tiff, 0)).toBe(false);
    expect(tiff.length).toBe(tiffWithPlace().length);
  });

  test('a JPEG keeps its size, its picture and which way up it is', async () => {
    const photo = await jpegWithPlace();
    expect(hasPlace(photo, 'jpg')).toBe(true);
    const clean = withoutPlace(photo, 'jpg');
    expect(clean).not.toBe(photo);
    expect(clean.length).toBe(photo.length);
    expect(hasPlace(clean, 'jpg')).toBe(false);
    expect(new TextDecoder().decode(clean)).not.toContain('GPSLatitude');
    const meta = await new Bun.Image(clean).metadata();
    expect(meta.width).toBeGreaterThan(0);
    // Orientation 6 still turns it: the size as shown is the other way round, as for the photo that came.
    const before = await new Bun.Image(photo).metadata();
    expect(meta.width).toBe(before.width);
    expect(meta.height).toBe(before.height);
  });

  test('a marker with no length before the EXIF is stepped over', async () => {
    const photo = await jpegWithPlace();
    // A fill byte's worth of restart marker (FF D0) right after the start.
    const padded = Uint8Array.from([...photo.subarray(0, 2), 0xff, 0xd0, ...photo.subarray(2)]);
    expect(hasPlace(withoutPlace(padded, 'jpg'), 'jpg')).toBe(false);
  });

  test('a picture without a place is given back as it came', async () => {
    const plain = await new Bun.Image(bmp(64, 48)).jpeg().bytes();
    expect(withoutPlace(plain, 'jpg')).toBe(plain);
    expect(withoutPlace(Uint8Array.from(ascii('GIF89a')), 'gif').length).toBe(6);
  });

  test("a PNG's eXIf chunk is wiped and counted again", () => {
    const tiff = tiffWithPlace();
    const chunk = (kind: string, data: number[]): number[] => {
      const body = Uint8Array.from([...ascii(kind), ...data]);
      const crc = crc32(body);
      return [(data.length >>> 24) & 255, (data.length >> 16) & 255, (data.length >> 8) & 255, data.length & 255, ...body, crc >>> 24, (crc >> 16) & 255, (crc >> 8) & 255, crc & 255];
    };
    const file = Uint8Array.from([0x89, ...ascii('PNG\r\n\x1a\n'), ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]), ...chunk('eXIf', tiff), ...chunk('IEND', [])]);
    const clean = withoutPlace(file, 'png');
    expect(clean).not.toBe(file);
    const at = 8 + 25;
    const size = tiff.length;
    const crc = crc32(clean.subarray(at + 4, at + 8 + size));
    expect(clean[at + 8 + size]).toBe(crc >>> 24);
    expect(clean[at + 11 + size]).toBe(crc & 255);
    expect(hasPlace(clean, 'png')).toBe(false);
  });

  test('a WebP and an AVIF lose it too', () => {
    const tiff = tiffWithPlace();
    const data = [...ascii('Exif\0\0'), ...tiff];
    const webp = Uint8Array.from([...ascii('RIFF'), ...le32(4 + 8 + data.length), ...ascii('WEBP'), ...ascii('EXIF'), ...le32(data.length), ...data]);
    expect(hasPlace(webp, 'webp')).toBe(true);
    expect(hasPlace(withoutPlace(webp, 'webp'), 'webp')).toBe(false);
    const avif = Uint8Array.from([...ascii('\0\0\0\x18ftypavif'), ...new Array(12).fill(0), 0, 0, 0, 6, ...data, ...ascii(XMP)]);
    expect(hasPlace(avif, 'avif')).toBe(true);
    const clean = withoutPlace(avif, 'avif');
    expect(hasPlace(clean, 'avif')).toBe(false);
    expect(new TextDecoder().decode(clean)).not.toContain('GPS');
  });

  let dir = '';
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-0149-'));
    store = await Store.open(join(dir, 'site.db'));
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('a photo added by any way is kept without it, and named by what is kept', async () => {
    const photo = await jpegWithPlace();
    const item = await store.addMedia(photo, 'Holiday');
    const kept = await store.mediaFile(item.name);
    expect(kept).not.toBeNull();
    expect(hasPlace(kept?.bytes as Uint8Array, 'jpg')).toBe(false);
    const hash = new Bun.CryptoHasher('sha256').update(kept?.bytes as Uint8Array).digest('hex').slice(0, 32);
    expect(item.name).toBe(`${hash}.jpg`);
  });
});

describe('a picture edited by the server, for the API and MCP (d6)', () => {
  let dir = '';
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-0149-edit-'));
    store = await Store.open(join(dir, 'site.db'));
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('turned, cropped and made an exact width: a new picture beside the original', async () => {
    const photo = await store.addMedia(await new Bun.Image(bmp(64, 48)).jpeg({ quality: 90 }).bytes(), 'Field');
    await store.setMediaTexts(photo.name, { alt: 'A field at dawn' });
    // A quarter turn: 48 wide, 64 high; the top 48 × 48 kept, then 24 wide.
    const made = await store.editMedia(photo.name, { turns: 1, crop: { x: 0, y: 0, width: 48, height: 48 }, width: 24, tone: { brightness: 20, contrast: 0, saturation: 0, warmth: 0, filter: 'mono' } });
    expect(made.name).not.toBe(photo.name);
    expect(made.name.endsWith('.webp')).toBe(true);
    expect([made.width, made.height]).toEqual([24, 24]);
    expect(made.label).toBe('Field (edited)');
    expect(made.alt).toBe('A field at dawn');
    expect((await store.media()).some((m) => m.name === photo.name)).toBe(true);
  });

  test('the pixels go where the admin draws them', async () => {
    const { transform } = await import('../src/site/picture-edit.ts');
    // Two by one: red, then blue.
    const image = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
    const turned = transform(image, { turns: 1, flipX: false, flipY: false, crop: null });
    expect([turned.width, turned.height]).toEqual([1, 2]);
    // Turned clockwise, the left (red) is on top.
    expect([...turned.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    const flipped = transform(image, { turns: 0, flipX: true, flipY: false, crop: null });
    expect([...flipped.data.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
    const back = transform(image, { turns: 3, flipX: false, flipY: false, crop: null });
    expect([...back.data.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
  });

  test('a PNG stays a PNG; an edit that changes nothing, a GIF and a document are refused', async () => {
    const png = await store.addMedia(await new Bun.Image(bmp(40, 40)).png().bytes(), 'Logo');
    const made = await store.editMedia(png.name, { flipX: true });
    expect(made.name.endsWith('.png')).toBe(true);
    await expect(store.editMedia(png.name, {})).rejects.toThrow('changes nothing');
    await expect(store.editMedia(png.name, { width: 4000 })).rejects.toThrow('changes nothing');
    await expect(store.editMedia('nothing.png', { turns: 1 })).rejects.toThrow('no such picture');
  });

  test('the public API describes both calls, and MCP gives them as tools', async () => {
    const { ROUTES } = await import('../src/site/api-v1.ts');
    expect(ROUTES.some((r) => r.method === 'POST' && r.path === '/media/edit' && r.needs === 'media')).toBe(true);
    expect(ROUTES.some((r) => r.method === 'POST' && r.path === '/media/replace')).toBe(true);
    const { TOOLS } = await import('../src/site/mcp.ts');
    const edit = TOOLS.find((t) => t.name === 'edit_picture');
    expect(edit?.route).toBe('POST /media/edit');
    expect(edit?.call?.({ name: 'a.jpg', turns: 1, width: 300 })).toEqual({ method: 'POST', path: '/media/edit', json: { name: 'a.jpg', label: '', edit: { turns: 1, width: 300 } } });
    expect(TOOLS.find((t) => t.name === 'replace_picture')?.call?.({ name: 'a.jpg', to: 'b.webp' })).toEqual({ method: 'POST', path: '/media/replace', json: { name: 'a.jpg', to: 'b.webp' } });
  });
});

describe('the width of an edited picture in the admin (d6)', () => {
  test('a width alone changes the picture, its height follows, and it is never made larger', () => {
    expect(pictureChanged({ ...UNEDITED, width: 300 }, 1200, 800)).toBe(true);
    expect(pictureChanged({ ...UNEDITED, width: 1200 }, 1200, 800)).toBe(false);
    const plan = drawPlan({ ...UNEDITED, width: 300 }, 1200, 800);
    expect([plan.width, plan.height]).toEqual([300, 200]);
    const cropped = drawPlan({ ...UNEDITED, crop: { x: 0, y: 0, width: 400, height: 400 }, width: 100 }, 1200, 800);
    expect([cropped.width, cropped.height]).toEqual([100, 100]);
  });
});

describe('the logo\'s size (d4)', () => {
  test('kept in whole pixels within its bounds; the default is not kept', () => {
    expect(normalizeSite({ logoSize: 64.4 }).logoSize).toBe(64);
    expect(normalizeSite({ logoSize: 9999 }).logoSize).toBe(LOGO_SIZE_MAX);
    expect(normalizeSite({ logoSize: 40 }).logoSize).toBeUndefined();
    expect(normalizeSite({ logoSize: 'big' }).logoSize).toBeUndefined();
  });
});

describe('where a link may lead (d3)', () => {
  const site = normalizeSite({
    name: 'Joinery',
    types: [{ id: 'posts', name: 'Blog', singular: 'Post', path: 'blog', dated: true, categories: true }],
  });
  test('pages, a type\'s list, its entries newest first, its categories and the pop-ups, each by name', () => {
    const choices = linkChoices(
      site,
      [{ slug: '', title: 'Home' }, { slug: 'about', title: 'About us' }, { slug: 'ro/despre', title: 'Despre noi', of: 'about' }],
      { posts: [{ slug: 'old', title: 'Old', date: '2026-01-01', categories: ['Oak'] }, { slug: 'new', title: 'New', date: '2026-12-01', categories: ['Oak', 'Ash'] }, { slug: 'ro-only', title: 'Doar', date: '2026-12-02', only: 'ro' }] },
      [{ slug: 'offer', title: 'Offer', popup: { where: 'all' } }, { slug: 'footer', title: 'Footer' }],
      { page: 'Page: {name}', entry: '{type}: {name}', list: 'List: {type}', category: '{type}, category: {name}', popup: 'Pop-up: {name}' },
    );
    expect(choices.map((c) => c.href)).toEqual(['/', '/about/', '/blog/', '/blog/new/', '/blog/old/', '/blog/category/ash/', '/blog/category/oak/', '#popup-offer']);
    expect(choices[3]?.label).toBe('Post: New');
    expect(choices[6]?.label).toBe('Blog, category: Oak');
  });

  test('an entry in another language by its own title, at its own address there (ADR 0154 d6)', () => {
    const both = normalizeSite({ ...site, language: 'en', languages: ['ro'], types: [{ id: 'posts', name: 'Blog', singular: 'Post', path: 'blog', dated: true, translations: { ro: { name: 'Jurnal', singular: 'Articol', path: 'jurnal', words: {} } } }] });
    const choices = linkChoices(
      both,
      [],
      { posts: [{ slug: 'oak', title: 'Oak', date: '2026-12-01', translations: [{ language: 'ro', slug: 'ro/stejar', title: 'Stejar' }, { language: 'de', slug: 'de/eiche', title: 'Eiche' }] }, { slug: 'doar', title: 'Doar aici', date: '2026-12-02', only: 'ro' }] },
      [],
      { page: 'Page: {name}', entry: '{type}: {name}', list: 'List: {type}', category: '{type}, category: {name}', popup: 'Pop-up: {name}', inLanguage: '{label} ({language})' },
    );
    expect(choices).toContainEqual({ href: '/ro/jurnal/stejar/', label: 'Articol: Stejar (ro)' });
    expect(choices).toContainEqual({ href: '/ro/jurnal/doar/', label: 'Articol: Doar aici (ro)' });
    // A language the site does not have is not offered; the main entry still is.
    expect(choices.some((c) => c.href.startsWith('/de/'))).toBe(false);
    expect(choices).toContainEqual({ href: '/blog/oak/', label: 'Post: Oak' });
    // A type whose entries are all in another language: those alone, and no list in the main one.
    const only = linkChoices(both, [], { posts: [{ slug: 'doar', title: 'Doar aici', date: '2026-12-02', only: 'ro' }] }, [], { page: 'Page: {name}', entry: '{type}: {name}', list: 'List: {type}', category: '{type}, category: {name}', popup: 'Pop-up: {name}' });
    expect(only).toContainEqual({ href: '/ro/jurnal/doar/', label: 'Articol: Doar aici (ro)' });
    expect(only.some((c) => c.label.startsWith('List:'))).toBe(false);
  });
});

describe('menu items dragged (d3)', () => {
  const item = (id: string, children: MenuNode[] = []): MenuNode => ({ id, label: id, target: { kind: 'none' }, children });
  const menu = [item('a', [item('a1', [item('a1x')])]), item('b'), item('c')];
  const ids = (nodes: MenuNode[] | null): unknown => nodes?.map((n) => (n.children.length ? { [n.id]: ids(n.children) } : n.id)) ?? null;
  test('within a level, and under another item', () => {
    expect(ids(moveMenuNode(menu, 'c', null, 0))).toEqual(['c', { a: [{ a1: ['a1x'] }] }, 'b']);
    expect(ids(moveMenuNode(menu, 'b', 'a', 1))).toEqual([{ a: [{ a1: ['a1x'] }, 'b'] }, 'c']);
    expect(ids(moveMenuNode(menu, 'a1x', null, 3))).toEqual([{ a: ['a1'] }, 'b', 'c', 'a1x']);
  });
  test('never into itself, nor deeper than three levels', () => {
    expect(moveMenuNode(menu, 'a', 'a1', 0)).toBeNull();
    expect(moveMenuNode(menu, 'a', 'a', 0)).toBeNull();
    // a holds two levels under it: under b it would be four deep.
    expect(moveMenuNode(menu, 'a', 'b', 0)).toBeNull();
    expect(moveMenuNode(menu, 'b', 'a1x', 0)).toBeNull();
    expect(moveMenuNode(menu, 'nobody', null, 0)).toBeNull();
  });
  test('into an item two levels down, and never into a full level', () => {
    expect(ids(moveMenuNode(menu, 'b', 'a1', 0))).toEqual([{ a: [{ a1: ['b', 'a1x'] }] }, 'c']);
    const full = [item('a', [item('a1', Array.from({ length: 12 }, (_, i) => item(`x${i}`)))]), item('b')];
    expect(moveMenuNode(full, 'b', 'a1', 0)).toBeNull();
    const top = Array.from({ length: 12 }, (_, i) => item(`t${i}`, i ? [] : [item('deep')]));
    expect(moveMenuNode(top, 'deep', null, 0)).toBeNull();
  });
});

/** A PNG of rows given as they are stored: each row's filter byte, then its bytes. */
function png(width: number, height: number, type: number, rows: number[][], extra: [string, number[]][] = []): Uint8Array {
  const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const chunk = (kind: string, body: number[]): number[] => {
    const typed = [...ascii(kind), ...body];
    return [...be32(body.length), ...typed, ...be32(crc32(new Uint8Array(typed)))];
  };
  const data = [...deflateSync(new Uint8Array(rows.flat()))];
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be32(width), ...be32(height), 8, type, 0, 0, 0]),
    ...extra.flatMap(([kind, body]) => chunk(kind, body)),
    ...chunk('IDAT', data),
    ...chunk('IEND', []),
  ]);
}

describe('a PNG read by the server to be edited (d6)', () => {
  test('every row filter gives back the same grey pixels', () => {
    // Two pixels a row, grey (type 0): 10, 20 on the first row; 30, 50 on the second.
    const plain = decodePng(png(2, 2, 0, [[0, 10, 20], [0, 30, 50]]));
    expect([...(plain?.data ?? [])].filter((_, i) => i % 4 === 0)).toEqual([10, 20, 30, 50]);
    // Sub, Up, Average and Paeth, each stored as the difference it predicts.
    const sub = decodePng(png(2, 2, 0, [[1, 10, 10], [1, 30, 20]]));
    const up = decodePng(png(2, 2, 0, [[2, 10, 20], [2, 20, 30]]));
    const average = decodePng(png(2, 2, 0, [[3, 10, 15], [3, 25, 25]]));
    const paeth = decodePng(png(2, 2, 0, [[4, 10, 10], [4, 20, 20]]));
    for (const image of [sub, up, average, paeth]) expect([...(image?.data ?? [])].filter((_, i) => i % 4 === 0)).toEqual([10, 20, 30, 50]);
  });
  test('grey with alpha, and a palette with its transparency', () => {
    const grey = decodePng(png(1, 1, 4, [[0, 99, 128]]));
    expect([...(grey?.data ?? [])]).toEqual([99, 99, 99, 128]);
    const indexed = decodePng(png(2, 1, 3, [[0, 0, 1]], [['PLTE', [255, 0, 0, 0, 0, 255]], ['tRNS', [64]]]));
    expect([...(indexed?.data ?? [])]).toEqual([255, 0, 0, 64, 0, 0, 255, 255]);
  });
  test('a 16-bit PNG, broken data or too few rows are not read', () => {
    expect(decodePng(png(1, 1, 0, [[0, 1]]).map((b, i) => (i === 24 ? 16 : b)))).toBeNull();
    expect(decodePng(png(2, 2, 0, [[0, 10, 20]]))).toBeNull();
    const broken = png(1, 1, 0, [[0, 1]]);
    // The IDAT's deflated bytes, made nonsense: its first byte sits after the signature, IHDR (25) and the IDAT's length and name.
    broken[8 + 25 + 8] = 0xff;
    broken[8 + 25 + 9] = 0xff;
    expect(decodePng(broken)).toBeNull();
  });
});

describe("the admin's people beside the site's replies (d9)", () => {
  let dir = '';
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uhlaka-0149-face-'));
    store = await Store.open(join(dir, 'site.db'));
  });
  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('a reply written from the moderation screen shows its writer\'s picture, and stays the site\'s', async () => {
    const ana = await store.addUser({ email: 'ana@example.com', name: 'Ana', role: 'editor', password: 'a long enough password 1' });
    const face = await store.addMedia(await new Bun.Image(bmp(64, 64)).png().bytes(), 'Ana');
    await store.setProfile(ana.id, 'Ana', '', face.path);
    const comment = await store.addComment({ type: 'posts', entry: 'hello', name: 'Ion', email: 'ion@example.com', body: 'Nice work.', consent: 'yes' }, new Date(), 'approve');
    await moderate(store, { do: 'reply', comment: comment.id, text: 'Thank you!' }, ana.id);
    // One written before this, or on one's own computer by nobody in particular, has no picture.
    await moderate(store, { do: 'reply', comment: comment.id, text: 'Again.' });
    const shown = (await store.shownComments())['posts/hello'] ?? [];
    const replies = shown.filter((c) => c.parent);
    expect(replies.map((c) => [c.site, c.face ?? null, c.by ?? null])).toEqual([
      [true, face.path, null],
      [true, null, null],
    ]);
  });
});

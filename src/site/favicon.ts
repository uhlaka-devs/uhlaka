/**
 * `/favicon.ico` (ADR 0117 d1): the site's icon (ADR 0091) made into the
 * file browsers, feed readers and other tools ask for at the root without
 * reading the page. An ICO that holds PNGs (Windows Vista and every browser
 * since read them), at 16, 32 and 48 pixels, made by the server from the
 * one picture the owner chose; no icon, no file.
 */
import { squarePicture } from './media-files.ts';

/** The sides an ICO carries: a tab, a tab on a sharp screen, Windows' shortcuts. */
export const FAVICON_SIDES = [16, 32, 48] as const;

/** An ICO file holding these PNGs, each with its side. */
export function icoOf(images: { side: number; png: Uint8Array }[]): Uint8Array {
  const header = 6 + 16 * images.length;
  const size = header + images.reduce((sum, one) => sum + one.png.length, 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true); // an icon
  view.setUint16(4, images.length, true);
  let at = header;
  images.forEach((one, i) => {
    const entry = 6 + 16 * i;
    out[entry] = one.side >= 256 ? 0 : one.side;
    out[entry + 1] = one.side >= 256 ? 0 : one.side;
    view.setUint16(entry + 4, 1, true); // colour planes
    view.setUint16(entry + 6, 32, true); // bits a pixel
    view.setUint32(entry + 8, one.png.length, true);
    view.setUint32(entry + 12, at, true);
    out.set(one.png, at);
    at += one.png.length;
  });
  return out;
}

/** The site's icon as `/favicon.ico`, or null when it cannot be read as a picture (an SVG, a file that is not one). */
export async function faviconOf(bytes: Uint8Array): Promise<Uint8Array | null> {
  const images: { side: number; png: Uint8Array }[] = [];
  for (const side of FAVICON_SIDES) {
    const png = await squarePicture(bytes, side);
    if (!png) return null;
    images.push({ side, png });
  }
  return icoOf(images);
}

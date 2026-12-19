/**
 * A picture cropped, turned and flipped (ADR 0127). The admin draws the
 * result on a canvas and uploads it as a new picture; this is only the
 * geometry, so that it can be tested without a browser.
 *
 * Its light and colour (ADR 0144 d4) are `tone.ts`'s, passed through after
 * it is drawn.
 *
 * The picture is turned first (a quarter turn at a time, clockwise), then
 * flipped, then cropped. The crop is kept in the pixels of the picture as it
 * is seen after turning and flipping.
 */
import { cleanTone, type PictureTone, toneChanged } from './tone.ts';

/** A part of a picture, in its pixels. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What is done to a picture: quarter turns clockwise, flips, and the part kept. */
export interface PictureEdit {
  turns: 0 | 1 | 2 | 3;
  flipX: boolean;
  flipY: boolean;
  /** In the turned and flipped picture's pixels; null keeps it whole. */
  crop: CropRect | null;
  /** Light and colour (ADR 0144 d4); left out, the picture's own. */
  tone?: PictureTone;
  /**
   * How wide the result is, in pixels (ADR 0149 d6); its height follows the
   * crop's proportions. Left out, as wide as the part kept. Never wider than
   * that: a picture is not made larger.
   */
  width?: number;
}

/** How wide the result of an edit is asked to be, kept to whole pixels between {@link CROP_MIN} and the part kept; null when not asked. */
export function askedWidth(edit: PictureEdit, keptWidth: number): number | null {
  if (typeof edit.width !== 'number' || !Number.isFinite(edit.width)) return null;
  const width = Math.round(edit.width);
  return width >= keptWidth ? null : Math.max(CROP_MIN, width);
}

/** The shapes a crop can be held to; `free` holds none, `original` the picture's own. */
export const CROP_SHAPES = ['free', 'original', 'square', '4:3', '16:9', '3:4'] as const;
export type CropShape = (typeof CROP_SHAPES)[number];

/** The smallest crop, in pixels, on either side. */
export const CROP_MIN = 16;
/** The longest side of the picture made, as a photograph is uploaded (the admin's `shrink`). */
export const EDIT_LONG_EDGE = 2400;

export const UNEDITED: PictureEdit = { turns: 0, flipX: false, flipY: false, crop: null };

/** The picture's size once turned. */
export function turnedSize(width: number, height: number, turns: number): { width: number; height: number } {
  return turns % 2 ? { width: height, height: width } : { width, height };
}

/** Width over height that a shape holds the crop to, for a picture of this size as seen; null for none. */
export function shapeRatio(shape: CropShape, width: number, height: number): number | null {
  switch (shape) {
    case 'free':
      return null;
    case 'original':
      return width / height;
    case 'square':
      return 1;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '3:4':
      return 3 / 4;
  }
}

const whole = (rect: CropRect): CropRect => ({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) });

/** The largest part of the picture with this shape, in its middle. */
export function fitCrop(ratio: number, width: number, height: number): CropRect {
  const w = Math.min(width, height * ratio);
  const h = w / ratio;
  return whole({ x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
}

/** A crop kept inside the picture and no smaller than CROP_MIN. */
export function clampCrop(rect: CropRect, width: number, height: number): CropRect {
  const w = Math.min(width, Math.max(Math.min(CROP_MIN, width), rect.width));
  const h = Math.min(height, Math.max(Math.min(CROP_MIN, height), rect.height));
  return whole({ x: Math.min(width - w, Math.max(0, rect.x)), y: Math.min(height - h, Math.max(0, rect.y)), width: w, height: h });
}

/** The crop moved by dx, dy, never out of the picture. */
export function moveCrop(rect: CropRect, dx: number, dy: number, width: number, height: number): CropRect {
  return clampCrop({ ...rect, x: rect.x + dx, y: rect.y + dy }, width, height);
}

/** A corner of the crop: north-west, north-east, south-west, south-east. */
export type CropCorner = 'nw' | 'ne' | 'sw' | 'se';

/**
 * The crop with one corner taken to (x, y), the opposite corner staying where
 * it is; held to `ratio` when there is one, and inside the picture.
 */
export function dragCorner(rect: CropRect, corner: CropCorner, x: number, y: number, width: number, height: number, ratio: number | null): CropRect {
  const left = corner === 'nw' || corner === 'sw';
  const top = corner === 'nw' || corner === 'ne';
  // The corner that stays.
  const ax = left ? rect.x + rect.width : rect.x;
  const ay = top ? rect.y + rect.height : rect.y;
  // How far the moved corner may go: to the picture's edge on its side.
  const roomX = left ? ax : width - ax;
  const roomY = top ? ay : height - ay;
  let w = Math.min(roomX, Math.max(CROP_MIN, left ? ax - x : x - ax));
  let h = Math.min(roomY, Math.max(CROP_MIN, top ? ay - y : y - ay));
  if (ratio) {
    // The side dragged further leads; the other follows, and both shrink to fit the room.
    if (w / h > ratio) h = w / ratio;
    else w = h * ratio;
    const fit = Math.min(1, roomX / w, roomY / h);
    w *= fit;
    h *= fit;
  }
  return whole({ x: left ? ax - w : ax, y: top ? ay - h : ay, width: w, height: h });
}

/** A rect of a picture of this size (as seen), after a quarter turn clockwise (1) or anticlockwise (-1). */
function turnRect(rect: CropRect, width: number, height: number, way: 1 | -1): CropRect {
  return way === 1 ? { x: height - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width } : { x: rect.y, y: width - rect.x - rect.width, width: rect.height, height: rect.width };
}

/**
 * The edit after a quarter turn of the picture as seen, clockwise (1) or
 * anticlockwise (-1). The crop turns with the picture; held to a shape other
 * than free, it is made again the largest of that shape.
 */
export function turnPicture(edit: PictureEdit, way: 1 | -1, width: number, height: number, shape: CropShape = 'free'): PictureEdit {
  const seen = turnedSize(width, height, edit.turns);
  // A flipped picture turns the other way under the flip.
  const flipped = edit.flipX !== edit.flipY;
  const turns = (((edit.turns + (flipped ? -way : way)) % 4) + 4) % 4 as PictureEdit['turns'];
  const now = turnedSize(width, height, turns);
  const ratio = shapeRatio(shape, now.width, now.height);
  const crop = !edit.crop ? null : shape !== 'free' && ratio ? fitCrop(ratio, now.width, now.height) : turnRect(edit.crop, seen.width, seen.height, way);
  return { ...edit, turns, crop };
}

/** The edit after a flip of the picture as seen, left to right (x) or top to bottom (y). */
export function flipPicture(edit: PictureEdit, axis: 'x' | 'y', width: number, height: number): PictureEdit {
  const seen = turnedSize(width, height, edit.turns);
  const crop = edit.crop && (axis === 'x' ? { ...edit.crop, x: seen.width - edit.crop.x - edit.crop.width } : { ...edit.crop, y: seen.height - edit.crop.y - edit.crop.height });
  return axis === 'x' ? { ...edit, flipX: !edit.flipX, crop } : { ...edit, flipY: !edit.flipY, crop };
}

/** Whether the edit changes anything: a crop of the whole picture does not, nor a tone left as it was. */
export function pictureChanged(edit: PictureEdit, width: number, height: number): boolean {
  const seen = turnedSize(width, height, edit.turns);
  const cropped = !!edit.crop && (edit.crop.x > 0 || edit.crop.y > 0 || edit.crop.width < seen.width || edit.crop.height < seen.height);
  const crop = edit.crop ? clampCrop(edit.crop, seen.width, seen.height) : seen;
  return edit.turns !== 0 || edit.flipX || edit.flipY || cropped || toneChanged(edit.tone) || askedWidth(edit, crop.width) !== null;
}

/** How to draw the edited picture: the canvas's size, and the transform the original is drawn with (`setTransform(a, b, c, d, e, f)`). */
export interface DrawPlan {
  width: number;
  height: number;
  matrix: [number, number, number, number, number, number];
}

type Matrix = DrawPlan['matrix'];
/** m then n: the point goes through m first. */
const then = (m: Matrix, n: Matrix): Matrix => [
  n[0] * m[0] + n[2] * m[1],
  n[1] * m[0] + n[3] * m[1],
  n[0] * m[2] + n[2] * m[3],
  n[1] * m[2] + n[3] * m[3],
  n[0] * m[4] + n[2] * m[5] + n[4],
  n[1] * m[4] + n[3] * m[5] + n[5],
];

/** Where a point of the original lands, by a plan's matrix. */
export function planPoint(matrix: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] };
}

/**
 * The canvas and transform that draw a picture of this size (its own pixels,
 * as the browser draws it) edited, no longer than `longEdge` on either side.
 */
export function drawPlan(edit: PictureEdit, width: number, height: number, longEdge = EDIT_LONG_EDGE): DrawPlan {
  const seen = turnedSize(width, height, edit.turns);
  const turnBy: Matrix[] = [
    [1, 0, 0, 1, 0, 0],
    [0, 1, -1, 0, height, 0],
    [-1, 0, 0, -1, width, height],
    [0, -1, 1, 0, 0, width],
  ];
  let m = turnBy[edit.turns] as Matrix;
  if (edit.flipX) m = then(m, [-1, 0, 0, 1, seen.width, 0]);
  if (edit.flipY) m = then(m, [1, 0, 0, -1, 0, seen.height]);
  const crop = edit.crop ? clampCrop(edit.crop, seen.width, seen.height) : { x: 0, y: 0, width: seen.width, height: seen.height };
  m = then(m, [1, 0, 0, 1, -crop.x, -crop.y]);
  const asked = askedWidth(edit, crop.width);
  const scale = Math.min(1, longEdge / Math.max(crop.width, crop.height), asked ? asked / crop.width : 1);
  if (scale < 1) m = then(m, [scale, 0, 0, scale, 0, 0]);
  return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)), matrix: m };
}

/** Whether a picture of this file can be edited: an animated GIF would keep only its first frame, and SVG is not a library picture. */
export const canEditPicture = (name: string): boolean => /\.(png|jpe?g|webp|avif)$/i.test(name);

/**
 * An edit as an agent or a program sends it through the API (ADR 0149 d6),
 * cleaned for a picture of this size as seen: quarter turns, flips, a crop in
 * the turned picture's pixels, light and colour, and a width.
 */
export function cleanPictureEdit(raw: unknown, width: number, height: number): PictureEdit {
  const given = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const turns = ((((Math.round(Number(given.turns) || 0) % 4) + 4) % 4) as PictureEdit['turns']);
  const seen = turnedSize(width, height, turns);
  const c = typeof given.crop === 'object' && given.crop !== null ? (given.crop as Record<string, unknown>) : null;
  const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const crop = c ? clampCrop({ x: n(c.x), y: n(c.y), width: n(c.width) || seen.width, height: n(c.height) || seen.height }, seen.width, seen.height) : null;
  const edit: PictureEdit = { turns, flipX: given.flipX === true, flipY: given.flipY === true, crop };
  if (given.tone !== undefined) edit.tone = cleanTone(given.tone);
  if (given.width !== undefined && Number.isFinite(Number(given.width))) edit.width = Math.round(Number(given.width));
  return edit;
}

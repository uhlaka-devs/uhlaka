/**
 * A picture's light and colour (ADR 0144 d4): brightness, contrast,
 * saturation and warmth, and a few ready-made filters. The admin draws the
 * edited picture on a canvas and passes its pixels through one colour matrix
 * made here, so every browser draws the same result (a canvas's own `filter`
 * is not drawn the same everywhere) and the arithmetic is tested without one.
 */

/** The ready-made filters; `none` keeps the picture's own colours. */
export const PICTURE_FILTERS = ['none', 'mono', 'sepia', 'vivid', 'warm', 'cool', 'fade', 'noir'] as const;
export type PictureFilter = (typeof PICTURE_FILTERS)[number];

/** The four slides, each from -100 to 100, 0 changing nothing; and a filter, drawn under them. */
export interface PictureTone {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  filter: PictureFilter;
}

export const TONE_SLIDES = ['brightness', 'contrast', 'saturation', 'warmth'] as const;
export type ToneSlide = (typeof TONE_SLIDES)[number];

export const NEUTRAL_TONE: PictureTone = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, filter: 'none' };

/**
 * A colour matrix: three rows of four, in 0–255 (`r' = m0·r + m1·g + m2·b + m3`,
 * and the same for green and blue). Transparency is left as it is.
 */
export type ToneMatrix = [number, number, number, number, number, number, number, number, number, number, number, number];

const IDENTITY: ToneMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** m then n: a colour goes through m first. */
function then(m: ToneMatrix, n: ToneMatrix): ToneMatrix {
  const out = [] as number[];
  for (let row = 0; row < 3; row++) {
    const a = n[row * 4] as number;
    const b = n[row * 4 + 1] as number;
    const c = n[row * 4 + 2] as number;
    for (let col = 0; col < 4; col++) out.push(a * (m[col] as number) + b * (m[4 + col] as number) + c * (m[8 + col] as number) + (col === 3 ? (n[row * 4 + 3] as number) : 0));
  }
  return out as ToneMatrix;
}

/** How much each colour counts in the light the eye sees (Rec. 709, as CSS's own filters weigh them). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Colour kept by `s`: 0 grey, 1 as it is, above 1 stronger (CSS `saturate()`). */
function saturate(s: number): ToneMatrix {
  const [r, g, b] = LUMA;
  return [r + (1 - r) * s, g - g * s, b - b * s, 0, r - r * s, g + (1 - g) * s, b - b * s, 0, r - r * s, g - g * s, b + (1 - b) * s, 0];
}

/** Every colour times `k` (CSS `brightness()`): black stays black. */
const scale = (k: number): ToneMatrix => [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0];

/** Apart from the middle grey by `k` (CSS `contrast()`). */
const spread = (k: number): ToneMatrix => [k, 0, 0, 128 * (1 - k), 0, k, 0, 128 * (1 - k), 0, 0, k, 128 * (1 - k)];

/** Warmer (more red, less blue) for `w` above 0, cooler below; `w` in 0–255. */
const warm = (w: number): ToneMatrix => [1, 0, 0, w, 0, 1, 0, w * 0.2, 0, 0, 1, -w];

/** Lifted blacks: everything moved a little towards the middle, as faded paper. */
const lift = (by: number): ToneMatrix => [1 - by / 255, 0, 0, by, 0, 1 - by / 255, 0, by, 0, 0, 1 - by / 255, by];

/** CSS `sepia(1)`. */
const SEPIA: ToneMatrix = [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0];

/** What each filter does, before the slides. */
const FILTERS: Record<PictureFilter, ToneMatrix> = {
  none: IDENTITY,
  mono: saturate(0),
  sepia: SEPIA,
  vivid: then(saturate(1.45), spread(1.1)),
  warm: then(warm(22), saturate(1.1)),
  cool: then(warm(-22), saturate(0.95)),
  fade: then(then(saturate(0.75), spread(0.85)), lift(18)),
  noir: then(saturate(0), spread(1.4)),
};

/** A slide's value kept to a whole number from -100 to 100; anything else is 0. */
const slide = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(-100, Math.min(100, Math.round(value))) : 0);

/** A tone made sound: unknown filters are none, slides are kept to their range. */
export function cleanTone(raw: unknown): PictureTone {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const filter = PICTURE_FILTERS.includes(o.filter as PictureFilter) ? (o.filter as PictureFilter) : 'none';
  return { brightness: slide(o.brightness), contrast: slide(o.contrast), saturation: slide(o.saturation), warmth: slide(o.warmth), filter };
}

/** Whether the tone changes anything. */
export const toneChanged = (tone: PictureTone | undefined): boolean => !!tone && (tone.filter !== 'none' || TONE_SLIDES.some((key) => tone[key] !== 0));

/**
 * The one matrix a picture's pixels go through: the filter, then brightness,
 * contrast, saturation and warmth, each at its full slide a strong change but
 * never all the way to black, grey or one colour.
 */
export function toneMatrix(tone: PictureTone): ToneMatrix {
  const t = cleanTone(tone);
  let m = FILTERS[t.filter];
  if (t.brightness) m = then(m, scale(1 + (t.brightness / 100) * 0.6));
  if (t.contrast) m = then(m, spread(1 + (t.contrast / 100) * 0.7));
  if (t.saturation) m = then(m, saturate(1 + t.saturation / 100));
  if (t.warmth) m = then(m, warm((t.warmth / 100) * 40));
  return m;
}

/**
 * Passes RGBA pixels (a canvas's `ImageData.data`) through a matrix, in
 * place. The array clamps and rounds each value to 0–255 itself.
 */
export function applyTone(pixels: Uint8ClampedArray, m: ToneMatrix): void {
  const [a, b, c, d, e, f, g, h, i, j, k, l] = m;
  for (let p = 0; p < pixels.length; p += 4) {
    const r = pixels[p] as number;
    const gr = pixels[p + 1] as number;
    const bl = pixels[p + 2] as number;
    pixels[p] = a * r + b * gr + c * bl + d;
    pixels[p + 1] = e * r + f * gr + g * bl + h;
    pixels[p + 2] = i * r + j * gr + k * bl + l;
  }
}

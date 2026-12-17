/**
 * A picture's light and colour (ADR 0144 d4): the colour matrix the admin
 * passes an edited picture's pixels through.
 */
import { describe, expect, test } from 'bun:test';
import { applyTone, cleanTone, NEUTRAL_TONE, PICTURE_FILTERS, pictureChanged, toneChanged, toneMatrix, UNEDITED } from '../src/core/index.ts';

/** One pixel through a tone. */
const through = (rgb: [number, number, number], tone: Partial<typeof NEUTRAL_TONE>): number[] => {
  const pixels = new Uint8ClampedArray([...rgb, 200]);
  applyTone(pixels, toneMatrix({ ...NEUTRAL_TONE, ...tone }));
  return [...pixels];
};

describe('picture tone', () => {
  test('nothing changed leaves every pixel as it was, and the picture unchanged', () => {
    expect(through([12, 130, 250], {})).toEqual([12, 130, 250, 200]);
    expect(toneChanged(NEUTRAL_TONE)).toBe(false);
    expect(pictureChanged({ ...UNEDITED, tone: NEUTRAL_TONE }, 40, 30)).toBe(false);
    expect(pictureChanged({ ...UNEDITED, tone: { ...NEUTRAL_TONE, brightness: 10 } }, 40, 30)).toBe(true);
    expect(pictureChanged({ ...UNEDITED, tone: { ...NEUTRAL_TONE, filter: 'mono' } }, 40, 30)).toBe(true);
  });

  test('brightness, contrast, colour and warmth move the way they say; transparency stays', () => {
    const [r, g, b, a] = through([100, 100, 100], { brightness: 50 });
    expect(r).toBeGreaterThan(100);
    expect(g).toBe(r as number);
    expect(b).toBe(r as number);
    expect(a).toBe(200);
    expect(through([100, 100, 100], { brightness: -50 })[0]).toBeLessThan(100);
    // Contrast moves away from the middle grey, and towards it.
    expect(through([200, 60, 128], { contrast: 50 }).slice(0, 3)).toEqual([225, 36, 128]);
    expect(through([200, 60, 128], { contrast: -100 }).slice(0, 3)).toEqual([150, 108, 128]);
    // Less colour is greyer; a grey has none to lose.
    const pale = through([220, 40, 40], { saturation: -100 });
    expect(pale[0]).toBe(pale[1] as number);
    expect(through([90, 90, 90], { saturation: 100 }).slice(0, 3)).toEqual([90, 90, 90]);
    // Warmer is redder and less blue; cooler the other way.
    const warm = through([100, 100, 100], { warmth: 100 });
    expect(warm[0]).toBeGreaterThan(100);
    expect(warm[2]).toBeLessThan(100);
    expect(through([100, 100, 100], { warmth: -100 })[2]).toBeGreaterThan(100);
  });

  test('every pixel stays within 0 to 255', () => {
    expect(through([250, 250, 250], { brightness: 100, contrast: 100 }).slice(0, 3)).toEqual([255, 255, 255]);
    expect(through([5, 5, 5], { brightness: -100, contrast: 100 }).slice(0, 3)).toEqual([0, 0, 0]);
  });

  test('the filters: black and white is grey, sepia is warm, each one changes a colour', () => {
    const [r, g, b] = through([200, 80, 30], { filter: 'mono' });
    expect(r).toBe(g as number);
    expect(g).toBe(b as number);
    const [sr, , sb] = through([128, 128, 128], { filter: 'sepia' });
    expect(sr).toBeGreaterThan(sb as number);
    for (const filter of PICTURE_FILTERS.filter((f) => f !== 'none')) expect(through([200, 80, 30], { filter })).not.toEqual([200, 80, 30, 200]);
  });

  test('a tone from outside is made sound', () => {
    expect(cleanTone({ brightness: 300, contrast: -7.6, saturation: 'a', warmth: Number.NaN, filter: 'lomo' })).toEqual({ brightness: 100, contrast: -8, saturation: 0, warmth: 0, filter: 'none' });
    expect(cleanTone(null)).toEqual(NEUTRAL_TONE);
  });
});

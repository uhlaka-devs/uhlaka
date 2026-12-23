import { describe, expect, test } from 'bun:test';
import { applyPalette, contrastIssues, PALETTE_COLORS, paletteFrom, paletteInUse, paletteIssues, PALETTES, parseSiteStyle, shownBy, type SiteStyle } from '../src/core/index.ts';
import { en } from '../src/admin/messages.ts';
import ro from '../languages/ro.json';
import { SHIPPED_STYLES } from '../src/site/shipped.ts';
import blueprint from '../styles/blueprint.json';
import plain from '../styles/plain.json';
import studio from '../styles/studio.json';

const parsed = (raw: unknown): SiteStyle => {
  const { siteStyle } = parseSiteStyle(raw);
  if (!siteStyle) throw new Error('not a style');
  return siteStyle;
};
const ready = [blueprint, plain, studio].map(parsed);
const shipped = Object.values(SHIPPED_STYLES).map(parsed);

describe('colour palettes (ADR 0083)', () => {
  test('every palette reads at 4.5 : 1 or more, in the light and in the dark', () => {
    for (const palette of PALETTES) expect({ id: palette.id, issues: paletteIssues(palette) }).toEqual({ id: palette.id, issues: [] });
  });

  test('every palette sets every colour, in both schemes, and has a name in each language', () => {
    for (const palette of PALETTES) {
      for (const scheme of ['light', 'dark'] as const) expect(Object.keys(palette[scheme]).sort()).toEqual([...PALETTE_COLORS].sort());
      expect(en.palettes.names[palette.id]).toBeTruthy();
      expect((ro as unknown as Record<string, string>)[`admin.palettes.names.${palette.id}`]).toBeTruthy();
    }
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(PALETTES.length);
  });

  test('every ready-made style reads at 4.5 : 1 or more in the light and in the dark, and follows the visitor', () => {
    for (const siteStyle of shipped) {
      expect({ style: siteStyle.name, issues: contrastIssues(siteStyle) }).toEqual({ style: siteStyle.name, issues: [] });
      expect(siteStyle.shows).toBe('visitor');
    }
    expect(new Set(shipped.map((s) => s.name)).size).toBe(shipped.length);
  });

  test('on every ready-made style, a palette leaves a valid style that reads everywhere and knows itself', () => {
    for (const siteStyle of shipped) {
      for (const palette of PALETTES) {
        const next = applyPalette(siteStyle, palette);
        expect(parseSiteStyle(next).issues).toEqual([]);
        expect({ style: siteStyle.name, palette: palette.id, issues: contrastIssues(next) }).toEqual({ style: siteStyle.name, palette: palette.id, issues: [] });
        expect(paletteInUse(next)?.id).toBe(palette.id);
        expect(shownBy(next)).toBe(shownBy(siteStyle));
        expect(next.tokens.font).toEqual(siteStyle.tokens.font);
        expect(next.layout).toEqual(siteStyle.layout);
      }
    }
  });

  test('a dark style takes the dark colours as its own and the light as its second palette', () => {
    const studioSiteStyle = ready[2] as SiteStyle;
    const ocean = PALETTES.find((p) => p.id === 'ocean')!;
    const next = applyPalette(studioSiteStyle, ocean);
    expect(next.tokens.color.background).toBe(ocean.dark.background);
    expect(next.light?.color.background).toBe(ocean.light.background);
  });

  test('shades of the old main colour follow the new one; colours of another hue stay', () => {
    const blueprintSiteStyle = ready[0] as SiteStyle;
    const next = applyPalette(blueprintSiteStyle, PALETTES.find((p) => p.id === 'forest')!);
    expect(next.tokens.color.deep).not.toBe(blueprintSiteStyle.tokens.color.deep);
    expect(next.tokens.color.sun).toBe(blueprintSiteStyle.tokens.color.sun);
  });

  test('a colour changed by hand is no longer the palette', () => {
    const next = applyPalette(ready[1] as SiteStyle, PALETTES[0]!);
    next.tokens.color.primary = '#ff0000';
    expect(paletteInUse(next)).toBeNull();
  });

  test('a palette made from any colour reads in both schemes', () => {
    for (const color of ['#ff0000', '#ffd24d', '#00ff88', '#2337a8', '#888888', '#000000', '#ffffff', '#e91e63', '#7dd3fc', '#abc']) {
      const made = paletteFrom(color);
      expect(made).not.toBeNull();
      expect({ color, issues: paletteIssues(made!) }).toEqual({ color, issues: [] });
    }
    expect(paletteFrom('red')).toBeNull();
  });
});

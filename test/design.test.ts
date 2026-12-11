import { describe, expect, test } from 'bun:test';
import { DESIGN_PARTS, readyMade, sameSiteStyle, trySiteStyle } from '../src/admin/siteStyleEdit.ts';
import { parseSiteStyle, type SiteStyle } from '../src/core/index.ts';
import blueprint from '../styles/blueprint.json';
import plain from '../styles/plain.json';
import studio from '../styles/studio.json';

const parsed = (raw: unknown): SiteStyle => {
  const { siteStyle } = parseSiteStyle(raw);
  if (!siteStyle) throw new Error('not a style');
  return siteStyle;
};
const ready = [blueprint, plain, studio].map(parsed);

describe('Design (ADR 0082)', () => {
  test('has five parts beside the page: the style, the header, text and buttons (ADR 0085 d5), the footer, and the templates (ADR 0088)', () => {
    expect([...DESIGN_PARTS]).toEqual(['style', 'header', 'text', 'footer', 'templates']);
  });

  test('a ready-made style is known as itself, whatever the order of its keys', () => {
    const reversed = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(reversed) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v;
    const shuffled = reversed(ready[1]) as SiteStyle;
    expect(sameSiteStyle(shuffled, ready[1] as SiteStyle)).toBe(true);
    expect(readyMade(shuffled, ready)?.name).toBe('Plain');
  });

  test('a site, backup or file made when Blueprint was called Atelier is still Blueprint (ADR 0068 d4)', () => {
    const before = parsed({ ...blueprint, name: 'Atelier' });
    expect(before.name).toBe('Blueprint');
    expect(readyMade(before, ready)?.name).toBe('Blueprint');
    expect(parsed({ ...blueprint, name: 'My atelier' }).name).toBe('My atelier');
    expect(parsed({ ...blueprint, name: 'constructor' }).name).toBe('constructor');
  });

  test('a style changed by hand, or renamed, is no longer the ready-made one: choosing another asks first', () => {
    const sticky = trySiteStyle(ready[1] as SiteStyle, (d) => { d.layout.header.sticky = !d.layout.header.sticky; }, 'invalid');
    expect(sticky.problem).toBe('');
    expect(readyMade(sticky.siteStyle as SiteStyle, ready)).toBeNull();
    const renamed = trySiteStyle(ready[0] as SiteStyle, (d) => { d.name = 'Mine'; }, 'invalid');
    expect(readyMade(renamed.siteStyle as SiteStyle, ready)).toBeNull();
  });

  test('a change that would leave the style invalid is not made, and says why', () => {
    const bad = trySiteStyle(ready[0] as SiteStyle, (d) => { d.tokens.color.primary = 'url(https://evil.example)'; }, 'invalid');
    expect(bad.siteStyle).toBeNull();
    expect(bad.problem).toContain('primary');
    const untouched = ready[0] as SiteStyle;
    expect(untouched.tokens.color.primary).toBe('#2337a8');
  });
});

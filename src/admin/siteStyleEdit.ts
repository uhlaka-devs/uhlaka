/**
 * A change to the style, tried on a copy first (ADR 0004 d2). The panels of
 * Design (ADR 0082) all change the one style of the site: the style, the
 * header and the footer. Each goes through here, so a change that would leave
 * the style invalid is never made, wherever it was asked for.
 */
import { parseSiteStyle, type SiteStyle } from '../core/index.ts';

export type Tried = { siteStyle: SiteStyle; problem: '' } | { siteStyle: null; problem: string };

export function trySiteStyle(siteStyle: SiteStyle, mutate: (draft: SiteStyle) => void, invalid: string): Tried {
  const draft = structuredClone(siteStyle);
  mutate(draft);
  const { siteStyle: valid, issues } = parseSiteStyle(draft);
  if (!valid) return { siteStyle: null, problem: issues[0] ? `${issues[0].path}: ${issues[0].message}` : invalid };
  return { siteStyle: valid, problem: '' };
}

/** The styles are the same document, apart from the order of their keys. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]))
      : value;
export const sameSiteStyle = (a: SiteStyle, b: SiteStyle): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * The ready-made style the site's style is, untouched; null when it was
 * changed since, or is not one of them (ADR 0082 d4).
 */
export const readyMade = (siteStyle: SiteStyle, ready: SiteStyle[]): SiteStyle | null => ready.find((r) => r.name === siteStyle.name && sameSiteStyle(r, siteStyle)) ?? null;

/** The parts of Design, as the page shows them (ADR 0082 d2); the templates of the content types last (ADR 0088). */
export const DESIGN_PARTS = ['style', 'header', 'text', 'footer', 'templates'] as const;
export type DesignPart = (typeof DESIGN_PARTS)[number];

/** Every face the site may draw with, Uhlaka's and its own, as `@font-face` rules (ADR 0085 d6): for the admin's samples. */
export const FACES_CSS = '/admin/fonts.css';

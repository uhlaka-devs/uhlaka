/**
 * Links a page could have to the site's other pages (ADR 0077 d1): another
 * page or entry whose title the page's words already say, and that it does
 * not link to yet. Search engines and readers find their way by such links.
 */
import { type Block, blocksText } from './blocks.ts';

export interface LinkTarget {
  title: string;
  /** Where it is on the site, as the site writes it: `/about/`. */
  path: string;
}

/** Letters as they are compared: without their accents, in small letters. */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A link as a path on this site, without what follows it; a link elsewhere as written. */
const pathOf = (href: string): string => href.replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '') || '/';

/** Every address a page links to, wherever in its blocks a link is. */
export function linksIn(blocks: Block[]): Set<string> {
  const out = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) for (const item of value) walk(item);
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'href' && typeof inner === 'string' && inner) out.add(pathOf(inner));
        else walk(inner);
      }
    }
  };
  walk(blocks);
  return out;
}

/**
 * The pages and entries a page could link to: those whose title its words say
 * as whole words, that it does not link to yet, other than itself and the home
 * page; the longest titles first, as they say the most. A title of fewer than
 * four letters says too little to be found.
 */
export function linkSuggestions(blocks: Block[], targets: readonly LinkTarget[], self: string, max = 8): LinkTarget[] {
  const text = fold(blocksText(blocks, Number.POSITIVE_INFINITY));
  if (!text) return [];
  const linked = linksIn(blocks);
  const seen = new Set<string>();
  const found: (LinkTarget & { at: number; length: number })[] = [];
  for (const target of targets) {
    const title = fold(target.title);
    if (title.replace(/[^\p{L}\p{N}]/gu, '').length < 4 || target.path === '/' || target.path === self || linked.has(target.path) || seen.has(target.path)) continue;
    const at = text.search(new RegExp(`(?<![\\p{L}\\p{N}])${escape(title)}(?![\\p{L}\\p{N}])`, 'u'));
    if (at < 0) continue;
    seen.add(target.path);
    found.push({ ...target, at, length: title.length });
  }
  return found
    .sort((a, b) => b.length - a.length || a.at - b.at)
    .slice(0, max)
    .map(({ title, path }) => ({ title, path }));
}

/**
 * A page, an entry or the settings with every link to one address of the site
 * led to another (ADR 0162 d4): a button, a menu's item, words in a text.
 * What followed the old address (`?`, `#`) was its own and goes with it.
 * `count` says how many links changed; nothing else is touched.
 */
export function relinkIn(value: unknown, from: string, to: string): { value: unknown; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(v)) {
      if (key === 'href' && typeof inner === 'string' && inner.replace(/[?#].*$/, '') === from) {
        count++;
        out[key] = to;
      } else out[key] = walk(inner);
    }
    return out;
  };
  const next = walk(value);
  return { value: count ? next : value, count };
}

/** The same value with a picture's words given wherever it is shown without any (ADR 0162 d4); words already written stay. */
export function describeIn(value: unknown, src: string, alt: string): { value: unknown; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(o)) out[key] = walk(inner);
    if (o.src === src && (o.alt === undefined || (typeof o.alt === 'string' && !o.alt.trim()))) {
      count++;
      out.alt = alt;
    }
    return out;
  };
  const next = walk(value);
  return { value: count ? next : value, count };
}

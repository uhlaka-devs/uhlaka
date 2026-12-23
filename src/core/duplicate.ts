/**
 * A whole page or entry copied (ADR 0128): the same blocks, words, fields and
 * look, as a draft of its own at a new address. What belongs to the original
 * alone stays with it: its address, its translations, its place in the menu,
 * its date, its comments, its title for search engines and its product codes.
 */
import type { Page } from './page.ts';
import type { Post } from './post.ts';
import { copyBlocks } from './tree.ts';
import { slugify } from './util.ts';

/** The longest address a copy is given, as `slugify` keeps them. */
const MOST = 80;

/** A free address for the copy: the copy's title as an address, then `-2`, `-3`… while that is taken. */
export function copySlug(title: string, from: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugify(title) || `${from || 'home'}-copy`.slice(0, MOST);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const end = `-${n}`;
    const next = `${base.slice(0, MOST - end.length).replace(/-+$/, '')}${end}`;
    if (!used.has(next)) return next;
  }
}

/** A copy of a page, named `title`, at an address none of `taken` has: out of the menu, without translations. */
export function copyPage(page: Page, title: string, taken: Iterable<string>): Page {
  const { translations: _t, seoTitle: _s, ...rest } = structuredClone(page);
  return { ...rest, slug: copySlug(title, page.slug, taken), title, inMenu: false, blocks: copyBlocks(page.blocks) };
}

const withoutBarcode = <T extends { gtin?: string }>({ gtin: _g, ...rest }: T): Omit<T, 'gtin'> => rest;

/**
 * A copy of an entry, named `title`, at an address none of `taken` has:
 * without a date (the server dates it the day it is made), translations, its
 * comments or conversation, and without the product's codes (SKU, barcode), which name
 * one product alone. Its stock is the shop's and is not copied either.
 */
export function copyEntry(entry: Post, title: string, taken: Iterable<string>): Post {
  const { translations: _t, seoTitle: _s, date: _d, author: _a, comments: _c, conversation: _v, of: _o, language: _l, mainFields: _m, ...rest } = structuredClone(entry);
  const product = rest.product
    ? {
        ...withoutBarcode(rest.product),
        sku: '',
        variants: Object.fromEntries(Object.entries(rest.product.variants).map(([key, variant]) => [key, { ...withoutBarcode(variant), sku: '' }])),
      }
    : undefined;
  return { ...rest, ...(product ? { product } : {}), slug: copySlug(title, entry.slug, taken), title, blocks: copyBlocks(entry.blocks) } as Post;
}

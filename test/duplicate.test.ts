/**
 * A whole page or entry copied (ADR 0128): same blocks, new block ids, a free
 * address, out of the menu, and nothing that belongs to the original alone.
 */
import { describe, expect, test } from 'bun:test';
import { copyEntry, copyPage, copySlug, flatten, type Page, type Post } from '../src/core/index.ts';

const page: Page = {
  slug: 'about',
  title: 'About',
  description: 'Who we are.',
  inMenu: true,
  layout: 'landing',
  seoTitle: 'About us — Clinic',
  noindex: true,
  translations: { ro: { slug: 'despre', title: 'Despre' } as never },
  blocks: [
    { id: 'b_1', type: 'group', content: {}, children: [{ id: 'b_2', type: 'hero', content: { heading: 'Hello' } }] },
    { id: 'b_3', type: 'text', content: { text: 'Words' } },
  ] as never,
};

describe('copySlug', () => {
  test('the copy\'s title as an address, numbered while taken', () => {
    expect(copySlug('About (copy)', 'about', ['about'])).toBe('about-copy');
    expect(copySlug('About (copy)', 'about', ['about', 'about-copy'])).toBe('about-copy-2');
    expect(copySlug('About (copy)', 'about', ['about-copy', 'about-copy-2'])).toBe('about-copy-3');
  });
  test('a title with nothing usable falls back to the original\'s address', () => {
    expect(copySlug('… (…)', 'about', [])).toBe('about-copy');
    expect(copySlug('', '', [])).toBe('home-copy');
  });
  test('never longer than an address may be', () => {
    const long = 'a'.repeat(80);
    expect(copySlug(long, 'x', [long]).length).toBeLessThanOrEqual(80);
    expect(copySlug(long, 'x', [long])).toEndWith('-2');
  });
});

describe('copyPage', () => {
  const copy = copyPage(page, 'About (copy)', ['about']);
  test('keeps the blocks, words and look, with new block ids', () => {
    expect(copy.description).toBe('Who we are.');
    expect(copy.layout).toBe('landing');
    expect(copy.noindex).toBe(true);
    const before = flatten(page.blocks);
    const after = flatten(copy.blocks);
    expect(after.map((b) => b.type)).toEqual(before.map((b) => b.type));
    expect(after.map((b) => b.content)).toEqual(before.map((b) => b.content));
    for (const block of after) expect(before.some((b) => b.id === block.id)).toBe(false);
  });
  test('is its own: a new address and title, out of the menu, without translations or search title', () => {
    expect(copy.slug).toBe('about-copy');
    expect(copy.title).toBe('About (copy)');
    expect(copy.inMenu).toBe(false);
    expect(copy.translations).toBeUndefined();
    expect(copy.seoTitle).toBeUndefined();
  });
  test('the home page is copied as a page like the others', () => {
    expect(copyPage({ ...page, slug: '' }, 'Home page (copy)', ['']).slug).toBe('home-page-copy');
  });
  test('leaves the original as it was', () => {
    expect(page.blocks[0]?.id).toBe('b_1');
    expect(page.inMenu).toBe(true);
  });
});

describe('copyEntry', () => {
  const entry = {
    slug: 'oak-table',
    title: 'Oak table',
    description: '',
    date: '2026-01-02',
    excerpt: 'Solid oak.',
    cover: { src: '/media/oak.jpg', alt: 'An oak table' },
    categories: ['Tables'],
    tags: ['oak'],
    fields: { maker: 'Ana' },
    order: 3,
    only: 'ro',
    seoTitle: 'Oak table',
    translations: { de: { slug: 'eichentisch' } as never },
    comments: [{ id: 'c1', name: 'A', body: 'Nice', at: '2026-01-03T00:00:00Z' }],
    product: { price: 10000, sale: null, sku: 'OAK-1', weight: 20000, vat: 21, counted: true, options: [{ name: 'Size', values: ['S', 'L'] }], variants: { L: { price: 12000, sale: null, sku: 'OAK-1-L', weight: null } }, delivered: true, files: [] },
    blocks: [{ id: 'b_9', type: 'text', content: { text: 'Made by hand' } }] as never,
  } as Post;
  const copy = copyEntry(entry, 'Oak table (copy)', ['oak-table']);
  test('keeps its words, fields, picture, order and product', () => {
    expect(copy.excerpt).toBe('Solid oak.');
    expect(copy.cover?.src).toBe('/media/oak.jpg');
    expect(copy.fields).toEqual({ maker: 'Ana' });
    expect(copy.categories).toEqual(['Tables']);
    expect(copy.order).toBe(3);
    expect(copy.only).toBe('ro');
    expect(copy.product?.price).toBe(10000);
    expect(copy.product?.variants.L?.price).toBe(12000);
    expect(copy.blocks[0]?.id).not.toBe('b_9');
  });
  test('without what is the original\'s alone: address, date, translations, comments, codes', () => {
    expect(copy.slug).toBe('oak-table-copy');
    expect(copy.title).toBe('Oak table (copy)');
    expect('date' in copy).toBe(false);
    expect(copy.translations).toBeUndefined();
    expect(copy.comments).toBeUndefined();
    expect(copy.seoTitle).toBeUndefined();
    expect(copy.product?.sku).toBe('');
    expect(copy.product?.variants.L?.sku).toBe('');
    expect(entry.product?.sku).toBe('OAK-1');
  });
});

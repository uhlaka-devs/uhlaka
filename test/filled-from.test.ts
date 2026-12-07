/**
 * An entry's fields inside ordinary blocks (ADR 0107 d7): a block's field
 * filled from the entry it is drawn for, or from the site's own values, kept
 * as a name beside what was written; an empty value leaves the part out.
 */
import { describe, expect, test } from 'bun:test';
import { type Block, BLOCKS, type ContentType, entryChoices, filledBlock, normalizeBlocks, normalizeFrom, normalizeSite, parseSiteStyle, type Post, siteChoices, siteValues, type SiteStyle } from '../src/core/index.ts';
import { renderPage, renderPost } from '../src/site/document.ts';
import '../src/site/languages.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const type = { id: 'rooms', name: 'Rooms', singular: 'Room', path: 'rooms', fields: [
  { key: 'price', label: 'Price', kind: 'number' },
  { key: 'photo', label: 'Photo', kind: 'image' },
  { key: 'booking', label: 'Booking page', kind: 'link' },
  { key: 'about', label: 'About', kind: 'longtext' },
] } as unknown as ContentType;
const post = { slug: 'garden', title: 'Garden room', description: '', date: '', excerpt: 'Quiet, by the trees.', cover: null, categories: [], tags: [], blocks: [], fields: { price: 120, photo: { src: '/media/garden.jpg', alt: 'The garden room' }, booking: { label: 'Book', href: 'https://book.example.com/garden' }, about: 'First line.\nSecond line.' } } as unknown as Post;
const site = { name: 'Atelier', business: { phone: '+40 721 000 000', email: 'hi@example.com', street: 'Str. Lungă 1', city: 'Brașov', postalCode: '500000' } };

describe('a block filled from elsewhere', () => {
  test('keeps only fields that may be filled, from a name of the right shape; a picture never from the site', () => {
    expect(normalizeFrom({ title: 'field:title', image: 'site:name', action: 'site:phone', subtitle: 'field:Price!', nope: 'field:x' }, BLOCKS.hero.fields)).toEqual({ title: 'field:title', action: 'site:phone' });
    expect(normalizeFrom({ code: 'site:name' }, BLOCKS.code.fields)).toBeNull();
    const [hero] = normalizeBlocks([{ type: 'hero', content: { title: 'Written' }, from: { title: 'field:title' } }]).blocks;
    expect(hero?.from).toEqual({ title: 'field:title' });
  });

  test('offers what fits: only pictures for a picture, links and files for a link, the site\'s values but its picture', () => {
    expect(entryChoices('image', [type]).map((c) => c.source)).toEqual(['field:cover', 'field:photo']);
    expect(entryChoices('link', [type]).map((c) => c.source)).toEqual(['field:booking']);
    expect(entryChoices('text', [type]).map((c) => c.source)).toEqual(['field:title', 'field:excerpt', 'field:date', 'field:price', 'field:about']);
    expect(siteChoices('image')).toEqual([]);
    expect(siteChoices('link')).toEqual(['phone', 'email']);
    expect(siteValues(site).address).toBe('Str. Lungă 1, 500000 Brașov');
  });

  test('takes the entry\'s values and the site\'s; an empty one leaves its part out', () => {
    const hero = normalizeBlocks([{ type: 'hero', content: { title: 'Written', subtitle: 'Kept', action: { label: 'Reserve', href: '/x/' } }, from: { title: 'field:title', image: 'field:photo', action: 'field:booking', secondaryAction: 'site:phone' } }]).blocks[0] as Block;
    const filled = filledBlock(hero, { entry: { post, type }, site }, BLOCKS.hero.fields);
    expect(filled.content).toMatchObject({ title: 'Garden room', subtitle: 'Kept', image: { src: '/media/garden.jpg', alt: 'The garden room' }, action: { label: 'Reserve', href: 'https://book.example.com/garden' }, secondaryAction: { label: '+40 721 000 000', href: 'tel:+40721000000' } });
    // Drawn where there is no entry: what comes from the entry is empty.
    const alone = filledBlock(hero, { entry: null, site }, BLOCKS.hero.fields);
    expect(alone.content.title).toBe('');
    expect(alone.content.image).toBeNull();
    expect(alone.content.action).toBeNull();
    const text = normalizeBlocks([{ type: 'text', content: {}, from: { body: 'field:about' } }]).blocks[0] as Block;
    expect(filledBlock(text, { entry: { post, type }, site }, BLOCKS.text.fields).content.body).toEqual([
      { type: 'paragraph', children: [{ text: 'First line.' }] },
      { type: 'paragraph', children: [{ text: 'Second line.' }] },
    ]);
  });

  test('a contact band from the site\'s values changes with them, on every page', () => {
    const band = normalizeBlocks([{ type: 'contact', content: { title: 'Visit us', phone: 'old' }, from: { phone: 'site:phone', email: 'site:email', address: 'site:address' } }]).blocks as Block[];
    const html = renderPage({ ...normalizeSite({ name: 'Atelier' }), business: site.business } as ReturnType<typeof normalizeSite>, siteStyle, { slug: 'contact', title: 'Contact', description: '', inMenu: true, blocks: band }, []);
    expect(html).toContain('href="tel:+40721000000"');
    expect(html).toContain('hi@example.com');
    expect(html).toContain('Str. Lungă 1, 500000 Brașov');
    expect(html).not.toContain('>old<');
  });

  test('on a type\'s own page, a hero shows each entry\'s own title and picture', () => {
    const template = normalizeBlocks([{ type: 'hero', content: { title: 'Any room' }, from: { title: 'field:title', image: 'field:photo' } }, { type: 'entry', content: {} }]).blocks as Block[];
    const html = renderPost(normalizeSite({ name: 'Atelier', types: [type] }), siteStyle, post, [], type, {}, template);
    expect(html).toContain('Garden room');
    expect(html).toContain('/media/garden.jpg');
    expect(html).not.toContain('Any room');
  });
});

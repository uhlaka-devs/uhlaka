/** ADR 0107 d1: ready-made parts of a page, and ready-made pages to start from. */
import { describe, expect, test } from 'bun:test';
import { type Block, exampleWordsIn, MAX_DEPTH, placeholderWords, normalizePage, normalizeSite, PAGE_STARTS, PATTERN_GROUPS, PATTERN_WORDS, PATTERNS, pageStartBlocks, parseSiteStyle, patternBlocks, READY_LAYOUTS, samplePages, type SiteStyle, withoutIds } from '../src/core/index.ts';
import { en } from '../src/admin/messages.ts';
import { renderParts } from '../src/site/document.ts';
import { SHIPPED_STYLES } from '../src/site/shipped.ts';
import blueprint from '../styles/blueprint.json';
import plain from '../styles/plain.json';
import studio from '../styles/studio.json';
import roPack from '../languages/ro.json';

const ro = roPack as unknown as Record<string, string>;

const depth = (blocks: Block[]): number => Math.max(0, ...blocks.map((b) => 1 + depth(b.children ?? [])));
const all = (blocks: Block[]): Block[] => blocks.flatMap((b) => [b, ...all(b.children ?? [])]);

describe('ready-made parts', () => {
  test('each is valid, new, and holds only words and structure: no style, no variant', () => {
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length);
    for (const pattern of PATTERNS) {
      const blocks = patternBlocks(pattern.id);
      expect(blocks.length).toBeGreaterThan(0);
      expect(depth(blocks)).toBeLessThanOrEqual(MAX_DEPTH);
      for (const block of all(blocks)) {
        expect(block.style).toBeUndefined();
        expect(block.variant).toBeUndefined();
      }
      // Cleaned already: cleaning again changes nothing.
      expect(normalizePage({ title: 'T', blocks }).page.blocks).toEqual(blocks);
    }
  });

  test('each copy is new: inserting a part twice gives other ids', () => {
    const one = all(patternBlocks('team-three')).map((b) => b.id);
    const two = all(patternBlocks('team-three')).map((b) => b.id);
    expect(one.filter((id) => two.includes(id))).toEqual([]);
  });

  test('every group has a part, and every part has a group and a name, in English and Romanian', () => {
    for (const group of PATTERN_GROUPS) expect(PATTERNS.some((p) => p.group === group)).toBe(true);
    for (const pattern of PATTERNS) {
      expect(en.patterns.names[pattern.id]).toBeTruthy();
      expect(ro[`admin.patterns.names.${pattern.id}`]).toBeTruthy();
    }
    for (const group of PATTERN_GROUPS) expect(en.patterns.groups[group]).toBeTruthy();
  });

  test('the words are the language given, and English where it gives none', () => {
    const words = Object.fromEntries(Object.keys(PATTERN_WORDS).map((key) => [key, ro[`admin.patterns.words.${key}`] ?? '']));
    expect(patternBlocks('hero', words)[0]?.content.title).toBe('Un titlu care spune ce faceți');
    expect(patternBlocks('hero', { heroTitle: 'Mine' })[0]?.content).toMatchObject({ title: 'Mine', eyebrow: PATTERN_WORDS.heroEyebrow });
    expect(patternBlocks('no such part')).toEqual([]);
  });

  test('each draws under every shipped style, with its words and without a picture it was not given', () => {
    const site = normalizeSite({ name: 'S' });
    for (const raw of Object.values(SHIPPED_STYLES)) {
      const siteStyle = parseSiteStyle(raw).siteStyle as SiteStyle;
      for (const pattern of PATTERNS) {
        const page = normalizePage({ title: 'T', blocks: patternBlocks(pattern.id) }).page;
        const { body } = renderParts(site, siteStyle, page, []);
        expect(body.length).toBeGreaterThan(0);
        expect(body).not.toContain('<img src=""');
      }
    }
    const site2 = renderParts(normalizeSite({ name: 'S' }), parseSiteStyle(plain).siteStyle as SiteStyle, normalizePage({ title: 'T', blocks: patternBlocks('hero') }).page, []).body;
    expect(site2).toContain(PATTERN_WORDS.heroTitle);
  });
});

describe('ready-made pages', () => {
  test('the first is empty; each other is ready-made parts that exist, in order', () => {
    expect(PAGE_STARTS[0]).toEqual({ id: 'empty', patterns: [] });
    expect(pageStartBlocks('empty')).toEqual([]);
    for (const start of PAGE_STARTS) {
      for (const id of start.patterns) expect(PATTERNS.some((p) => p.id === id)).toBe(true);
      expect(en.patterns.pages[start.id]).toBeTruthy();
      if (start.layout) expect(READY_LAYOUTS.some((l) => l.id === start.layout)).toBe(true);
    }
    const home = pageStartBlocks('home');
    expect(home.map((b) => b.type)).toEqual(['hero', 'services', 'group', 'testimonials', 'group']);
    expect(PAGE_STARTS.find((s) => s.id === 'landing')?.layout).toBe('landing');
  });
});

describe('example words left on a page', () => {
  test('are found field by field and paragraph by paragraph, in any language given', () => {
    const blocks = pageStartBlocks('home');
    const found = exampleWordsIn(blocks, placeholderWords());
    expect(found).toContain(PATTERN_WORDS.heroTitle);
    // Words a real page may keep ("About us", "Get in touch") are not stopped.
    expect(found).not.toContain(PATTERN_WORDS.mainButton);
    expect(exampleWordsIn(pageStartBlocks('home', { heroTitle: 'Un titlu de exemplu' }), placeholderWords({ heroTitle: 'Un titlu de exemplu' }))).toContain('Un titlu de exemplu');
  });

  test('are gone once the person wrote their own', () => {
    const replaced = (blocks: unknown): unknown =>
      JSON.parse(JSON.stringify(blocks), (key, value) => (typeof value === 'string' && Object.values(PATTERN_WORDS).includes(value) ? `Our own ${key}` : value));
    expect(exampleWordsIn(replaced(pageStartBlocks('contact')) as Block[], Object.values(PATTERN_WORDS))).toEqual([]);
    expect(exampleWordsIn([], Object.values(PATTERN_WORDS))).toEqual([]);
  });
});

describe('the sample pages a new site may start with (ADR 0107, 2026-12-04)', () => {
  test('are the ready-made pages, their buttons leading to the other sample pages', () => {
    const pages = samplePages();
    expect(pages.map((p) => [p.slug, p.title])).toEqual([['', 'Home'], ['about', 'About'], ['services', 'Services'], ['contact', 'Contact']]);
    for (const page of pages) expect(normalizePage(page).page.blocks.length).toBe(page.blocks.length);
    const text = JSON.stringify(pages);
    expect(text).toContain(`{"label":"${PATTERN_WORDS.mainButton}","href":"/contact/"}`);
    expect(text).toContain(`{"label":"${PATTERN_WORDS.otherButton}","href":"/about/"}`);
    expect(text).toContain(`"label":"${PATTERN_WORDS.planButton}","href":"/contact/"`);
    expect(text).not.toContain('"href":""');
    // Still the examples: the check before publishing stops a page left as it is.
    expect(exampleWordsIn(pages[0]!.blocks, placeholderWords())).toContain(PATTERN_WORDS.heroTitle);
    // In a language's words, the same pages; the ids aside, the same as they were made.
    const told = samplePages({ homePage: 'Acasă', mainButton: 'Scrie-ne' })[0]!;
    expect(told.title).toBe('Acasă');
    expect(told.blocks[0]?.content).toMatchObject({ action: { label: 'Scrie-ne', href: '/contact/' } });
    expect(withoutIds(samplePages()[1]!.blocks)).toEqual(withoutIds(pages[1]!.blocks));
  });
});

/**
 * The blocks ADR 0107 d2 adds: tabs, features, numbers, a countdown and a
 * divider, and the carousel as a way of showing a gallery, testimonials or
 * entries. Each is cleaned like any block, drawn without script, and only a
 * countdown brings the site's one small script.
 */
import { describe, expect, test } from 'bun:test';
import { BLOCK_TYPES, type Block, blocksCss, countFreeValues, createBlock, normalizeBlocks, normalizeSite, ownValueCount, parseSiteStyle, resetToSiteStyle, SITE_ICON_NAMES, type SiteStyle, withoutOwnValues } from '../src/core/index.ts';
import { renderPage, renderParts } from '../src/site/document.ts';
import { SITE_SCRIPT, SITE_SCRIPT_PATH } from '../src/site/site-script.ts';
import { BLOCK_GROUPS } from '../src/admin/blockGroups.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const site = normalizeSite({ name: 'S' });
const blocks = (list: unknown[]): Block[] => normalizeBlocks(list).blocks;
const page = (list: unknown[]) => ({ slug: 'x', title: 'X', description: '', inMenu: false, blocks: blocks(list) });
const html = (list: unknown[]): string => renderPage(site, siteStyle, page(list), []);
const shown = (list: unknown[]): string => {
  const all = html(list);
  return all.slice(all.indexOf('<main'), all.indexOf('</main>'));
};
const edited = (list: unknown[]): string => renderParts(site, siteStyle, page(list), [], true).body;
const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
const before = new Date(Date.now() - 86_400_000).toISOString();

describe('the new blocks', () => {
  test('are each in one group of Add a block, and made ready to show', () => {
    for (const type of ['tabs', 'features', 'numbers', 'countdown', 'divider'] as const) {
      expect(BLOCK_TYPES).toContain(type);
      expect(BLOCK_GROUPS.filter((g) => g.types.includes(type))).toHaveLength(1);
      expect(createBlock(type).type).toBe(type);
    }
  });
});

describe('tabs', () => {
  test('start with two tabs, each a group holding words', () => {
    const tabs = createBlock('tabs');
    expect(tabs.content.items).toHaveLength(2);
    expect(tabs.children?.map((c) => c.type)).toEqual(['group', 'group']);
    expect(tabs.children?.[0]?.children?.[0]?.type).toBe('text');
  });

  test('keep a title for each child and a child for each title, at most eight', () => {
    const [more] = blocks([{ type: 'tabs', content: { items: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] }, children: [{ type: 'group' }] }]);
    expect(more?.children).toHaveLength(3);
    const [fewer] = blocks([{ type: 'tabs', content: { items: [] }, children: [{ type: 'group' }, { type: 'group' }] }]);
    expect(fewer?.content.items).toEqual([{ title: '' }, { title: '' }]);
    const [many] = blocks([{ type: 'tabs', content: { items: Array.from({ length: 12 }, (_, i) => ({ title: `T${i}` })) } }]);
    expect(many?.children).toHaveLength(8);
    expect(many?.content.items).toHaveLength(8);
  });

  test('are the browser\'s details on the site, one open at a time and the first open if asked; all open in the editor', () => {
    const list = [{ type: 'tabs', content: { look: 'tabs', open: true, items: [{ title: 'Hours' }, { title: 'Prices' }] }, children: [{ type: 'group', children: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Nine to five' }] }] } }] }, { type: 'group' }] }];
    const page = shown(list);
    expect(page).toContain('data-look="tabs"');
    expect(page.match(/<details class="tab" name="tabs-[^"]+"/g)).toHaveLength(2);
    expect(page.match(/<details[^>]* open/g)).toHaveLength(1);
    expect(page).toContain('<summary class="tab-title">Hours</summary>');
    expect(page).toContain('Nine to five');
    expect(html(list)).not.toContain(SITE_SCRIPT_PATH);
    const editor = edited(list);
    expect(editor).not.toContain('<details');
    expect(editor).toContain('data-edit="items.0.title"');
  });
});

describe('features', () => {
  test('keep only icons of the set, and draw each as SVG in the page', () => {
    expect(SITE_ICON_NAMES.length).toBeGreaterThanOrEqual(60);
    const [block] = blocks([{ type: 'features', content: { look: '4', items: [{ icon: 'star', title: 'Fast' }, { icon: '<script>', title: 'Odd' }] } }]);
    const items = block?.content.items as { icon: string }[];
    expect(items.map((i) => i.icon)).toEqual(['star', '']);
    const page = shown([block]);
    expect(page).toContain('features-4');
    expect(page.match(/<svg class="icon"/g)).toHaveLength(1);
    expect(page).toContain('aria-hidden="true"');
    expect(page).not.toContain('<script');
  });
});

describe('numbers', () => {
  test('write each number in words a reader sees, with what goes before and after it', () => {
    const page = shown([{ type: 'numbers', content: { items: [{ number: 350, after: '+', label: 'Clients' }, { number: -4, before: '€' }] } }]);
    expect(page).toContain('<span class="number-text">350</span>');
    expect(page).toContain('--to: 350');
    expect(page).toContain('+</p>');
    expect(page).toContain('€<span');
    expect(page).toContain('<span class="number-text">0</span>');
  });
});

describe('a countdown', () => {
  test('keeps a moment as an instant in UTC with a time zone it knows', () => {
    const [block] = blocks([{ type: 'countdown', content: { until: { at: '2026-12-12T18:00:30+02:00', zone: 'Europe/Bucharest' } } }]);
    expect(block?.content.until).toEqual({ at: '2026-12-12T16:00:00.000Z', zone: 'Europe/Bucharest' });
    const [odd] = blocks([{ type: 'countdown', content: { until: { at: 'soon', zone: 'Mars' } } }]);
    expect(odd?.content.until).toBeNull();
    const [unknownZone] = blocks([{ type: 'countdown', content: { until: { at: later, zone: 'Mars/Base' } } }]);
    expect((unknownZone?.content.until as { zone: string }).zone).toBe('UTC');
  });

  test('says when it ends in words, in that zone, and brings the site\'s script', () => {
    const page = html([{ type: 'countdown', content: { title: 'Sale ends', until: { at: '2099-12-12T16:00:00.000Z', zone: 'Europe/Bucharest' } } }]);
    expect(page).toContain('Until December 12, 2099');
    expect(page).toContain('6:00');
    expect(page).toContain('data-until="2099-12-12T16:00:00.000Z"');
    expect(page).toContain(`<script src="${SITE_SCRIPT_PATH}" defer></script>`);
    // It sends one thing, to the site itself: the checkout's box for a cart left behind (ADR 0135 d3);
    // and it reads one, the page it is on again, when new replies are shown there (ADR 0120 d8).
    expect(SITE_SCRIPT.match(/fetch\([^,]*/g)).toEqual(['fetch("/_/checkout/remind"', 'fetch(location.pathname+location.search']);
    expect(SITE_SCRIPT.match(/new EventSource\([^)]*\)/g)).toEqual(['new EventSource(box.dataset.live||"")']);
    // The cookies it reads are counts, numbers: the cart's (ADR 0117 d4) and the notices' (ADR 0120 d5), and a currency's code (ADR 0134 d3); it writes none.
    expect(SITE_SCRIPT.match(/cookie/g)).toEqual(['cookie']);
    expect(SITE_SCRIPT).not.toContain('document.cookie=');
  });

  test('once over, is left out, or says its line, as chosen', () => {
    expect(shown([{ type: 'countdown', content: { title: 'Gone', until: { at: before }, end: 'hide' } }])).not.toContain('Gone');
    const said = shown([{ type: 'countdown', content: { title: 'Sale', until: { at: before }, end: 'text', ended: 'The sale is over' } }]);
    expect(said).toContain('The sale is over');
    expect(said).not.toContain('data-until');
  });

  test('asks for a moment in the editor', () => {
    expect(edited([{ type: 'countdown', content: {} }])).toContain('data-empty="countdown"');
  });
});

describe('a divider', () => {
  test('is a line or only space, its room a style token', () => {
    expect(shown([{ type: 'divider', content: { look: 'line', size: 'lg' } }])).toContain('<hr class="divider" data-size="lg"');
    expect(shown([{ type: 'divider', content: { look: 'space', size: 'huge' } }])).toContain('<div class="divider" data-size="md" aria-hidden="true">');
  });
});

describe('one by one, sliding', () => {
  test('is a choice on a gallery and testimonials, drawn by CSS, never in the editor', () => {
    const gallery = [{ type: 'gallery', content: { slide: true, images: [{ image: { src: '/media/a.webp', alt: '' } }] } }];
    expect(shown(gallery)).toContain('gallery slides');
    expect(shown(gallery)).toContain('--slide-previous:&quot;Previous&quot;');
    expect(edited(gallery)).not.toContain('slides');
    expect(shown([{ type: 'testimonials', content: { slide: true, items: [{ quote: 'Good' }] } }])).toContain('quotes slides');
    expect(html(gallery)).not.toContain(SITE_SCRIPT_PATH);
  });
});

describe('values for a phone (ADR 0107 d3)', () => {
  test('keep only the six a phone may change, cleaned like any style', () => {
    const { blocks: [block], issues } = normalizeBlocks([{ type: 'text', content: {}, style: { paddingBlock: { token: 'xl' }, phone: { paddingBlock: { token: 'sm' }, fontSize: { value: '1rem' }, background: { value: '#fff' }, gap: { value: 'red' } } } }]);
    expect(block?.style).toEqual({ paddingBlock: { token: 'xl' }, phone: { paddingBlock: { token: 'sm' }, fontSize: { value: '1rem' } } });
    expect(issues.map((i) => i.path)).toEqual(['blocks[0].style.phone.background', 'blocks[0].style.phone.gap']);
    expect(normalizeBlocks([{ type: 'text', content: {}, style: { phone: {} } }]).blocks[0]?.style).toBeUndefined();
  });

  test('are drawn under the one phone width, after the block\'s own', () => {
    const [block] = blocks([{ type: 'text', content: {}, style: { paddingBlock: { token: 'xl' }, phone: { paddingBlock: { token: 'sm' }, textAlign: { value: 'center' } } } }]);
    const css = blocksCss([block as Block], siteStyle);
    expect(css).toContain(`[data-b="${block?.id}"][data-b][data-b]{padding-block:var(--t-space-xl)}`);
    expect(css).toContain(`@media (max-width:48rem){[data-b="${block?.id}"][data-b][data-b]{padding-block:var(--t-space-sm);text-align:center}}`);
  });

  test('count as the author\'s own and go with "Reset to the style"', () => {
    const style = { paddingBlock: { token: 'xl' }, phone: { paddingBlock: { value: '3px' }, fontSize: { token: 'sm' } } };
    expect(ownValueCount(style)).toBe(1);
    expect(countFreeValues(blocks([{ type: 'text', content: {}, style }]))).toBe(1);
    expect(withoutOwnValues(style)).toEqual({ paddingBlock: { token: 'xl' }, phone: { fontSize: { token: 'sm' } } });
    expect(resetToSiteStyle(blocks([{ type: 'text', content: {}, style: { phone: { gap: { value: '1rem' } } } }]))[0]?.style).toBeUndefined();
  });
});

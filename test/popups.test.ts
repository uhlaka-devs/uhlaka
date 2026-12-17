/**
 * Pop-ups (ADR 0107 d4): a section shown as a pop-up, from closed lists; drawn
 * as the browser's popover on the public pages it applies to, never in the
 * editor nor in the frame the cart, checkout, an order and the account are
 * drawn in; a button, a hero or the menu opens one with no script; the site's
 * one script comes along to open it by its "when".
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanPopup, NEW_POPUP, normalizeBlocks, normalizePage, normalizeSite, type Page, parseSiteStyle, popupHere, popupOfHref, popupsOf, type SiteStyle, withAreas } from '../src/core/index.ts';
import { renderPage, renderParts } from '../src/site/document.ts';
import { publishedSite } from '../src/site/export.ts';
import { needsSiteScript, SITE_SCRIPT } from '../src/site/site-script.ts';
import { Store } from '../src/site/store.ts';
import plain from '../styles/plain.json';

const siteStyle = parseSiteStyle(plain).siteStyle as SiteStyle;
const dir = await mkdtemp(join(tmpdir(), 'uhlaka-popups-'));
afterAll(() => rm(dir, { recursive: true, force: true }));

const offer = (popup: unknown): Page =>
  normalizePage({ slug: 'offer', title: 'Our offer', inMenu: false, blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Ten percent off' }] }] } }], popup }).page;
const page = (slug: string, blocks: unknown[] = [], layout?: string): Page => normalizePage({ slug, title: slug || 'Home', blocks: normalizeBlocks(blocks).blocks, ...(layout ? { layout } : {}) }).page;
const drawn = (sections: Page[], on: Page, editing = false): string => {
  const site = withAreas(normalizeSite({ name: 'S' }), sections, 'en');
  return editing ? renderParts(site, siteStyle, on, [], true).body : renderPage(site, siteStyle, on, []);
};

describe('the settings', () => {
  test('are kept from closed lists; anything else falls back to the new pop-up\'s', () => {
    expect(cleanPopup(null)).toBeNull();
    expect(cleanPopup({})).toEqual(NEW_POPUP);
    expect(cleanPopup({ where: 'pages', pages: ['about', 'About Us', 7, 'about'], when: 'half', often: '30d', look: 'side' })).toEqual({ where: 'pages', pages: ['about', 'about-us'], when: 'half', often: '30d', look: 'side' });
    expect(cleanPopup({ where: 'layout', layout: 'Wide', when: 'never', often: 'hourly', look: 'modal' })).toEqual({ where: 'layout', layout: 'wide', when: '5s', often: 'visit', look: 'box' });
    expect(cleanPopup({ where: 'all', pages: ['about'], layout: 'wide' })).toEqual(NEW_POPUP);
  });

  test('a section keeps them; one without them is an ordinary section', () => {
    expect(offer({ when: 'now' }).popup?.when).toBe('now');
    expect(offer(undefined)).not.toContainKey('popup');
    expect(popupsOf([offer(undefined)], 'en')).toEqual([]);
  });

  test('where: every page, the pages of a layout, the pages chosen (a translation answers for its page)', () => {
    const all = cleanPopup({ where: 'all' })!;
    const wide = cleanPopup({ where: 'layout', layout: 'wide' })!;
    const chosen = cleanPopup({ where: 'pages', pages: ['', 'about'] })!;
    expect(popupHere(all, { paths: [], layout: 'standard' })).toBe(true);
    expect(popupHere(wide, { paths: ['/'], layout: 'wide' })).toBe(true);
    expect(popupHere(wide, { paths: ['/'], layout: 'standard' })).toBe(false);
    expect(popupHere(chosen, { paths: ['/'], layout: 'standard' })).toBe(true);
    expect(popupHere(chosen, { paths: ['/ro/despre/', '/about/'], layout: 'standard' })).toBe(true);
    expect(popupHere(chosen, { paths: ['/contact/'], layout: 'standard' })).toBe(false);
    expect(popupHere(chosen, { paths: [], layout: 'standard' })).toBe(false);
  });

  test('a link leads to a pop-up by its name', () => {
    expect(popupOfHref('#popup-offer')).toBe('offer');
    for (const other of ['#offer', '/popup-offer', '#popup-', '#popup-Offer', undefined]) expect(popupOfHref(other)).toBeNull();
  });
});

describe('on a page', () => {
  test('is the browser\'s popover with a close button, its look and its rules, and brings the script', () => {
    const html = drawn([offer({ when: '15s', often: '7d', look: 'bar' })], page('about'));
    expect(html).toContain('<div popover="auto" id="popup-offer" class="popup popup-bar" role="dialog" aria-label="Our offer" tabindex="-1" data-popup="15s" data-often="7d">');
    expect(html).toContain('popovertarget="popup-offer" popovertargetaction="hide"');
    expect(html).toContain('Ten percent off');
    expect(html).toContain('<script src="/assets/site.js" defer></script>');
    // Outside the page's own part.
    expect(html.indexOf('id="popup-offer"')).toBeGreaterThan(html.indexOf('</main>'));
  });

  test('not where it does not apply, not in the editor, not on the frame of the server\'s own pages', () => {
    const chosen = offer({ where: 'pages', pages: ['about'] });
    expect(drawn([chosen], page('about'))).toContain('id="popup-offer"');
    const elsewhere = drawn([chosen], page('contact'));
    expect(elsewhere).not.toContain('id="popup-offer"');
    expect(needsSiteScript(elsewhere)).toBe(false);
    expect(drawn([offer({})], page('about'), true)).not.toContain('popup-offer');
    expect(drawn([offer({})], page('404'))).not.toContain('popup-offer');
    expect(drawn([offer({})], { ...page('x'), slug: '_' })).not.toContain('popup-offer');
  });

  test('a button, a hero and the header\'s button open it with no script; one not on the page leaves no button', () => {
    const blocks = [
      { type: 'buttons', content: { items: [{ action: { label: 'See the offer', href: '#popup-offer' } }, { action: { label: 'Other', href: '#popup-gone' } }] } },
      { type: 'hero', content: { title: 'Hi', action: { label: 'Offer', href: '#popup-offer' } } },
    ];
    const html = drawn([offer({ when: 'button' })], page('about', blocks));
    expect(html).toContain('<button type="button" class="button" popovertarget="popup-offer" data-opens="offer"><span>See the offer</span></button>');
    expect(html).toContain('<span>Offer</span></button>');
    expect(html).not.toContain('Other');
    expect(html).not.toContain('href="#popup-');
    // In the editor it stays a link, so its words can be typed.
    expect(drawn([offer({ when: 'button' })], page('about', blocks), true)).toContain('href="#popup-offer"');
    const site = withAreas(normalizeSite({ name: 'S', action: { label: 'Ask', href: '#popup-offer' } }), [offer({ when: 'button' })], 'en');
    expect(renderPage(site, siteStyle, page('about'), [{ title: 'Deal', href: '#popup-offer', children: [] }] as never)).toMatch(/<button type="button" class="menu-popup" popovertarget="popup-offer" data-opens="offer">Deal<\/button>[\s\S]*<button type="button" class="button" popovertarget="popup-offer"/);
  });

  test('the script opens one by itself at most, keeps "how often" in localStorage only, and never a cookie', () => {
    expect(SITE_SCRIPT).toContain('showPopover');
    expect(SITE_SCRIPT).toContain('localStorage');
    expect(SITE_SCRIPT).toContain(':popover-open');
    // The cookies it reads are counts, numbers: the cart's (ADR 0117 d4) and the notices' (ADR 0120 d5), and a currency's code (ADR 0134 d3); it writes none.
    expect(SITE_SCRIPT.match(/cookie/g)).toEqual(['cookie']);
    expect(SITE_SCRIPT).not.toContain('document.cookie=');
    // Nothing is sent anywhere but the checkout's box for a cart left behind, to the site itself (ADR 0135 d3).
    expect(SITE_SCRIPT).not.toMatch(/XMLHttpRequest|sendBeacon/);
    // The checkout's box, and the page itself again for new replies (ADR 0120 d8).
    expect(SITE_SCRIPT.match(/fetch\(/g)).toHaveLength(2);
    expect(SITE_SCRIPT).toContain('fetch("/_/checkout/remind",');
    expect(() => new Function(SITE_SCRIPT)).not.toThrow();
  });

  test('the base stylesheet draws the three looks, and motion only for those who did not ask for less', async () => {
    const base = await Bun.file(new URL('../src/blocks/base.css', import.meta.url)).text();
    for (const rule of ['.popup{', '.popup-bar{', '.popup-side{', '.popup-close{', '@media (prefers-reduced-motion:no-preference){\n.popup:popover-open']) expect(base).toContain(rule);
  });
});

test('the published site: a pop-up on its pages, and on a static host too (everything is in the page and the script)', async () => {
  const store = await Store.open(join(dir, 'site.db'));
  try {
    await store.setSiteStyle(plain);
    await store.publishSiteStyle();
    await store.savePage({ slug: '', title: 'Home', blocks: [] });
    await store.publish('');
    await store.saveSection({ slug: 'offer', title: 'Our offer', blocks: [{ type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Ten percent off' }] }] } }], popup: { where: 'all', when: 'now', often: 'visit', look: 'box' } });
    expect((await store.sections())[0]?.popup?.when).toBe('now');
    // Only once published.
    expect(String((await publishedSite(store)).get('index.html'))).not.toContain('popup-offer');
    await store.publishSection('offer');
    const files = await publishedSite(store);
    const home = String(files.get('index.html'));
    expect(home).toContain('id="popup-offer"');
    expect(home).toContain('/assets/site.js');
    expect(String(files.get('assets/site.js'))).toContain('showPopover');
    expect(String(files.get('404.html'))).not.toContain('popup-offer');
  } finally {
    store.close();
  }
});

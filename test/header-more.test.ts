/** ADR 0085 d3: the header and the menu, as the popular styles offer them, in one style. */
import { needsSiteScript } from '../src/site/site-script.ts';
import { describe, expect, test } from 'bun:test';
import { normalizePage, normalizeSite, parseSiteStyle, type SiteStyle, siteStyleCss, withAreas } from '../src/core/index.ts';
import { renderParts } from '../src/site/document.ts';
import blueprint from '../styles/blueprint.json';
import plain from '../styles/plain.json';
import studio from '../styles/studio.json';

const siteStyleOf = (input: unknown): SiteStyle => parseSiteStyle(input).siteStyle as SiteStyle;
const withLayout = (layout: unknown): ReturnType<typeof parseSiteStyle> => parseSiteStyle({ ...plain, layout });
const page = (blocks: unknown[] = []) => normalizePage({ title: 'T', blocks }).page;
const MENU = [{ title: 'About', href: '/about/', children: [] }];

describe('the style says how the header and the menu look', () => {
  test('the new choices are read, and anything else is refused', () => {
    const { siteStyle } = withLayout({ header: { arrangement: 'logo-centre', sticky: true, over: true, shrink: true }, menu: { current: 'pill', phone: 'side' }, bar: { style: { background: { token: 'primary' } } } });
    expect(siteStyle?.layout.header).toMatchObject({ arrangement: 'logo-centre', sticky: true, over: true, shrink: true });
    expect(siteStyle?.layout.menu).toMatchObject({ current: 'pill', phone: 'side' });
    expect(siteStyle?.layout.bar.style).toEqual({ background: { token: 'primary' } });
    for (const [layout, path] of [
      [{ header: { over: 'yes' } }, 'layout.header.over'],
      [{ header: { shrink: 1 } }, 'layout.header.shrink'],
      [{ menu: { current: 'glow' } }, 'layout.menu.current'],
      [{ menu: { phone: 'popup' } }, 'layout.menu.phone'],
      [{ bar: { arrangement: 'inline' } }, 'layout.bar.arrangement'],
      [{ sidebar: {} }, 'layout.sidebar'],
    ] as const) {
      expect(withLayout(layout).issues.map((i) => i.path)).toContain(path);
    }
  });

  test('a style written before reads as before: the first choice of each list is kept as an absence', () => {
    const { siteStyle } = withLayout({ header: { over: false }, menu: { current: 'colour', phone: 'below' } });
    expect(siteStyle?.layout.header.over).toBeUndefined();
    expect(siteStyle?.layout.menu).toEqual({});
    expect(siteStyle?.layout.bar).toEqual({});
    const css = siteStyleCss(siteStyleOf(plain));
    for (const absent of ['site-bar', 'uh-shrink', '.menu-close{display:block']) expect(css).not.toContain(absent);
    for (const absent of ['uh-fill', '--over-room', 'min-width:48.01rem']) expect(css).not.toContain(absent);
  });

  test('the two arrangements move the parts only where the menu is not folded', () => {
    const logo = siteStyleCss(withLayout({ header: { arrangement: 'logo-centre' } }).siteStyle as SiteStyle);
    expect(logo).toContain('@media (min-width:48.01rem){.site-header .site-in{flex-wrap:nowrap}.site-header .site-nav{display:contents}');
    expect(logo).toContain('.site-header .site-name{position:absolute;left:50%;top:50%;translate:-50% -50%}');
    const menu = siteStyleCss(withLayout({ header: { arrangement: 'menu-centre' } }).siteStyle as SiteStyle);
    expect(menu).toContain('.site-header .site-nav>nav{margin-inline:auto}');
  });

  test('over the first block: the header lies over a hero in its text colour, and leaves room for itself', () => {
    const siteStyle = siteStyleOf({ ...blueprint, layout: { ...blueprint.layout, header: { ...blueprint.layout.header, over: true } } });
    const css = siteStyleCss(siteStyle);
    expect(css).toContain('.site-header:has(+.layout>main:first-child>.b-hero:not([data-over="no"]):first-child){--over-color:var(--t-color-on-primary)}');
    // A variant with its own text colour gives the header that colour over it.
    expect(css).toContain('.b-hero.v-light:not([data-over="no"]):first-child){--over-color:var(--t-color-text)}');
    expect(css).toContain('background-color:transparent;color:var(--over-color,inherit)');
    expect(css).toContain('.site-header+.layout>main:first-child>.b-hero:not([data-over="no"]):first-child{border-block-start:var(--over-room) solid transparent}');
    expect(css).not.toContain('uh-fill');
  });

  test('over the first block and staying at the top: the background fills in as the page scrolls, only where a browser can', () => {
    const siteStyle = siteStyleOf({ ...studio, layout: { ...studio.layout, header: { arrangement: 'inline', sticky: true, over: true, shrink: true } } });
    const css = siteStyleCss(siteStyle);
    const supported = css.slice(css.indexOf('@supports (animation-timeline:scroll())'));
    expect(supported).toContain('animation:uh-fill linear both,uh-shrink linear both');
    expect(css).toContain('@keyframes uh-fill{from{background-color:transparent');
    // Outside @supports the header keeps its background: nothing makes it transparent.
    expect(css.slice(0, css.indexOf('@supports'))).not.toContain('background-color:transparent');
  });

  test('over the first block chosen page by page (ADR 0117 d5): the page\'s hero says yes or no; absent, the style decides', () => {
    expect(normalizePage({ slug: 'a', title: 'A', over: true }).page.over).toBe(true);
    expect(normalizePage({ slug: 'a', title: 'A', over: false }).page.over).toBe(false);
    expect(normalizePage({ slug: 'a', title: 'A', over: 'yes' }).page.over).toBeUndefined();
    const hero = { id: 'h', type: 'hero', content: { title: 'Hi' } };
    const site = normalizeSite({ name: 'S' });
    const drawn = (over?: boolean) => renderParts(site, siteStyleOf(plain), normalizePage({ slug: '', title: 'Home', blocks: [hero, { ...hero, id: 'h2' }], ...(over === undefined ? {} : { over }) }).page, MENU).body;
    expect(drawn(true)).toContain('data-b="h" data-over="yes"');
    expect(drawn(true).match(/data-over="yes"/g)).toHaveLength(1);
    expect(drawn(false)).toContain('data-over="no"');
    expect(drawn()).not.toContain('data-over');
    // With the style's choice off, the page that asks carries the rules in its own styles, kept to its hero.
    const own = renderParts(site, siteStyleOf(plain), normalizePage({ slug: '', title: 'Home', blocks: [hero], over: true }).page, MENU).css;
    expect(own).toContain('.b-hero[data-over="yes"]:first-child');
    expect(renderParts(site, siteStyleOf(plain), normalizePage({ slug: '', title: 'Home', blocks: [hero], over: false }).page, MENU).css).not.toContain('over-room');
  });

  test('smaller as it scrolls only while it stays at the top', () => {
    expect(siteStyleCss(withLayout({ header: { sticky: true, shrink: true } }).siteStyle as SiteStyle)).toContain('@keyframes uh-shrink');
    expect(siteStyleCss(withLayout({ header: { sticky: false, shrink: true } }).siteStyle as SiteStyle)).not.toContain('uh-shrink');
  });

  test('the current item and the menu on a phone', () => {
    const css = siteStyleCss(withLayout({ menu: { current: 'underline', phone: 'full' } }).siteStyle as SiteStyle);
    expect(css).toContain('text-decoration:underline');
    expect(css).toContain('.site-nav{position:fixed;z-index:20;inset-block:0;inset-inline-end:0;inset-inline-start:0');
    expect(css).toContain('.menu-close{display:block');
    const side = siteStyleCss(withLayout({ menu: { current: 'pill', phone: 'side' } }).siteStyle as SiteStyle);
    expect(side).toContain('width:min(20rem,85vw)');
    expect(side).toContain('.menu-check:checked+.menu-button::before');
    expect(side).toContain('border-radius:999px');
  });

  test('the ready-made styles each give the new choices a value', () => {
    expect(siteStyleOf(blueprint).layout.menu).toEqual({ current: 'pill', phone: 'side' });
    expect(siteStyleOf(studio).layout.header.shrink).toBe(true);
    expect(siteStyleOf(studio).layout.menu).toEqual({ current: 'underline', phone: 'full' });
  });
});

describe('the site says what else the header shows', () => {
  test('a bar, a search and the cart are cleaned; nothing else is kept', () => {
    expect(normalizeSite({ name: 'S', header: { bar: 'Opening Hours', search: true, cart: 'yes', other: 1 } }).header).toEqual({ bar: 'opening-hours', search: true });
    expect(normalizeSite({ name: 'S', header: { search: false } }).header).toBeUndefined();
    expect(normalizeSite({ name: 'S' }).header).toBeUndefined();
  });

  test('the bar shows its section above the header, in each language it is written in', () => {
    const site = normalizeSite({ name: 'S', header: { bar: 'hours' } });
    const hours = normalizePage({ slug: 'hours', title: 'Hours', blocks: [{ id: 'h1', type: 'text', content: { body: [{ type: 'paragraph', children: [{ text: 'Open 9–17' }] }] } }] }).page;
    const { body } = renderParts(withAreas(site, [hours], 'en'), siteStyleOf(plain), page(), MENU);
    expect(body.indexOf('class="site-bar"')).toBeGreaterThan(-1);
    expect(body.indexOf('class="site-bar"')).toBeLessThan(body.indexOf('<header'));
    expect(body).toContain('Open 9–17');
    // A bar whose section is gone, or empty, draws nothing.
    expect(renderParts(withAreas(normalizeSite({ name: 'S', header: { bar: 'gone' } }), [hours], 'en'), siteStyleOf(plain), page(), MENU).body).not.toContain('site-bar');
  });

  test('a search asks the site, with no script; the cart shows only while the shop is on', () => {
    const site = normalizeSite({ name: 'S', header: { search: true, cart: true } });
    const off = renderParts(site, siteStyleOf(plain), page(), MENU).body;
    expect(off).toContain('<details class="site-search">');
    expect(off).toContain('action="/_/search"');
    expect(off).not.toContain('site-cart');
    const on = renderParts({ ...site, shop: { currency: 'RON', vat: true, stock: {} } }, siteStyleOf(plain), page(), MENU).body;
    expect(on).toContain('<a class="site-cart" href="/_/cart">');
    // Its count is filled by the site's script from a cookie of a number (ADR 0117 d4): the page stays the same for everyone.
    expect(on).toContain('<span class="site-cart-count" data-cart-count="" hidden=""></span>');
    expect(needsSiteScript(on)).toBe(true);
    expect(needsSiteScript(off)).toBe(false);
    // The editor's search asks nothing.
    expect(renderParts(site, siteStyleOf(plain), page(), MENU, true).body).not.toContain('action="/_/search"');
  });

  test('the menu has a label that closes it, for the panel on a phone', () => {
    const { body } = renderParts(normalizeSite({ name: 'S' }), siteStyleOf(plain), page(), MENU);
    expect(body).toContain('<label class="menu-close" for="site-menu">');
    expect(body).toContain('Close the menu');
  });
});

describe('the header on a phone (ADR 0118)', () => {
  test('the style reads its choices on a phone; the first of each is an absence, anything else is refused', () => {
    const { siteStyle } = withLayout({ header: { arrangement: 'inline', sticky: false, phone: { search: 'menu', cart: 'beside', logo: 'smaller', button: 'beside' } } });
    expect(siteStyle?.layout.header.phone).toEqual({ search: 'menu', logo: 'smaller', button: 'beside' });
    expect(withLayout({ header: { phone: { search: 'beside', cart: 'beside', logo: 'same', button: 'menu' } } }).siteStyle?.layout.header.phone).toBeUndefined();
    for (const [phone, path] of [
      [{ search: 'top' }, 'layout.header.phone.search'],
      [{ logo: 'tiny' }, 'layout.header.phone.logo'],
      [{ button: true }, 'layout.header.phone.button'],
      [{ call: true }, 'layout.header.phone.call'],
    ] as const) {
      expect(withLayout({ header: { phone } }).issues.map((i) => i.path)).toContain(path);
    }
    expect(withLayout({ header: { phone: 'yes' } }).issues.map((i) => i.path)).toContain('layout.header.phone');
    // Nothing chosen draws nothing.
    expect(siteStyleCss(siteStyleOf(plain))).not.toContain('site-action-phone');
  });

  test('CSS only, up to the phone width: tools into the open menu, a smaller logo, the button beside or gone', () => {
    const below = siteStyleCss(withLayout({ header: { phone: { search: 'menu', cart: 'menu', logo: 'smaller', button: 'beside' } } }).siteStyle as SiteStyle);
    const phone = below.slice(below.indexOf('@media (max-width:48rem){.site-search,.site-cart{display:none}'));
    expect(phone).toContain('.menu-check:checked~.site-tools .site-search,.menu-check:checked~.site-tools .site-cart{display:inline-flex;order:4}');
    expect(phone).toContain('.site-logo{height:calc(var(--uh-logo,2.5rem)*0.7)}');
    expect(phone).toContain('.button.site-action-phone{display:inline-flex;order:2');
    expect(phone).toContain('.site-nav>a.button{display:none}');
    // With the menu in a panel, they sit at its foot, one beside the other, and the search opens upwards.
    const panel = siteStyleCss(withLayout({ header: { phone: { search: 'menu', cart: 'menu' } }, menu: { phone: 'side' } }).siteStyle as SiteStyle);
    expect(panel).toContain('position:fixed;z-index:21;inset-block-end:var(--t-space-md)');
    expect(panel).toContain('.menu-check:checked~.site-tools .site-cart{inset-inline-end:calc(var(--t-space-md) + 2.75rem)}');
    expect(panel).toContain('.menu-check:checked~.site-tools .site-search form{position:fixed;top:auto');
    expect(siteStyleCss(withLayout({ header: { phone: { cart: 'menu' } }, menu: { phone: 'full' } }).siteStyle as SiteStyle)).not.toContain('.site-search form{position:fixed');
    const hidden = siteStyleCss(withLayout({ header: { phone: { button: 'hidden' } } }).siteStyle as SiteStyle);
    expect(hidden).toContain('@media (max-width:48rem){.site-nav>.button{display:none}}');
  });

  test('a Call button to the business phone, and a copy of the header\'s button for a phone', () => {
    expect(normalizeSite({ name: 'S', header: { call: true } }).header).toEqual({ call: true });
    expect(normalizeSite({ name: 'S', header: { call: 'yes' } }).header).toBeUndefined();
    const site = normalizeSite({ name: 'S', header: { call: true }, business: { kind: 'Dentist', phone: '+40 721 000 111' }, action: { label: 'Book', href: '/book/' } });
    const { body } = renderParts(site, siteStyleOf(plain), page(), MENU);
    expect(body).toContain('<a class="site-call" href="tel:+40721000111">');
    expect(body).toContain('Call us');
    expect(body).toContain('<a class="button site-action-phone" href="/book/">Book</a>');
    // No phone in the business details: no Call button.
    expect(renderParts(normalizeSite({ name: 'S', header: { call: true } }), siteStyleOf(plain), page(), MENU).body).not.toContain('site-call');
    // A button that opens a pop-up has no copy: it stays in the menu.
    expect(renderParts(normalizeSite({ name: 'S', action: { label: 'Offer', href: '#popup-offer' } }), siteStyleOf(plain), page(), MENU).body).not.toContain('site-action-phone');
  });
});

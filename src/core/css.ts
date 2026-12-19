/**
 * From data to a stylesheet. The only place the core writes CSS, and every
 * value written here has passed `isFreeValue` or names a token.
 */
import type { Block } from './blocks.ts';
import { type BlockStyle, freeValueCss, HAN_CSS, isFree, isFreeValue, ownValueCount, PHONE_WIDTH, STYLE_PROPS, type StyleProp, type StyleValue, TOKEN_GROUPS, type TokenGroup, tokenVar, withoutOwnValues } from './style.ts';
import { colorsFor, type FooterArrangement, TEXT_PARTS, type TextPart, hasToken, type HeaderArrangement, otherPalette, otherScheme, ownScheme, type Scheme, shownBy, type SiteStyle } from './sitestyle.ts';
import { isId } from './util.ts';

/**
 * A style as CSS declarations under this style. A reference to a token the
 * style does not have writes nothing, so the style's own default shows; a free
 * value is checked again here, because this is the last step before a browser.
 */
export function declarations(style: BlockStyle | undefined, siteStyle: SiteStyle): string {
  if (!style) return '';
  const out: string[] = [];
  for (const prop of Object.keys(STYLE_PROPS) as StyleProp[]) {
    const value = style[prop];
    if (!value) continue;
    const { kind, css } = STYLE_PROPS[prop];
    if (!css) continue;
    if (isFree(value)) {
      if (isFreeValue(kind, value.value, prop)) out.push(`${css}:${freeValueCss(kind, value.value, prop)}`);
    } else if (kind !== 'align' && kind !== 'choice' && hasToken(siteStyle, kind as TokenGroup, value.token)) {
      out.push(`${css}:var(${tokenVar(kind as TokenGroup, value.token)})`);
    }
  }
  // A tall band holds its content in the middle unless it says otherwise (ADR 0085 d4).
  if (out.some((d) => d.startsWith('min-height:'))) out.push('display:flex;flex-direction:column;justify-content:var(--b-align-y,center)');
  // A gradient runs from the band's own background, or from nothing, to its second colour.
  if (out.some((d) => d.startsWith('--b-gradient:'))) {
    const background = out.find((d) => d.startsWith('background-color:'));
    if (background) out.push(`--b-bg:${background.slice('background-color:'.length)}`);
    out.push('background-image:linear-gradient(var(--b-gradient-dir,180deg),var(--b-bg,transparent),var(--b-gradient))');
  }
  // A band with its own background and text colour (a hero, a header) has its links and accents in that text colour:
  // the page's link colour is made for the page's background, not the band's (ADR 0074 d1).
  const text = out.find((d) => d.startsWith('color:'));
  if (text && out.some((d) => d.startsWith('background-color:'))) out.push(`--t-color-link:${text.slice('color:'.length)}`);
  return out.join(';');
}

const rule = (selector: string, body: string): string => (body ? `${selector}{${body}}\n` : '');

/** Colour tokens as custom properties; a value that is not plainly a colour writes nothing. */
const colorVars = (colors: Record<string, string>): string[] =>
  Object.entries(colors)
    .filter(([, value]) => isFreeValue('color', value))
    .map(([name, value]) => `${tokenVar('color', name)}:${freeValueCss('color', value)}`);

/** The switch in the header offers the scheme the page is not in (ADR 0074 d4). */
const switchRule = (selector: string, scheme: Scheme): string =>
  `${selector} .scheme-to-${scheme}{display:none}${selector} .scheme-to-${scheme === 'light' ? 'dark' : 'light'}{display:inline-flex}\n` + logoRule(selector, scheme);

/** A site with a logo for the dark shows the one made for the scheme the page is in (ADR 0085 d8). */
const logoRule = (selector: string, scheme: Scheme): string =>
  `${selector} .logo-${scheme === 'light' ? 'dark' : 'light'}{display:none}${selector} .logo-${scheme}{display:block}\n`;

/** One scheme's colours, under a selector. */
const schemeRule = (selector: string, siteStyle: SiteStyle, scheme: Scheme): string =>
  rule(selector, [...colorVars(colorsFor(siteStyle, scheme)), `color-scheme:${scheme}`].join(';')) + switchRule(selector, scheme);

/**
 * What each arrangement means. The header and footer are the same HTML under
 * every style; an arrangement only sets the properties their one flex row
 * reads (`base.css`). So a style still changes a site's look without changing
 * a byte of its pages.
 */
const HEADER_LAYOUT: Record<HeaderArrangement, string> = {
  inline: '',
  centered: '--l-direction:column;--l-align:center;--l-justify:center;text-align:center',
  stacked: '--l-direction:column;--l-align:flex-start;--l-justify:flex-start',
  'menu-centre': '',
  'logo-centre': '',
};
/** What the two arrangements of ADR 0085 move, on a screen wide enough for the menu (a phone folds it, as under any other). */
const WIDE = '@media (min-width:48.01rem)';
const HEADER_WIDE: Partial<Record<HeaderArrangement, string>> = {
  'menu-centre': '.site-header .site-nav{flex:1 1 auto}.site-header .site-nav>nav{margin-inline:auto}',
  'logo-centre':
    // The name is placed at the middle of the row itself, so what is on either side, however long, does not move it.
    // The menu keeps to its half, short of the name, and wraps inside it when long.
    '.site-header .site-in{flex-wrap:nowrap}.site-header .site-nav{display:contents}.site-header .site-nav>nav{order:-1;max-width:calc(50% - 7rem)}' +
    '.site-header .site-name{position:absolute;left:50%;top:50%;translate:-50% -50%}' +
    '.site-header .site-tools{order:1;margin-inline-start:auto}.site-header .site-nav>.button{order:2}',
};
/** How tall a header is on a wide screen, to leave room for it in the hero it lies over: one row, or the name above the menu. */
const ONE_ROW = 'calc(2.5rem + 2 * var(--t-space-sm))';
const TWO_ROWS = 'calc(4.5rem + 3 * var(--t-space-sm))';
/** The header over a page whose first block is a hero, and that hero (ADR 0085 d3). */
const OVER_BASE = '.site-header:has(+.layout>main:first-child>.b-hero:first-child)';
const OVER_HERO_BASE = '.site-header+.layout>main:first-child>.b-hero:first-child';
/**
 * The same, kept to the pages that want it (ADR 0117 d5): with the style's
 * "over the first block" on, every page but one whose hero says `no`; with it
 * off, only a page whose hero says `yes`.
 */
const overSelectors = (on: boolean): { over: string; hero: string } => {
  const mark = on ? ':not([data-over="no"])' : '[data-over="yes"]';
  return { over: OVER_BASE.replace('.b-hero:first-child', `.b-hero${mark}:first-child`), hero: OVER_HERO_BASE.replace(/\.b-hero:first-child$/, `.b-hero${mark}:first-child`) };
};
const SCROLLED = '@supports (animation-timeline:scroll())';
/**
 * The "Back to top" link as a round button in the corner, in the style's main colour, its words
 * kept for screen readers. Where the browser can tie an animation to the scroll, it shows only
 * once the page has moved; elsewhere, and for a visitor who asked for less motion, it is always there. No script, as everything on the site.
 */
const TO_TOP_FLOATING =
  '.site-footer .to-top{position:fixed;inset-block-end:var(--t-space-md);inset-inline-end:var(--t-space-md);z-index:6;display:grid;place-items:center;width:3rem;height:3rem;margin:0;border-radius:999px;background-color:var(--t-color-primary);color:var(--t-color-on-primary,#fff);box-shadow:0 4px 12px rgb(0 0 0 / .2);font-size:var(--t-size-lg);line-height:1;text-decoration:none}\n' +
  '.site-footer .to-top:hover{text-decoration:none;filter:brightness(1.1)}\n' +
  '.site-footer .to-top .to-top-words{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}\n' +
  `${SCROLLED}{@media (prefers-reduced-motion:no-preference){.site-footer .to-top{animation:uh-to-top linear both;animation-timeline:scroll();animation-range:0 50vh}}}\n` +
  '@keyframes uh-to-top{from{opacity:0;visibility:hidden}to{opacity:1;visibility:visible}}\n';
/** How the menu marks the current item and the one under the pointer, past the colour of before. */
const MENU_TOP = ['.menu>li>a', '.menu>li>details>summary'];
const MENU_MARKED = ['.menu>li>a[aria-current]', '.menu>li>details>summary.current', '.menu>li>a:hover', '.menu>li>details>summary:hover'];
const MENU_CURRENT_CSS: Record<string, string> = {
  underline: `${MENU_MARKED.map((m) => `.site-header ${m}`).join(',')}{color:inherit;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:.4em}`,
  pill:
    `${MENU_TOP.map((m) => `.site-header ${m}`).join(',')}{padding:.35em .85em;border-radius:999px}` +
    `${MENU_MARKED.map((m) => `.site-header ${m}`).join(',')}{color:inherit;background-color:color-mix(in srgb,currentColor 14%,transparent)}`,
};
/** The menu on a phone, as a panel from the side or over the whole screen; its own label closes it. */
const MENU_PANEL = (whole: boolean): string =>
  '@media (max-width:48rem){' +
  `.site-nav{position:fixed;z-index:20;inset-block:0;inset-inline-end:0;${whole ? 'inset-inline-start:0' : 'width:min(20rem,85vw)'};overflow-y:auto;` +
  'padding:var(--t-space-md);background-color:var(--t-color-surface);color:var(--t-color-text);flex-basis:auto;justify-content:flex-start;box-shadow:0 0 2rem rgb(0 0 0 / .25)}' +
  '.menu-close{display:block;align-self:flex-end;cursor:pointer;font-size:1.5rem;line-height:1;padding:.2em .4em}' +
  (whole ? '' : '.menu-check:checked+.menu-button::before{content:"";position:fixed;inset:0;z-index:19;background:rgb(0 0 0 / .4)}') +
  '}\n';
const FOOTER_LAYOUT: Record<FooterArrangement, string> = {
  inline: '',
  centered: '--l-direction:column;--l-align:center;--l-justify:center;text-align:center',
};
const STICKY = 'position:sticky;top:0;z-index:5';

const join = (...parts: string[]): string => parts.filter(Boolean).join(';');

/** What each name of ADR 0085 d5 stands for: written once, here. */
const WEIGHT: Record<string, string> = { light: '300', medium: '500', semibold: '600', bold: '700', black: '800' };
const LINE: Record<TextPart, Record<string, string>> = { heading: { tight: '1.05', loose: '1.3' }, body: { tight: '1.45', loose: '1.8' }, menu: {}, button: {} };
const SPACING: Record<string, string> = { tight: '-.02em', wide: '.05em' };
const TEXT_SELECTOR: Record<TextPart, string> = { heading: 'h1,h2,h3,h4', body: 'body', menu: '.menu a,.menu summary', button: '.button' };
const PHONE_HEADINGS: Record<string, string> = {
  smaller: 'h1{font-size:min(var(--t-size-2xl),9vw)}h2{font-size:min(var(--t-size-xl),7.5vw)}',
  'much-smaller': 'h1{font-size:min(var(--t-size-xl),8vw)}h2{font-size:var(--t-size-lg)}h3{font-size:var(--t-size-base)}',
};
const FIELDS = '.form input:not([type=checkbox]):not([type=radio]):not([type=file]),.form select,.form textarea,.search-form input';
const FIELD_LOOK: Record<string, string> = {
  underline: `${FIELDS}{border-width:0 0 1px;border-radius:0;background:transparent;padding-inline:0}`,
  filled: `${FIELDS}{background:var(--t-color-surface);border-color:transparent}`,
};
const BUTTON_LOOK: Record<string, string> = {
  outline: '.button:not(.quiet){background:transparent;color:var(--b-button-bg,var(--t-color-primary));box-shadow:inset 0 0 0 2px currentColor}',
  text: '.button:not(.quiet){background:transparent;color:var(--b-button-bg,var(--t-color-primary));padding-inline:0;text-decoration:underline;text-underline-offset:.25em}',
};

/** What each look of a list of entries writes (ADR 0085 d7). */
/** What a style's motion moves (ADR 0085 d8): a page's own blocks, and the cards and pictures under the pointer. */
const MOVES = '@media (prefers-reduced-motion:no-preference)';
const VIEWED = '@supports (animation-timeline:view())';
const APPEARING = 'animation-timeline:view();animation-range:entry 0% entry 60%;animation-fill-mode:both;animation-timing-function:linear';
const CARDS = ':is(.post-card,.entry-card,.gallery>li)';
const PICTURES = ':is(.post-picture,.entry-card,.gallery .figure,.b-image .figure)';
const HOVER: Record<string, (scope: string) => string> = {
  lift: (scope) => `${scope}${CARDS}{transition:translate .2s ease,box-shadow .2s ease}${scope}${CARDS}:hover{translate:0 -.25rem;box-shadow:0 4px 8px rgb(0 0 0 / .1),0 16px 40px rgb(0 0 0 / .18)}`,
  zoom: (scope) => `${scope}${PICTURES}{overflow:hidden}${scope}${PICTURES} img{transition:scale .35s ease}${scope}${PICTURES}:hover img{scale:1.06}`,
};
/**
 * A block's own motion, over the style's (ADR 0085 d8): written for every
 * style, since a block may choose motion its style has none of. The style's
 * own leaves out a block that chose, so "none" on a block needs no rule.
 */
const BLOCK_MOTION =
  `${MOVES}{${VIEWED}{.b[data-appear=fade]{animation-name:uh-fade;${APPEARING}}.b[data-appear=rise]{animation-name:uh-rise;${APPEARING}}}` +
  `${HOVER.lift?.('[data-hover=lift] ')}${HOVER.zoom?.('[data-hover=zoom] ')}}` +
  '@keyframes uh-fade{from{opacity:0}}@keyframes uh-rise{from{opacity:0;translate:0 1.5rem}}\n';
/** Cards and pictures not in a block that chose its own. */
const UNCHOSEN = ':not([data-hover] *)';

/** How much of the page's background colour covers the site's picture behind a page that is not boxed: enough for its words to stay readable. */
const VEIL = 88;

/** Motion, the page's box and the shop's products as the style has them (ADR 0085 d8); only a block's own motion when it has none. */
function finishCss(siteStyle: SiteStyle): string {
  const { motion, page, shop, header } = siteStyle.layout;
  let css = BLOCK_MOTION;
  if (motion.appear) css += `${MOVES}{${VIEWED}{main>.b:not(:first-child):not([data-appear]),.layout-body>main>.b:not(:first-child):not([data-appear]){animation-name:uh-${motion.appear};${APPEARING}}}}\n`;
  if (motion.hover) css += `${MOVES}{${HOVER[motion.hover]?.(UNCHOSEN)}}\n`;
  if (page.boxed) {
    const around = page.background && hasToken(siteStyle, 'color', page.background) ? `var(${tokenVar('color', page.background)})` : 'var(--t-color-surface)';
    css += `html{background-color:${around}}.site-backdrop{display:block}\n`;
    css += `${WIDE}{body{max-width:var(--t-width-wide);margin:var(--t-space-lg) auto;box-shadow:0 1px 3px rgb(0 0 0 / .08),0 4px 12px rgb(0 0 0 / .08)}}\n`;
  } else {
    // A page that is not boxed shows the site's picture faintly behind it, under a veil of its background colour (ADR 0152 d7).
    css += `body:has(.site-backdrop){background-color:transparent}html:has(.site-backdrop){background-color:var(--t-color-background)}.site-backdrop{display:block}.site-backdrop::after{content:"";position:absolute;inset:0;background-color:color-mix(in srgb,var(--t-color-background) ${VEIL}%,transparent)}\n`;
  }
  if (page.stickySide) {
    const top = header.sticky ? `calc(${ONE_ROW} + var(--t-space-md))` : 'var(--t-space-md)';
    css += `${WIDE}{.layout-aside{position:sticky;top:${top};align-self:start;max-height:calc(100vh - ${top});overflow-y:auto}}\n`;
  }
  if (shop.badge) css += '.shop-badge{display:inline-block}\n';
  if (shop.zoom) css += `.post-zoom{cursor:zoom-in;pointer-events:auto}${MOVES}{.post-zoom{overflow:hidden}.post-zoom img{transition:scale .35s ease}.post-zoom:hover img{scale:1.15}}.zoom-whole:target{display:grid}\n`;
  // The bar follows the Buy part's place on the screen: hidden while it is below or in view, shown once it has scrolled away above.
  if (shop.bar) css += `${VIEWED}{body{timeline-scope:--buy}.buy{view-timeline:--buy block}body:has(.buy) .buy-bar{display:flex;animation:uh-bar linear both;animation-timeline:--buy;animation-range:exit 0% exit 100%}}@keyframes uh-bar{from{translate:0 100%;visibility:hidden}to{translate:0 0;visibility:visible}}\n`;
  return css;
}

/** Headings, text, the menu, buttons and fields as the style has them (ADR 0085 d5); nothing when it has none. */
function textCss(siteStyle: SiteStyle): string {
  const { text, button, field } = siteStyle.layout;
  let css = '';
  for (const part of TEXT_PARTS) {
    const look = text[part];
    if (!look) continue;
    css += rule(
      TEXT_SELECTOR[part],
      join(
        look.weight ? `font-weight:${WEIGHT[look.weight]}` : '',
        look.line && LINE[part][look.line] ? `line-height:${LINE[part][look.line]}` : '',
        look.spacing ? `letter-spacing:${SPACING[look.spacing]}` : '',
        look.case ? 'text-transform:uppercase' : '',
      ),
    );
  }
  if (text.phone) css += `@media (max-width:48rem){${PHONE_HEADINGS[text.phone]}}\n`;
  if (button.look) css += `${BUTTON_LOOK[button.look]}\n`;
  if (button.hover && hasToken(siteStyle, 'color', button.hover)) {
    const colour = `var(${tokenVar('color', button.hover)})`;
    css += button.look ? `.button:not(.quiet):hover{color:${colour}}\n` : `.button:not(.quiet):hover{background:${colour}}\n`;
  }
  if (field.look) css += `${FIELD_LOOK[field.look]}\n`;
  return css;
}

/**
 * The two largest spaces at three fifths on a phone: the room above and below each band, made
 * for a wide screen, would otherwise take a fifth of a phone's height between two of them.
 */
function phoneSpace(siteStyle: SiteStyle): string {
  const vars = (['lg', 'xl'] as const).flatMap((name) => {
    const value = siteStyle.tokens.space[name];
    return value !== undefined && isFreeValue('space', value) ? [`${tokenVar('space', name)}:calc(${freeValueCss('space', value)} * .6)`] : [];
  });
  return vars.length ? `@media (max-width:48rem){:root{${vars.join(';')}}}\n` : '';
}

/** The style as a stylesheet: its tokens, each block type's default and variants, then the header and footer. */
export function siteStyleCss(siteStyle: SiteStyle, options: { preview?: boolean } = {}): string {
  const shows = shownBy(siteStyle);
  // The colours of the scheme the page starts in: the style's own, or the other's when the owner chose only that one.
  const first: Scheme = shows === 'visitor' ? ownScheme(siteStyle) : shows;
  const vars: string[] = [];
  for (const group of TOKEN_GROUPS) {
    if (group === 'color') continue;
    for (const [name, value] of Object.entries(siteStyle.tokens[group])) {
      if (isFreeValue(group, value)) vars.push(`${tokenVar(group, name)}:${freeValueCss(group, value)}`);
    }
  }
  let css = rule(':root', [...colorVars(colorsFor(siteStyle, first)), ...vars, ...(otherPalette(siteStyle) || first === 'dark' ? [`color-scheme:${first}`] : [])].join(';'));
  css += HAN_CSS;
  css += phoneSpace(siteStyle);
  if (!otherPalette(siteStyle)) css += logoRule(':root', first);
  if (otherPalette(siteStyle)) {
    css += switchRule(':root', first);
    const other = otherScheme(siteStyle);
    if (shows === 'visitor') {
      // The device's choice, unless the visitor turned the switch the other way (ADR 0074 d3, d4).
      const unless = `:root:not([data-scheme=${ownScheme(siteStyle)}])`;
      css += `@media (prefers-color-scheme: ${other}){\n${schemeRule(unless, siteStyle, other)}}\n`;
    }
    // What the switch chose, or the editor's preview of either scheme.
    if (shows === 'visitor' || options.preview) {
      for (const scheme of options.preview ? ([ownScheme(siteStyle), other] as Scheme[]) : [other]) css += schemeRule(`:root[data-scheme=${scheme}]`, siteStyle, scheme);
    }
  }
  for (const [type, entry] of Object.entries(siteStyle.blocks)) {
    css += rule(`.b-${type}`, declarations(entry?.style, siteStyle));
    for (const [variant, style] of Object.entries(entry?.variants ?? {})) {
      css += rule(`.b-${type}.v-${variant}`, declarations(style, siteStyle));
    }
  }
  const { header, footer, menu, bar } = siteStyle.layout;
  css += rule('.site-header', join(HEADER_LAYOUT[header.arrangement], header.sticky ? STICKY : '', declarations(header.style, siteStyle)));
  const wide = HEADER_WIDE[header.arrangement];
  if (wide) css += `${WIDE}{${wide}}\n`;
  if (header.over) css += overCss(siteStyle);
  if (header.sticky && header.shrink) {
    // Getting smaller as the page scrolls moves: not for a visitor who asked for less motion (ADR 0132 d2).
    css += `${MOVES}{${SCROLLED}{.site-header{animation:uh-shrink linear both;animation-timeline:scroll();animation-range:0 6rem}.site-header .site-logo{animation:uh-shrink-logo linear both;animation-timeline:scroll();animation-range:0 6rem}}}\n`;
    css += '@keyframes uh-shrink{to{padding-block:var(--t-space-xs)}}@keyframes uh-shrink-logo{to{height:1.75rem}}\n';
  }
  css += rule('.site-footer', join(FOOTER_LAYOUT[footer.arrangement], declarations(footer.style, siteStyle)));
  if (footer.toTop === 'floating') css += TO_TOP_FLOATING;
  css += rule('.site-header .sub', declarations(menu.style, siteStyle));
  if (menu.current) css += `${MENU_CURRENT_CSS[menu.current]}\n`;
  if (menu.phone) css += MENU_PANEL(menu.phone === 'full');
  css += phoneHeaderCss(siteStyle);
  css += rule('.site-bar', declarations(bar.style, siteStyle));
  css += textCss(siteStyle);
  css += finishCss(siteStyle);
  return css;
}

/**
 * The header's choices on a phone (ADR 0118 d1), CSS only: search and the
 * cart taken into the open menu (under it, or at the foot of a panel), a
 * smaller logo, the header's button beside the menu button or not shown.
 * Nothing chosen draws nothing, so a style written before looks as before.
 */
function phoneHeaderCss(siteStyle: SiteStyle): string {
  const phone = siteStyle.layout.header.phone;
  if (!phone) return '';
  const panel = siteStyle.layout.menu.phone === 'side' || siteStyle.layout.menu.phone === 'full';
  const moved = (['search', 'cart'] as const).filter((tool) => phone[tool] === 'menu').map((tool) => (tool === 'search' ? '.site-search' : '.site-cart'));
  let rules = '';
  if (moved.length) {
    rules += `${moved.join(',')}{display:none}`;
    const open = moved.map((m) => `.menu-check:checked~.site-tools ${m}`);
    if (!panel) rules += `${open.join(',')}{display:inline-flex;order:4}`;
    else {
      // At the foot of the panel, over it, one beside the other.
      rules += `${open.join(',')}{display:inline-flex;position:fixed;z-index:21;inset-block-end:var(--t-space-md);color:var(--t-color-text)}`;
      moved.forEach((m, i) => (rules += `.menu-check:checked~.site-tools ${m}{inset-inline-end:calc(var(--t-space-md) + ${i * 2.75}rem)}`));
      if (phone.search === 'menu') rules += '.menu-check:checked~.site-tools .site-search form{position:fixed;top:auto;inset-block-end:calc(var(--t-space-md) + 2.75rem);inset-inline-end:var(--t-space-md)}';
    }
  }
  if (phone.logo === 'smaller') rules += '.site-logo{height:calc(var(--uh-logo,2.5rem)*0.7)}.site-name{font-size:var(--t-size-base)}';
  // Beside the menu button: the copy drawn for a phone; the one in the menu goes. A button that opens a pop-up has no copy and stays in the menu.
  if (phone.button === 'beside') rules += '.button.site-action-phone{display:inline-flex;order:2;padding:.4em .9em}.site-nav>a.button{display:none}';
  if (phone.button === 'hidden') rules += '.site-nav>.button{display:none}';
  return rules ? `@media (max-width:${PHONE_WIDTH}){${rules}}\n` : '';
}

/**
 * The header over a hero: no background of its own, in the hero's text colour
 * (each variant's own when it sets one), the hero made taller by the header's
 * height so nothing is covered. A header that also stays at the top fills its
 * background in once the page has scrolled; a browser that cannot tie that to
 * the scroll keeps such a header as it was, with its background.
 */
function overCss(siteStyle: SiteStyle, on = siteStyle.layout.header.over === true): string {
  const { header } = siteStyle.layout;
  const hero = siteStyle.blocks.hero;
  const { over: OVER, hero: OVER_HERO } = overSelectors(on);
  const colorOf = (style: BlockStyle | undefined): string => {
    const value = style?.color;
    if (!value) return '';
    if (isFree(value)) return isFreeValue('color', value.value) ? freeValueCss('color', value.value) : '';
    return hasToken(siteStyle, 'color', value.token) ? `var(${tokenVar('color', value.token)})` : '';
  };
  const room = header.arrangement === 'centered' || header.arrangement === 'stacked' ? TWO_ROWS : ONE_ROW;
  const own = colorOf(hero?.style);
  let colours = own ? rule(OVER, `--over-color:${own}`) : '';
  for (const [variant, style] of Object.entries(hero?.variants ?? {})) {
    const c = colorOf(style);
    if (c) colours += rule(OVER.replace('.b-hero', `.b-hero.v-${variant}`), `--over-color:${c}`);
  }
  const lies = `margin-block-end:calc(-1 * var(--over-room));position:${header.sticky ? 'sticky' : 'relative'};z-index:5`;
  const clear = 'background-color:transparent;color:var(--over-color,inherit);--t-color-link:var(--over-color,currentColor)';
  const heroRoom = `${OVER_HERO}{border-block-start:var(--over-room) solid transparent}`;
  const roomVar = `${OVER}{--over-room:${room}}`;
  // Only where the header is one known height: on a phone its parts may take two rows, and it keeps its background, as most styles do there.
  if (!header.sticky) return `${WIDE}{${roomVar}\n${colours}${OVER}{${lies};${clear}}\n${heroRoom}}\n`;
  // Getting smaller is a second animation of the same header: named here too, or this rule, which wins, would drop it.
  // Filling in is a colour, kept for everyone so the header stays readable; getting smaller moves, so only where less motion is not asked for (ADR 0132 d2).
  const fill = 'animation:uh-fill linear both;animation-timeline:scroll();animation-range:0 var(--over-room)';
  const fillAndShrink = header.shrink
    ? `${MOVES}{${OVER}{animation:uh-fill linear both,uh-shrink linear both;animation-timeline:scroll(),scroll();animation-range:0 var(--over-room),0 6rem}}\n`
    : '';
  const filled = `background-color:${colorOf({ color: header.style?.background }) || 'var(--t-color-background)'};color:${colorOf(header.style) || 'var(--t-color-text)'}`;
  return (
    `${WIDE}{${SCROLLED}{${roomVar}\n${colours}${OVER}{${lies};${fill}}\n${fillAndShrink}${heroRoom}}}\n` +
    `@keyframes uh-fill{from{${clear}}to{${filled}}}\n`
  );
}

/**
 * A page that puts its header over its hero while the style does not (ADR
 * 0117 d5): the same rules as the style's, kept to a hero marked `yes`, in the
 * page's own styles.
 */
export const pageOverCss = (siteStyle: SiteStyle): string => overCss(siteStyle, false);

/**
 * The styles the blocks of one page set for themselves. Selected by id and
 * repeated (`[data-b][data-b]`) so a block's own choice always wins over the
 * style's default and variant for its type.
 */
export function blocksCss(blocks: Block[], siteStyle: SiteStyle): string {
  let css = '';
  const walk = (list: Block[]): void => {
    for (const b of list) {
      if (isId(b.id)) {
        css += rule(`[data-b="${b.id}"][data-b][data-b]`, declarations(b.style, siteStyle));
        // Its values for a phone, under the site's one phone width (ADR 0107 d3).
        const phone = declarations(b.style?.phone, siteStyle);
        if (phone) css += `@media (max-width:${PHONE_WIDTH}){${rule(`[data-b="${b.id}"][data-b][data-b]`, phone).trim()}}\n`;
      }
      if (b.children) walk(b.children);
    }
  };
  walk(blocks);
  return css;
}

/** How many style values on a page are free, i.e. will not follow a style change. */
export function countFreeValues(blocks: Block[]): number {
  let n = 0;
  for (const b of blocks) {
    n += ownValueCount(b.style);
    if (b.children) n += countFreeValues(b.children);
  }
  return n;
}

/** How many colours on a page were chosen by hand: they stay the same in either scheme (ADR 0074 d5). */
export function countFreeColors(blocks: Block[]): number {
  let n = 0;
  for (const b of blocks) {
    n += Object.entries(b.style ?? {}).filter(([prop, v]) => prop !== 'phone' && v && isFree(v as StyleValue) && STYLE_PROPS[prop as StyleProp]?.kind === 'color').length;
    if (b.children) n += countFreeColors(b.children);
  }
  return n;
}

/** "Reset to style": the same blocks with every free value removed. Content is untouched. */
export function resetToSiteStyle(blocks: Block[]): Block[] {
  return blocks.map((b) => {
    const kept = withoutOwnValues(b.style);
    const { style: _style, ...rest } = b;
    return {
      ...rest,
      ...(Object.keys(kept).length ? { style: kept } : {}),
      ...(b.children ? { children: resetToSiteStyle(b.children) } : {}),
    };
  });
}

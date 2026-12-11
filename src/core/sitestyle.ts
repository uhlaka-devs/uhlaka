/**
 * A style is a data document (ADR 0001 d8): tokens, the default style of each
 * block type with its named variants, and how the header and footer are laid
 * out (ADR 0006). It holds no code and no CSS text.
 * The style builder edits this document; `siteStyleCss` in `css.ts` turns it into
 * a stylesheet.
 */
import { BLOCK_TYPES, type BlockType, isBlockType } from './blocks.ts';
import {
  type BlockStyle,
  isFreeValue,
  isTokenName,
  normalizeStyle,
  STYLE_PROPS,
  type StyleProp,
  TOKEN_GROUPS,
  type TokenGroup,
} from './style.ts';
import { fromOldName } from './name.ts';
import { type Issue, isObject, str } from './util.ts';

export const STYLE_SPEC = 'uhlaka.style/1';
/** What a style said it was before it was called a style (ADR 0121): still read, written as `STYLE_SPEC`. */
export const OLD_STYLE_SPECS: readonly string[] = ['uhlaka.theme/1', 'thecms.theme/1'];

export type Tokens = Record<TokenGroup, Record<string, string>>;

export interface BlockSiteStyle {
  style?: BlockStyle;
  variants?: Record<string, BlockStyle>;
}

/**
 * How the parts of the header, and of the footer, sit beside each other. A
 * closed list: a style picks one by name, and `css.ts` knows what each means.
 */
export const HEADER_ARRANGEMENTS = ['inline', 'centered', 'stacked', 'menu-centre', 'logo-centre'] as const;
export const FOOTER_ARRANGEMENTS = ['inline', 'centered'] as const;
/** Where the "Back to top" link sits: the first is how it was before, kept as an absence. */
export const TO_TOP = ['line', 'floating'] as const;
export type HeaderArrangement = (typeof HEADER_ARRANGEMENTS)[number];
export type FooterArrangement = (typeof FOOTER_ARRANGEMENTS)[number];

/** How the menu marks the page one is on, and the item under the pointer (ADR 0085 d3). */
export const MENU_CURRENT = ['colour', 'underline', 'pill'] as const;
export type MenuCurrent = (typeof MENU_CURRENT)[number];
/** Where the menu opens on a phone: under the header, as a panel from the side, or over the whole screen. */
export const MENU_PHONE = ['below', 'side', 'full'] as const;
export type MenuPhone = (typeof MENU_PHONE)[number];

/** The look of a kind of text (ADR 0085 d5), each from a closed list; absent: as before. */
export const TEXT_WEIGHTS = ['light', 'normal', 'medium', 'semibold', 'bold', 'black'] as const;
export const TEXT_LINES = ['tight', 'normal', 'loose'] as const;
export const TEXT_SPACINGS = ['tight', 'normal', 'wide'] as const;
export const TEXT_PARTS = ['heading', 'body', 'menu', 'button'] as const;
export type TextPart = (typeof TEXT_PARTS)[number];
export interface TextLook {
  weight?: (typeof TEXT_WEIGHTS)[number];
  line?: (typeof TEXT_LINES)[number];
  spacing?: (typeof TEXT_SPACINGS)[number];
  case?: 'upper';
}
/** Which of the four looks a kind of text takes: text has no capitals, the menu and buttons no line height. */
export const TEXT_KEYS: Record<TextPart, readonly (keyof TextLook)[]> = {
  heading: ['weight', 'line', 'spacing', 'case'],
  body: ['weight', 'line', 'spacing'],
  menu: ['weight', 'spacing', 'case'],
  button: ['weight', 'spacing', 'case'],
};
/** Headings on a phone: as on a wide screen (absent), or smaller. */
export const TEXT_PHONE = ['same', 'smaller', 'much-smaller'] as const;
/** Buttons filled (as before), outlined, or as text; fields boxed (as before), underlined or filled. */
export const BUTTON_LOOKS = ['filled', 'outline', 'text'] as const;
export const FIELD_LOOKS = ['boxed', 'underline', 'filled'] as const;

/**
 * The header on a phone (ADR 0118 d1): search and the cart beside the menu
 * button (absent, as before) or in the open menu (`menu`); a smaller logo; the
 * header's button in the open menu (absent, as before), beside the menu
 * button (`beside`), or not shown on a phone (`hidden`).
 */
export interface HeaderPhone {
  search?: 'menu';
  cart?: 'menu';
  logo?: 'smaller';
  button?: 'beside' | 'hidden';
}
export const PHONE_TOOLS = ['beside', 'menu'] as const;
export const PHONE_LOGO = ['same', 'smaller'] as const;
export const PHONE_BUTTON = ['menu', 'beside', 'hidden'] as const;

/** How blocks appear as the page scrolls, and what changes under the pointer (ADR 0085 d8); the first of each is none. */
export const MOTION_APPEAR = ['none', 'fade', 'rise'] as const;
export const MOTION_HOVER = ['none', 'lift', 'zoom'] as const;

export interface SiteStyleLayout {
  header: {
    arrangement: HeaderArrangement;
    /** Stays at the top of the screen while the page scrolls. */
    sticky: boolean;
    /** Lies over a page's first block when that is a hero, without a background of its own (ADR 0085 d3). Absent: off. */
    over?: true;
    /** Gets smaller as the page scrolls, while it stays at the top. Absent: off. */
    shrink?: true;
    /** On a phone (ADR 0118 d1). Absent: as before. */
    phone?: HeaderPhone;
    style?: BlockStyle;
  };
  /** `toTop`: the site's "Back to top" link as a button floating in the corner once the page is scrolled. Absent: at the end of the footer's line. */
  footer: { arrangement: FooterArrangement; toTop?: 'floating'; style?: BlockStyle };
  /** The panel a menu item opens (ADR 0008), how the current item is marked, and the menu on a phone. Absent: `colour`, `below`. */
  menu: { style?: BlockStyle; current?: MenuCurrent; phone?: MenuPhone };
  /** The bar above the header (ADR 0085 d3): what it shows is the site's, its look the style's. */
  bar: { style?: BlockStyle };
  /** The look of headings, text, the menu and buttons, and headings on a phone (ADR 0085 d5). */
  text: Partial<Record<TextPart, TextLook>> & { phone?: 'smaller' | 'much-smaller' };
  /** Buttons: their look, and a colour of the style under the pointer. */
  button: { look?: 'outline' | 'text'; hover?: string };
  /** The fields of a form. */
  field: { look?: 'underline' | 'filled' };
  /** Blocks appearing as the page scrolls, and a change under the pointer (ADR 0085 d8). Absent: none. */
  motion: { appear?: 'fade' | 'rise'; hover?: 'lift' | 'zoom' };
  /** The page in a box, the colour of the style around it, and a sidebar that stays in view. Absent: off. */
  page: { boxed?: true; background?: string; stickySide?: true };
  /** A product in a list and on its page: the badge, zoom on its picture, the bar that keeps "Add to cart" in view. Absent: off. */
  shop: { badge?: true; zoom?: true; bar?: true };
}

/** The parts of a style's layout. */
export const LAYOUT_PARTS = ['header', 'footer', 'menu', 'bar', 'text', 'button', 'field', 'motion', 'page', 'shop'] as const;
/** The parts that have a style of their own. */
const STYLED_PARTS = ['header', 'footer', 'menu', 'bar'] as const;

export const DEFAULT_LAYOUT: SiteStyleLayout = { header: { arrangement: 'inline', sticky: false }, footer: { arrangement: 'inline' }, menu: {}, bar: {}, text: {}, button: {}, field: {}, motion: {}, page: {}, shop: {} };

/** Light or dark: what a palette is made for (ADR 0074). */
export const SCHEMES = ['light', 'dark'] as const;
export type Scheme = (typeof SCHEMES)[number];

/**
 * What a site shows (ADR 0074 d2): only its light colours, only its dark ones,
 * or what the visitor's device asks for, with a switch in the header.
 */
export const SHOWS = ['light', 'dark', 'visitor'] as const;
export type Shows = (typeof SHOWS)[number];

/** The colours of the style's other scheme: only tokens the style has; one left out keeps its value. */
export interface Palette {
  color: Record<string, string>;
}

export interface SiteStyle {
  spec: typeof STYLE_SPEC;
  name: string;
  /** What the style's own colours (`tokens.color`) are made for. Absent: light. */
  scheme?: 'dark';
  tokens: Tokens;
  /** The colours for the dark, on a style whose own are light (ADR 0074 d1). */
  dark?: Palette;
  /** The colours for the light, on a style whose own are dark. */
  light?: Palette;
  /** What the site shows. Absent: the style's own scheme, as before ADR 0074. */
  shows?: Shows;
  blocks: Partial<Record<BlockType, BlockSiteStyle>>;
  /** Always present once parsed; a style file written before ADR 0006 gets the default. */
  layout: SiteStyleLayout;
}

/**
 * Tokens every style defines. A block bound to one of these looks right under
 * any style; a style may add its own, and a reference to a token the current
 * style lacks falls back to the style's default for that block.
 */
export const REQUIRED_TOKENS: Record<TokenGroup, readonly string[]> = {
  color: ['background', 'surface', 'text', 'muted', 'border', 'primary', 'on-primary'],
  space: ['xs', 'sm', 'md', 'lg', 'xl'],
  radius: ['none', 'sm', 'md', 'lg'],
  font: ['body', 'heading'],
  size: ['sm', 'base', 'lg', 'xl', '2xl', '3xl'],
  width: ['narrow', 'content', 'wide'],
};

const MAX_TOKENS = 64;
const MAX_VARIANTS = 12;

/** Is the token this style value names one the style has? */
export function hasToken(siteStyle: SiteStyle, group: TokenGroup, name: string): boolean {
  return Object.hasOwn(siteStyle.tokens[group], name);
}

function checkStyleTokens(siteStyle: SiteStyle, style: BlockStyle, path: string, issues: Issue[]): void {
  for (const [prop, value] of Object.entries(style) as [StyleProp, BlockStyle[StyleProp]][]) {
    if (!value || !('token' in value)) continue;
    const group = STYLE_PROPS[prop].kind as TokenGroup;
    if (!hasToken(siteStyle, group, value.token)) {
      issues.push({ path: `${path}.${prop}`, message: `no ${group} token "${value.token}" in this style` });
    }
  }
}

/**
 * The ready-made styles that were renamed, by their old name. A style made
 * before the rename, kept by a site, in a backup or in a downloaded file, is
 * read under the new name, so the gallery still knows it as that style
 * (ADR 0068 d4: Atelier is Blueprint since 2026-11-30).
 */
const RENAMED_STYLES: ReadonlyMap<string, string> = new Map([['Atelier', 'Blueprint']]);
const styleNow = (name: string): string => RENAMED_STYLES.get(name) ?? name;

/**
 * Untrusted input as a style. Unlike a block's style, a style is all or
 * nothing: any issue means the document is refused (`style` is null), because
 * a half-applied style is a site that looks broken with no visible reason.
 */
export function parseSiteStyle(input: unknown): { siteStyle: SiteStyle | null; issues: Issue[] } {
  const issues: Issue[] = [];
  if (!isObject(input)) return { siteStyle: null, issues: [{ path: '', message: 'a style is an object' }] };
  if (fromOldName(input.spec) !== STYLE_SPEC && !OLD_STYLE_SPECS.includes(String(input.spec))) issues.push({ path: 'spec', message: `expected "${STYLE_SPEC}"` });

  const name = styleNow(str(input.name, 80).trim());
  if (!name) issues.push({ path: 'name', message: 'a style has a name' });

  const tokens = Object.fromEntries(TOKEN_GROUPS.map((g) => [g, {}])) as Tokens;
  const rawTokens = isObject(input.tokens) ? input.tokens : {};
  for (const key of Object.keys(rawTokens)) {
    if (!(TOKEN_GROUPS as readonly string[]).includes(key)) {
      issues.push({ path: `tokens.${key}`, message: 'not a token group' });
    }
  }
  for (const group of TOKEN_GROUPS) {
    const raw = isObject(rawTokens[group]) ? (rawTokens[group] as Record<string, unknown>) : {};
    const entries = Object.entries(raw);
    if (entries.length > MAX_TOKENS) issues.push({ path: `tokens.${group}`, message: `at most ${MAX_TOKENS} tokens` });
    for (const [token, value] of entries.slice(0, MAX_TOKENS)) {
      const at = `tokens.${group}.${token}`;
      if (!isTokenName(token)) issues.push({ path: at, message: 'not a token name' });
      else if (!isFreeValue(group, value)) issues.push({ path: at, message: `not a ${group} value` });
      else tokens[group][token] = value;
    }
    for (const required of REQUIRED_TOKENS[group]) {
      if (!Object.hasOwn(tokens[group], required)) {
        issues.push({ path: `tokens.${group}.${required}`, message: 'every style defines this token' });
      }
    }
  }

  const siteStyle: SiteStyle = { spec: STYLE_SPEC, name, tokens, blocks: {}, layout: structuredClone(DEFAULT_LAYOUT) };
  parseSchemes(input, siteStyle, issues);
  const rawBlocks = isObject(input.blocks) ? input.blocks : {};
  for (const [type, raw] of Object.entries(rawBlocks)) {
    const at = `blocks.${type}`;
    if (!isBlockType(type)) {
      issues.push({ path: at, message: `not a block type (${BLOCK_TYPES.join(', ')})` });
      continue;
    }
    if (!isObject(raw)) {
      issues.push({ path: at, message: 'a block\'s look in a style is an object' });
      continue;
    }
    const entry: BlockSiteStyle = {};
    if (raw.style !== undefined) {
      const { style, issues: found } = normalizeStyle(raw.style, `${at}.style`);
      issues.push(...found);
      checkStyleTokens(siteStyle, style, `${at}.style`, issues);
      entry.style = style;
    }
    if (raw.variants !== undefined) {
      const variants = isObject(raw.variants) ? Object.entries(raw.variants) : [];
      if (variants.length > MAX_VARIANTS) issues.push({ path: `${at}.variants`, message: `at most ${MAX_VARIANTS} variants` });
      entry.variants = {};
      for (const [variant, rawStyle] of variants.slice(0, MAX_VARIANTS)) {
        const vAt = `${at}.variants.${variant}`;
        if (!isTokenName(variant)) {
          issues.push({ path: vAt, message: 'not a variant name' });
          continue;
        }
        const { style, issues: found } = normalizeStyle(rawStyle, vAt);
        issues.push(...found);
        checkStyleTokens(siteStyle, style, vAt, issues);
        entry.variants[variant] = style;
      }
    }
    siteStyle.blocks[type] = entry;
  }

  if (input.layout !== undefined && !isObject(input.layout)) issues.push({ path: 'layout', message: 'a layout is an object' });
  const rawLayout = isObject(input.layout) ? input.layout : {};
  for (const key of Object.keys(rawLayout)) {
    if (!(LAYOUT_PARTS as readonly string[]).includes(key)) issues.push({ path: `layout.${key}`, message: `not a part of the layout (${LAYOUT_PARTS.join(', ')})` });
  }
  for (const part of LAYOUT_PARTS) {
    const raw = rawLayout[part];
    if (raw === undefined) continue;
    const at = `layout.${part}`;
    if (!isObject(raw)) {
      issues.push({ path: at, message: 'an object' });
      continue;
    }
    const allowed: readonly string[] = part === 'header' ? HEADER_ARRANGEMENTS : part === 'footer' ? FOOTER_ARRANGEMENTS : [];
    if (raw.arrangement !== undefined) {
      if ((part === 'header' || part === 'footer') && typeof raw.arrangement === 'string' && allowed.includes(raw.arrangement)) siteStyle.layout[part].arrangement = raw.arrangement as never;
      else issues.push({ path: `${at}.arrangement`, message: allowed.length ? `one of: ${allowed.join(', ')}` : `the ${part} has no arrangement` });
    }
    if (part === 'header') {
      if (raw.sticky !== undefined) {
        if (typeof raw.sticky === 'boolean') siteStyle.layout.header.sticky = raw.sticky;
        else issues.push({ path: `${at}.sticky`, message: 'true or false' });
      }
      for (const flag of ['over', 'shrink'] as const) {
        if (raw[flag] === undefined) continue;
        if (typeof raw[flag] !== 'boolean') issues.push({ path: `${at}.${flag}`, message: 'true or false' });
        else if (raw[flag]) siteStyle.layout.header[flag] = true;
      }
      if (raw.phone !== undefined) {
        // Each list's first value is how a header looked on a phone before ADR 0118, and is kept as an absence.
        if (!isObject(raw.phone)) issues.push({ path: `${at}.phone`, message: 'an object' });
        else {
          const phone: HeaderPhone = {};
          for (const key of Object.keys(raw.phone)) if (!['search', 'cart', 'logo', 'button'].includes(key)) issues.push({ path: `${at}.phone.${key}`, message: 'one of: search, cart, logo, button' });
          if (pick(PHONE_TOOLS, raw.phone.search, `${at}.phone.search`, issues)) phone.search = 'menu';
          if (pick(PHONE_TOOLS, raw.phone.cart, `${at}.phone.cart`, issues)) phone.cart = 'menu';
          if (pick(PHONE_LOGO, raw.phone.logo, `${at}.phone.logo`, issues)) phone.logo = 'smaller';
          const button = pick(PHONE_BUTTON, raw.phone.button, `${at}.phone.button`, issues);
          if (button) phone.button = button as 'beside' | 'hidden';
          if (Object.keys(phone).length) siteStyle.layout.header.phone = phone;
        }
      }
    } else if (part === 'footer') {
      const toTop = pick(TO_TOP, raw.toTop, `${at}.toTop`, issues);
      if (toTop === 'floating') siteStyle.layout.footer.toTop = toTop;
    } else if (part === 'text' || part === 'button' || part === 'field') {
      parseLook(part, raw, siteStyle, issues);
      continue;
    } else if (part === 'motion' || part === 'page' || part === 'shop') {
      parseFinish(part, raw, siteStyle, issues);
      continue;
    } else if (part === 'menu') {
      for (const [key, allowedValues] of [['current', MENU_CURRENT], ['phone', MENU_PHONE]] as const) {
        const value = raw[key];
        if (value === undefined) continue;
        if (typeof value === 'string' && (allowedValues as readonly string[]).includes(value)) {
          // The first of each list is how a menu looked before ADR 0085, and is kept as an absence.
          if (value !== allowedValues[0]) (siteStyle.layout.menu as Record<string, string>)[key] = value;
        } else issues.push({ path: `${at}.${key}`, message: `one of: ${allowedValues.join(', ')}` });
      }
    }
    if (raw.style !== undefined) {
      const { style, issues: found } = normalizeStyle(raw.style, `${at}.style`);
      issues.push(...found);
      checkStyleTokens(siteStyle, style, `${at}.style`, issues);
      if (Object.keys(style).length) siteStyle.layout[part as (typeof STYLED_PARTS)[number]].style = style;
    }
  }

  return issues.length ? { siteStyle: null, issues } : { siteStyle, issues };
}

/** One of a list, the first kept as an absence (how it looked before); anything else is reported. */
function pick<T extends string>(list: readonly T[], value: unknown, path: string, issues: Issue[]): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && (list as readonly string[]).includes(value)) return value === list[0] ? undefined : (value as T);
  issues.push({ path, message: `one of: ${list.join(', ')}` });
  return undefined;
}

/** On or off, kept only when on; anything else is reported. */
function flag(raw: Record<string, unknown>, key: string, at: string, issues: Issue[]): true | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') issues.push({ path: `${at}.${key}`, message: 'true or false' });
  return value === true ? true : undefined;
}

/** The finishing of a style (ADR 0085 d8): motion, the page's box, the shop's products. */
function parseFinish(part: 'motion' | 'page' | 'shop', raw: Record<string, unknown>, siteStyle: SiteStyle, issues: Issue[]): void {
  const at = `layout.${part}`;
  const keys = { motion: ['appear', 'hover'], page: ['boxed', 'background', 'stickySide'], shop: ['badge', 'zoom', 'bar'] }[part];
  for (const key of Object.keys(raw)) if (!keys.includes(key)) issues.push({ path: `${at}.${key}`, message: `one of: ${keys.join(', ')}` });
  if (part === 'motion') {
    const appear = pick(MOTION_APPEAR, raw.appear, `${at}.appear`, issues);
    const hover = pick(MOTION_HOVER, raw.hover, `${at}.hover`, issues);
    if (appear) siteStyle.layout.motion.appear = appear as 'fade' | 'rise';
    if (hover) siteStyle.layout.motion.hover = hover as 'lift' | 'zoom';
    return;
  }
  if (part === 'page') {
    const page = siteStyle.layout.page;
    if (flag(raw, 'boxed', at, issues)) page.boxed = true;
    if (flag(raw, 'stickySide', at, issues)) page.stickySide = true;
    if (raw.background !== undefined) {
      if (typeof raw.background === 'string' && hasToken(siteStyle, 'color', raw.background)) page.background = raw.background;
      else issues.push({ path: `${at}.background`, message: 'a colour of this style' });
    }
    return;
  }
  for (const key of keys as ('badge' | 'zoom' | 'bar')[]) if (flag(raw, key, at, issues)) siteStyle.layout.shop[key] = true;
}

/** The text, button and field looks of a style (ADR 0085 d5). */
function parseLook(part: 'text' | 'button' | 'field', raw: Record<string, unknown>, siteStyle: SiteStyle, issues: Issue[]): void {
  const at = `layout.${part}`;
  if (part === 'field') {
    for (const key of Object.keys(raw)) if (key !== 'look') issues.push({ path: `${at}.${key}`, message: 'a field has only a look' });
    const look = pick(FIELD_LOOKS, raw.look, `${at}.look`, issues);
    if (look) siteStyle.layout.field.look = look as 'underline' | 'filled';
    return;
  }
  if (part === 'button') {
    for (const key of Object.keys(raw)) if (key !== 'look' && key !== 'hover') issues.push({ path: `${at}.${key}`, message: 'a button has a look and a hover colour' });
    const look = pick(BUTTON_LOOKS, raw.look, `${at}.look`, issues);
    if (look) siteStyle.layout.button.look = look as 'outline' | 'text';
    if (raw.hover !== undefined) {
      if (typeof raw.hover === 'string' && hasToken(siteStyle, 'color', raw.hover)) siteStyle.layout.button.hover = raw.hover;
      else issues.push({ path: `${at}.hover`, message: 'a colour of this style' });
    }
    return;
  }
  for (const key of Object.keys(raw)) {
    if (key === 'phone') {
      const phone = pick(TEXT_PHONE, raw.phone, `${at}.phone`, issues);
      if (phone) siteStyle.layout.text.phone = phone as 'smaller' | 'much-smaller';
      continue;
    }
    if (!(TEXT_PARTS as readonly string[]).includes(key)) {
      issues.push({ path: `${at}.${key}`, message: `one of: ${[...TEXT_PARTS, 'phone'].join(', ')}` });
      continue;
    }
    const textPart = key as TextPart;
    const value = raw[key];
    if (!isObject(value)) {
      issues.push({ path: `${at}.${key}`, message: 'an object' });
      continue;
    }
    const look: TextLook = {};
    for (const [name, given] of Object.entries(value)) {
      const where = `${at}.${key}.${name}`;
      if (!(TEXT_KEYS[textPart] as readonly string[]).includes(name)) issues.push({ path: where, message: `one of: ${TEXT_KEYS[textPart].join(', ')}` });
      else if (name === 'weight') look.weight = given === 'normal' ? undefined : pick(['', ...TEXT_WEIGHTS], given, where, issues) as TextLook['weight'];
      else if (name === 'line') look.line = pick(['normal', 'tight', 'loose'], given, where, issues) as TextLook['line'];
      else if (name === 'spacing') look.spacing = pick(['normal', 'tight', 'wide'], given, where, issues) as TextLook['spacing'];
      else if (given === 'upper') look.case = 'upper';
      else if (given !== 'none') issues.push({ path: where, message: 'upper or none' });
    }
    for (const k of Object.keys(look) as (keyof TextLook)[]) if (look[k] === undefined) delete look[k];
    if (Object.keys(look).length) siteStyle.layout.text[textPart] = look;
  }
}

/** The scheme a style's own colours are made for. */
export const ownScheme = (siteStyle: SiteStyle): Scheme => siteStyle.scheme ?? 'light';
/** The scheme its second palette is for. */
export const otherScheme = (siteStyle: SiteStyle): Scheme => (ownScheme(siteStyle) === 'light' ? 'dark' : 'light');
/** The second palette's colours, when the style has one. */
export const otherPalette = (siteStyle: SiteStyle): Record<string, string> | undefined => siteStyle[otherScheme(siteStyle)]?.color;

/** What the site shows under this style: what the owner chose, if the style can show it, and otherwise its own scheme. */
export function shownBy(siteStyle: SiteStyle): Shows {
  const shows = siteStyle.shows ?? ownScheme(siteStyle);
  return shows === ownScheme(siteStyle) || otherPalette(siteStyle) ? shows : ownScheme(siteStyle);
}

/** Does the site carry the switch between light and dark (ADR 0074 d4)? Only while it follows the visitor. */
export const hasSchemeSwitch = (siteStyle: SiteStyle): boolean => shownBy(siteStyle) === 'visitor';

/** A style's colours in one scheme: its own, or its own with the second palette over them. */
export function colorsFor(siteStyle: SiteStyle, scheme: Scheme): Record<string, string> {
  return scheme === ownScheme(siteStyle) ? { ...siteStyle.tokens.color } : { ...siteStyle.tokens.color, ...otherPalette(siteStyle) };
}

/** The scheme of the style's colours, its second palette, and what the site shows (ADR 0074 d1, d2). */
function parseSchemes(input: Record<string, unknown>, siteStyle: SiteStyle, issues: Issue[]): void {
  if (input.scheme !== undefined) {
    if (input.scheme === 'dark') siteStyle.scheme = 'dark';
    else if (input.scheme !== 'light') issues.push({ path: 'scheme', message: 'light or dark' });
  }
  for (const scheme of SCHEMES) {
    const raw = input[scheme];
    if (raw === undefined) continue;
    if (scheme === ownScheme(siteStyle)) {
      issues.push({ path: scheme, message: `the style's own colours are ${scheme}: they are its tokens` });
      continue;
    }
    if (!isObject(raw)) {
      issues.push({ path: scheme, message: 'a palette is an object' });
      continue;
    }
    for (const key of Object.keys(raw)) if (key !== 'color') issues.push({ path: `${scheme}.${key}`, message: 'a palette holds only colours' });
    if (raw.color !== undefined && !isObject(raw.color)) issues.push({ path: `${scheme}.color`, message: 'an object' });
    const colors = isObject(raw.color) ? raw.color : {};
    const entries = Object.entries(colors);
    if (entries.length > MAX_TOKENS) issues.push({ path: `${scheme}.color`, message: `at most ${MAX_TOKENS} colours` });
    const palette: Record<string, string> = {};
    for (const [token, value] of entries.slice(0, MAX_TOKENS)) {
      const at = `${scheme}.color.${token}`;
      if (!Object.hasOwn(siteStyle.tokens.color, token)) issues.push({ path: at, message: 'not a colour token of this style' });
      else if (!isFreeValue('color', value)) issues.push({ path: at, message: 'not a color value' });
      else palette[token] = value;
    }
    siteStyle[scheme] = { color: palette };
  }
  if (input.shows !== undefined) {
    if (typeof input.shows !== 'string' || !(SHOWS as readonly string[]).includes(input.shows)) issues.push({ path: 'shows', message: `one of: ${SHOWS.join(', ')}` });
    else if (input.shows !== ownScheme(siteStyle) && !otherPalette(siteStyle)) issues.push({ path: 'shows', message: `needs the colours for the ${otherScheme(siteStyle)} ("${otherScheme(siteStyle)}")` });
    else if (input.shows !== ownScheme(siteStyle)) siteStyle.shows = input.shows as Shows;
  }
}

/** The variants a block of this type may wear under this style. */
export function variantsOf(siteStyle: SiteStyle, type: BlockType): string[] {
  return Object.keys(siteStyle.blocks[type]?.variants ?? {});
}

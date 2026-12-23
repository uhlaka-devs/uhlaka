/** A page and the site it belongs to, as documents. */
import type { PublicBlock } from './extension.ts';
import type { Form } from './form.ts';
import type { FontFace } from './style.ts';
import { type Block, cleanImage, describeBlocks, cleanLink, type ImageValue, type LinkValue, normalizeBlocks } from './blocks.ts';
import { type Layout, normalizeLayouts } from './layout.ts';
import { cleanPopup, type Popup, type ShownPopup } from './popup.ts';
import { normalizeTranslations, type PageTranslation } from './localize.ts';
import { type MenuNode, normalizeMenu } from './menu.ts';
import type { Pictures } from './media.ts';
import { type Business, cleanBusiness, cleanSeo, type Seo } from './seo.ts';
import { pageSlug, prefixOf } from './translation.ts';
import { BLOG_SLUG, type ContentType, normalizeTypes, POSTS_TYPE, postsType, RESERVED_SLUGS } from './types.ts';
import type { ShopShown } from './shop.ts';
import { cleanServices, type SiteServices } from './measure.ts';
import { type Issue, isObject, safeHref, slugify, str } from './util.ts';

export interface Page extends Seo {
  /** '' is the home page; anything else is served at `/<slug>/`. */
  slug: string;
  title: string;
  /** For search engines and link previews. Empty means "taken from the page's words". */
  description: string;
  inMenu: boolean;
  blocks: Block[];
  /** The page in the site's other languages, by language (ADR 0032). Always there once the page is cleaned. */
  translations?: Record<string, PageTranslation>;
  /** The layout it is drawn in (ADR 0035); absent: its type's, or the standard one. */
  layout?: string;
  /**
   * The header over its first block, when that block is a hero (ADR 0117 d5):
   * `true` or `false` for this page; absent, as the style says (ADR 0085 d3).
   */
  over?: boolean;
  /** A section shown as a pop-up (ADR 0107 d4): where, when, how often, how it looks. Absent: it is not one; read on sections only. */
  popup?: Popup;
}

/** A block an extension adds, as a page draws it (ADR 0062 d6): the block, and the extension's words to say it in each language. */
export interface ExtensionBlockDef {
  extension: string;
  block: PublicBlock;
  messages: Record<string, Record<string, string>>;
}

export interface Site {
  name: string;
  /** A BCP 47 tag: `en`, `ro`, `pt-BR`. */
  language: string;
  /** The admin's language, when it is not the site's: empty means the same (ADR 0021). */
  adminLanguage: string;
  /** `https://example.com`, no trailing slash. Empty until the owner sets it. */
  url: string;
  /** Shown in the header in place of the name. What the header looks like is the style's (ADR 0006). */
  logo: ImageValue | null;
  /** Drawn in place of the logo while the site shows its dark colours (ADR 0085 d8). Absent: the one logo. */
  logoDark?: ImageValue;
  /** How high the logo is drawn in the header, in pixels (ADR 0149 d4), from {@link LOGO_SIZE_MIN} to {@link LOGO_SIZE_MAX}. Absent: the style's 40. */
  logoSize?: number;
  /** A picture around the page while the style puts it in a box (ADR 0085 d8). Absent: the style's colour only. */
  background?: ImageValue;
  /** One button in the header: "Ask for a quote". */
  action: LinkValue | null;
  /** What the header shows besides the logo, the menu and the button (ADR 0085 d3). Absent: none of it. */
  header?: SiteHeader;
  footer: string;
  /** A section drawn above the footer's line (ADR 0085 d7), in columns when it is a group of them; absent: none. */
  footerSection?: string;
  /** A link to the top of the page at the end of the footer's line. */
  backToTop?: true;
  /**
   * Draw another service's player at once, as before ADR 0125 (d3). Absent: a
   * page shows a card in its place, and the player loads only when the visitor
   * asks for it, so the service sets nothing before they agree.
   */
  embedsAtOnce?: true;
  /** The outside services for statistics, adverts and a chat the owner turned on (ADR 0156); absent: none. */
  services?: SiteServices;
  /** A section shown on the page for an address that does not exist, under its heading and a search field; absent: only those. */
  notFound?: string;
  /** A section shown under the results of a search. */
  searchSection?: string;
  /** Links in the footer: a privacy page, a social profile. */
  footerLinks: LinkValue[];
  /** The menu as the owner arranged it; null while the site makes one from its pages (ADR 0008). */
  menu: MenuNode[] | null;
  /** The content types the owner added. Posts are always there and are not listed here (ADR 0010). */
  types: ContentType[];
  /** Where the site's forms send what visitors write (ADR 0019): a form service elsewhere, for a site exported to a static host. Empty: the site's own server (ADR 0044). */
  forms: string;
  /**
   * An outside form service the site's forms send to (ADR 0086 d6): the
   * address Formspree, Basin, Getform and the like give. Absent: the forms go
   * to `forms`. Comments are never sent there. Never the default.
   */
  formsOutside?: string;
  /** How many days a message a visitor sent is kept before it is deleted (ADR 0019). */
  keepMessages: number;
  /**
   * How many posts of a visitor signed in the owner approves before the next
   * are shown at once (ADR 0120 d9); absent, one, as ADR 0040 d3 says.
   */
  conversationTrust?: number;
  /** The site's other languages, after `language` (ADR 0024). Empty: the site has one. */
  languages: string[];
  /** What the header and footer say in each other language, by language. */
  translations: Record<string, SiteText>;
  /** The site's layouts (ADR 0035); absent while it has the ready ones. */
  layouts?: Layout[];
  /** What each section a layout shows holds, in the language being drawn: filled in to draw a page, never kept. */
  areas?: Record<string, Block[]>;
  /** The sections shown as pop-ups (ADR 0107 d4), in the language being drawn: filled in to draw a page, never kept. */
  popups?: ShownPopup[];
  /** The site's forms, by name (ADR 0049): filled in to draw a page, never kept. */
  formDefs?: Record<string, Form>;
  /** The member levels' names, by id, for the editor's mark on a block for members (ADR 0107 d6): filled in to draw, never kept. */
  levelNames?: Record<string, string>;
  /** The blocks the extensions that are on add (ADR 0062 d6), by `<extension>/<block>`: filled in to draw a page, never kept. */
  extensionBlocks?: Record<string, ExtensionBlockDef>;
  /** The picture of a link preview for every page that has none of its own (ADR 0050 d2). */
  shareImage?: ImageValue;
  /** The site's icon, in the browser's tab and on a phone's home screen (ADR 0091). Absent: none. */
  icon?: ImageValue;
  /** False: the breadcrumbs are said to search engines and not shown (ADR 0050 d4). Absent: shown. */
  breadcrumbs?: false;
  /** False: the home page always opens in the main language (ADR 0071 d4). Absent: a first visit opens it in the visitor's language. */
  visitorLanguage?: false;
  /** True while the style follows the visitor (ADR 0074 d4): the header has the switch, and the page the script that turns it. Filled in to draw a page, never kept. */
  schemeSwitch?: true;
  /** True on a site its own server serves (ADR 0071 d2): the language switcher remembers the visitor's choice. Filled in to draw a page, never kept. */
  served?: boolean;
  /** The codes Google and Bing give to prove the site is the owner's (ADR 0058 d4): each absent until set. */
  verify?: { google?: string; bing?: string };
  /** The owner's own lines for `robots.txt`, after the program's (ADR 0058 d5). Absent: none. */
  robots?: string;
  /** The business as a place people come to, said to search engines (ADR 0061 d2). Absent: only its name and logo. */
  business?: Business;
  /** True: search engines that read IndexNow are told of each address as it is published (ADR 0063 d2). Absent: they are not. */
  indexNow?: true;
  /** False: no JSON beside each page for apps and other sites to read (ADR 0057 d3). Absent: written. */
  data?: false;
  /** The stored pictures' sizes and smaller copies (ADR 0005 d8): filled in to draw a page for export, never kept. */
  pictures?: Pictures;
  /** The faces of the site's own fonts (ADR 0085 d6): Google families and uploaded faces. Filled in to draw a page, never kept. */
  faces?: FontFace[];
  /** True while visitor accounts are on (ADR 0064 d8): the menu's "My account" is drawn only then. Filled in to draw a page, never kept. */
  accounts?: boolean;
  /** While the shop is on (ADR 0065 d3): its currency and what was in stock. Filled in to draw a page, never kept. */
  shop?: ShopShown;
}

/** The site's own words in another language: the footer and the header's button. */
export interface SiteText {
  footer: string;
  action: LinkValue | null;
  footerLinks: LinkValue[];
}

/** A site has at most this many languages besides its main one. */
export const MAX_LANGUAGES = 9;

/** A form service's address: https, or http on this machine while trying it out. Nothing else, and never a path or a query. */
export function cleanFormsAddress(value: unknown): string {
  const v = str(value, 300).trim().replace(/\/+$/, '');
  // The site's own runtime, at the same address as its pages (ADR 0038).
  if (v === '/_') return v;
  try {
    const url = new URL(v);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash) return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/**
 * An outside form service's address (ADR 0086 d6): https only, with the path
 * the service gives (`https://formspree.io/f/abc`), never a password, a
 * query or a part after `#`.
 */
export function cleanOutsideFormsAddress(value: unknown): string {
  const v = str(value, 300).trim();
  try {
    const url = new URL(v);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.hostname.includes('.')) return '';
    return url.href;
  } catch {
    return '';
  }
}

/** Where forms, comments and search are answered: the form service set, or the site's own server (ADR 0044). */
export const formsAddress = (site: Pick<Site, 'forms'>): string => site.forms || '/_';

export const KEEP_MESSAGES_DAYS = 180;

const MAX_FOOTER_LINKS = 12;

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const withPopup = (raw: unknown): { popup?: Popup } => {
  const popup = cleanPopup(raw);
  return popup ? { popup } : {};
};

export function normalizePage(input: unknown): { page: Page; issues: Issue[] } {
  const raw = isObject(input) ? input : {};
  const { blocks, issues } = normalizeBlocks(raw.blocks);
  const title = str(raw.title, 200).trim();
  if (!title) issues.push({ path: 'title', message: 'a page has a title' });
  return {
    page: {
      slug: pageSlug(raw.slug),
      title,
      description: str(raw.description, 300).trim(),
      inMenu: raw.inMenu !== false,
      blocks,
      translations: normalizeTranslations(raw.translations),
      ...(slugify(raw.layout) ? { layout: slugify(raw.layout) } : {}),
      ...(typeof raw.over === 'boolean' ? { over: raw.over } : {}),
      ...withPopup(raw.popup),
      ...cleanSeo(raw),
    },
    issues,
  };
}

/** The bar above the header (a section's slug), a search, the cart, and a Call button on a phone (ADR 0118 d2). */
export interface SiteHeader {
  bar?: string;
  search?: true;
  cart?: true;
  /** A Call button beside the menu button on a phone, to the phone number in the business details; drawn only while there is one. */
  call?: true;
  /** The business's profiles elsewhere as links in the header (ADR 0152 d7); drawn only while there are some. */
  social?: true;
}

function cleanSiteHeader(raw: unknown): { header?: SiteHeader } {
  if (!isObject(raw)) return {};
  const header: SiteHeader = {
    ...(slugify(raw.bar) ? { bar: slugify(raw.bar) } : {}),
    ...(raw.search === true ? { search: true as const } : {}),
    ...(raw.cart === true ? { cart: true as const } : {}),
    ...(raw.call === true ? { call: true as const } : {}),
    ...(raw.social === true ? { social: true as const } : {}),
  };
  return Object.keys(header).length ? { header } : {};
}

/** The logo's height in the header, in pixels (ADR 0149 d4): the smallest and largest a site may choose, and what it is when none is chosen. */
export const LOGO_SIZE_MIN = 24;
export const LOGO_SIZE_MAX = 160;
export const LOGO_SIZE_DEFAULT = 40;

/** A logo's height kept to whole pixels within the bounds; left out when it is the default or not a number. */
function cleanLogoSize(raw: unknown): { logoSize?: number } {
  const n = Math.round(Number(raw));
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(n) || n === LOGO_SIZE_DEFAULT) return {};
  return { logoSize: Math.min(LOGO_SIZE_MAX, Math.max(LOGO_SIZE_MIN, n)) };
}

export function normalizeSite(input: unknown): Site {
  const raw = isObject(input) ? input : {};
  const url = safeHref(raw.url);
  return {
    name: str(raw.name, 120).trim() || 'My site',
    language: typeof raw.language === 'string' && LANGUAGE.test(raw.language) ? raw.language : 'en',
    adminLanguage: typeof raw.adminLanguage === 'string' && LANGUAGE.test(raw.adminLanguage) ? raw.adminLanguage : '',
    url: /^https?:\/\//i.test(url) ? url.replace(/\/+$/, '') : '',
    logo: cleanImage(raw.logo),
    ...(cleanImage(raw.logoDark) ? { logoDark: cleanImage(raw.logoDark) as ImageValue } : {}),
    ...cleanLogoSize(raw.logoSize),
    ...(cleanImage(raw.background) ? { background: cleanImage(raw.background) as ImageValue } : {}),
    action: cleanLink(raw.action),
    ...cleanSiteHeader(raw.header),
    footer: str(raw.footer, 300).trim(),
    ...(slugify(raw.footerSection) ? { footerSection: slugify(raw.footerSection) } : {}),
    ...(raw.backToTop === true ? { backToTop: true as const } : {}),
    ...(raw.embedsAtOnce === true ? { embedsAtOnce: true as const } : {}),
    ...(cleanServices(raw.services) ? { services: cleanServices(raw.services) } : {}),
    ...(slugify(raw.notFound) ? { notFound: slugify(raw.notFound) } : {}),
    ...(slugify(raw.searchSection) ? { searchSection: slugify(raw.searchSection) } : {}),
    footerLinks: cleanFooterLinks(raw.footerLinks),
    menu: normalizeMenu(raw.menu),
    types: siteTypes(raw),
    forms: cleanFormsAddress(raw.forms),
    ...(cleanOutsideFormsAddress(raw.formsOutside) ? { formsOutside: cleanOutsideFormsAddress(raw.formsOutside) } : {}),
    ...siteLanguages(raw),
    ...(Array.isArray(raw.layouts) ? { layouts: normalizeLayouts(raw.layouts) } : {}),
    ...(cleanImage(raw.shareImage) ? { shareImage: cleanImage(raw.shareImage) as ImageValue } : {}),
    ...(cleanImage(raw.icon) ? { icon: cleanImage(raw.icon) as ImageValue } : {}),
    ...(raw.breadcrumbs === false ? { breadcrumbs: false as const } : {}),
    ...(raw.visitorLanguage === false ? { visitorLanguage: false as const } : {}),
    ...cleanVerify(raw.verify),
    ...(cleanRobots(raw.robots) ? { robots: cleanRobots(raw.robots) } : {}),
    ...(cleanBusiness(raw.business) ? { business: cleanBusiness(raw.business) } : {}),
    ...(raw.data === false ? { data: false as const } : {}),
    ...(raw.indexNow === true ? { indexNow: true as const } : {}),
    keepMessages: Number.isInteger(raw.keepMessages) && (raw.keepMessages as number) >= 1 && (raw.keepMessages as number) <= 3650 ? (raw.keepMessages as number) : KEEP_MESSAGES_DAYS,
    ...(Number.isInteger(raw.conversationTrust) && (raw.conversationTrust as number) > 1 && (raw.conversationTrust as number) <= 20 ? { conversationTrust: raw.conversationTrust as number } : {}),
  };
}

/**
 * A verification code as Google or Bing gives it: the code, or the whole
 * `<meta … content="…">` tag it comes in, from which the code is taken.
 */
export function verificationCode(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  const code = /content\s*=\s*["']([^"']*)["']/i.exec(text)?.[1] ?? text;
  return /^[A-Za-z0-9_-]{1,100}$/.test(code) ? code : '';
}

function cleanVerify(raw: unknown): { verify?: { google?: string; bing?: string } } {
  const given = isObject(raw) ? raw : {};
  const google = verificationCode(given.google);
  const bing = verificationCode(given.bing);
  return google || bing ? { verify: { ...(google ? { google } : {}), ...(bing ? { bing } : {}) } } : {};
}

/** What `robots.txt` may say: only its own kinds of line, each of them short; anything else is dropped. */
export const ROBOTS_LINE = /^(user-agent|allow|disallow|crawl-delay|sitemap)\s*:\s*[^\s<>"]{0,500}$/i;

export function cleanRobots(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .slice(0, 5000)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => ROBOTS_LINE.test(line))
    .slice(0, 100)
    .join('\n');
}

const cleanFooterLinks = (value: unknown): LinkValue[] =>
  (Array.isArray(value) ? value : [])
    .slice(0, MAX_FOOTER_LINKS)
    .map(cleanLink)
    .filter((link): link is LinkValue => link !== null);

/** The other languages, each once and never the main one, and the words of each. */
function siteLanguages(raw: Record<string, unknown>): Pick<Site, 'languages' | 'translations'> {
  const main = typeof raw.language === 'string' && LANGUAGE.test(raw.language) ? raw.language : 'en';
  const languages = [
    ...new Set((Array.isArray(raw.languages) ? raw.languages : []).filter((l): l is string => typeof l === 'string' && LANGUAGE.test(l) && prefixOf(l) !== prefixOf(main))),
  ].filter((l, i, all) => all.findIndex((o) => prefixOf(o) === prefixOf(l)) === i).slice(0, MAX_LANGUAGES);
  const given = isObject(raw.translations) ? raw.translations : {};
  const translations: Record<string, SiteText> = {};
  for (const language of languages) {
    const own = isObject(given[language]) ? (given[language] as Record<string, unknown>) : {};
    translations[language] = { footer: str(own.footer, 300).trim(), action: cleanLink(own.action), footerLinks: cleanFooterLinks(own.footerLinks) };
  }
  return { languages, translations };
}

/**
 * The site's types. A new site has none: the owner makes the ones the site
 * needs, each named as they want (ADR 0093). Before ADR 0025 the blog was
 * built in, named by `blogTitle` and not listed: such a site gets it listed,
 * as a type of its own, and nothing about its addresses changes. A site saved
 * without `blogTitle` lists every type it has, so a blog the owner removed
 * stays removed (the store lists the blog of an old site that has posts and
 * no `blogTitle`: `Store.listOldBlog`).
 */
function siteTypes(raw: Record<string, unknown>): ContentType[] {
  const types = normalizeTypes(raw.types);
  if (!('blogTitle' in raw) || types.some((t) => t.id === POSTS_TYPE || t.path === BLOG_SLUG)) return types;
  return normalizeTypes([postsType(str(raw.blogTitle, 60).trim() || 'Blog'), ...types]);
}

/** Every content type the site has, in the owner's order. */
export const contentTypes = (site: Site): ContentType[] => site.types;

export const typeById = (site: Site, id: string): ContentType | undefined => contentTypes(site).find((t) => t.id === id);

/** Addresses a page may not take: the site's own, and each type's. */
export const reservedSlugs = (site: Site): string[] => [
  ...RESERVED_SLUGS,
  ...site.types.map((t) => t.path),
  // A type's address in another language is taken there too (ADR 0054 d3).
  ...site.types.flatMap((t) => Object.values(t.translations ?? {}).flatMap((own) => (own.path ? [own.path] : []))),
  ...site.languages.map(prefixOf),
];

export const pagePath = (slug: string): string => (slug ? `/${slug}/` : '/');

/** What a search engine shows under the title. */
/** What search engines are told: the description, or else the one the site writes from the page (ADR 0058 d1). */
export const pageDescription = (page: Page): string => page.description || describeBlocks(page.blocks);

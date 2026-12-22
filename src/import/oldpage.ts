/**
 * One public page of an old site, read for moving it here (ADR 0161): what it
 * says about itself in its head, its menu, and the part of it that is its own
 * content, without the header, menu and footer every page repeats.
 *
 * It leans on what is standard (landmarks, headings, structured data). What
 * Wix, Squarespace and Shopify add of their own is used only to do better.
 */
import { find, type HtmlElement, type HtmlNode, isElement, parseHtml, plainText } from './html.ts';

export type Platform = 'wix' | 'squarespace' | 'shopify' | '';

/** An item of the old menu, its address as written. */
export interface OldLink {
  label: string;
  href: string;
  children: OldLink[];
}

export interface OldPage {
  /** Its full address, after any redirect. */
  url: string;
  platform: Platform;
  title: string;
  siteName: string;
  description: string;
  /** The address the page says is its own; '' when it says none. */
  canonical: string;
  /** Its language, as `<html lang>` says it, in lower case. */
  language: string;
  /** The same page in each language, by the language as written, in lower case. */
  alternates: Record<string, string>;
  noindex: boolean;
  /** The picture it is shared with. */
  picture: string;
  /** The day it was written, `YYYY-MM-DD`; '' when it does not say. */
  date: string;
  article: { categories: string[]; tags: string[] } | null;
  product: boolean;
  /** Its main heading, taken out of `main`. */
  heading: string;
  /** What is its own, as a tree. */
  main: HtmlNode[];
  menu: OldLink[];
  /** Every address it links to, as written. */
  links: string[];
}

/** Elements whose insides are never words, and which a page can hold hundreds of. */
const DROPPED = ['script', 'style', 'noscript', 'template', 'svg'];

/** The page without its scripts, styles and drawings, and the structured data they held. One pass, however long the page is. */
function strip(html: string): { html: string; data: string[] } {
  const lower = html.toLowerCase();
  const data: string[] = [];
  let out = '';
  let at = 0;
  const opening = new RegExp(`<(${DROPPED.join('|')})(?=[\\s>/])`, 'g');
  for (;;) {
    opening.lastIndex = at;
    const m = opening.exec(lower);
    if (!m) break;
    out += html.slice(at, m.index);
    const tag = m[1] as string;
    const inside = lower.indexOf('>', m.index);
    const close = inside < 0 ? -1 : lower.indexOf(`</${tag}`, inside);
    if (close < 0) {
      // Never closed: what follows is its inside, as a browser reads it.
      at = html.length;
      break;
    }
    if (tag === 'script' && lower.slice(m.index, inside).includes('application/ld+json')) data.push(html.slice(inside + 1, close));
    const end = lower.indexOf('>', close);
    at = end < 0 ? html.length : end + 1;
  }
  out += html.slice(at);
  // A picture written inside the page is a blurred stand-in for the real one, and longer than a tag may be here.
  return { html: out.replace(/(["'])data:[^"']*\1/g, '$1$1'), data };
}

/** Every object of the page's structured data, those inside `@graph` and lists too. */
function objects(data: string[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 6 || typeof value !== 'object' || value === null || out.length > 500) return;
    if (Array.isArray(value)) {
      for (const one of value) walk(one, depth + 1);
      return;
    }
    out.push(value as Record<string, unknown>);
    walk((value as Record<string, unknown>)['@graph'], depth + 1);
  };
  for (const text of data) {
    try {
      walk(JSON.parse(text), 0);
    } catch {
      // Broken structured data says nothing.
    }
  }
  return out;
}

const typesOf = (object: Record<string, unknown>): string[] => [object['@type']].flat().filter((t): t is string => typeof t === 'string');
const words = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
const day = (value: unknown): string => {
  const at = typeof value === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0] : undefined;
  return at && !Number.isNaN(Date.parse(at)) ? at : '';
};

function each(nodes: HtmlNode[], visit: (el: HtmlElement) => boolean | void): void {
  // Without recursion: a page may be nested thousands deep.
  const stack = nodes.filter(isElement).reverse();
  while (stack.length) {
    const el = stack.pop() as HtmlElement;
    if (visit(el) === false) continue;
    for (let i = el.children.length - 1; i >= 0; i--) {
      const child = el.children[i] as HtmlNode;
      if (isElement(child)) stack.push(child);
    }
  }
}

export function findAll(nodes: HtmlNode[], wanted: (el: HtmlElement) => boolean): HtmlElement[] {
  const out: HtmlElement[] = [];
  each(nodes, (el) => {
    if (wanted(el)) out.push(el);
  });
  return out;
}

const roleOf = (el: HtmlElement): string => (el.attrs.role ?? '').toLowerCase();
const isMenu = (el: HtmlElement): boolean => el.tag === 'nav' || roleOf(el) === 'navigation';
const isFooter = (el: HtmlElement): boolean => el.tag === 'footer' || roleOf(el) === 'contentinfo' || /^(SITE_FOOTER|footer-sections|shopify-section-footer)/.test(el.attrs.id ?? '');
const isBanner = (el: HtmlElement): boolean => roleOf(el) === 'banner' || /^(SITE_HEADER|header|shopify-section-header)$/.test(el.attrs.id ?? '') || (el.tag === 'header' && findAll(el.children, isMenu).length > 0);
/** Left in the tree by the old site but not shown to a visitor who looks at the page. */
const isHidden = (el: HtmlElement): boolean =>
  'hidden' in el.attrs || (el.attrs['aria-hidden'] === 'true' && el.tag !== 'img') || /display:\s*none/i.test(el.attrs.style ?? '') || /(?:^|\s)(visually-?hidden|sr-only|screen-reader-text|skip-(?:to-content-)?link)/i.test(el.attrs.class ?? '');
/** What stands beside the page's own words: a cookie notice, a dialog, comments. */
const isAside = (el: HtmlElement): boolean => el.tag === 'dialog' || roleOf(el) === 'dialog' || el.tag === 'button' || roleOf(el) === 'search' || /^(comments|SITE_BACKGROUND)$/.test(el.attrs.id ?? '') || /(?:^|\s)(cookie|breadcrumbs?|pagination|item-pagination|share-buttons?)(?:[\s_-]|$)/i.test(el.attrs.class ?? '');

function without(nodes: HtmlNode[], drop: (el: HtmlElement) => boolean): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => (!isElement(node) ? [node] : drop(node) ? [] : [{ ...node, children: without(node.children, drop) }]));
}

const DEEPEST = 400;
/** Is the tree deeper than what reads it by recursion may go? */
function tooDeep(nodes: HtmlNode[]): boolean {
  let level = nodes.filter(isElement);
  for (let depth = 0; level.length; depth++) {
    if (depth > DEEPEST) return true;
    level = level.flatMap((el) => el.children.filter(isElement));
  }
  return false;
}

/** Items of a menu that belong to the old service or its shop, not to the pages. */
const NOT_A_PAGE = /^\/(cart|checkout|account|login|search|members?)(\/|$)/i;

/** The items of a menu, as its lists nest them; without lists, its links one after another. */
function menuItems(el: HtmlElement): OldLink[] {
  const linkIn = (nodes: HtmlNode[]): HtmlElement | undefined => findAll(nodes, (e) => e.tag === 'a' && 'href' in e.attrs)[0];
  const labelOf = (nodes: HtmlNode[]): string => plainText(nodes).slice(0, 60).trim();
  const out: OldLink[] = [];
  const add = (label: string, href: string, children: OldLink[]): void => {
    if (!label || (!href && !children.length)) return;
    if (NOT_A_PAGE.test(href.replace(/^https?:\/\/[^/]+/i, '')) || out.some((o) => o.label === label && o.href === href)) return;
    out.push({ label, href, children });
  };
  const inside = (nodes: HtmlNode[]): OldLink[] => menuItems({ tag: 'div', attrs: {}, children: nodes });
  const walk = (nodes: HtmlNode[]): void => {
    for (const node of nodes) {
      if (!isElement(node)) continue;
      if (node.tag === 'li') {
        // Wix keeps an empty "More" for what does not fit a narrow window.
        if (/__more__/.test(node.attrs.id ?? '')) continue;
        const lists = findAll(node.children, (e) => e.tag === 'ul' || e.tag === 'ol');
        const own = without(node.children, (e) => e.tag === 'ul' || e.tag === 'ol');
        const link = linkIn(own);
        add(labelOf(link ? link.children : own), link?.attrs.href ?? '', lists[0] ? inside([lists[0]]) : []);
      } else if (/(?:^|\s)header-nav-item--folder(?:\s|$)/.test(node.attrs.class ?? '')) {
        // Squarespace: a folder is a title that leads nowhere, then a box with its pages.
        const box = findAll(node.children, (e) => /(?:^|\s)header-nav-folder-content(?:\s|$)/.test(e.attrs.class ?? ''))[0];
        const title = linkIn(without(node.children, (e) => e === box || /header-nav-folder-content/.test(e.attrs.class ?? '')));
        add(title ? labelOf(title.children) : '', '', box ? inside(box.children) : []);
      } else if (node.tag === 'a') add(labelOf(node.children), node.attrs.href ?? '', []);
      else walk(node.children);
    }
  };
  walk(el.children);
  return out;
}

/** The site's menu: the one in the header with the most items, else the first on the page. */
function menuOf(body: HtmlNode[]): OldLink[] {
  const outside = without(body, (el) => isFooter(el) || el.tag === 'main' || roleOf(el) === 'main');
  const best = findAll(outside, isMenu).map(menuItems).reduce<OldLink[]>((most, one) => (one.length > most.length ? one : most), []);
  if (best.length > 1) return best;
  const banner = findAll(outside, (el) => el.tag === 'header' || isBanner(el))[0];
  const listed = banner ? menuItems(banner) : [];
  return listed.length > best.length ? listed : best;
}

function platformOf(head: HtmlNode[], html: string): Platform {
  const generator = findAll(head, (el) => el.tag === 'meta' && el.attrs.name?.toLowerCase() === 'generator').map((el) => el.attrs.content ?? '').join(' ');
  if (/wix\.com/i.test(generator) || html.includes('static.parastorage.com')) return 'wix';
  if (/squarespace/i.test(generator) || html.includes('Static.SQUARESPACE_CONTEXT')) return 'squarespace';
  if (html.includes('Shopify.theme') || html.includes('Shopify.shop') || html.includes('/cdn/shop/')) return 'shopify';
  return '';
}

const ARTICLE = /^(Article|BlogPosting|NewsArticle|TechArticle|Report)$/;

/** A page's HTML, read. Never throws: a page that cannot be read has no words. */
export function readPage(source: string, url: string): OldPage {
  const { html, data } = strip(source);
  const parsed = parseHtml(html);
  // Nested past what any real page is, it is not read: the rest goes down the tree by recursion.
  const tree = tooDeep(parsed) ? [] : parsed;
  const meta = new Map<string, string[]>();
  const language = (find(tree, 'html')?.attrs.lang ?? '').trim().toLowerCase();
  const alternates: Record<string, string> = {};
  let canonical = '';
  const links: string[] = [];
  each(tree, (el) => {
    if (el.tag === 'meta') {
      const name = (el.attrs.property ?? el.attrs.name ?? '').toLowerCase();
      const content = (el.attrs.content ?? '').trim();
      if (name && content) meta.set(name, [...(meta.get(name) ?? []), content]);
    } else if (el.tag === 'link') {
      const rel = (el.attrs.rel ?? '').toLowerCase();
      if (rel === 'canonical') canonical ||= el.attrs.href ?? '';
      if (rel === 'alternate' && el.attrs.hreflang && el.attrs.href) alternates[el.attrs.hreflang.toLowerCase()] = el.attrs.href;
    } else if (el.tag === 'a' && el.attrs.href) links.push(el.attrs.href.trim());
  });
  const said = (name: string): string => meta.get(name)?.[0] ?? '';
  const known = objects(data);
  const written = known.find((o) => typesOf(o).some((t) => ARTICLE.test(t)));
  const kind = said('og:type').toLowerCase();
  const site = known.find((o) => typesOf(o).some((t) => t === 'WebSite' || t === 'Organization' || t === 'LocalBusiness'));

  const body = find(tree, 'body')?.children ?? tree;
  const landmark =
    findAll(body, (el) => el.tag === 'main' || roleOf(el) === 'main')[0] ??
    findAll(body, (el) => /^(PAGES_CONTAINER|MainContent)$/.test(el.attrs.id ?? ''))[0];
  const main = without(landmark ? landmark.children : body, (el) => isMenu(el) || isFooter(el) || isBanner(el) || isHidden(el) || isAside(el) || ['title', 'head'].includes(el.tag));
  const first = findAll(main, (el) => el.tag === 'h1' && plainText(el.children) !== '')[0];
  const time = findAll(main, (el) => el.tag === 'time' && !!day(el.attrs.datetime))[0];

  return {
    url,
    platform: platformOf(tree, source),
    title: plainText(find(tree, 'title')?.children ?? []) || said('og:title'),
    siteName: said('og:site_name') || (typeof site?.name === 'string' ? site.name.trim() : ''),
    description: said('description') || said('og:description'),
    canonical,
    language: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(language) ? language : '',
    alternates,
    noindex: /\bnoindex\b/i.test(said('robots')),
    picture: said('og:image:secure_url') || said('og:image'),
    date: day(written?.datePublished) || day(said('article:published_time')) || day(time?.attrs.datetime),
    article:
      written || kind === 'article'
        ? {
            categories: [...new Set([...words(written?.articleSection), ...(meta.get('article:section') ?? [])])].slice(0, 10),
            tags: [...new Set([...words(written?.keywords), ...(meta.get('article:tag') ?? [])])].slice(0, 30),
          }
        : null,
    product: kind === 'product' || kind === 'og:product' || known.some((o) => typesOf(o).some((t) => t === 'Product' || t === 'ProductGroup')),
    heading: first ? plainText(first.children) : '',
    main: first ? without(main, (el) => el.tag === 'h1' && plainText(el.children) === plainText(first.children)) : main,
    menu: menuOf(body),
    links,
  };
}

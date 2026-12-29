/**
 * Static export (ADR 0001 d9): the published site as plain files that any
 * host can serve. Nothing here runs when a visitor arrives.
 */
import { faviconOf } from './favicon.ts';
import { closedOwn, sitePageTitle } from './site-pages.ts';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type Audience,
  type Audiences,
  audienceFromWord,
  audienceWord,
  NO_AUDIENCES,
  authorPath,
  type Byline,
  datePath,
  periodName,
  periodsOf,
  typeAuthorPath,
  type Block,
  blockContrast,
  categoriesOf,
  slugify,
  localizeBlocks,
  type ContentType,
  contentTypes,
  entryPath,
  feedPath,
  imageSources,
  mediaSources,
  type PlacedPage,
  mediaKindOf,
  mediaNameOf,
  documentNameOf,
  type DocumentLibrary,
  fillDocuments,
  fillPageDocuments,
  type MediaSize,
  mediaPath,
  listed,
  listPath,
  type MenuList,
  POSTS_TYPE,
  type Page,
  paginate,
  pagePath,
  type Post,
  type ShownComment,
  type Conversation,
  typeById,
  postExcerpt,
  postImageSources,
  typeCategoryPath,
  typeTagPath,
  type Redirect,
  codeOf,
  isExternal,
  isPattern,
  redirectFile,
  redirectsFile,
  htaccessFile,
  type Site,
  type SiteStyle,
  type Alternate,
  READY_LAYOUTS,
  type Closed,
  CLOSED_LAYOUT,
  closedSite,
  closedFile,
  closedMark,
  CLOSED_META,
  defaultSitePage,
  withOwnPart,
  hasSchemeSwitch,
  layoutOf,
  siteStyleCss,
  FONTS_PATH,
  facesUsed,
  fontFacesCss,
  charsOf,
  alternates,
  pagesIn,
  fillSections,
  withAreas,
  languageOf,
  commentKey,
  entriesIn,
  entryAlternates,
  listAlternates,
  siteIn,
  slugsIn,
  typeIn,
  prefixOf,
  withoutRightAnswers,
  linkFields,
  stockKey,
  saleState,
  listToday,
  namesToday,
  queryEntries,
  setListToday,
  TODAY,
  blocksForEveryone,
  dropWho,
  hasWho,
  showWho,
} from '../core/index.ts';
import { wordsFor } from '../blocks/words.ts';
import { lockedPage, membersPage } from './locks.ts';
import { type MenuItem, menuOf, pageSetting, renderBlogList, renderFrame, renderPage, renderPost, STYLESHEET, withScheme } from './document.ts';
import { ADDRESS_MARK, NAME_MARK, SPLIT } from '../blocks/split.ts';
import { allMarks, encodePart, type Frame, frameFrom, framePath, joined as joinedPage, marksIn, type PagePart, partFrom } from './frame.ts';
import { SCHEME_SCRIPT, SCHEME_SCRIPT_PATH } from './scheme.ts';
import { MEASURE_SCRIPT, MEASURE_SCRIPT_PATH } from './measure-script.ts';
import { SITE_SCRIPT, SITE_SCRIPT_PATH } from './site-script.ts';
import { type AccessProblem, checkAccess, checkRedirects, checkSeo, checkSite, describeCheck, type SiteCheck, serverOnly } from './check.ts';
import { BASE_CSS, SHIPPED_FACES, shippedFont } from './shipped.ts';
import { shopGate } from '../parts/shop/gate.ts';
import { entryLockKey, STATS, type Store } from './store.ts';
import type { EditTarget } from './admin-bar.ts';

const MARKER = '.uhlaka-export';
const FEED_ENTRIES = 30;

const xml = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Gives a stored image's bytes by name; null when the site does not have it. */
export type MediaSource = (name: string) => Uint8Array | null | Promise<Uint8Array | null>;

/** `/blog/` → `blog/index.html`. */
const fileOf = (path: string): string => `${path.slice(1)}index.html`;

/** The newest posts as an Atom feed, for people who follow the site in a reader. */
function feed(site: Site, type: ContentType, posts: Post[]): string {
  const day = (date: string): string => `${date}T00:00:00Z`;
  const entries = posts.slice(0, FEED_ENTRIES).map((post) => {
    const url = xml(`${site.url}${entryPath(type, post.slug)}`);
    return [
      '  <entry>',
      `    <title>${xml(post.title)}</title>`,
      `    <link href="${url}"/>`,
      `    <id>${url}</id>`,
      `    <updated>${day(post.date)}</updated>`,
      `    <summary>${xml(postExcerpt(post))}</summary>`,
      ...[...post.categories, ...post.tags].map((name) => `    <category term="${xml(name)}"/>`),
      '  </entry>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${xml(site.language)}">`,
    `  <title>${xml(type.id === POSTS_TYPE ? site.name : `${site.name}: ${type.name}`)}</title>`,
    `  <id>${xml(`${site.url}${listPath(type)}`)}</id>`,
    `  <link href="${xml(`${site.url}${listPath(type)}`)}"/>`,
    `  <link rel="self" href="${xml(`${site.url}${feedPath(type)}`)}"/>`,
    `  <updated>${day(posts[0]?.date ?? '1970-01-01')}</updated>`,
    `  <author><name>${xml(site.name)}</name></author>`,
    ...entries,
    '</feed>',
    '',
  ].join('\n');
}

/** The people who wrote these entries, each with theirs, in the order they first appear: only those with a page (a name). */
function authorsOf(posts: Post[]): { person: Byline; posts: Post[] }[] {
  const found = new Map<string, { person: Byline; posts: Post[] }>();
  for (const post of posts) {
    const slug = post.author?.slug;
    if (!post.author || !slug) continue;
    const one = found.get(slug) ?? { person: post.author, posts: [] };
    one.posts.push(post);
    found.set(slug, one);
  }
  return [...found.values()];
}

/** What marks a page behind a password, for the runtime: its content is the page's address in the main language. */
export const LOCK_META = 'uhlaka-locked';

/** What marks a page for visitors signed in or for members (ADR 0064 d4): its content says who sees it. */
export const MEMBERS_META = 'uhlaka-members';

/** Who sees a built file, when it is not for everyone. */
export const membersOf = (html: string): Audience | null => {
  const found = new RegExp(`<meta name="${MEMBERS_META}" content="([^"]*)">`).exec(html);
  return found ? audienceFromWord(found[1] as string) : null;
};

/** The page behind a password a built file is, or null. */
export const lockOf = (html: string): string | null => {
  const found = new RegExp(`<meta name="${LOCK_META}" content="([^"]*)">`).exec(html);
  return found ? (found[1] as string).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : null;
};

/**
 * Where a build puts what it draws, when it is kept rather than returned
 * (ADR 0099). Each file comes with what it was drawn from, as a hash: a file
 * whose inputs are the same as last time is not drawn again.
 */
export interface BuildOut {
  /** The inputs the file at `path` was last drawn from; undefined when it was not. */
  drawn(path: string): string | undefined;
  /**
   * A file drawn now, with its inputs and, for a page or an entry, what it is
   * in the editor. A page kept in two parts (ADR 0113) is given as its own
   * part, with `whole`: the page as visitors get it now, for search.
   */
  put(path: string, body: string | Uint8Array, inputs: string, target?: EditTarget, whole?: string): Promise<void>;
  /** The characters of every page drawn since the last whole build, for the fonts; the build adds those it draws. */
  chars: Set<number>;
  /** The fonts named in what was drawn since then, the same way (ADR 0085 d6). */
  fonts: Set<string>;
  /** The pictures and files the library holds: a page that shows another is not published (ADR 0029). */
  media: Set<string>;
  /** A type's published entries, read again only where they changed (ADR 0099 d8); without it, read whole from the store. */
  entries?: (type: ContentType) => Promise<Post[]>;
  /** Filled with every file of the site, drawn now or kept as it was. */
  paths?: Set<string>;
  /** When each entry was last published, by `type/slug`, filled as `entries` reads them. */
  times?: Record<string, string>;
  /** The entries published since the last build, by `type/slug`: drawn first, before the lists they move (ADR 0099 d9). */
  first?: Set<string>;
  /**
   * Called once those are drawn, and the pages with them: the server makes
   * them live, and goes on with the rest. With `frames`, what was drawn is
   * the frames alone, after a change only they show (ADR 0113 d4).
   */
  shown?: (frames?: boolean) => Promise<void>;
}

/** Where a page names a typeface: what the stylesheet's faces are chosen by (ADR 0085 d6). */
const FONT_NAMES = /font-family:([^;}]+)|--t-font-[a-z0-9-]+:([^;}]+)/g;

const json = (value: unknown): string => `${JSON.stringify(value, null, 1)}\n`;

/** Each entry's excerpt by what the entry is, across builds: a few MB for 100,000 entries. */
const EXCERPTS = new Map<string, string>();
const EXCERPTS_KEPT = 250_000;

/** Bumped when the drawing of every file changes in a way its inputs do not say: a site kept by its server is then drawn again whole. */
const BUILD_FORMAT = 2;

/** What the inputs of a file are written as: short, and the same for the same inputs. */
const hashed = (...parts: unknown[]): string => Bun.hash(JSON.stringify(parts)).toString(36);

/**
 * What of the site's settings is drawn only in the frame around each page
 * (ADR 0113 d4): a change to one of them draws the frames, not the pages. The
 * site's name and address are marks in each page, filled from the frame.
 */
const FRAME_ONLY = ['name', 'url', 'logo', 'logoDark', 'background', 'action', 'header', 'footer', 'footerSection', 'backToTop', 'footerLinks', 'menu', 'translations', 'popups', 'icon', 'notFound', 'searchSection', 'breadcrumbs', 'areas', 'services'] as const;

/** What a page's own part reads of the site's settings: everything the frame alone does not draw. */
function bodySite(site: Site): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...site, pictures: { widths: site.pictures?.widths }, shop: site.shop ? { ...site.shop, stock: {}, reviews: undefined, google: undefined } : undefined, layouts: (site.layouts ?? []).map((l) => [l.id, l.width]) };
  for (const key of FRAME_ONLY) delete rest[key];
  // Only whether the site has an address: what it is, is a mark (ADR 0113 d2).
  rest.addressed = !!site.url;
  return rest;
}

/** What a page's own part reads of the style (ADR 0113 d5): which values it has, its widths, and whether it follows the visitor's light or dark. Its values themselves are in the stylesheet. */
const siteStyleShape = (siteStyle: SiteStyle): unknown => [Object.entries(siteStyle.tokens).map(([group, values]) => [group, group === 'width' ? values : Object.keys(values as object)]), hasSchemeSwitch(siteStyle)];

/** Whether blocks link to a pop-up: such a page shows its link only where the pop-up is (ADR 0107 d4). */
const POPUP_LINKS = new WeakMap<object, boolean>();
const linksPopup = (blocks: Block[] | null | undefined): boolean => {
  if (!blocks) return false;
  let found = POPUP_LINKS.get(blocks);
  if (found === undefined) {
    found = JSON.stringify(blocks).includes('#popup-');
    POPUP_LINKS.set(blocks, found);
  }
  return found;
};

/** Where each pop-up is shown, for a page that links one. */
const popupPlaces = (site: Site): unknown => (site.popups ?? []).map((one) => [one.slug, one.popup]);

/** A short, stable stand-in for a list of hashes. */
const joined = (keys: string[]): string => Bun.hash(keys.join(' ')).toString(36);

/**
 * What is worked out of an entry once, as long as it is the same object: a
 * server keeps its entries from one build to the next (ADR 0099 d8), so an
 * entry that did not change costs nothing but looking these up.
 */
const POST_KEYS = new WeakMap<Post, string>();
const PICTURES = new WeakMap<Post, string[]>();
const READS = new WeakMap<Block[], Reads>();
/** An entry with its sections and its byline and comments, kept while they are the same. */
const DRESSED = new WeakMap<Post, { key: string; post: Post }>();

/** `today`: a list keeps entries by "today" (ADR 0109 d3, amended), so the page changes with the day. */
type Reads = { top: Map<string, number>; whole: Set<string>; dates: Set<string>; today?: boolean };
const NO_READS: Reads = { top: new Map(), whole: new Set(), dates: new Set() };

/** The frame a page is drawn in (ADR 0113 d1): its language, its layout, and whether its sections may list entries. */
type FrameOf = { language: string; layout: string | undefined; lists: boolean };

const MEDIA = new WeakMap<Post, string[]>();
/** The pictures and files an entry shows, worked out once for each entry. */
function mediaOf(post: Post): string[] {
  let found = MEDIA.get(post);
  if (!found) {
    found = postImageSources(post);
    MEDIA.set(post, found);
  }
  return found;
}

/** What a Community block reads: every list of a type that takes comments, named once the site is known. */
const CONVERSATION_LISTS = '*conversations';

/** What a list of blocks reads of the lists of entries, worked out once for each list of blocks. */
function readsIn(blocks: Block[]): Reads {
  let found = READS.get(blocks);
  if (!found) {
    found = { top: new Map(), whole: new Set(), dates: new Set() };
    listReads(blocks, found);
    READS.set(blocks, found);
  }
  return found;
}

/** The lists of entries a block, a type's page or a layout reads (ADR 0099 d3), and how much of each. */
function listReads(blocks: Block[], into: Reads): void {
  for (const block of blocks) {
    if (block.type === 'entries') {
      const source = String(block.content.source ?? '');
      // A list kept or ordered by a field reads every entry of its type: any of them may come first (ADR 0109 d3).
      if (block.content.related === true || (Array.isArray(block.content.where) && block.content.where.length) || block.content.order) into.whole.add(source);
      if (namesToday(block.content.where)) into.today = true;
      else into.top.set(source, Math.max(into.top.get(source) ?? 0, Number(block.content.count) || 0));
    } else if (block.type === 'archive') into.dates.add(String(block.content.source ?? ''));
    // The Community block lists every conversation (ADR 0120 d2): each type that takes comments, whole.
    else if (block.type === 'community') into.whole.add(CONVERSATION_LISTS);
    if (block.children) listReads(block.children, into);
  }
}

/**
 * The whole site as `path → contents`, without touching the disk. Of the
 * stored images, only those something published shows are included.
 *
 * Given `out`, nothing is returned: each file goes there as it is drawn, and
 * a file drawn before from the same inputs is not drawn again (ADR 0099).
 */
export async function buildSite(
  site: Site,
  siteStyle: SiteStyle,
  pages: Page[],
  media: MediaSource = () => null,
  /** Published entries: the posts alone, or every type's by the type's name. */
  entries: Post[] | Record<string, Post[]> = [],
  redirects: Redirect[] = [],
  /** Each type's own page (ADR 0015), by the type's name; a type without one uses the default page. */
  templates: Record<string, Block[] | null> = {},
  /** Published sections (ADR 0033): drawn where a page shows them, in the page's language. */
  sections: Page[] = [],
  /** The stored pictures' sizes and smaller copies (ADR 0005 d8): each picture is offered at the size that fits. */
  images: Record<string, MediaSize> = {},
  /** The approved comments (ADR 0040), by `type/entry`: shown under the entries of a type that takes them. */
  comments: Record<string, ShownComment[]> = {},
  /** The pages behind a password (ADR 0043): each address, with the page it belongs to. */
  locked: Record<string, string> = {},
  /** Who wrote each entry, by `type/entry` (ADR 0055 d3): shown under the title of a dated one. */
  bylines: Record<string, Byline> = {},
  /** When each page (by its main address) and each entry (by `type/entry`) was last published: the sitemap's dates (ADR 0058 d3). */
  times: PublishedTimes = {},
  /** Who sees each page, entry and type that is not for everyone (ADR 0064 d4). */
  audiences: Audiences = NO_AUDIENCES,
  /** Filled with what each page and entry address is in the editor, for the admin bar of a served site (ADR 0075). */
  targets?: Map<string, EditTarget>,
  /** The bytes of a file of the site's own fonts (ADR 0085 d6). */
  fontFile: (name: string) => Promise<Uint8Array | null> = async () => null,
  /** Where each file goes as it is drawn, when the site is kept rather than returned (ADR 0099). */
  out?: BuildOut,
  /** What else every file is drawn from: the program itself, for a build that is kept. */
  stamp = '',
  /** Each entry's conversation (ADR 0120), by `type/entry`: who started it, a question, its answer, closed, pinned. */
  talk: Record<string, Conversation> = {},
  /** The site closed to visitors (ADR 0139), with the closed page's published blocks: the page visitors get, built in each language. */
  closed: { closed: Closed; blocks: Block[] | null } | null = null,
  /** The library's documents and categories (ADR 0169 d9): what a Documents block that shows a category lists. */
  library: DocumentLibrary | null = null,
): Promise<Map<string, string | Uint8Array>> {
  const files = new Map<string, string | Uint8Array>();
  /** Every file of the site, drawn now or kept as it was. */
  const all = out?.paths ?? new Set<string>();
  /** The characters of what is drawn now, for the fonts the stylesheet names (ADR 0085 d6). */
  const chars = out?.chars ?? new Set<number>();
  const fonts = out?.fonts ?? new Set<string>();
  /**
   * One file of the site: drawn, unless it is kept and its inputs are the
   * same as when it was last drawn. The inputs are only worked out for a
   * build that keeps the site: an export draws everything anyway.
   */
  const emit = async (path: string, inputs: () => string, draw: () => string | Uint8Array | Promise<string | Uint8Array>, target?: EditTarget): Promise<void> => {
    all.add(path);
    if (!out) {
      files.set(path, await draw());
      return;
    }
    const now = inputs();
    if (out.drawn(path) === now) return;
    const body = await draw();
    if (typeof body === 'string' && (path.endsWith('.html') || path.endsWith('.json'))) {
      charsOf([body], chars);
      for (const found of body.matchAll(FONT_NAMES)) fonts.add(found[0]);
    }
    await out.put(path, body, now, target);
  };
  /** Each address for visitors signed in or for members, with who sees it. */
  const members = new Map<string, Audience>();
  /** Who sees an entry: its type's audience first, then its own. */
  const audienceOf = (typeId: string, post: Post): Audience | undefined => audiences.types[typeId] ?? audiences.entries[`${typeId}/${post.of ?? post.slug}`];
  site = { ...withScheme(site, siteStyle), pictures: { sizes: images, widths: siteStyle.tokens.width } };
  // Each Documents block that shows a category holds its documents from here on (ADR 0169 d9): what a page is drawn from
  // changes with its list, so only the pages that show one are drawn again when a document changes (ADR 0099).
  if (library) {
    pages = pages.map((p) => fillPageDocuments(p, library));
    sections = sections.map((one) => fillPageDocuments(one, library));
    templates = Object.fromEntries(Object.entries(templates).map(([key, blocks]) => [key, blocks && fillDocuments(blocks, library)]));
    const fill = (list: Post[]): Post[] => list.map((post) => fillPageDocuments(post, library));
    entries = Array.isArray(entries) ? fill(entries) : Object.fromEntries(Object.entries(entries).map(([id, list]) => [id, fill(list)]));
    if (closed?.blocks) closed = { ...closed, blocks: fillDocuments(closed.blocks, library) };
  }
  // Each section block holds its section's blocks from here on, so the pages, their pictures and their links include them.
  pages = pages.map((p) => ({ ...p, blocks: fillSections(p.blocks, sections, languageOf(site, p.slug)) }));
  const published = Array.isArray(entries) ? { [POSTS_TYPE]: entries } : entries;
  /** Where each entry is in each other language, for the links between entries there (ADR 0054). */
  const slugs = Object.fromEntries(site.languages.map((language) => [language, slugsIn(language, published)]));
  /** An entry as it is drawn: its sections filled, its byline and its comments; the same object while they are the same. */
  const dressed = (id: string, post: Post, language: string): Post => {
    const author = bylines[`${id}/${post.of ?? post.slug}`];
    const said = typeById(site, id)?.comments ? (comments[commentKey(id, post.of ?? post.slug, language === site.language ? '' : language)] ?? []) : null;
    const conversation = said ? talk[`${id}/${post.of ?? post.slug}`] : undefined;
    const blocks = fillSections(post.blocks, sections, language);
    if (!author && !said && blocks === post.blocks) return post;
    // Sections are in what every file is drawn from (the frame): a change to one draws everything again.
    const key = blocks === post.blocks ? JSON.stringify([author ?? null, said, conversation ?? null]) : '';
    const kept = DRESSED.get(post);
    if (key && kept?.key === key) return kept.post;
    const made = { ...post, blocks, ...(author ? { author } : {}), ...(said ? { comments: said } : {}), ...(conversation ? { conversation } : {}) };
    if (key) DRESSED.set(post, { key, post: made });
    return made;
  };
  /**
   * Each language with its entries (ADR 0054): the main language's as they
   * are, another's only those translated into it, in its type's words. A type
   * with nothing published in a language has no list there, and so no place
   * in its menu.
   */
  const languages = [site.language, ...site.languages].map((language) => {
    const types = contentTypes(site)
      .map((type) => {
        const local = typeIn(site, type, language);
        const own = entriesIn(site, type, published[type.id] ?? [], language, slugs[language] ?? {}).map((post) => dressed(type.id, post, language));
        return { type: local, main: type, posts: listed(local, own) };
      })
      .filter((t) => t.posts.length > 0);
    const lists = types.map(({ type }): MenuList => ({ id: type.id, title: type.name, href: listPath(type) }));
    // What a block that lists entries shows: only what is published, in the page's language.
    const listable = Object.fromEntries(types.map(({ type, posts: own }) => [type.id, { type, entries: own }]));
    return { language, types, lists, listable };
  });
  const main = languages[0] as (typeof languages)[number];
  const inLanguage = (language: string) => languages.find((l) => l.language === language) ?? main;
  const posts = languages.flatMap((l) => l.types.flatMap((t) => t.posts));
  const menu = menuOf(site, pagesIn(site, site.language, pages), main.lists);
  /** Every address a visitor can open, for the sitemap. */
  const paths: string[] = [];
  /** Addresses that are there but kept out of the sitemap: a period's list, which only repeats (ADR 0056 d4). */
  const unlisted = new Set<string>();
  /** What the sitemap says of an address besides where it is: when it last changed, and its pictures (ADR 0058 d3). */
  const about = new Map<string, { at?: string | undefined; images: string[] }>();

  // What every file is drawn from (ADR 0099 d3): the program, the site's settings, style, sections and menus.
  // A picture's sizes are each page's own; only those the frame shows are here.
  const areas = new Map<string, Record<string, Block[]>>();
  /** What a layout shows around pages in a language (ADR 0035): its sections, filled. */
  const areasIn = (language: string): Record<string, Block[]> => {
    let found = areas.get(language);
    if (!found) {
      found = withAreas(site, sections, language).areas ?? {};
      areas.set(language, found);
    }
    return found;
  };
  const frameImages = [site.logo?.src, site.logoDark?.src, site.background?.src, site.shareImage?.src, site.icon?.src, ...sections.flatMap((one) => imageSources(one.blocks))];
  const sizesOf = (srcs: (string | undefined)[]): unknown[] => srcs.map((src) => (src ? images[mediaNameOf(src) ?? ''] : undefined) ?? null);
  const frame = out
    ? hashed(
        BUILD_FORMAT,
        stamp,
        { ...site, pictures: { widths: site.pictures?.widths }, shop: site.shop ? { ...site.shop, stock: {}, reviews: undefined, google: undefined } : undefined },
        siteStyle,
        languages.map((l) => [l.language, l.lists]),
        menu,
        sizesOf(frameImages),
        languages.map((l) => areasIn(l.language)),
      )
    : '';
  /**
   * What every page's own part is drawn from (ADR 0113 d4, d5): the program,
   * the settings the frame alone does not draw, and the shape of the style. A
   * site kept by its server keeps each page apart from its frame; an export
   * draws whole pages.
   */
  const bodyKey = out ? hashed(BUILD_FORMAT, stamp, bodySite(site), siteStyleShape(siteStyle)) : '';
  /** The site as a page's own part is drawn with: its name and address are marks, filled from the frame when the page is served. */
  const marked = (one: Site): Site => (out ? { ...one, name: NAME_MARK, url: one.url ? ADDRESS_MARK : '' } : one);
  /** What one list of entries is, at three depths: each entry, its first entries, its dates. */
  const listKeys = new Map<string, { keys: string[]; whole: string; dates: string; posts: Post[]; at: Map<string, number>; tops: Map<number, string> }>();
  const postKey = (post: Post): string => {
    let key = POST_KEYS.get(post);
    if (key === undefined) {
      key = hashed(post);
      POST_KEYS.set(post, key);
    }
    // A sale planned for some days (ADR 0151 d1): the day it starts or ends draws the entry and its lists again.
    // Worked out at each build, never kept with the post, which may outlive the day.
    const sale = saleState(post.product);
    return sale ? `${key}:${sale}` : key;
  };
  const listKey = (language: string, id: string) => {
    const at = `${language}\n${id}`;
    let found = listKeys.get(at);
    if (!found) {
      const list = (inLanguage(language).listable[id]?.entries ?? []) as Post[];
      const keys = list.map(postKey);
      found = { keys, whole: joined(keys), dates: joined(list.map((p) => p.date)), posts: list, at: new Map(list.map((p, i) => [p.slug, i])), tops: new Map() };
      listKeys.set(at, found);
    }
    return found;
  };
  /** An entry's excerpt: kept from one build to the next by what the entry is, since every list of data names it (ADR 0099 d6). */
  const excerptOf = (post: Post): string => {
    if (!out) return postExcerpt(post);
    const key = postKey(post);
    let found = EXCERPTS.get(key);
    if (found === undefined) {
      found = postExcerpt(post);
      if (EXCERPTS.size >= EXCERPTS_KEPT) EXCERPTS.clear();
      EXCERPTS.set(key, found);
    }
    return found;
  };
  /** The types linked to or from a type, and itself when it links (ADR 0052): an entry shows what they hold. */
  const linked = new Map<string, string[]>();
  const related = (type: ContentType): string[] => {
    const known = linked.get(type.id);
    if (known) return known;
    const all = contentTypes(site);
    const own = linkFields(type).map((field) => field.to ?? '');
    const inward = all.filter((other) => linkFields(other, type.id).length > 0).map((other) => other.id);
    const found = [...new Set([...own, ...inward, ...(own.length ? [type.id] : [])])];
    linked.set(type.id, found);
    return found;
  };
  /** What a page reads of the lists of entries, as a key: a new post changes a page that lists the latest three, not one that lists none. */
  /** What a layout's sections read in a language, once. */
  const areaReads = new Map<string, Reads>();
  // A page's own part does not hold the layout's sections: their frame reads those lists (ADR 0113 d4).
  const readsOf = (language: string, lists: Block[][], entry?: { type: ContentType; post: Post }, area = false): unknown[] => {
    if (!out) return [];
    let around = area ? areaReads.get(language) : NO_READS;
    if (!around) {
      around = readsIn(Object.values(areasIn(language)).flat());
      areaReads.set(language, around);
    }
    const reads: Reads = { top: new Map(around.top), whole: new Set(around.whole), dates: new Set(around.dates), today: around.today };
    for (const blocks of lists) {
      const own = readsIn(blocks);
      if (own.today) reads.today = true;
      for (const [id, count] of own.top) reads.top.set(id, Math.max(reads.top.get(id) ?? 0, count));
      for (const id of own.whole) reads.whole.add(id);
      for (const id of own.dates) reads.dates.add(id);
    }
    const said: unknown[] = [];
    if (entry) {
      for (const id of related(entry.type)) reads.whole.add(id);
      // The type's entries beside it, in sections (ADR 0097 d3): every title, category and place.
      if (entry.type.entry?.nav) reads.whole.add(entry.type.id);
      if (entry.type.entry?.nextPrev) {
        // Found by its place, not by looking through the list for each entry.
        const list = listKey(language, entry.type.id);
        const at = list.at.get(entry.post.slug);
        const previous = at === undefined ? null : (list.posts[at - 1] ?? null);
        const next = at === undefined ? null : (list.posts[at + 1] ?? null);
        said.push(['around', previous && [previous.slug, previous.title], next && [next.slug, next.title]]);
      }
    }
    if (reads.whole.delete(CONVERSATION_LISTS)) for (const type of contentTypes(site)) if (type.comments) reads.whole.add(type.id);
    for (const id of reads.whole) said.push(['whole', id, listKey(language, id).whole]);
    for (const [id, count] of reads.top) {
      if (reads.whole.has(id)) continue;
      const list = listKey(language, id);
      let top = list.tops.get(count);
      if (top === undefined) {
        top = joined(list.keys.slice(0, count));
        list.tops.set(count, top);
      }
      said.push(['top', id, top]);
    }
    for (const id of reads.dates) if (!reads.whole.has(id)) said.push(['dates', id, listKey(language, id).dates]);
    // Kept by "today": the same entries are another list tomorrow.
    if (reads.today) said.push(['today', listToday()]);
    return said;
  };

  /**
   * The frames of this build (ADR 0113 d1): one for each layout and language,
   * drawn at most once, when a page first needs it, and kept as a file
   * visitors cannot ask for. A list of entries is drawn in a frame without
   * the lists, as it always was.
   */
  const frames = new Map<string, Promise<{ path: string; frame: Frame }>>();
  const frameSettings = new Map<string, { inFrame: Site; frameMenu: MenuItem[]; around: Alternate[] }>();
  const frameSetting = (language: string) => {
    let found = frameSettings.get(language);
    if (!found) {
      const local = language === site.language ? site : siteIn(site, language, pages);
      found = {
        inFrame: withAreas(local, sections, language),
        frameMenu: language === site.language ? menu : menuOf(local, pagesIn(site, language, pages), inLanguage(language).lists),
        around: alternates(site, null, pages, language),
      };
      frameSettings.set(language, found);
    }
    return found;
  };
  const frameFor = ({ language, layout, lists }: FrameOf): Promise<{ path: string; frame: Frame }> => {
    const id = layoutOf(site.layouts, layout).id;
    const path = framePath(language, id, lists);
    let found = frames.get(path);
    if (!found) {
      found = (async () => {
        let made: Frame | null = null;
        const draw = (): Frame => {
          if (made) return made;
          const { inFrame, frameMenu, around } = frameSetting(language);
          SPLIT.now = { mode: 'frame' };
          try {
            const whole = renderFrame(inFrame, siteStyle, frameMenu, lists ? inLanguage(language).listable : {}, id, around);
            made = frameFrom(whole, SPLIT.now.head as NonNullable<typeof SPLIT.now.head>, id, inFrame.popups ?? [], site.breadcrumbs !== false, site.name, site.url);
          } finally {
            SPLIT.now = null;
          }
          return made;
        };
        // The pop-ups are the sections of the language, drawn in the frame (ADR 0107 d4).
        await emit(path, () => hashed(frame, 'frame', language, id, lists, frameSetting(language).inFrame.popups ?? [], lists ? readsOf(language, [], undefined, true) : null), () => `${JSON.stringify(draw())}\n`);
        // A page drawn now is joined with it for search and its data, whether or not the frame itself changed.
        return {
          path,
          get frame() {
            return draw();
          },
        };
      })();
      frames.set(path, found);
    }
    return found;
  };

  /** The addresses drawn first, while they are (ADR 0099 d9); then those that were. */
  let early: Set<string> | null = null;
  const drawnFirst = new Set<string>();
  /** A page with an address: drawn, marked for the runtime when it is behind a password or for members, and noted for the sitemap. */
  const page = async (
    path: string,
    inputs: () => string,
    draw: () => string,
    options: { hidden?: boolean; at?: string | undefined; images?: string[]; target?: EditTarget; audience?: Audience; data?: (html: string) => string | null; frame?: FrameOf } = {},
  ): Promise<void> => {
    const slug = locked[path];
    const audience = options.audience;
    // Its frame is one of the site's files whether or not the page is drawn now (ADR 0113 d1).
    const framed = out && options.frame ? await frameFor(options.frame) : null;
    // Drawn first, before the lists (ADR 0099 d9): only drawn then; what the sitemap says of it is noted in its place, later.
    if (early) early.add(path);
    if (!early && audience) members.set(path, audience);
    // A page hidden from search engines is not in the sitemap (ADR 0050 d3); nor is one behind a password or for members.
    if (!early) {
      if (!audience) {
        if (options.hidden) unlisted.add(path);
        else if (slug === undefined) paths.push(path);
      }
      about.set(path, { at: options.at, images: options.images ?? [] });
      if (drawnFirst.has(path)) return;
    }
    /** The page as visitors are given it: a page behind a password or for members says so to the runtime, and search engines are asked to keep none of it. */
    const marked = (html: string): string => {
      let shown = html;
      if (slug !== undefined) shown = shown.replace('<head>', `<head>\n<meta name="robots" content="noindex">\n<meta name="${LOCK_META}" content="${xml(slug)}">`);
      if (audience) shown = shown.replace('<head>', `<head>\n${shown.includes('<meta name="robots" content="noindex">') ? '' : '<meta name="robots" content="noindex">\n'}<meta name="${MEMBERS_META}" content="${xml(audienceWord(audience))}">`);
      return shown;
    };
    const key = () => hashed(frame, inputs(), slug ?? null, audience ?? null);
    // What a page and an entry are as data, beside them (ADR 0057 d3): never one behind a password or for members.
    const data = site.data !== false && slug === undefined && !audience ? options.data : undefined;
    if (out && framed) {
      // Kept in two parts (ADR 0113): its own part is drawn only when what it is drawn from changed, or the site's name or address it shows.
      const own = hashed(bodyKey, inputs(), slug ?? null, audience ?? null);
      const file = fileOf(path);
      const dataPath = jsonOf(path);
      const was = out.drawn(file);
      const valuesOf = (marks: string): string => (marks ? hashed(marks.includes('n') ? site.name : null, marks.includes('u') ? site.url : null) : '');
      if (was?.startsWith(`${own}|`)) {
        const marks = was.slice(own.length + 1).split('|')[0] as string;
        if (was === `${own}|${marks}|${valuesOf(marks)}` && (!data || out.drawn(dataPath) === was)) {
          all.add(file);
          if (data) all.add(dataPath);
          return;
        }
      }
      SPLIT.now = { mode: 'page' };
      let part: PagePart;
      try {
        part = partFrom(draw(), SPLIT.now, framed.path);
      } finally {
        SPLIT.now = null;
      }
      // A page behind a password or for members says so first in its head, as `marked` does to a whole page.
      const robots = '<meta name="robots" content="noindex">';
      const pre: string[] = [];
      if (audience) pre.push(...(slug !== undefined || part.p0.includes(robots) ? [] : [robots]), `<meta name="${MEMBERS_META}" content="${xml(audienceWord(audience))}">`);
      if (slug !== undefined) pre.push(robots, `<meta name="${LOCK_META}" content="${xml(slug)}">`);
      part.pre = pre;
      part.marks = allMarks(part);
      const marks = marksIn(part);
      const inputsNow = `${own}|${marks}|${valuesOf(marks)}`;
      const whole = joinedPage(framed.frame, part);
      all.add(file);
      charsOf([whole], chars);
      for (const found of whole.matchAll(FONT_NAMES)) fonts.add(found[0]);
      await out.put(file, encodePart(part), inputsNow, options.target, whole);
      if (data) {
        const body = data(whole);
        all.add(dataPath);
        if (body !== null) await out.put(dataPath, body, inputsNow);
      }
      return;
    }
    if (!data) {
      await emit(fileOf(path), key, () => marked(draw()), options.target);
      return;
    }
    // The page and its data are drawn together, from the same inputs: the data carries the page's own part.
    const dataPath = jsonOf(path);
    let html: string | null = null;
    const drawn = (): string => (html ??= marked(draw()));
    if (out) {
      const now = key();
      if (out.drawn(fileOf(path)) === now && out.drawn(dataPath) === now) {
        all.add(fileOf(path));
        all.add(dataPath);
        return;
      }
      await emit(fileOf(path), () => now, drawn, options.target);
      const body = data(drawn());
      if (body !== null) await emit(dataPath, () => now, () => body);
      return;
    }
    await emit(fileOf(path), key, drawn, options.target);
    const body = data(drawn());
    if (body !== null) await emit(dataPath, key, () => body);
  };

  /**
   * A change only the frames show (the menu, the header, the footer, the
   * site's name) is live once the frames are drawn (ADR 0113 d4): every frame
   * is drawn first and, with the site's pages (a new page is in the menu),
   * made live at once, while the build goes on to see that no other page's
   * own part changed with it. Not with an entry just published: that is
   * drawn first in its own way (ADR 0099 d9).
   */
  let framesFirst = false;
  if (out) {
    const sameBodies = out.drawn('.frames/body') === bodyKey;
    for (const language of [site.language, ...site.languages]) {
      for (const layout of site.layouts ?? READY_LAYOUTS) for (const lists of [true, false]) await frameFor({ language, layout: layout.id, lists });
    }
    await emit('.frames/body', () => bodyKey, () => `${bodyKey}\n`);
    framesFirst = sameBodies && !out.first?.size && out.drawn('404.html') !== hashed(frame, '404', site.language, sections);
  }
  // The switch's script, only while the style follows the visitor (ADR 0074 d4).
  if (site.schemeSwitch) await emit(SCHEME_SCRIPT_PATH.slice(1), () => hashed(SCHEME_SCRIPT), () => SCHEME_SCRIPT);
  // The site's small script, for the pages that link it (ADR 0107 d2).
  await emit(SITE_SCRIPT_PATH.slice(1), () => hashed(SITE_SCRIPT), () => SITE_SCRIPT);
  // Statistics, adverts and a chat, only while the owner has one on (ADR 0156).
  if (site.services) await emit(MEASURE_SCRIPT_PATH.slice(1), () => hashed(MEASURE_SCRIPT), () => MEASURE_SCRIPT);
  // What each page and entry is as data, written beside it (ADR 0057 d3), and the site's list of them.
  const pageData: { path: string; language: string; title: string; data: string }[] = [];
  const listData: { type: string; name: string; path: string; language: string; data: string }[] = [];
  for (const p of pages) {
    const setting = pageSetting(site, p.slug, pages, main.lists, (language) => inLanguage(language).lists);
    const of = (p as Partial<PlacedPage>).of ?? p.slug;
    const path = pagePath(p.slug);
    const language = setting.site.language;
    if (!(path in locked) && !audiences.pages[of]) pageData.push({ path, language, title: p.title, data: `/${jsonOf(path)}` });
    const target: EditTarget = { kind: 'page', slug: p.slug, main: of };
    targets?.set(path, target);
    await page(
      path,
      // Kept apart from its frame (ADR 0113), a page reads the menu only there; the pop-ups only when it links one; the logo only for the home page's data.
      () =>
        hashed('page', p, out ? null : setting.menu, setting.alternates, language, sizesOf(imageSources(p.blocks)), readsOf(language, [p.blocks]), linksPopup(p.blocks) ? popupPlaces(site) : null, p.slug === '' ? (site.logo ?? null) : null),
      () => renderPage(withAreas(marked(setting.site), sections, language), siteStyle, p, setting.menu, inLanguage(language).listable, setting.alternates),
      {
        frame: { language, layout: p.layout, lists: true },
        hidden: p.noindex,
        at: times.pages?.[of],
        images: imageSources(p.blocks),
        target,
        audience: audiences.pages[of],
        data: (html) => json({ format: DATA_FORMAT, kind: 'page', path, language, title: p.title, description: p.description, blocks: blocksForEveryone(withoutRightAnswers(p.blocks)), html: dropWho(mainOf(html)) }),
      },
    );
  }
  if (framesFirst) await out?.shown?.(true);
  // What a layout shows around the main language's entries and lists (ADR 0035).
  const framed = withAreas(site, sections, site.language);

  /** What every entry and list of a type in a language is drawn in: worked out once. */
  const languageSettings = new Map<string, ReturnType<typeof languageSettingOf>>();
  const languageSettingOf = (language: string) => {
    const local = language === site.language ? site : siteIn(site, language, pages);
    return {
      local,
      inFrame: language === site.language ? framed : withAreas(local, sections, language),
      localMenu: language === site.language ? menu : menuOf(local, pagesIn(site, language, pages), inLanguage(language).lists),
      here: alternates(site, null, pages, language),
    };
  };
  const languageSetting = (language: string) => {
    let found = languageSettings.get(language);
    if (!found) {
      found = languageSettingOf(language);
      languageSettings.set(language, found);
    }
    return found;
  };
  const settings = new Map<string, ReturnType<typeof settingOf>>();
  const settingOf = (language: string, typeId: string) => {
    const { types } = inLanguage(language);
    const found = types.find((t) => t.type.id === typeId) as (typeof types)[number];
    const { type, main: original } = found;
    const own = templates[`${type.id}:${language}`] ?? templates[type.id];
    const template = own ? fillSections(own, sections, language) : null;
    return {
      ...languageSetting(language),
      type,
      original,
      list: found.posts,
      template,
      // The type and its page, once: every entry and list of it is drawn from them.
      // What an entry's page holds besides the entry (ADR 0113 d4): the section shown after it, the pop-ups its type's page links, the logo in an event's or product's data.
      kind: out ? hashed(type, template, type.entry?.section ? (areasIn(language)[type.entry.section] ?? null) : null, linksPopup(template) ? popupPlaces(site) : null, type.schema ? (site.logo ?? null) : null) : '',
      byMain: new Map((published[type.id] ?? []).map((p) => [p.slug, p])),
      stock: site.shop && original.sells ? site.shop.stock : null,
      // What buyers said of each product (ADR 0126 d1): in its own page's inputs, as its stock is, never in every page's.
      reviews: site.shop && original.sells && original.reviews ? (site.shop.reviews ?? {}) : null,
    };
  };
  /** A category's page (ADR 0152 d4), its sections filled, once for each language. */
  const categoryPages = new Map<string, Block[]>();
  const categoryPage = (language: string, key: string): Block[] => {
    const at = `${language}\n${key}`;
    let found = categoryPages.get(at);
    if (!found) {
      found = fillSections((templates[`${key}:${language}`] ?? templates[key]) as Block[], sections, language);
      categoryPages.set(at, found);
    }
    return found;
  };
  const setting = (language: string, typeId: string) => {
    const at = `${language}\n${typeId}`;
    let found = settings.get(at);
    if (!found) {
      found = settingOf(language, typeId);
      settings.set(at, found);
    }
    return found;
  };
  /** One entry's page, and its data beside it. */
  const drawEntry = async (language: string, typeId: string, post: Post): Promise<void> => {
    const { listable } = inLanguage(language);
    const { inFrame, localMenu, here, type, original, template: typePage, kind, byMain, stock, reviews } = setting(language, typeId);
    const from = byMain.get(post.of ?? post.slug) as Post;
    // Drawn in the page of its first category that has one (ADR 0152 d4), else its type's.
    const ownCategory = original.categories ? from.categories.map((c) => slugify(c)).find((c) => templates[`${original.id}@${c}`]) : undefined;
    const template = ownCategory ? categoryPage(language, `${original.id}@${ownCategory}`) : typePage;
    const path = entryPath(type, post.slug);
    const shown = site.languages.length ? entryAlternates(site, original, from, here, language) : [];
    const audience = audienceOf(original.id, from);
    // Behind a password (ADR 0152 d2): marked by the key the runtime opens it with, in every language.
    if (from.locked) locked[path] = entryLockKey(original.id, from.slug);
    const sold = stock ? Object.keys(stock).filter((key) => key === stockKey(original.id, from.slug) || key.startsWith(`${stockKey(original.id, from.slug)}#`)).map((key) => [key, (stock[key] ?? 0) > 0]) : null;
    // An entry in another language is opened in the editor at `ro/<address>` (ADR 0054).
    const target: EditTarget = { kind: original.id, slug: language === site.language ? post.slug : `${prefixOf(language)}/${post.slug}`, main: from.slug, singular: original.singular };
    targets?.set(path, target);
    let pictures = PICTURES.get(post);
    if (!pictures) {
      pictures = [...(post.cover ? [post.cover.src] : []), ...imageSources(post.blocks)];
      PICTURES.set(post, pictures);
    }
    await page(
      path,
      () =>
        hashed('entry', kind, ownCategory ? template : null, language, postKey(post), shown, sold, reviews ? (reviews[`${original.id}/${from.slug}`] ?? null) : null, sizesOf(pictures), readsOf(language, template ? [post.blocks, template] : [post.blocks], { type: original, post }), linksPopup(post.blocks) ? popupPlaces(site) : null),
      () => renderPost(marked(inFrame), siteStyle, post, localMenu, type, listable, template, shown),
      {
        frame: { language, layout: type.layout, lists: true },
        hidden: post.noindex,
        at: times.entries?.[`${type.id}/${post.of ?? post.slug}`],
        images: pictures,
        target,
        // An extension is asked about the entry, by its type and its address in the main language (ADR 0089 d7).
        audience: audience?.who === 'extension' ? { ...audience, entry: `${original.id}/${from.slug}` } : audience,
        data: (html) => json({ format: DATA_FORMAT, kind: 'entry', ...entryData(post, type, path, language, mainOf(html)) }),
      },
    );
  };

  // What was just published is drawn first, in every language, and made live before the lists it moves (ADR 0099 d9).
  // Only while what every file is drawn in is the same: a new frame is drawn everywhere at once, not half before the rest.
  if (out?.first?.size && out.shown && out.drawn('404.html') === hashed(frame, '404', site.language, sections)) {
    early = new Set();
    for (const { language, types } of languages) {
      for (const { type, posts: list } of types) {
        for (const post of list) if (out.first.has(`${type.id}/${post.of ?? post.slug}`)) await drawEntry(language, type.id, post);
      }
    }
    for (const path of early) drawnFirst.add(path);
    early = null;
    await out.shown();
  }

  for (const { language, types } of languages) {
    const { local, inFrame, localMenu, here } = languageSetting(language);
    const has = (id: string) => (other: string) => !!languages.find((l) => l.language === other)?.types.some((t) => t.type.id === id);
    for (const { type, main: original, posts: list } of types) {
      const { kind, byMain } = setting(language, type.id);
      for (const post of list) await drawEntry(language, type.id, post);
      // What only members see is in no list of data and in no feed; a list still names it, and its page asks who opens it.
      // Nor what is behind a password (ADR 0152 d2).
      const open = list.filter((post) => !audienceOf(original.id, byMain.get(post.of ?? post.slug) as Post) && !post.locked);
      const whole = audiences.types[original.id];
      if (!whole && site.data !== false) {
        const at = listPath(type);
        listData.push({ type: type.id, name: type.name, path: at, language, data: `/${jsonOf(at)}` });
        await emit(
          jsonOf(at),
          () => hashed('list-data', kind, language, joined(open.map(postKey))),
          () => json({ format: DATA_FORMAT, kind: 'list', path: at, language, type: { id: type.id, name: type.name }, entries: open.map((post) => ({ ...entryData(post, type, entryPath(type, post.slug), language, undefined, excerptOf(post)), data: `/${jsonOf(entryPath(type, post.slug))}` })) }),
        );
      }
      const listed = site.languages.length ? listAlternates(site, original, has(type.id), here, language) : [];
      // Only the entries its template keeps (ADR 0109 d3) are on its list, its categories and its tags; each keeps its own page and its place in the feed.
      const kept = type.list?.where?.length ? queryEntries(type, list, type.list.where) : list;
      type List = { heading: string; path: (n: number) => string; posts: Post[]; alternates: typeof here; person?: Byline; noindex?: boolean };
      const pagesOf: List[] = [
        { heading: type.name, path: (n: number) => listPath(type, n), posts: kept, alternates: listed },
        ...categoriesOf(kept).map((c) => ({ heading: c.name, path: (n: number) => typeCategoryPath(type, c.name, n), posts: c.posts, alternates: here })),
        ...categoriesOf(kept, 'tags').map((c) => ({ heading: `#${c.name}`, path: (n: number) => typeTagPath(type, c.name, n), posts: c.posts, alternates: here })),
        // A dated type's entries by who wrote them, and by year, month and day (ADR 0056); a period's list only repeats, so search engines keep none.
        ...(type.dated
          ? [
              ...authorsOf(list).map(({ person, posts: own }) => ({ heading: person.name, path: (n: number) => typeAuthorPath(type, person.slug as string, n), posts: own, alternates: here, person })),
              ...([4, 7, 10] as const).flatMap((length) =>
                periodsOf(list, length).map(({ period, posts: own }) => ({ heading: periodName(period, language), path: (n: number) => datePath(type, period, n), posts: own, alternates: here, noindex: true })),
              ),
            ]
          : []),
      ];
      // A list in sections reads as a table of contents: all on one page (ADR 0097 d2).
      const perPage = type.list?.look === 'sections' ? Number.MAX_SAFE_INTEGER : undefined;
      for (const one of pagesOf) {
        const cut = paginate(one.posts, perPage);
        const numbers = cut.map((_, j) => one.path(j + 1));
        for (const [i, some] of cut.entries()) {
          const path = numbers[i] as string;
          const shown = { heading: one.heading, path, posts: some, newer: i > 0 ? (numbers[i - 1] as string) : '', older: i < cut.length - 1 ? (numbers[i + 1] as string) : '', numbers, at: i + 1 };
          const alternatesHere = i === 0 ? one.alternates : here;
          await page(
            path,
            () => hashed('list', kind, language, shown.heading, shown.newer, shown.older, cut.length, some.map(postKey), sizesOf(some.map((post) => post.cover?.src)), alternatesHere, one.person ?? null, one.noindex ?? false),
            () => renderBlogList(marked(inFrame), shown, localMenu, type, alternatesHere, { person: one.person ?? null, noindex: one.noindex }),
            // A whole type for members is so in each of its lists (ADR 0064 d4).
            { hidden: one.noindex, audience: whole, frame: { language, layout: type.layout, lists: false } },
          );
        }
      }
      // A feed names every entry by its full address, so it needs the site's own.
      if (site.url && type.feed && !whole) {
        const newest = open.slice(0, FEED_ENTRIES);
        await emit(feedPath(type).slice(1), () => hashed('feed', local.url, local.name, local.language, kind, newest.map(postKey)), () => feed(local, type, open));
      }
    }
    // Each person's page across every dated type of this language (ADR 0056 d3), newest first.
    const dated = types.filter((t) => t.type.dated).flatMap(({ type, posts: own }) => own.map((post) => ({ type, post })));
    const prefix = language === site.language ? '' : `/${prefixOf(language)}`;
    for (const { person, posts: own } of authorsOf(dated.map((one) => one.post))) {
      const mine = dated.filter((one) => own.includes(one.post)).sort((a, b) => (a.post.date === b.post.date ? a.post.slug.localeCompare(b.post.slug) : a.post.date < b.post.date ? 1 : -1));
      const cut = paginate(mine);
      const at = (n: number): string => authorPath(prefix, person.slug as string, n);
      const trail = [
        { name: wordsFor(language).home, href: `${prefix}/` },
        { name: person.name, href: at(1) },
      ];
      const numbers = cut.map((_, j) => at(j + 1));
      for (const [i, some] of cut.entries()) {
        const path = numbers[i] as string;
        const shown = { heading: person.name, path, posts: some.map((one) => one.post), newer: i > 0 ? (numbers[i - 1] as string) : '', older: i < cut.length - 1 ? (numbers[i + 1] as string) : '', numbers, at: i + 1 };
        await page(
          path,
          () => hashed('person', language, person, cut.length, some.map((one) => [one.type.id, postKey(one.post)]), sizesOf(some.map((one) => one.post.cover?.src)), here),
          () => renderBlogList(marked(inFrame), shown, localMenu, some[0]?.type, here, { person, kinds: some.map((one) => one.type), trail, current: '' }),
          { frame: { language, layout: some[0]?.type.layout, lists: false } },
        );
      }
    }
  }

  const shown: [string, string][] = [
    ...pages.flatMap((p) => [...mediaSources(p.blocks), ...(p.shareImage ? [p.shareImage.src] : [])].map((src): [string, string] => [`the page "${p.title}"`, src])),
    ...posts.flatMap((p) => mediaOf(p).map((src): [string, string] => [`the entry "${p.title}"`, src])),
    ...main.types.flatMap(({ type }) => mediaSources(fillSections(templates[type.id] ?? [], sections, site.language)).map((src): [string, string] => [`the page of "${type.name}"`, src])),
    // And of its categories' pages (ADR 0152 d4).
    ...Object.entries(templates).filter(([key]) => key.includes('@') && !key.includes(':')).flatMap(([key, blocks]) => mediaSources(fillSections(blocks ?? [], sections, site.language)).map((src): [string, string] => [`the page of "${key.replace('@', '" in "')}"`, src])),
  ];
  for (const [name, blocks] of Object.entries(framed.areas ?? {})) for (const src of mediaSources(blocks)) shown.push([`the section "${name}" of a layout`, src]);
  // Each person's picture, beside what they wrote and on their page (ADR 0056 d2).
  for (const post of posts) if (post.author?.picture) shown.push([`the picture of ${post.author.name}`, post.author.picture.src]);
  if (site.logo) shown.push(['the header', site.logo.src]);
  if (site.logoDark) shown.push(['the header (logo for the dark)', site.logoDark.src]);
  if (site.background) shown.push(['the picture around the page', site.background.src]);
  if (site.shareImage) shown.push(['the picture for sharing, in Settings', site.shareImage.src]);
  if (site.icon) shown.push(['the icon of the site, in Settings', site.icon.src]);
  for (const [where, src] of shown) {
    // A document's fixed address (ADR 0169 d3): a served site answers it from the library as it is asked for, published
    // and open to the visitor or not; a static host is given its current version, and only one anyone may open.
    const document = documentNameOf(src);
    if (document) {
      const path = `media/documents/${document}`;
      if (all.has(path)) continue;
      const bytes = out ? (out.media.has(`documents/${document}`) ? new Uint8Array(0) : null) : await media(`documents/${document}`);
      if (!bytes) throw new Error(`${where} links to a document this site does not have: ${src}`);
      if (!out && !site.served && !bytes.length) throw new Error(`${where} links to a document that is withdrawn or open only to some visitors, which a static host cannot tell apart: ${src}. Publish it for everyone, or take the link away.`);
      // A served site keeps only a mark, which the site check reads; the runtime answers the address itself.
      await emit(path, () => 'media', () => bytes);
      continue;
    }
    const name = mediaNameOf(src);
    if (!name || all.has(src.slice(1))) continue;
    // A site kept by its server reads its files from the library as they are asked for (ADR 0099 d4): only marked here.
    const bytes = out ? (out.media.has(name) ? new Uint8Array(0) : null) : await media(name);
    // A site that would show a broken picture, or link to a missing file, is not published quietly.
    if (!bytes) throw new Error(`${where} ${mediaKindOf(name) === 'image' ? 'shows an image' : 'links to a file'} this site does not have: ${src}`);
    await emit(src.slice(1), () => 'media', () => bytes);
    // Its smaller copies go with it, for the srcset that names them.
    for (const variant of images[name]?.variants ?? []) {
      const copy = out ? (out.media.has(variant) ? new Uint8Array(0) : null) : await media(variant);
      if (copy) await emit(mediaPath(variant).slice(1), () => 'media', () => copy);
    }
  }

  // `/favicon.ico` for a static host (ADR 0117 d1); a served site makes it when it is asked for.
  const iconName = !out && site.icon ? mediaNameOf(site.icon.src) : null;
  const iconBytes = iconName ? await media(iconName) : null;
  const ico = iconBytes?.length ? await faviconOf(iconBytes) : null;
  if (ico) await emit('favicon.ico', () => 'favicon', () => ico);

  // An old address is kept only where nothing lives now and what it leads to is published.
  const written: Redirect[] = [];
  const reachable = new Set([...paths, ...unlisted, ...members.keys()]);
  // A section, an address gone (ADR 0142 d2, d3) cannot be a small page: the lists below carry them, and the runtime answers them.
  for (const redirect of redirects) {
    const { from, to } = redirect;
    const outside = isExternal(redirect);
    const file = redirectFile(from);
    const target = to.split('#')[0] as string;
    if (isPattern(redirect) || codeOf(redirect) === 410) {
      if (!isPattern(redirect) && all.has(file)) continue;
      if (codeOf(redirect) === 410 || outside || to.endsWith('*') || reachable.has(target)) written.push(redirect);
      continue;
    }
    if (all.has(file) || (!outside && !reachable.has(target))) continue;
    written.push(redirect);
    const href = xml(to);
    const code = codeOf(redirect);
    await emit(
      file,
      () => hashed('moved', site.language, site.name, site.url, to, code),
      () =>
        `<!doctype html><html lang="${xml(site.language)}"><head><meta charset="utf-8"><title>${xml(site.name)}</title>` +
        `<link rel="canonical" href="${outside ? href : `${xml(site.url)}${href}`}"><meta name="robots" content="noindex">${code === 302 ? '<meta name="uhlaka-moved" content="302">' : ''}<meta http-equiv="refresh" content="0; url=${href}"></head>` +
        `<body><p><a href="${href}">${xml(site.name)}</a></p></body></html>\n`,
    );
  }

  // A host that reads a list of redirects answers with a real 301; any other serves the small pages above (ADR 0036).
  if (written.length) {
    await emit('_redirects', () => hashed(written), () => redirectsFile(written));
    await emit('.htaccess', () => hashed(written), () => htaccessFile(written));
  }
  // The frames carry the sections the owner put under "not found" and under search results (ADR 0085 d7).
  await emit('404.html', () => hashed(frame, '404', site.language, sections), () => notFoundPage(framed, siteStyle, sections, site.language, menu));
  // Each other language's frame, for what the runtime answers in it, such as search (ADR 0054).
  for (const { language, lists: own } of languages.slice(1)) {
    const local = siteIn(site, language, pages);
    await emit(`${prefixOf(language)}/404.html`, () => hashed(frame, '404', language, sections), () => notFoundPage(withAreas(local, sections, language), siteStyle, sections, language, menuOf(local, pagesIn(site, language, pages), own)));
  }
  // The page visitors get while the site is closed (ADR 0139 d2), in each language; only while it is.
  if (closed) {
    for (const { language } of languages) {
      const prefix = language === site.language ? '' : `${prefixOf(language)}/`;
      const local = language === site.language ? site : siteIn(site, language, pages);
      await emit(closedFile(prefix), () => hashed(frame, 'closed', language, closed), () => closedPage(local, siteStyle, sections, language, closed.closed, closed.blocks));
    }
  }
  const listedPaths = paths.filter((path) => !members.has(path));
  // The shop's products as Google Shopping reads them (ADR 0165), in each language: the prices, stock and delivery the pages are drawn with.
  if (site.url && site.shop?.google) {
    const { googlePath, googleFeed } = await import('../parts/shop/google.ts');
    const now = new Date();
    for (const { language, types } of languages) {
      const { local } = languageSetting(language);
      const selling = types
        .filter((t) => t.main.sells)
        .map((t) => ({ type: t.type, posts: t.posts.filter((post) => !post.locked && !audienceOf(t.main.id, setting(language, t.main.id).byMain.get(post.of ?? post.slug) as Post)) }));
      await emit(
        googlePath(language === site.language ? '' : prefixOf(language)).slice(1),
        () => hashed('google', stamp, local.url, local.name, language, site.shop, selling.map((t) => [t.type, t.posts.map((post) => postKey(post))])),
        () => googleFeed(local, selling, now),
      );
    }
  }
  if (site.url) for (const [path, text] of sitemapFiles(site, listedPaths, about)) await emit(path, () => hashed(text), () => text);
  const robots = robotsFile(site);
  await emit('robots.txt', () => hashed(robots), () => robots);
  if (site.data !== false) {
    const index = json({ format: DATA_FORMAT, kind: 'site', name: site.name, url: site.url, language: site.language, languages: site.languages, pages: pageData, types: listData });
    await emit('site.json', () => hashed(index), () => index);
  }
  // The faces the stylesheet names (ADR 0068 d1, ADR 0085 d6), declared first in it and served beside it: only those that draw
  // a letter of the site's pages, or of the words the served site answers with, so a Romanian site never carries Japanese.
  const texts = out ? [...fonts] : [...files.values()].filter((f): f is string => typeof f === 'string');
  if (!out) charsOf(texts, chars);
  charsOf(
    site.languages.map((language) => JSON.stringify(wordsFor(language))),
    chars,
  );
  const used = facesUsed([`${BASE_CSS}${siteStyleCss(siteStyle)}`, ...texts], [...SHIPPED_FACES, ...(site.faces ?? [])], chars, site.languages);
  const css = `${used.length ? fontFacesCss(used) : ''}${BASE_CSS}${siteStyleCss(siteStyle)}`;
  await emit(STYLESHEET.slice(1), () => hashed(css), () => css);
  for (const face of used) await emit(`${FONTS_PATH.slice(1)}${face.file}`, () => face.file, async () => (await shippedFont(face.file)) ?? (await fontFile(face.file)) ?? new Uint8Array(0));
  // A site that is kept says its files in `out.paths`.
  return files;
}

const DATA_FORMAT = 'uhlaka.data/1';
const jsonOf = (path: string): string => `${path.slice(1)}index.json`;

/** The part of a drawn page that is its own, without the header and footer around it. */
// Without the breadcrumbs: where the page is, is said by its path, and the site may turn them off without drawing its pages (ADR 0113 d2).
const mainOf = (html: unknown): string => (typeof html === 'string' ? (/<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '').replace(/^\s*<nav class="b crumbs"[\s\S]*?<\/nav>/, '').trim() : '');

/** An entry as data: what its type shows, without what is kept only for the editor. */
function entryData(post: Post, type: ContentType, path: string, language: string, html?: string, excerpt = postExcerpt(post)): Record<string, unknown> {
  return {
    path,
    type: type.id,
    language,
    title: post.title,
    description: post.description,
    date: post.date,
    excerpt,
    cover: post.cover,
    categories: post.categories,
    tags: post.tags,
    fields: post.fields,
    ...(post.author ? { author: { name: post.author.name, slug: post.author.slug ?? '' } } : {}),
    ...(html === undefined ? {} : { blocks: blocksForEveryone(withoutRightAnswers(post.blocks)), html: dropWho(html) }),
  };
}

/** When pages and entries were last published, as the store keeps it (ADR 0058 d3). */
export interface PublishedTimes {
  /** By the main page's address. */
  pages?: Record<string, string>;
  /** By `type/entry`. */
  entries?: Record<string, string>;
}

/** How many addresses one sitemap may list: a larger site's is split, and `sitemap.xml` names the parts (the sitemaps protocol). */
export const SITEMAP_MAX = 50_000;

/** `sitemap.xml`, and on a site of more than {@link SITEMAP_MAX} addresses the parts it names. */
export function sitemapFiles(site: Site, paths: string[], about: Map<string, { at?: string | undefined; images: string[] }>, max = SITEMAP_MAX): [string, string][] {
  if (paths.length <= max) return [['sitemap.xml', sitemapFile(site, paths, about)]];
  const parts: [string, string][] = [];
  for (let i = 0; i < paths.length; i += max) parts.push([`sitemap-${parts.length + 1}.xml`, sitemapFile(site, paths.slice(i, i + max), about)]);
  const index = parts.map(([path]) => `  <sitemap><loc>${xml(`${site.url}/${path}`)}</loc></sitemap>`).join('\n');
  return [['sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${index}\n</sitemapindex>\n`], ...parts];
}

/**
 * The sitemap: each address, the day it was last published when that is
 * known, and the site's own pictures it shows (ADR 0058 d3). A picture on
 * another site is that site's to list.
 */
function sitemapFile(site: Site, paths: string[], about: Map<string, { at?: string | undefined; images: string[] }>): string {
  let pictures = false;
  const urls = paths.map((path) => {
    const { at, images } = about.get(path) ?? { images: [] };
    const own = [...new Set(images.filter((src) => src.startsWith('/') && !src.startsWith('//')))].slice(0, 1000);
    if (own.length) pictures = true;
    const day = at && /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : '';
    return [
      `  <url><loc>${xml(`${site.url}${path}`)}</loc>`,
      day ? `<lastmod>${day}</lastmod>` : '',
      ...own.map((src) => `<image:image><image:loc>${xml(`${site.url}${src}`)}</image:loc></image:image>`),
      '</url>',
    ].join('');
  });
  const spaces = `xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${pictures ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : ''}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${spaces}>\n${urls.join('\n')}\n</urlset>\n`;
}

/** `robots.txt`: every page may be read, then the owner's own lines (ADR 0058 d5), then where the sitemap is. */
export function robotsFile(site: Site): string {
  const own = site.robots ? `${site.robots}\n` : '';
  return `User-agent: *\nAllow: /\n${own}${site.url ? `\nSitemap: ${site.url}/sitemap.xml\n` : ''}`;
}

/**
 * Writes the published site into `outDir` and returns the paths written.
 *
 * The folder is emptied first, so it is only ever a folder this function
 * made: one that does not exist, is empty, or carries the marker of an earlier
 * export. Anything else is refused, because the alternative is deleting
 * someone's files.
 */
export async function exportSite(store: Store, outDir: string, warn: (line: string) => void = () => {}): Promise<string[]> {
  const files = await exportedFiles(store, warn);
  const existing = await readdir(outDir).catch(() => [] as string[]);
  if (existing.length > 0 && !existing.includes(MARKER)) {
    throw new Error(`${outDir} is not empty and was not made by an export; choose another folder`);
  }
  await rm(outDir, { recursive: true, force: true });

  files.set(MARKER, 'Made by uhlaka export. This folder is replaced on every export.\n');
  for (const [path, contents] of files) {
    const target = join(outDir, path);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, contents);
  }
  return [...files.keys()].sort();
}

/**
 * The page for an address that does not exist, also the frame the server draws
 * its own pages in (ADR 0085 d7): its heading and a search field (a link home
 * on a static host), then the
 * section the owner chose for it. The section shown under search results rides
 * along in a `<template>`, which nothing draws, for the server to take.
 */
function notFoundPage(site: Site, siteStyle: SiteStyle, sections: Page[], language: string, menu: Parameters<typeof renderPage>[3]): string {
  const said = wordsFor(language);
  const section = (slug: string, id: string): Block[] => fillSections([{ id, type: 'section', content: { section: slug } }], sections, language);
  // A static host answers no search, so there the heading leads home instead (ADR 0044).
  const head: Block = site.served
    ? { id: 'not_found', type: 'search', content: { title: said.notFound, placeholder: '', button: said.search } }
    : { id: 'not_found', type: 'hero', content: { title: said.notFound, action: { label: said.home, href: '/' } } };
  const blocks: Block[] = [head, ...(site.notFound ? section(site.notFound, 'not_found_more') : [])];
  const page = (blocks: Block[]): Page => ({ slug: '404', title: said.notFound, description: '', inMenu: false, blocks });
  const html = renderPage(site, siteStyle, page(blocks), menu);
  if (!site.searchSection) return html;
  const after = /<main[^>]*>([\s\S]*?)<\/main>/.exec(renderPage(site, siteStyle, page(section(site.searchSection, 'search_more')), menu))?.[1] ?? '';
  return after.trim() ? html.replace('</main>', `<template data-search-after>${after}</template></main>`) : html;
}

/**
 * The page visitors get while the site is closed (ADR 0139 d2): the closed
 * page's blocks around its own part, in the site's style, without the header,
 * the footer or pop-ups, whose links lead to pages nobody can open. Its head
 * says how it is closed, for the runtime (`closedOf`).
 */
function closedPage(site: Site, siteStyle: SiteStyle, sections: Page[], language: string, closed: Closed, blocks: Block[] | null): string {
  const alone: Site = { ...closedSite(site), areas: {} };
  const title = sitePageTitle('closed', language);
  const own = closedOwn(closed, language, site.name);
  const page: Page = { slug: '', title, description: '', inMenu: false, layout: CLOSED_LAYOUT, blocks: fillSections(withOwnPart(blocks ?? defaultSitePage()), sections, language) };
  const html = renderPage(alone, siteStyle, page, [], {}, [], `<section class="b b-closed"><div class="b-in">${own}</div></section>`);
  // Its own part has the page's heading (ADR 0132), so the one only screen readers hear is not added.
  return html.replace(/<h1 class="site-hide">[^<]*<\/h1>/, '').replace('<head>', `<head>\n<meta name="${CLOSED_META}" content="${xml(closedMark(closed))}">`);
}

/**
 * The files a static export writes, in memory: checked first, and a page
 * behind a password left out. What the folder gets, and the ZIP the admin
 * gives (ADR 0057 d4).
 */
export async function exportedFiles(store: Store, warn: (line: string) => void = () => {}): Promise<Map<string, string | Uint8Array>> {
  const files = await publishedSite(store);
  // A link that would lead nowhere is not published quietly either (ADR 0029).
  const { problems, warnings } = describeCheck(await fullCheck(store, files));
  if (problems.length) throw new Error(`Nothing was exported. A link leads to an address the site does not have:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  for (const line of warnings) warn(line);
  // A page behind a password is not written out: a static host cannot ask for it (ADR 0043).
  const frame = String(files.get('404.html'));
  for (const [path, contents] of files) if (typeof contents === 'string' && lockOf(contents) !== null) files.set(path, lockedPage(frame, null));
  // Nor one for members: a static host knows nobody (ADR 0064 d4).
  for (const [path, contents] of files) if (typeof contents === 'string' && membersOf(contents) !== null) files.set(path, membersPage(frame));
  // A block shown to some visitors or for a while (ADR 0107 d6): a static host knows nobody, so what is for visitors signed in or members is left out, and the dates are decided now.
  const now = new Date();
  for (const [path, contents] of files) if (typeof contents === 'string' && hasWho(contents)) files.set(path, showWho(contents, { levels: null, now }));
  return closedExport(files);
}

/**
 * A closed site exported (ADR 0139 d7): a static host cannot tell who may see
 * the site, so it gets the closed page alone, as the home page and as the page
 * for a missing address in each language, with the style, the script, the
 * fonts and the pictures that page shows. Nothing else of the site leaves.
 */
export function closedExport(files: Map<string, string | Uint8Array>): Map<string, string | Uint8Array> {
  const main = files.get(closedFile(''));
  if (typeof main !== 'string') return files;
  const kept = new Map<string, string | Uint8Array>();
  const pages = [...files].filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0].endsWith(closedFile('')));
  const shown = new Set(pages.flatMap(([, html]) => [...html.matchAll(/\/media\/([^"'\s),?#]+)/g)].map((found) => `media/${found[1]}`)));
  for (const [path, contents] of files) {
    if (path === 'robots.txt' || path === 'favicon.ico' || (path.startsWith('media/') && shown.has(path)) || (!path.startsWith('media/') && /\.(css|js|woff2)$/.test(path))) kept.set(path, contents);
  }
  for (const [path, html] of pages) {
    const folder = path.slice(0, -closedFile('').length);
    kept.set(`${folder}index.html`, html);
    kept.set(`${folder}404.html`, html);
  }
  return kept;
}

/** What is wrong with the built site, and what of it only its own server answers (ADR 0029, ADR 0044). */
export async function fullCheck(store: Store, files: Map<string, string | Uint8Array>): Promise<SiteCheck> {
  const routes = (await store.extensions()).some((e) => e.enabled && e.manifest.routes.length > 0);
  const site = await store.site();
  return {
    ...checkSite(files),
    untranslated: await store.untranslated(),
    redirects: checkRedirects(files, await store.redirects()),
    server: serverOnly(files, { formsElsewhere: site.forms !== '' || !!site.formsOutside, commentsElsewhere: site.forms !== '', routes, stats: (await store.extension(STATS))?.enabled === true, visitorLanguage: following(site) }),
    seo: checkSeo(files),
    access: [...checkAccess(files), ...(await colourProblems(store))],
    ...(await store.closed().then((closed) => (closed ? { closed: closed.how } : {}))),
  };
}

/** The published pages with a block whose own colours read under 4.5 : 1 (ADR 0132 d4), the lowest ratio first. */
async function colourProblems(store: Store): Promise<AccessProblem[]> {
  const siteStyle = await store.publishedSiteStyle();
  if (!siteStyle) return [];
  const found: AccessProblem[] = [];
  const lowest = (blocks: readonly Block[]): number | null =>
    blocks.reduce<number | null>((low, block) => {
      const own = blockContrast(block.style, siteStyle);
      const inside = lowest(block.children ?? []);
      return [low, own, inside].reduce<number | null>((a, b) => (b === null ? a : a === null ? b : Math.min(a, b)), null);
    }, null);
  for (const page of await store.published()) {
    const ratio = lowest(page.blocks);
    if (ratio !== null) found.push({ problem: 'contrast', pages: [page.slug ? `/${page.slug}/` : '/'], text: String(ratio) });
  }
  return found.sort((a, b) => Number(a.text) - Number(b.text));
}

/** Whether the home page follows the visitor's browser (ADR 0071 d3): on as soon as there is a second language, unless the owner turned it off. */
const following = (site: Site): boolean => site.languages.length > 0 && site.visitorLanguage !== false;

/** When pages and entries were last published: the entries' as the built site read them with the entries (ADR 0099 d8). */
async function timesOf(store: Store, out?: BuildOut): Promise<PublishedTimes> {
  const times = await store.publishedTimes(!out?.times);
  return out?.times ? { ...times, entries: out.times } : times;
}

/**
 * The site's day, as YYYY-MM-DD, in the owner's time zone (the one the
 * statistics' days begin in, ADR 0053 d3; UTC until it is known): what
 * "today" in a list's condition stands for (ADR 0109 d3, amended).
 */
export async function siteToday(store: Store, at = Date.now()): Promise<string> {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: await store.statsZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/**
 * Whether anything published keeps a list by "today": a page, a section, a
 * type's list or its pages' templates. The site's clock draws such a site
 * again when its day changes (ADR 0109 d3, amended).
 */
export async function listsNameToday(store: Store): Promise<boolean> {
  const named = (blocks: unknown): boolean => JSON.stringify(blocks ?? null).includes(`"value":"${TODAY}"`);
  const site = await store.site();
  for (const type of contentTypes(site)) {
    if (namesToday(type.list?.where) || named(await store.publishedTemplate(type.id)) || named(await store.categoryTemplates(type.id, true))) return true;
  }
  if (named((await store.publishedSections()).map((one) => one.blocks))) return true;
  return named((await store.published()).map((one) => one.blocks));
}

/**
 * The published site as the files an export writes, in memory: what is checked
 * before anything is written. `served`: for the runtime, which reads documents,
 * sound and video from the library as they are asked for, so they are only
 * checked to be there and stand in the map empty (ADR 0046).
 */
export async function publishedSite(store: Store, served = false, targets?: Map<string, EditTarget>, out?: BuildOut, stamp = ''): Promise<Map<string, string | Uint8Array>> {
  // "Today" in a list is the site's day while it is drawn.
  setListToday(await siteToday(store));
  const siteStyle = await store.publishedSiteStyle();
  if (!siteStyle) throw new Error('the style is not published yet');
  const pages = await store.published();
  if (pages.length === 0) throw new Error('nothing is published yet');
  // A served site is drawn without its home page too: one page not published must not take every other off the site.
  // A static host needs its index.html, so an export still stops.
  if (!served && !pages.some((p) => p.slug === '')) throw new Error('the home page is not published');
  // Each form block is drawn with the form it names (ADR 0049), each extension's block with what it asks (ADR 0062 d6).
  // "My account" is in the menu only while visitor accounts are on (ADR 0064 d8).
  const accounts = ((await store.visitorSettings()) as { on?: unknown } | null)?.on === true;
  // A product's Buy part, only on a served site while the shop is on (ADR 0065 d3, d10): a static host has no cart.
  const shop = served ? await shopGate(store).shown() : null;
  const site = { ...(await store.site()), faces: await store.siteFaces(), formDefs: await store.formsByName(), extensionBlocks: await store.extensionBlocks(), accounts, ...(shop ? { shop } : {}), ...(served ? { served: true } : {}) };
  const entries: Record<string, Post[]> = {};
  const templates: Record<string, Block[] | null> = {};
  // An entry behind a password (ADR 0152 d2) is drawn marked, as a page is; its lists name it without its words.
  const lockedEntries = new Set(await store.lockedEntries());
  for (const type of contentTypes(site)) {
    const kept = out?.entries ? await out.entries(type) : await store.publishedEntries(type.id);
    entries[type.id] = lockedEntries.size ? kept.map((post) => (lockedEntries.has(`${type.id}/${post.slug}`) ? { ...post, locked: true as const } : post)) : kept;
    templates[type.id] = await store.publishedTemplate(type.id);
    // A category's own page (ADR 0152 d4), as `<type>@<category>`.
    for (const [category, blocks] of Object.entries(await store.categoryTemplates(type.id, true))) templates[`${type.id}@${category}`] = blocks;
    // Each in the site's other languages, with its words there (ADR 0152 d5), as `<page>:<language>`.
    for (const id of Object.keys(templates).filter((key) => key === type.id || key.startsWith(`${type.id}@`))) {
      const blocks = templates[id];
      if (!blocks) continue;
      for (const [language, words] of Object.entries(await store.templateWords(id, true))) if (site.languages.includes(language)) templates[`${id}:${language}`] = localizeBlocks(blocks, words);
    }
  }
  const locks = new Set(await store.lockedPages());
  const locked = Object.fromEntries(pages.filter((p) => locks.has(p.of)).map((p) => [pagePath(p.slug), p.of]));
  // A served site reads each file from where it is kept when a visitor asks (ADR 0100): the build only learns that it is there.
  const media: MediaSource = async (name) => {
    // A document (ADR 0169): a served site only learns it is there; a static host gets the bytes of one anyone may open,
    // and nothing (an empty file, not written) for one withdrawn or limited, whose link leads nowhere there.
    if (name.startsWith('documents/')) {
      const found = await store.documentFile(name.slice('documents/'.length));
      if (!found) return null;
      if (served || !found.document.published || found.document.limit) return new Uint8Array(0);
      return new Uint8Array(await found.blob.arrayBuffer());
    }
    return served ? ((await store.hasMedia(name)) ? new Uint8Array(0) : null) : ((await store.mediaFile(name))?.bytes ?? null);
  };
  // Pictures kept in an S3 storage are read by visitors from its public address (ADR 0100 d2).
  const storage = served && store.mediaPlace().kind === 's3' ? await store.mediaStorage() : null;
  const address = storage?.publicUrl ? (name: string) => `${storage.publicUrl}/${`${storage.prefix}${name}`.split('/').map(encodeURIComponent).join('/')}` : null;
  // Drawn a file at a time (ADR 0099), each is given its pictures' addresses as it is written; another storage address draws every file again.
  const given: BuildOut | undefined =
    out && address
      ? { ...out, put: (path, body, inputs, target) => out.put(path, typeof body === 'string' ? (picturesFrom(new Map([[path, body]]), address, site.url).get(path) as string) : body, inputs, target) }
      : out;
  const shut = await store.closed();
  const closed = shut ? { closed: shut, blocks: await store.publishedSitePage('closed') } : null;
  const files = await buildSite(site, siteStyle, pages, media, entries, await store.redirects(), templates, await store.publishedSections(), await store.mediaSizes(), await store.shownComments(), locked, await store.bylines(), await timesOf(store, out), await store.audiences(), targets, (name) => store.fontFile(name), given, address ? `${stamp}\n${address('')}` : stamp, await store.conversations(), closed, { documents: await store.libraryDocuments(), categories: await store.documentCategories() });
  return address && !out ? picturesFrom(files, address, site.url) : files;
}

/**
 * The built site with every address of a stored picture, and of its smaller
 * copies, pointing where `address` says (ADR 0100 d2): in the pages, the
 * feeds, the sitemap, the JSON and the stylesheet. Documents, sound and video
 * stay at the site's own address, which reads them from the storage: the
 * pages' policy lets sound and video come only from the site.
 */
export function picturesFrom(files: Map<string, string | Uint8Array>, address: (name: string) => string, siteUrl = ''): Map<string, string | Uint8Array> {
  const site = siteUrl.replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = new RegExp(`${site ? `(?:${site})?` : ''}/media/([a-f0-9]{32}(?:-\\d{2,4})?\\.[a-z0-9]{2,4})`, 'g');
  const out = new Map<string, string | Uint8Array>();
  for (const [path, contents] of files) {
    out.set(path, typeof contents === 'string' ? contents.replace(found, (all, name: string) => (mediaKindOf(name) === 'image' ? address(name) : all)) : contents);
  }
  return out;
}

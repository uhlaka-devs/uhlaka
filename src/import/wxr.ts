/**
 * A WordPress export file (WXR) read into a plan (ADR 0009): the pages, posts,
 * menu and settings this site would get, the images to fetch, the old
 * addresses to keep alive, and a plain list of what could not come over.
 *
 * Making the plan touches nothing: no database, no network. `run.ts` carries
 * it out.
 */
import {
  BLOG_SLUG,
  DOCUMENT_EXTS,
  POSTS_TYPE,
  type Block,
  blogPath,
  categoryPath,
  type ContentType,
  datePath,
  entryPath,
  periodsOf,
  postsType,
  listPath,
  normalizeTypes,
  type TypeField,
  isDate,
  MAX_SEO_TITLE,
  MENU_DEPTH,
  MENU_MAX_ITEMS,
  type MenuNode,
  type MenuTarget,
  newId,
  pagePath,
  postPath,
  tagPath,
  typeCategoryPath,
  typeTagPath,
  RESERVED_SLUGS,
  slugify,
} from '../core/index.ts';
import { planAcf } from './acf.ts';
import { type ContentContext, htmlToBlocks } from './content.ts';
import { decodeHtml, parseHtml, plainText } from './html.ts';
import { type PlannedShop, planShop, type WooAnswers, type WooItem, WOO_TYPES, wooPage } from './woo.ts';
import { child, childrenOf, parseXml, textOf, type XmlElement } from './xml.ts';

export interface PlannedPage {
  slug: string;
  title: string;
  description: string;
  seoTitle?: string;
  noindex?: true;
  inMenu: boolean;
  blocks: Block[];
  publish: boolean;
  /** The same page in other languages, from Polylang or WPML (ADR 0117 d7). */
  translations?: Record<string, Omit<PlannedTranslation, 'excerpt' | 'values'>>;
}
export interface PlannedPost {
  slug: string;
  title: string;
  description: string;
  seoTitle?: string;
  noindex?: true;
  date: string;
  excerpt: string;
  cover: { src: string; alt: string } | null;
  categories: string[];
  tags: string[];
  blocks: Block[];
  publish: boolean;
  /** Who wrote it on the old site: their login, one of the plan's `authors` (ADR 0056 d6). */
  author?: string;
  /** The same post in other languages, from Polylang or WPML (ADR 0117 d7): each with its own blocks. */
  translations?: Record<string, PlannedTranslation>;
  /** Written only in another language: no post of the main one was its original (ADR 0117 d6). */
  only?: string;
  /** An entry's values for its type's fields, from Advanced Custom Fields (ADR 0150). */
  fields?: Record<string, unknown>;
}
/** A page or an entry in another language, as WordPress kept it: its own words and blocks (a split translation, ADR 0032 d4). */
export interface PlannedTranslation {
  slug: string;
  title: string;
  description: string;
  excerpt: string;
  fields: Record<string, never>;
  /** Its type's text fields in this language, from Advanced Custom Fields (ADR 0150). */
  values: Record<string, string>;
  blocks: Block[];
}
/** Someone who wrote what is brought (ADR 0056 d6): they come as a person without access. */
export interface PlannedAuthor {
  login: string;
  email: string;
  name: string;
}
export interface ImportPlan {
  /** `languages`: the other languages Polylang or WPML kept the site in (ADR 0117 d7). */
  site: { name: string; language: string; url: string; languages?: string[] };
  pages: PlannedPage[];
  posts: PlannedPost[];
  /** Content types to add to the site, for the kinds of entry the owner asked to bring (ADR 0009 d10). */
  types: ContentType[];
  /** The entries of those types, and of the site's own types the owner mapped a category or a kind onto (ADR 0150), by the type's id. */
  entries: Record<string, PlannedPost[]>;
  /** Types the site has already that entries go into (ADR 0150), each with the fields it gains. */
  into?: { id: string; fields: TypeField[] }[];
  /** null: no menu was found, and the site makes one from its pages. */
  menu: MenuNode[] | null;
  /** Images the content shows that lived on the old site, by full address. */
  images: string[];
  /**
   * Documents (PDF, office files, ZIP) the content links to on the old site,
   * or that the export lists as attachments (ADR 0169 d10), by full address
   * without a `#`, each with the title WordPress gave it ('' when none);
   * `hidden` when it belongs to an entry that was not public, so it comes
   * unpublished.
   */
  documents?: { url: string; title: string; hidden?: true }[];
  /** Old addresses that changed, and where each one leads now. */
  redirects: { from: string; to: string }[];
  /** Kinds of entry a plugin or theme added that were not brought, for a screen that offers them. */
  others: { type: string; count: number }[];
  /** The categories posts were filed under, each of which could become a content type of its own (ADR 0016). */
  categories: { nicename: string; name: string; count: number }[];
  /** The people who wrote the posts and entries brought. */
  authors: PlannedAuthor[];
  /** What the owner should know, in sentences. */
  notes: string[];
  /** A WooCommerce shop's products, reviews and coupons, when asked for (ADR 0136). */
  shop?: PlannedShop;
  /** What the file holds of a WooCommerce shop, for the screen that offers it; absent when it holds none. */
  woo?: { products: number; coupons: number; reviews: number };
  /** A CSV of products (ADR 0158): how many are new, how many the shop has, and whether it says prices and stock for those. */
  csv?: { products: number; here: number; prices: boolean; stock: boolean };
}

interface Item {
  id: string;
  type: string;
  status: string;
  title: string;
  link: string;
  name: string;
  parent: string;
  order: number;
  date: string;
  content: string;
  excerpt: string;
  password: string;
  meta: Map<string, string>;
  categories: { domain: string; nicename: string; name: string }[];
  comments: number;
  /** The login of who wrote it. */
  creator: string;
  /** The element as the file has it, for what only the shop reads (ADR 0136). */
  el: XmlElement;
}

/** Kinds of entry WordPress keeps for itself; leaving them out loses nothing an owner wrote. */
const HOUSEKEEPING = new Set([
  'revision', 'custom_css', 'customize_changeset', 'oembed_cache', 'user_request', 'wp_global_styles', 'wp_template',
  'wp_template_part', 'wp_font_family', 'wp_font_face', 'attachment', 'nav_menu_item', 'wp_navigation', 'page', 'post',
  // Advanced Custom Fields' own records: its fields are read from them (ADR 0150).
  'acf-field-group', 'acf-field', 'acf-post-type', 'acf-taxonomy', 'acf-ui-options-page',
]);
const SEO_TITLES = ['_yoast_wpseo_title', 'rank_math_title', '_aioseo_title', '_aioseop_title', '_seopress_titles_title'];
/** How each SEO plugin says a page is kept out of search engines (ADR 0050 d6). */
const SEO_HIDDEN: [string, (value: string) => boolean][] = [
  ['_yoast_wpseo_meta-robots-noindex', (v) => v === '1'],
  ['rank_math_robots', (v) => v.includes('"noindex"')],
  ['_aioseop_noindex', (v) => v === 'on'],
  ['_seopress_robots_index', (v) => v === 'yes'],
];
const SEO_DESCRIPTIONS = ['_yoast_wpseo_metadesc', 'rank_math_description', '_aioseo_description', '_aioseop_description', '_seopress_titles_desc'];

/** A dated entry's address that its type's archives would take (digits alone, `author`) gets a word in front (ADR 0056 d5). */
const own = (slug: string): string => (/^\d+$/.test(slug) || slug === 'author' ? `post-${slug}` : slug);

function readItem(el: XmlElement): Item {
  const meta = new Map<string, string>();
  for (const m of childrenOf(el, 'wp:postmeta')) meta.set(textOf(m, 'wp:meta_key'), child(m, 'wp:meta_value')?.text ?? '');
  return {
    id: textOf(el, 'wp:post_id'),
    type: textOf(el, 'wp:post_type'),
    status: textOf(el, 'wp:status'),
    title: decodeHtml(textOf(el, 'title')),
    link: textOf(el, 'link'),
    name: textOf(el, 'wp:post_name'),
    parent: textOf(el, 'wp:post_parent') || '0',
    order: Number(textOf(el, 'wp:menu_order')) || 0,
    date: textOf(el, 'wp:post_date').slice(0, 10),
    content: child(el, 'content:encoded')?.text ?? '',
    excerpt: child(el, 'excerpt:encoded')?.text ?? '',
    password: textOf(el, 'wp:post_password'),
    meta,
    categories: childrenOf(el, 'category').map((c) => ({ domain: c.attrs.domain ?? '', nicename: c.attrs.nicename ?? '', name: decodeHtml(c.text.trim()) })),
    comments: childrenOf(el, 'wp:comment').length,
    creator: decodeHtml(textOf(el, 'dc:creator')),
    el,
  };
}

const parse = (href: string, base: string): URL | null => {
  try {
    return new URL(href, `${base}/`);
  } catch {
    return null;
  }
};
const host = (url: URL): string => url.host.toLowerCase().replace(/^www\./, '');
/** One spelling for an address: no scheme, no `www.`, no trailing slash. `?p=12` is kept, being an address of its own. */
function keyOf(url: URL): string {
  const id = /[?&](?:p|page_id)=(\d+)/.exec(url.search)?.[1];
  return `${host(url)}${url.pathname.replace(/\/+$/, '')}${id ? `?${id}` : ''}`;
}

/** An address of a file this site keeps as a library document, told by its name's ending (ADR 0169 d10). */
export const isDocumentAddress = (url: URL): boolean => (DOCUMENT_EXTS as string[]).includes(/\.([a-z0-9]+)$/i.exec(url.pathname)?.[1]?.toLowerCase() ?? '');

const list = (titles: Set<string>): string => {
  const all = [...titles];
  const shown = all.slice(0, 5).map((t) => `"${t}"`).join(', ');
  return all.length > 5 ? `${shown} and ${all.length - 5} more` : shown;
};

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function unique(wanted: string, taken: Set<string>): string {
  let slug = wanted;
  for (let n = 2; taken.has(slug); n++) slug = `${wanted.slice(0, 76)}-${n}`;
  taken.add(slug);
  return slug;
}

/** Reads the file and decides what this site would get from it. Throws when it is not a WordPress export. */
export function planImport(
  xml: string,
  today: string,
  options: {
    /** WordPress post types to bring as content types (`portfolio`), or into a type the site has (`portfolio:projects`, ADR 0150). */
    types?: string[];
    /** Categories whose posts become a content type of their own (`projects`), by the category's address name (ADR 0016), or go into a type the site has (`projects:work`, ADR 0150). */
    categories?: string[];
    /** The site's own types, which a category or a kind may be mapped onto (ADR 0150). */
    siteTypes?: ContentType[];
    /** Bring a WooCommerce shop's products into this type that sells (ADR 0136), with what the owner said of the old shop. */
    shop?: { type: ContentType; answers: WooAnswers } | null;
  } = {},
): ImportPlan {
  const rss = parseXml(xml);
  const channel = child(rss, 'channel');
  if (rss.name !== 'rss' || !channel || !child(channel, 'wp:wxr_version')) {
    throw new Error('this is not a WordPress export file (in WordPress: Tools, Export, All content)');
  }
  const notes: string[] = [];
  const base = (textOf(channel, 'wp:base_blog_url') || textOf(channel, 'wp:base_site_url') || textOf(channel, 'link')).replace(/\/+$/, '');
  const baseUrl = parse(base, base);
  const siteHost = baseUrl ? host(baseUrl) : '';
  const baseKey = baseUrl ? keyOf(baseUrl) : '';
  const items = childrenOf(channel, 'item').map(readItem);
  const byId = new Map(items.map((item) => [item.id, item]));

  // Attachments: the files the old site held.
  const attachments = new Map<string, { src: string; alt: string; title: string }>();
  const attachmentKeys = new Map<string, string>();
  // The documents to copy, by address: those listed as attachments, and below those the content links to.
  const documents = new Map<string, { title: string; hidden?: true }>();
  // A shop's paid downloads are never made public: WooCommerce keeps them in its own folder and names them on the product.
  const sold = items.map((item) => item.meta.get('_downloadable_files') ?? '').join('\n');
  const forSale = (url: URL): boolean => /\/woocommerce_uploads\/|\/edd\//.test(url.pathname) || sold.includes(url.pathname);
  for (const el of childrenOf(channel, 'item')) {
    if (textOf(el, 'wp:post_type') !== 'attachment') continue;
    const url = parse(textOf(el, 'wp:attachment_url'), base);
    if (!url || !/^https?:$/.test(url.protocol)) continue;
    const item = byId.get(textOf(el, 'wp:post_id')) as Item;
    attachments.set(item.id, { src: url.href, alt: (item.meta.get('_wp_attachment_image_alt') ?? '').trim(), title: item.title });
    attachmentKeys.set(keyOf(url), url.href);
    if (isDocumentAddress(url) && !forSale(url)) {
      const parent = byId.get(item.parent);
      documents.set(url.href.replace(/#.*$/, ''), { title: item.title, ...(parent && parent.status !== 'publish' ? { hidden: true as const } : {}) });
    }
  }

  // Which entries become pages and posts, and under which address.
  const live = (item: Item): boolean => !['trash', 'auto-draft', 'inherit'].includes(item.status);
  // A WooCommerce shop (ADR 0136), told from another plugin's "product" by what only WooCommerce writes.
  const isWoo = items.some((i) => i.type === 'product_variation' || i.type === 'shop_coupon' || (i.type === 'product' && (i.categories.some((c) => c.domain === 'product_type') || i.meta.has('_price') || i.meta.has('_regular_price'))));
  const wooType = (type: string): boolean => isWoo && WOO_TYPES.has(type);
  const pageItems = items.filter((i) => i.type === 'page' && live(i)).sort((a, b) => a.order - b.order);
  const postItems = items.filter((i) => i.type === 'post' && live(i));
  const published = (item: Item): boolean => item.status === 'publish' && !item.password;
  // Kinds of entry a plugin or theme added. Which of them are content and which are a plugin's
  // own records cannot be told from the file, so only the ones the owner names are brought.
  const title = (slug: string): string => slug.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  // The categories posts were filed under. One the owner names stops being a category and becomes
  // a content type: a blog that kept its projects as posts in "Projects" gets a Projects section.
  const postCategories = new Map<string, { nicename: string; name: string; count: number }>();
  for (const item of postItems) {
    for (const c of item.categories) {
      if (c.domain !== 'category' || !c.nicename || c.nicename === 'uncategorized') continue;
      const known = postCategories.get(c.nicename) ?? { nicename: c.nicename, name: c.name || title(c.nicename), count: 0 };
      known.count++;
      postCategories.set(c.nicename, known);
    }
  }
  // `name:type` maps a kind or a category onto a type the site has (ADR 0150): one that does not sell, and not the posts.
  const siteTypes = (options.siteTypes ?? []).filter((t) => t.id !== POSTS_TYPE && !t.sells);
  const mapped = new Map<string, ContentType>();
  const split = (list: string[] | undefined, prefix: string): string[] =>
    [...new Set(list ?? [])].flatMap((given) => {
      const [name = '', onto] = given.split(':').map((part) => part.trim());
      if (onto === undefined) return [name];
      const type = siteTypes.find((t) => t.id === onto);
      if (!type || !name) return [];
      mapped.set(`${prefix}:${name}`, type);
      return [];
    });
  const askedTypes = split(options.types, 'type');
  const askedCategories = split(options.categories, 'category');
  const chosenPostTypes = askedTypes.filter((name) => !['page', 'post', 'attachment', 'nav_menu_item'].includes(name) && !wooType(name) && items.some((i) => i.type === name && live(i)) && !mapped.has(`type:${name}`));
  const chosenCategories = askedCategories.filter((nicename) => postCategories.has(nicename) && !mapped.has(`category:${nicename}`));
  for (const key of [...mapped.keys()]) {
    const [kind, name = ''] = key.split(/:(.*)/s);
    const real = kind === 'type' ? !['page', 'post', 'attachment', 'nav_menu_item'].includes(name) && !wooType(name) && items.some((i) => i.type === name && live(i)) : postCategories.has(name);
    if (!real) mapped.delete(key);
  }
  const types = normalizeTypes([
    ...chosenPostTypes.map((name) => ({ id: name, name: title(name), singular: title(name), path: name })),
    ...chosenCategories.map((nicename) => {
      const { name } = postCategories.get(nicename) as { name: string };
      // Posts keep what made them posts: a date, the newest first, and a feed.
      return { id: nicename, name, singular: name, path: nicename, dated: true, feed: true };
    }),
  ]);
  // A type the plan would add that the site has already (an import run again) takes the entries as it is;
  // one whose address another type of the site has is left out, as the site would refuse it.
  const already = new Map<string, ContentType>();
  for (let i = types.length - 1; i >= 0; i--) {
    const type = types[i] as ContentType;
    const same = siteTypes.find((t) => t.id === type.id);
    if (same) already.set(type.id, same);
    else if ((options.siteTypes ?? []).some((t) => t.id === type.id || t.path === type.path)) notes.push(`"${type.name}" was not made a content type: the site has a type with the same name or address already. Choose to bring it into that type instead.`);
    else continue;
    types.splice(i, 1);
  }
  const typeOf = new Map<string, ContentType>();
  for (const name of chosenPostTypes) {
    const type = types.find((t) => t.id === slugify(name) && t.name === title(name)) ?? already.get(slugify(name));
    if (type) typeOf.set(name, type);
    if (already.has(slugify(name))) mapped.set(`type:${name}`, already.get(slugify(name)) as ContentType);
  }
  const typeOfCategory = new Map<string, ContentType>();
  for (const nicename of chosenCategories) {
    const type = types.find((t) => t.id === slugify(nicename) && t.name === postCategories.get(nicename)?.name) ?? already.get(slugify(nicename));
    if (type) typeOfCategory.set(nicename, type);
    if (already.has(slugify(nicename))) mapped.set(`category:${nicename}`, already.get(slugify(nicename)) as ContentType);
  }
  for (const [key, type] of mapped) {
    const [kind, name = ''] = key.split(/:(.*)/s);
    (kind === 'type' ? typeOf : typeOfCategory).set(name, type);
  }
  /** The site's own types entries go into. */
  const intoTypes = [...new Map([...mapped.values()].map((t) => [t.id, t])).values()];
  /** The type a post becomes: that of the first category it is filed under that the owner chose. */
  const categoryTypeOf = (item: Item): ContentType | undefined => {
    for (const c of item.categories) if (c.domain === 'category' && typeOfCategory.has(c.nicename)) return typeOfCategory.get(c.nicename);
    return undefined;
  };
  const entryTypeOf = (item: Item): ContentType | undefined => typeOf.get(item.type) ?? (item.type === 'post' ? categoryTypeOf(item) : undefined);

  // Languages (ADR 0117 d7): Polylang files each post under a term of `language` and joins translations by a
  // term of `post_translations`; WPML's own export says them in `_wpml_import_language_code` and `_wpml_import_translation_group`.
  const langOf = (item: Item): string =>
    (item.categories.find((c) => c.domain === 'language')?.nicename || item.meta.get('_wpml_import_language_code') || '').trim().toLowerCase();
  const groupOf = (item: Item): string => item.categories.find((c) => c.domain === 'post_translations')?.nicename || (item.meta.get('_wpml_import_translation_group') ?? '').trim();
  const said = new Map<string, number>();
  for (const item of items) if (live(item) && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(langOf(item))) said.set(langOf(item), (said.get(langOf(item)) ?? 0) + 1);
  const channelLanguage = textOf(channel, 'language').toLowerCase().split('-')[0] ?? '';
  const mainLanguage = said.has(channelLanguage) ? channelLanguage : ([...said].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '');
  /** Each item written in another language, with the item of the main language it translates. */
  const translationOf = new Map<Item, { main: Item; language: string }>();
  /** Each item written in another language that translates nothing of the main one. */
  const onlyIn = new Map<Item, string>();
  if (said.size > 1 || (said.size === 1 && !said.has(mainLanguage))) {
    const groups = new Map<string, Item[]>();
    for (const item of items) if (live(item) && groupOf(item)) groups.set(`${item.type}:${groupOf(item)}`, [...(groups.get(`${item.type}:${groupOf(item)}`) ?? []), item]);
    for (const item of items) {
      const language = langOf(item);
      if (!live(item) || !said.has(language) || language === mainLanguage) continue;
      const main = (groups.get(`${item.type}:${groupOf(item)}`) ?? []).find((one) => one !== item && langOf(one) === mainLanguage);
      if (main && groupOf(item)) translationOf.set(item, { main, language });
      else onlyIn.set(item, language);
    }
  }
  const otherLanguages = [...said.keys()].filter((language) => language !== mainLanguage).sort();

  const paths = new Map<string, string>();
  const pathById = new Map<string, string>();
  const pageSlugs = new Map<Item, string>();
  const postSlugs = new Map<Item, string>();
  const takenPages = new Set<string>([...RESERVED_SLUGS, ...types.map((t) => t.path)]);
  const takenPosts = new Set<string>();
  const remember = (item: Item, path: string): void => {
    pathById.set(item.id, path);
    const url = parse(item.link, base);
    if (url) paths.set(keyOf(url), path);
    if (baseUrl) paths.set(`${baseKey}?${item.id}`, path);
  };
  let postsPage: Item | null = null;
  let home: Item | null = null;
  // A WooCommerce shop brought (ADR 0136): its products' type, and its cart, checkout, account and shop pages, which lead to the shop's own here.
  const shopType = options.shop && isWoo && items.some((i) => i.type === 'product' && live(i)) ? options.shop.type : null;
  const wooPages = new Map<Item, string>();
  for (const item of shopType ? pageItems : []) {
    const which = wooPage(item.content, item.name);
    if (!which) continue;
    const to = which === 'shop' ? listPath(shopType as ContentType) : which === 'account' ? '/_/account' : `/_/${which}`;
    wooPages.set(item, to);
    remember(item, to);
  }
  for (const item of pageItems) {
    if (translationOf.has(item) || wooPages.has(item)) continue;
    const url = parse(item.link, base);
    if (!home && url && baseUrl && keyOf(url) === baseKey && published(item)) {
      home = item;
      pageSlugs.set(item, '');
      remember(item, '/');
      continue;
    }
    const wanted = slugify(item.name) || slugify(item.title) || `page-${item.id}`;
    // WordPress lists the posts on an empty page; here the blog has an address of its own.
    if (wanted === BLOG_SLUG && !item.content.trim()) {
      postsPage = item;
      remember(item, blogPath());
      continue;
    }
    // A page only in another language lives under that language's prefix (ADR 0032).
    const slug = onlyIn.has(item) ? unique(`${onlyIn.get(item)}/${wanted}`, takenPages) : unique(RESERVED_SLUGS.includes(wanted) ? `${wanted}-page` : wanted, takenPages);
    pageSlugs.set(item, slug);
    remember(item, pagePath(slug));
  }
  for (const item of postItems) {
    if (categoryTypeOf(item) || translationOf.has(item)) continue;
    const slug = unique(own(slugify(item.name) || slugify(item.title) || `post-${item.id}`), takenPosts);
    postSlugs.set(item, slug);
    remember(item, `${onlyIn.has(item) ? `/${onlyIn.get(item)}` : ''}${postPath(slug)}`);
  }

  const entrySlugs = new Map<Item, string>();
  const takenEntries = new Map<string, Set<string>>();
  for (const item of items) {
    const type = entryTypeOf(item);
    if (!type || !live(item) || translationOf.has(item)) continue;
    if (!takenEntries.has(type.id)) takenEntries.set(type.id, new Set());
    const slug = unique(type.dated ? own(slugify(item.name) || slugify(item.title) || `entry-${item.id}`) : slugify(item.name) || slugify(item.title) || `entry-${item.id}`, takenEntries.get(type.id) as Set<string>);
    entrySlugs.set(item, slug);
    remember(item, `${onlyIn.has(item) ? `/${onlyIn.get(item)}` : ''}${entryPath(type, slug)}`);
  }
  const productSlugs = new Map<Item, string>();
  if (shopType) {
    const taken = new Set<string>();
    for (const item of items) {
      // A translation comes beside its product (ADR 0150); one only in another language is a product of that language alone.
      if (item.type !== 'product' || !live(item) || translationOf.has(item)) continue;
      const slug = unique(slugify(item.name) || slugify(item.title) || `product-${item.id}`, taken);
      productSlugs.set(item, slug);
      remember(item, `${onlyIn.has(item) ? `/${onlyIn.get(item)}` : ''}${entryPath(shopType, slug)}`);
    }
  }
  // Where each translation is here: under its language's prefix, at its own address or the main one's (ADR 0117 d7).
  const translationSlugs = new Map<Item, string>();
  for (const [item, { main, language }] of translationOf) {
    const slug = slugify(item.name) || '';
    if (pageSlugs.has(main)) {
      const at = pageSlugs.get(main) === '' ? '' : slug || (pageSlugs.get(main) as string);
      translationSlugs.set(item, at === pageSlugs.get(main) ? '' : at);
      remember(item, `/${language}${pagePath(at)}`);
    } else if (postSlugs.has(main)) {
      translationSlugs.set(item, slug && slug !== postSlugs.get(main) ? own(slug) : '');
      remember(item, `/${language}${postPath(translationSlugs.get(item) || (postSlugs.get(main) as string))}`);
    } else if (productSlugs.has(main)) {
      translationSlugs.set(item, slug && slug !== productSlugs.get(main) ? slug : '');
      remember(item, `/${language}${entryPath(shopType as ContentType, translationSlugs.get(item) || (productSlugs.get(main) as string))}`);
    } else if (entrySlugs.has(main)) {
      translationSlugs.set(item, slug && slug !== entrySlugs.get(main) ? slug : '');
      remember(item, `/${language}${entryPath(entryTypeOf(main) as ContentType, translationSlugs.get(item) || (entrySlugs.get(main) as string))}`);
    }
  }
  // A link to an old archive of a category or a tag leads to the same list here.
  const archive = (from: string, to: string): void => {
    const url = parse(from, base);
    if (url) paths.set(keyOf(url), to);
  };
  for (const [nicename, { name }] of postCategories) archive(`/category/${nicename}/`, typeOfCategory.has(nicename) ? listPath(typeOfCategory.get(nicename) as ContentType) : categoryPath(name));
  for (const item of postSlugs.keys()) for (const c of item.categories) if (c.domain === 'post_tag' && c.nicename) archive(`/tag/${c.nicename}/`, tagPath(c.name || c.nicename));
  const productArchives = new Map<string, string>();
  for (const item of productSlugs.keys()) {
    for (const c of item.categories) {
      if (c.domain === 'product_cat' && c.nicename && c.nicename !== 'uncategorized') productArchives.set(`/product-category/${c.nicename}/`, typeCategoryPath(shopType as ContentType, c.name || c.nicename));
      if (c.domain === 'product_tag' && c.nicename) productArchives.set(`/product-tag/${c.nicename}/`, typeTagPath(shopType as ContentType, c.name || c.nicename));
    }
  }
  for (const [from, to] of productArchives) archive(from, to);
  for (const length of [4, 7, 10] as const) for (const { period } of periodsOf([...postSlugs.keys()].filter((i) => isDate(i.date)), length)) archive(`/${period.split('-').join('/')}/`, datePath(postsType(), period));

  // Content, with its links and images pointed at this site.
  const images = new Set<string>();
  const lost = new Map<string, { titles: Set<string>; which: Set<string> }>();
  const elsewhere = new Set<string>();
  const strays = new Set<string>();
  const files = new Set<string>();
  const contextFor = (title: string): ContentContext => ({
    lost(what, which) {
      if (!lost.has(what)) lost.set(what, { titles: new Set(), which: new Set() });
      lost.get(what)?.titles.add(title);
      if (which) lost.get(what)?.which.add(which);
    },
    attachment: (id) => attachments.get(id) ?? null,
    link(href) {
      if (/^(#|mailto:|tel:)/i.test(href)) return href;
      const url = parse(href, base);
      if (!url || !/^https?:$/.test(url.protocol)) return href;
      if (host(url) !== siteHost) return url.href;
      // A WP-Filebase download by its id waits for its package (ADR 0169 d11), which leads it to the document.
      if (url.searchParams.has('wpfb_dl')) return url.href;
      const key = keyOf(url);
      const path = paths.get(key) ?? (key === baseKey ? '/' : undefined);
      if (path !== undefined) return `${path}${url.hash}`;
      // A document is copied into the library (ADR 0169 d10); the link is pointed at it when it is.
      if (isDocumentAddress(url) && !forSale(url)) {
        const address = attachmentKeys.get(key) ?? url.href.replace(/#.*$/, '');
        if (!documents.has(address)) documents.set(address, { title: '' });
        return `${address}${url.hash}`;
      }
      if (attachmentKeys.has(key) || /\/wp-content\/uploads\//.test(url.pathname)) files.add(title);
      else strays.add(title);
      return url.href;
    },
    image(src) {
      const url = parse(src, base);
      if (!url || !/^https?:$/.test(url.protocol)) return '';
      // WordPress shows a resized copy (`photo-300x200.jpg`); the picture it was made from is the one to keep.
      const original = attachmentKeys.get(keyOf(new URL(url.href.replace(/-\d+x\d+(\.[a-zA-Z0-9]+)$/, '$1'))));
      const known = original ?? attachmentKeys.get(keyOf(url));
      if (!known && host(url) !== siteHost) {
        elsewhere.add(title);
        return url.href;
      }
      const address = known ?? url.href;
      images.add(address);
      return address;
    },
  });

  const description = (item: Item): string => {
    for (const key of SEO_DESCRIPTIONS) {
      const value = (item.meta.get(key) ?? '').trim();
      // A description written as a formula ("%%excerpt%%") is the old plugin's, not words.
      if (value && !value.includes('%')) return decodeHtml(value).slice(0, 300);
    }
    return '';
  };
  /** The title for search engines and the choice to hide that the old SEO plugin kept (ADR 0050 d6). */
  const seo = (item: Item): { seoTitle?: string; noindex?: true } => {
    const title = SEO_TITLES.map((key) => (item.meta.get(key) ?? '').trim()).find((value) => value && !value.includes('%'));
    return {
      ...(title ? { seoTitle: decodeHtml(title).slice(0, MAX_SEO_TITLE) } : {}),
      ...(SEO_HIDDEN.some(([key, hidden]) => hidden(item.meta.get(key) ?? '')) ? { noindex: true as const } : {}),
    };
  };
  const held = new Set<string>();
  const publishOf = (item: Item): boolean => {
    if (!published(item) && (item.status === 'private' || item.password)) held.add(item.title || 'Untitled');
    return published(item);
  };

  const name = decodeHtml(textOf(channel, 'title')) || 'My site';
  const tagline = decodeHtml(textOf(channel, 'description'));
  const hasMenuItems = items.some((i) => i.type === 'nav_menu_item' || i.type === 'wp_navigation');
  const pages: PlannedPage[] = [];
  for (const [item, slug] of pageSlugs) {
    const title = item.title || 'Untitled';
    pages.push({
      slug,
      title,
      description: description(item),
      ...seo(item),
      inMenu: hasMenuItems ? true : item.parent === '0',
      // WordPress has the theme print a page's title; here a page says its own, at the top.
      blocks: [{ id: newId(), type: 'hero', content: slug ? { title } : { title: name, subtitle: tagline } }, ...htmlToBlocks(item.content, contextFor(title))],
      publish: publishOf(item),
    });
  }
  // The people of the old site, by login, as WordPress names them (ADR 0056 d6).
  const people = new Map(
    childrenOf(channel, 'wp:author').map((a): [string, PlannedAuthor] => {
      const login = decodeHtml(textOf(a, 'wp:author_login'));
      const full = [textOf(a, 'wp:author_first_name'), textOf(a, 'wp:author_last_name')].map(decodeHtml).filter(Boolean).join(' ');
      return [login, { login, email: textOf(a, 'wp:author_email'), name: decodeHtml(textOf(a, 'wp:author_display_name')) || full || login }];
    }),
  );
  // Advanced Custom Fields (ADR 0150): the fields of each type entries go into, and each entry's values.
  const filled = [...types, ...intoTypes].map((type) => ({
    type,
    items: [...entrySlugs.keys()].filter((item) => entryTypeOf(item) === type),
    have: type.fields,
  }));
  const acfContext = contextFor('the custom fields');
  const acf = planAcf({
    items,
    types: filled,
    attachment: (id) => attachments.get(id) ?? null,
    image: (src) => acfContext.image(src),
    link: (href) => acfContext.link(href),
    target(id) {
      const item = byId.get(id);
      const path = pathById.get(id);
      if (!item || path === undefined) return null;
      const type = entryTypeOf(item);
      if (type && entrySlugs.has(item)) return { path, title: item.title, type: type.id, slug: entrySlugs.get(item) as string };
      return { path, title: item.title };
    },
  });
  for (const type of types) type.fields = [...type.fields, ...(acf.fields.get(type.id) ?? [])];
  const into = intoTypes.map((type) => ({ id: type.id, fields: acf.fields.get(type.id) ?? [] }));
  notes.push(...acf.notes);
  if (acf.any) {
    const elsewhere = new Set(items.filter((item) => live(item) && (pageSlugs.has(item) || postSlugs.has(item)) && [...item.meta].some(([key, value]) => key.startsWith('_') && /^field_[0-9a-z]+$/i.test(value))).map((item) => item.title || 'Untitled'));
    if (elsewhere.size) notes.push(`Pages and posts have no fields of their own here, so their fields of Advanced Custom Fields were left out. To keep them, bring their category as a section, or into a type: ${list(elsewhere)}.`);
  }

  const asEntry = (item: Item, slug: string, categories: boolean): PlannedPost => {
    const heading = item.title || 'Untitled';
    const thumb = attachments.get(item.meta.get('_thumbnail_id') ?? '');
    const ctx = contextFor(heading);
    return {
      slug,
      title: heading,
      description: description(item),
      ...seo(item),
      date: isDate(item.date) ? item.date : today,
      excerpt: plainText(parseHtml(item.excerpt)).slice(0, 400),
      cover: thumb ? { src: ctx.image(thumb.src), alt: thumb.alt } : null,
      categories: categories ? item.categories.filter((c) => c.domain === 'category' && c.nicename !== 'uncategorized').map((c) => c.name) : [],
      tags: categories ? item.categories.filter((c) => c.domain === 'post_tag').map((c) => c.name || c.nicename) : [],
      blocks: htmlToBlocks(item.content, ctx),
      publish: publishOf(item),
      ...(item.creator && people.has(item.creator) ? { author: item.creator } : {}),
      ...(acf.values.has(item) ? { fields: acf.values.get(item) } : {}),
    };
  };
  const posts: PlannedPost[] = [];
  for (const [item, slug] of postSlugs) {
    posts.push({ ...asEntry(item, slug, true), ...(onlyIn.has(item) ? { only: onlyIn.get(item) as string } : {}) });
  }
  const entries: Record<string, PlannedPost[]> = {};
  const unfiled = new Set<string>();
  for (const [item, slug] of entrySlugs) {
    const type = entryTypeOf(item) as ContentType;
    const entry = asEntry(item, slug, false);
    // A type of the site's own that keeps categories keeps the post's others, and its tags (ADR 0150).
    if (type.categories && item.type === 'post') {
      entry.categories = item.categories.filter((c) => c.domain === 'category' && c.nicename !== 'uncategorized' && !typeOfCategory.has(c.nicename)).map((c) => c.name);
      entry.tags = item.categories.filter((c) => c.domain === 'post_tag').map((c) => c.name || c.nicename);
    }
    (entries[type.id] ??= []).push({ ...entry, ...(onlyIn.has(item) ? { only: onlyIn.get(item) as string } : {}) });
    if (item.type === 'post' && !type.categories && item.categories.some((c) => c.domain === 'post_tag' || (c.domain === 'category' && c.nicename !== 'uncategorized' && typeOfCategory.get(c.nicename) !== type))) unfiled.add(item.title || 'Untitled');
  }
  // Each translation beside what it translates, with its own words and blocks (ADR 0117 d7).
  const counted = new Map<string, number>();
  for (const [item, { main, language }] of translationOf) {
    if (!translationSlugs.has(item) || productSlugs.has(main)) continue;
    const at = translationSlugs.get(item) as string;
    const heading = item.title || 'Untitled';
    if (pageSlugs.has(main)) {
      const page = pages.find((one) => one.slug === pageSlugs.get(main));
      if (!page) continue;
      const blocks: Block[] = [{ id: newId(), type: 'hero', content: page.slug ? { title: heading } : { title: heading, subtitle: tagline } }, ...htmlToBlocks(item.content, contextFor(heading))];
      page.translations = { ...page.translations, [language]: { slug: at, title: heading, description: description(item), fields: {}, blocks } };
    } else {
      const list = postSlugs.has(main) ? posts : (entries[(entryTypeOf(main) as ContentType).id] ?? []);
      const entry = list.find((one) => one.slug === (postSlugs.get(main) ?? entrySlugs.get(main)));
      if (!entry) continue;
      const planned = asEntry(item, at || entry.slug, false);
      const values = entrySlugs.has(main) ? acf.words((entryTypeOf(main) as ContentType).id, main, item) : {};
      entry.translations = { ...entry.translations, [language]: { slug: at, title: heading, description: planned.description, excerpt: planned.excerpt, fields: {}, values, blocks: planned.blocks } };
    }
    counted.set(language, (counted.get(language) ?? 0) + 1);
  }
  // The shop (ADR 0136), once every address is known, so its words link to the new ones.
  const planned = shopType
    ? planShop({
        items: items.filter((i) => i.type === 'product_variation' || i.type === 'shop_coupon' || i.type === 'shop_order' || i.type === 'shop_order_placehold'),
        slugs: productSlugs,
        type: shopType,
        answers: options.shop?.answers as WooAnswers,
        today,
        asEntry: (item, slug) => asEntry(item as Item, slug, false),
        picture: (id) => {
          const found = attachments.get(id);
          return found ? { src: contextFor('the products').image(found.src), alt: found.alt } : null;
        },
        productCategories: new Map(childrenOf(channel, 'wp:term').filter((t) => textOf(t, 'wp:term_taxonomy') === 'product_cat').map((t) => [textOf(t, 'wp:term_id'), decodeHtml(textOf(t, 'wp:term_name'))])),
        translated: (() => {
          const out = new Map<Item, { item: Item; language: string; slug: string }[]>();
          for (const [item, { main, language }] of translationOf) {
            if (!productSlugs.has(main) || !translationSlugs.has(item)) continue;
            out.set(main, [...(out.get(main) ?? []), { item, language, slug: translationSlugs.get(item) as string }]);
            counted.set(language, (counted.get(language) ?? 0) + 1);
          }
          return out as Map<WooItem, { item: WooItem; language: string; slug: string }[]>;
        })(),
        only: new Map([...productSlugs.keys()].filter((item) => onlyIn.has(item)).map((item) => [item as WooItem, onlyIn.get(item) as string])),
      })
    : null;
  if (planned) notes.push(...planned.notes);
  if (counted.size) notes.push(`Translations came over beside what they translate: ${[...counted].map(([language, n]) => `${n} in ${language}`).join(', ')}. Each keeps its own blocks.`);
  if (onlyIn.size) notes.push(`${count(onlyIn.size, 'page or entry', 'pages and entries')} written only in another language came over in that language alone.`);
  if (unfiled.size) notes.push(`Posts that became entries of a section of their own lost their other categories and their tags, because entries there are not grouped by either: ${list(unfiled)}.`);

  const anyPostPublished = posts.some((p) => p.publish);
  if (!home) {
    pages.unshift({
      slug: '',
      title: name,
      description: '',
      inMenu: true,
      blocks: [
        { id: newId(), type: 'hero', content: { title: name, subtitle: tagline } },
        // What the old front page showed: the latest posts.
        ...(anyPostPublished ? [{ id: newId(), type: 'entries' as const, content: { title: 'Latest posts', source: 'posts', count: 6, more: 'See all' } }] : []),
      ],
      publish: true,
    });
    notes.push('The old site had no page set as its front page (it showed the latest posts there), so a home page was made that lists the latest posts. Open it in the editor and make it yours.');
  }

  // The menu.
  const terms = new Map(childrenOf(channel, 'wp:category').map((c) => [textOf(c, 'wp:term_id'), decodeHtml(textOf(c, 'wp:cat_name'))]));
  const nicenames = new Map(childrenOf(channel, 'wp:category').map((c) => [textOf(c, 'wp:term_id'), textOf(c, 'wp:category_nicename')]));
  const tagTerms = new Map(childrenOf(channel, 'wp:tag').map((c) => [textOf(c, 'wp:term_id'), decodeHtml(textOf(c, 'wp:tag_name')) || textOf(c, 'wp:tag_slug')]));
  const targetOfId = (kind: string, id: string): MenuTarget | null => {
    if (kind === 'category') {
      const type = typeOfCategory.get(nicenames.get(id) ?? '');
      if (type) return { kind: 'url', href: listPath(type) };
      return terms.has(id) ? { kind: 'url', href: categoryPath(terms.get(id) as string) } : null;
    }
    if (kind === 'product_cat') return shopType && terms.has(id) ? { kind: 'url', href: typeCategoryPath(shopType, terms.get(id) as string) } : null;
    if (kind === 'post_tag') return tagTerms.has(id) ? { kind: 'url', href: tagPath(tagTerms.get(id) as string) } : null;
    const item = byId.get(id);
    if (!item) return null;
    if (item === postsPage) return { kind: 'type', id: POSTS_TYPE };
    if (pageSlugs.has(item)) return { kind: 'page', slug: pageSlugs.get(item) as string };
    if (postSlugs.has(item)) return { kind: 'url', href: postPath(postSlugs.get(item) as string) };
    if (entrySlugs.has(item)) return { kind: 'url', href: entryPath(entryTypeOf(item) as ContentType, entrySlugs.get(item) as string) };
    if (productSlugs.has(item)) return { kind: 'url', href: entryPath(shopType as ContentType, productSlugs.get(item) as string) };
    if (wooPages.has(item)) return { kind: 'url', href: wooPages.get(item) as string };
    return null;
  };
  const menuContext = contextFor('the menu');
  const targetOfUrl = (href: string): MenuTarget => {
    if (!href || href === '#') return { kind: 'none' };
    const to = menuContext.link(href);
    if (to === blogPath()) return { kind: 'type', id: POSTS_TYPE };
    const page = pages.find((p) => pagePath(p.slug) === to);
    return page ? { kind: 'page', slug: page.slug } : { kind: 'url', href: to };
  };
  interface Entry {
    id: string;
    parent: string;
    label: string;
    target: MenuTarget | null;
  }
  const build = (entries: Entry[]): MenuNode[] => {
    const under = (parent: string): MenuNode[] =>
      entries
        .filter((e) => e.parent === parent)
        .flatMap((e): MenuNode[] => {
          const children = under(e.id);
          // An item whose page did not come over still heads what is under it; alone, it is left out.
          const target = e.target ?? (children.length ? { kind: 'none' as const } : null);
          return target ? [{ id: newId(), label: e.label.slice(0, 60), target, children }] : [];
        });
    return under('0');
  };

  let menu: MenuNode[] | null = null;
  const menus = new Map<string, Item[]>();
  for (const item of items.filter((i) => i.type === 'nav_menu_item' && i.status === 'publish')) {
    const which = item.categories.find((c) => c.domain === 'nav_menu')?.nicename ?? '';
    menus.set(which, [...(menus.get(which) ?? []), item]);
  }
  if (menus.size) {
    const [chosen, entries] = [...menus].sort((a, b) => b[1].length - a[1].length)[0] as [string, Item[]];
    menu = build(
      entries
        .sort((a, b) => a.order - b.order)
        .map((item) => {
          const type = item.meta.get('_menu_item_type');
          const object = item.meta.get('_menu_item_object') ?? '';
          const target =
            type === 'custom'
              ? targetOfUrl((item.meta.get('_menu_item_url') ?? '').trim())
              : type === 'post_type' || type === 'taxonomy'
                ? targetOfId(object, item.meta.get('_menu_item_object_id') ?? '')
                : null;
          return { id: item.id, parent: item.meta.get('_menu_item_menu_item_parent') || '0', label: item.title, target };
        }),
    );
    if (menus.size > 1) notes.push(`The old site had ${menus.size} menus. The largest one ("${chosen}") is now the site's menu; the others were not brought over.`);
  } else {
    // A block theme keeps its menu as blocks: `<!-- wp:navigation-link {"label":"About",…} /-->`.
    const navigation = items
      .filter((i) => i.type === 'wp_navigation' && i.status === 'publish')
      .map((i) => [...i.content.matchAll(/<!--\s+(\/?)wp:navigation-(link|submenu)(?:\s+(\{.*?\}))?\s+(\/?)-->/g)])
      .sort((a, b) => b.length - a.length)[0];
    if (navigation?.length) {
      const entries: Entry[] = [];
      const open = ['0'];
      navigation.forEach((m, n) => {
        if (m[1]) return void (open.length > 1 && open.pop());
        let attrs: Record<string, unknown> = {};
        try {
          attrs = JSON.parse(m[3] ?? '{}') as Record<string, unknown>;
        } catch {
          return;
        }
        const id = `n${n}`;
        const kind = String(attrs.type ?? '');
        const byNumber = attrs.id !== undefined && attrs.kind !== 'custom' ? targetOfId(kind, String(attrs.id)) : null;
        entries.push({
          id,
          parent: open[open.length - 1] as string,
          label: plainText(parseHtml(String(attrs.label ?? ''))),
          target: byNumber ?? (typeof attrs.url === 'string' ? targetOfUrl(attrs.url) : null),
        });
        if (m[2] === 'submenu' && !m[4]) open.push(id);
      });
      menu = build(entries);
    }
  }
  if (menu && !menu.length) menu = null;
  if (menu) {
    const tooDeep = (nodes: MenuNode[], depth: number): boolean => nodes.length > MENU_MAX_ITEMS || nodes.some((n) => (depth >= MENU_DEPTH ? n.children.length > 0 : tooDeep(n.children, depth + 1)));
    if (tooDeep(menu, 1)) notes.push(`The old menu was larger than a menu here can be (${MENU_MAX_ITEMS} items at each level, ${MENU_DEPTH} levels). What did not fit was left out; check the menu in Design, under Header and menu.`);
  }

  // Old addresses that moved.
  const redirects: { from: string; to: string }[] = [];
  const moved = (item: Item): void => {
    const url = parse(item.link, base);
    const to = pathById.get(item.id);
    if (!url || !to || url.search || host(url) !== siteHost) return;
    const from = url.pathname.endsWith('/') || /\.html?$/.test(url.pathname) ? url.pathname : `${url.pathname}/`;
    if (from !== to) redirects.push({ from, to });
  };
  for (const item of [...pageSlugs.keys(), ...postSlugs.keys(), ...entrySlugs.keys(), ...translationSlugs.keys(), ...productSlugs.keys(), ...wooPages.keys()]) if (published(item)) moved(item);
  // The old shop's lists by category and tag lead to the same lists here (ADR 0136 d2).
  for (const [from, to] of productArchives) redirects.push({ from, to });
  if (postsPage) moved(postsPage);
  const usedCategories = new Set(posts.flatMap((p) => (p.publish ? p.categories : [])));
  for (const c of childrenOf(channel, 'wp:category')) {
    const title = decodeHtml(textOf(c, 'wp:cat_name'));
    const type = typeOfCategory.get(textOf(c, 'wp:category_nicename'));
    if (type) redirects.push({ from: `/category/${textOf(c, 'wp:category_nicename')}/`, to: listPath(type) });
    else if (usedCategories.has(title) && !textOf(c, 'wp:category_parent')) redirects.push({ from: `/category/${textOf(c, 'wp:category_nicename')}/`, to: categoryPath(title) });
  }

  const usedTags = new Map<string, string>();
  for (const item of postSlugs.keys()) for (const c of item.categories) if (c.domain === 'post_tag' && c.nicename && published(item)) usedTags.set(c.nicename, c.name || c.nicename);
  for (const [nicename, title] of usedTags) redirects.push({ from: `/tag/${nicename}/`, to: tagPath(title) });
  // The old archives by year, month and day lead to the blog's (ADR 0056 d6); those by author are the import's, once it knows each person's address.
  const shown = posts.filter((p) => p.publish);
  for (const length of [4, 7, 10] as const) for (const { period } of periodsOf(shown, length)) redirects.push({ from: `/${period.split('-').join('/')}/`, to: datePath(postsType(), period) });
  const authors = [...people.values()].filter((a) => [...posts, ...Object.values(entries).flat()].some((p) => p.author === a.login));

  // What the owner should know.
  for (const [what, { titles, which }] of lost) {
    const names = [...which];
    const named = names.length ? ` (${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''})` : '';
    notes.push(`Changed or left out: ${what}${named}. In: ${list(titles)}.`);
  }
  if (held.size) notes.push(`Private and password-protected entries were imported as drafts, because a site here has no hidden pages: ${list(held)}.`);
  if (files.size) notes.push(`Links to files that are neither images nor documents (a sound, a film, an archive of another kind) still point at the old site, because they are not copied. Keep those files reachable or upload them in Media. In: ${list(files)}.`);
  if (strays.size) notes.push(`Some links lead to addresses on the old site that are not pages or posts (an archive, a tag, a plugin's page). They were left as they were. In: ${list(strays)}.`);
  if (elsewhere.size) notes.push(`Images kept on other sites stay where they are and are not copied. In: ${list(elsewhere)}.`);
  const comments = items.reduce((sum, item) => sum + (productSlugs.has(item) ? 0 : item.comments), 0);
  if (comments) notes.push(`${count(comments, 'comment')} not imported: a site here has no comments.`);
  const other = new Map<string, number>();
  for (const item of items) if (!HOUSEKEEPING.has(item.type) && !wooType(item.type) && !typeOf.has(item.type) && live(item)) other.set(item.type, (other.get(item.type) ?? 0) + 1);
  // What the file holds of a WooCommerce shop (ADR 0136), offered on the import screen.
  const wooProducts = isWoo ? items.filter((i) => i.type === 'product' && live(i)) : [];
  const woo = wooProducts.length
    ? {
        products: wooProducts.length,
        coupons: items.filter((i) => i.type === 'shop_coupon' && i.status === 'publish').length,
        reviews: wooProducts.reduce((sum, i) => sum + childrenOf(i.el, 'wp:comment').filter((c) => textOf(c, 'wp:comment_approved') === '1' && (textOf(c, 'wp:comment_parent') || '0') === '0').length, 0),
      }
    : undefined;
  if (woo && !shopType) notes.push(`${count(woo.products, 'product')} of a WooCommerce shop not imported: tick the shop on the import screen, or run the import again without --no-shop.`);
  for (const [type, n] of other) {
    notes.push(
      type === 'wp_block'
        ? `${count(n, 'reusable block')} (patterns) not imported; where a page used one, that part is missing.`
        : `${count(n, 'entry', 'entries')} of the kind "${type}" not imported: they belong to a plugin or theme of the old site. If they are content you want (a portfolio, a team), bring them as a content type: tick them on the import screen, or run the import again with --types=${type} on the command line.`,
    );
  }
  if (items.some((i) => i.type === 'page' && i.parent !== '0' && live(i))) notes.push('Pages that sat under other pages now sit at the top level (/services/web/ became /web/). Their old addresses lead to the new ones.');

  const language = textOf(channel, 'language');
  return { site: { name, language: mainLanguage || language, url: /^https?:\/\//i.test(base) ? base : '', ...(otherLanguages.length ? { languages: otherLanguages } : {}) }, pages, posts, types, entries, ...(into.length ? { into } : {}), menu, images: [...images], ...(documents.size ? { documents: [...documents].map(([url, about]) => ({ url, ...about })) } : {}), redirects, others: [...other].filter(([type]) => type !== 'wp_block').map(([type, n]) => ({ type, count: n })), categories: [...postCategories.values()], authors, notes, ...(planned ? { shop: planned.shop } : {}), ...(woo ? { woo } : {}) };
}
